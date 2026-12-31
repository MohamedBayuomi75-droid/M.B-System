import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import type { Request } from 'express';
import { AuditService } from '../audit/audit.service';
import type { AuthUser } from '../auth/auth.types';
import { hasPagePermission } from '../authz/effective-permissions';
import { Money } from '../common/money';
import { dateOnly } from '../common/date-only';
import { TransactionRunner } from '../common/transaction';
import { AutoPostingService } from '../gl/auto-posting.service';
import { NumberingService } from '../numbering/numbering.service';
import { GlService } from '../gl/gl.service';
import { DIFFERENCES, DifferenceKind } from '../gl/payment-lines';
import { ADVANCE, certStatus, closedDifference, closingKinds, codeOf, remaining, year } from './client-collections-rules';
import { CancelCollectionDto, ClosingQuery, CreateCollectionDto } from './client-collections.dto';
import { ClientCollectionsRepository, CollectionRow, Tx } from './client-collections.repository';
import { PartyActiveService } from '../party-status/party-active.service';

export const PAGE = 'clients.collections';
export const DOC_TYPE = 'client-collection';
const err = (s: number, code: string, message: string) => ({ statusCode: s, code, message });

/**
 * تحصيلات العملاء (13م.6د). التحصيل مستند ثابت: بيتسجّل (حدث client-collection.posted) ولو مربوط بمستخلص معتمد بيتخصم من متبقيه
 * وبتتحدّث حالته (معتمد ← محصّل جزئياً ← محصّل) في نفس المعاملة بقفل على المستخلص. الإلغاء بسبب بيرجّع المتبقي ويحفظ الرقم بحالة ملغي.
 * لو العميل دفع أقل: الأصل تحصيل جزئي، والاختياري إقفال الباقي كله على حساب واحد من قايمة مقفولة (`difference`)، وده محصّل من ناحية المستند ومش فلوس دخلت الخزنة.
 */
@Injectable()
export class ClientCollectionsService {
  constructor(private readonly repo: ClientCollectionsRepository, private readonly tx: TransactionRunner, private readonly numbering: NumberingService, private readonly audit: AuditService, private readonly partyActive: PartyActiveService, private readonly gl: GlService, private readonly auto: AutoPostingService) {}

  private assert(u: AuthUser, action: 'view' | 'add' | 'edit') {
    if (!u.permissions.manageUsers && !hasPagePermission(u.permissions, PAGE, action)) throw new ForbiddenException(err(403, 'FORBIDDEN', 'مالكش صلاحية على تحصيلات العملاء'));
  }
  private inScope(u: AuthUser, projectId: string | null) { return u.role === 'admin' || !u.projectScope || (!!projectId && u.projectScope.includes(projectId)); }
  private dto(c: CollectionRow) {
    return { id: c.id, code: c.code, customerId: c.customer_id, projectId: c.project_id, certificateId: c.certificate_id, collectionDate: dateOnly(c.collection_date), amount: c.amount, method: c.method, treasuryId: c.treasury_id,
      difference: c.difference, differenceKind: c.difference_kind, differenceLabel: c.difference_kind ? DIFFERENCES[c.difference_kind as DifferenceKind].label : '',
      refNo: c.ref_no, chequeBank: c.cheque_bank, chequeDue: c.cheque_due, notes: c.notes, status: c.status, cancelReason: c.cancel_reason, rev: c.rev, createdBy: c.created_by, createdAt: c.created_at };
  }
  private async must(u: AuthUser, id: string, em?: Tx, lock = false): Promise<CollectionRow> {
    const c = await this.repo.get(id, em, lock);
    if (!c || !this.inScope(u, c.project_id)) throw new NotFoundException(err(404, 'NOT_FOUND', 'التحصيل غير موجود'));
    return c;
  }

  async list(u: AuthUser, f: { customerId?: string; certificateId?: string; status?: string }) {
    this.assert(u, 'view');
    const rows = (await this.repo.list(f)).filter((c) => this.inScope(u, c.project_id));
    const total = (key: 'amount' | 'difference') => rows.filter((c) => c.status === 'مسجّل').reduce((s, c) => s.plus(c[key]), Money.zero()).round().toFixed();
    return { items: rows.map((c) => this.dto(c)), totalCollected: total('amount'), totalDifference: total('difference') };
  }
  async options(u: AuthUser) {
    this.assert(u, 'view');
    const projects = (await this.repo.names('projects')).filter((p) => this.inScope(u, p.id));
    const certificates = (await this.repo.openCerts()).filter((c) => this.inScope(u, c.project_id))
      .map((c) => ({ id: c.id, code: c.code, customerId: c.customer_id, projectId: c.project_id, status: c.status, payable: c.payable, collected: c.collected, remaining: remaining(c.payable, c.collected) }));
    const treasuries = await this.gl.treasuryChoices(u);
    return { customers: await this.repo.names('clients.customers'), projects, certificates, treasuries: treasuries.rows, treasuryRequired: treasuries.required,
      can: { add: u.permissions.manageUsers || hasPagePermission(u.permissions, PAGE, 'add'), edit: u.permissions.manageUsers || hasPagePermission(u.permissions, PAGE, 'edit') } };
  }
  async get(u: AuthUser, id: string) { this.assert(u, 'view'); return this.dto(await this.must(u, id)); }

  /** المستند المفتوح للتحصيل: المتبقي، وضريبة الخصم اللي اتخصمت فيه، والحسابات المسموحة لإقفال الفرق */
  async closing(u: AuthUser, q: ClosingQuery) {
    this.assert(u, 'add');
    if (!q.certificateId === !q.revenueInvoiceId) throw new BadRequestException(err(400, 'ONE_DOCUMENT', 'اختار مستخلص أو فاتورة إيراد'));
    const c = q.certificateId ? await this.repo.cert(q.certificateId) : null, inv = q.revenueInvoiceId ? await this.repo.revenueInvoice(q.revenueInvoiceId) : null;
    const doc = c ?? inv;
    if (!doc || !this.inScope(u, doc.project_id)) throw new NotFoundException(err(404, 'NOT_FOUND', q.certificateId ? 'المستخلص غير موجود' : 'الفاتورة غير موجودة'));
    const withheld = Money.of(c?.withheld ?? '0').toFixed();
    return { code: doc.code, remaining: c ? remaining(c.payable, c.collected) : remaining(inv!.amount, await this.repo.collectedOnInvoice(q.revenueInvoiceId!)), withheld, kinds: closingKinds(withheld) };
  }
  private difference(dto: CreateCollectionDto, amount: Money, left: string, withheld = '0'): string {
    const r = closedDifference({ kind: dto.differenceKind, expected: dto.difference, amount: amount.toFixed(), left, withheld, onDocument: true });
    if (typeof r === 'string') return r;
    throw r[0] === 409 ? new ConflictException(err(...r)) : new BadRequestException(err(...r));
  }

  async create(u: AuthUser, dto: CreateCollectionDto, req: Request) {
    this.assert(u, 'add');
    if (!(await this.repo.exists('clients.customers', dto.customerId))) throw new BadRequestException(err(400, 'UNKNOWN_CUSTOMER', 'العميل غير موجود'));
    await this.partyActive.assertActive('customer', dto.customerId);
    const amount = Money.of(dto.amount).round();
    if (amount.isZero() || amount.isNegative()) throw new BadRequestException(err(400, 'BAD_AMOUNT', 'مبلغ التحصيل لازم يكون أكبر من صفر'));
    let projectId = dto.projectId ?? null;
    if (projectId) {
      if (!(await this.repo.exists('projects', projectId))) throw new BadRequestException(err(400, 'UNKNOWN_PROJECT', 'المشروع غير موجود'));
    }
    if (dto.certificateId) {
      const pre = await this.repo.cert(dto.certificateId);
      if (!pre || !this.inScope(u, pre.project_id)) throw new NotFoundException(err(404, 'NOT_FOUND', 'المستخلص غير موجود'));
      if (pre.customer_id !== dto.customerId) throw new BadRequestException(err(400, 'CUSTOMER_MISMATCH', 'المستخلص ده لعميل تاني'));
      projectId = pre.project_id;
    } else if (!this.inScope(u, projectId) && !(u.role === 'admin' || !u.projectScope)) throw new ForbiddenException(err(403, 'FORBIDDEN', 'لازم تحدد مشروع من نطاقك'));
    if (dto.revenueInvoiceId) {
      if (dto.certificateId) throw new BadRequestException(err(400, 'ONE_DOCUMENT', 'اختار مستخلص أو فاتورة إيراد — مش الاتنين'));
      const inv = await this.repo.revenueInvoice(dto.revenueInvoiceId);
      if (!inv || !this.inScope(u, inv.project_id)) throw new NotFoundException(err(404, 'NOT_FOUND', 'الفاتورة غير موجودة'));
      if (inv.customer_id !== dto.customerId) throw new BadRequestException(err(400, 'CUSTOMER_MISMATCH', 'الفاتورة دي لعميل تاني'));
      projectId = inv.project_id;
    }
    if (dto.method === ADVANCE && (dto.certificateId || dto.revenueInvoiceId)) throw new BadRequestException(err(400, 'ADVANCE_ON_DOCUMENT', 'الدفعة المقدمة مابتتربطش بمستخلص أو فاتورة — بتتخصم من المستخلصات بعد كده. لو ده سداد لمستخلص اختار نقدي أو تحويل'));
    if (!dto.certificateId && !dto.revenueInvoiceId) { const r = closedDifference({ kind: dto.differenceKind, expected: dto.difference, amount: amount.toFixed(), left: '0', withheld: '0', onDocument: false }); if (typeof r !== 'string') throw new BadRequestException(err(...r)); }
    // الشيك بيدخل البنك وقت إشعار التحصيل؛ غير كده لازم نعرف الفلوس دخلت فين
    const treasuryId = dto.method === 'شيك' ? null : await this.gl.resolveTreasury(dto.treasuryId);
    const id = await this.tx.run(async (em) => {
      await this.auto.assertAfterOpening(em, dto.collectionDate);
      let difference = '0.000000';
      if (dto.revenueInvoiceId) {
        const inv = (await this.repo.revenueInvoice(dto.revenueInvoiceId, em, true))!;
        if (inv.status !== 'معتمد' || inv.settlement !== 'credit') throw new ConflictException(err(409, 'INVOICE_NOT_OPEN', 'الفاتورة مش آجلة معتمدة'));
        const left = remaining(inv.amount, await this.repo.collectedOnInvoice(dto.revenueInvoiceId, em));
        if (amount.cmp(left) > 0) throw new UnprocessableEntityException(err(422, 'OVER_COLLECTION', `المبلغ أكبر من متبقي الفاتورة (${left})`));
        difference = this.difference(dto, amount, left);
      }
      if (dto.certificateId) {
        const c = (await this.repo.cert(dto.certificateId, em, true))!; // قفل المستخلص: التحصيلات المتزامنة بتتسلسل
        if (!['معتمد', 'محصّل جزئياً'].includes(c.status)) throw new ConflictException(err(409, 'CERT_NOT_OPEN', `المستخلص حالته «${c.status}» — مفيش تحصيل عليه`));
        const left = remaining(c.payable, c.collected);
        if (amount.cmp(left) > 0) throw new UnprocessableEntityException(err(422, 'OVER_COLLECTION', `المبلغ أكبر من متبقي المستخلص (${left})`));
        difference = this.difference(dto, amount, left, c.withheld);
        const nc = Money.of(c.collected).plus(amount).plus(difference).round().toFixed();
        await this.repo.setCertCollected(em, c.id, nc, certStatus(c.payable, nc));
      }
      if (dto.method === 'شيك') {
        const no = (dto.refNo ?? '').trim();
        if (!no) throw new BadRequestException({ statusCode: 400, code: 'VALIDATION', message: 'اكتب رقم الشيك' });
        const dup = await this.repo.chequeExists(em, dto.customerId, no);
        if (dup) throw new ConflictException({ statusCode: 409, code: 'DUPLICATE_CHEQUE', message: 'رقم الشيك ده متسجّل قبل كده لنفس العميل' });
      }
      const id = await this.repo.newId(em);
      const y = year();
      const n = await this.numbering.issue(em, `client-collection:${y}`, DOC_TYPE, id, u.id);
      const code = codeOf(y, n);
      await this.repo.insert(em, id, { code, customer_id: dto.customerId, project_id: projectId, certificate_id: dto.certificateId ?? null, revenue_invoice_id: dto.revenueInvoiceId ?? null, collection_date: dto.collectionDate, amount: amount.toFixed(), difference, difference_kind: dto.differenceKind ?? null,
        method: dto.method, treasury_id: treasuryId, ref_no: dto.refNo ?? null, cheque_bank: dto.method === 'شيك' ? (dto.chequeBank || null) : null, cheque_due: dto.method === 'شيك' ? (dto.chequeDue || null) : null, notes: dto.notes ?? null, created_by: u.id });
      await this.repo.addEvent(em, 'client-collection.posted', id, { code, customerId: dto.customerId, projectId, certificateId: dto.certificateId ?? null, amount: amount.toFixed(), difference, differenceKind: dto.differenceKind ?? null, method: dto.method, treasuryId, date: dto.collectionDate }, u.id);
      await this.auto.post(em, 'client-collection', id, u);
      return id;
    });
    await this.audit.record({ action: 'client-collection.create', userId: u.id, username: u.username, entity: 'client_collections', entityId: id, details: { customerId: dto.customerId, certificateId: dto.certificateId, amount: amount.toFixed(), ...(dto.differenceKind ? { difference: dto.difference, differenceKind: dto.differenceKind } : {}) }, req });
    return this.dto((await this.repo.get(id))!);
  }

  async cancel(u: AuthUser, id: string, dto: CancelCollectionDto, req: Request) {
    this.assert(u, 'edit');
    if (!dto.reason?.trim()) throw new BadRequestException(err(400, 'REASON_REQUIRED', 'سبب الإلغاء إلزامي'));
    const pre = await this.must(u, id);
    if (pre.created_by !== u.id && !u.permissions.manageUsers) throw new ForbiddenException(err(403, 'FORBIDDEN', 'الإلغاء للمنشئ أو المدير'));
    await this.tx.run(async (em) => {
      const c = (await this.repo.get(id, em, true))!;
      if (c.status === 'ملغي') throw new ConflictException(err(409, 'ALREADY_CANCELLED', 'التحصيل ملغي أصلاً'));
      await this.auto.assertNotInOpening(em, dateOnly(c.collection_date)!);
      await this.auto.assertNoChequeNotice(em, 'client-collection', id);
      if (c.certificate_id) {
        const cert = (await this.repo.cert(c.certificate_id, em, true))!;
        const nc = Money.of(cert.collected).minus(c.amount).minus(c.difference).round();
        if (nc.isNegative()) throw new ConflictException(err(409, 'INCONSISTENT', 'المحصّل على المستخلص أقل من التحصيل ده — راجع مدير النظام'));
        await this.repo.setCertCollected(em, cert.id, nc.toFixed(), certStatus(cert.payable, nc.toFixed()));
      }
      await this.repo.update(em, id, { status: 'ملغي', cancel_reason: dto.reason!.trim() });
      await this.numbering.cancel(em, DOC_TYPE, id, u.id, dto.reason!);
      await this.repo.addEvent(em, 'client-collection.cancelled', id, { code: c.code, certificateId: c.certificate_id, amount: c.amount, difference: c.difference, reason: dto.reason }, u.id);
      await this.auto.reverse(em, 'client-collection', id, u, dto.reason!.trim());
    });
    await this.audit.record({ action: 'client-collection.cancel', userId: u.id, username: u.username, entity: 'client_collections', entityId: id, details: { reason: dto.reason }, req });
    return this.dto((await this.repo.get(id))!);
  }
}
