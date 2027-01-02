import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, OnModuleInit, UnprocessableEntityException } from '@nestjs/common';
import type { Request } from 'express';
import { ApprovalsService } from '../approvals/approvals.service';
import { AuditService } from '../audit/audit.service';
import type { AuthUser } from '../auth/auth.types';
import { hasPagePermission } from '../authz/effective-permissions';
import { Money } from '../common/money';
import { dateOnly } from '../common/date-only';
import { TransactionRunner } from '../common/transaction';
import { AutoPostingService } from '../gl/auto-posting.service';
import { NumberingService } from '../numbering/numbering.service';
import { codeOf, computeCertificate, year } from './client-certificates-rules';
import { CancelCertificateDto, CreateCertificateDto, UpdateCertificateDto } from './client-certificates.dto';
import { CertRow, ClientCertificatesRepository, ContractRef, Tx } from './client-certificates.repository';
import { PartyActiveService } from '../party-status/party-active.service';
import { TaxesService } from '../finance-rules/taxes.service';

export const PAGE = 'clients.invoices';
export const CERT_DOC_TYPE = 'client-certificate';
const FINAL: Record<string, string> = { Approved: 'معتمد', Rejected: 'مرفوض', Returned: 'مسودة', Cancelled: 'ملغي', Withdrawn: 'مسودة' };
const err = (s: number, code: string, message: string) => ({ statusCode: s, code, message });

/**
 * مستخلصات العملاء (13م.6ج). F-03 التراكمية بـ Money. الاعتماد من محرك الاعتمادات (فصل المهام إلزامي)،
 * والمعتمد مابيتعدّلش. الضرايب يدوية وبعلامة «غير معتمد». الأحداث بتتسجل في integration_events.
 */
@Injectable()
export class ClientCertificatesService implements OnModuleInit {
  constructor(private readonly repo: ClientCertificatesRepository, private readonly tx: TransactionRunner, private readonly numbering: NumberingService,
    private readonly approvals: ApprovalsService, private readonly audit: AuditService, private readonly partyActive: PartyActiveService, private readonly taxes: TaxesService, private readonly auto: AutoPostingService) {}
  /** نسبة ق.م المعتمدة من المحرك لتاريخ المستخلص وتاريخ العقد (null = مفيش نسبة معتمدة مطابقة، فالنسبة يدوي) */
  private async engineWht(certDate: string, em?: Tx) {
    return this.taxes.effectivePct('client-certificate', certDate, ['WHT-CONTR-RECV'], undefined, em);
  }
  private async engineVat(contract: { start_date: string | null }, certDate: string, em?: Tx) {
    return this.taxes.effectivePct('client-certificate', certDate, ['VAT-CONSTR-NEW', 'VAT-CONSTR-TRANS', 'SCH-CONSTR'], { contractDate: contract.start_date ?? undefined }, em);
  }

  /** الشرائح المعتمدة المتاحة للمستخلص بأسمائها */
  private slices(contract: { start_date: string | null }, certDate: string, em?: Tx) { return this.taxes.options('client-certificate', certDate, { contractDate: contract.start_date ?? undefined }, em); }
  /** المعتمد اللي النسبة تتقارن بيه: المقترح التلقائي وكل الشرائح المتاحة */
  private async approvedPcts(contract: { start_date: string | null }, certDate: string, vat: string | undefined, wht: string | undefined, em: Tx) {
    const o = await this.slices(contract, certDate, em), list = (a: { pct: string }[], x?: string | null) => [...a.map((s) => s.pct), ...(x != null ? [x] : [])];
    return { approvedVat: list(o.vat, vat), approvedWht: list(o.wht, wht) };
  }

  onModuleInit() {
    // القيد بيترحّل بعد ما الاعتماد يتقفل، فبيتفحص هنا: لو مش هيتعمل الاعتماد نفسه بيترفض
    this.approvals.beforeFinalApprove(CERT_DOC_TYPE, (em, id) => this.auto.assertPostable(em!, 'client-certificate', id));
    this.approvals.onFinalStatus(CERT_DOC_TYPE, async (e) => {
      const to = FINAL[e.status]; if (!to) return;
      const approved = await this.tx.run(async (em) => {
        const c = await this.repo.get(e.documentId, em, true);
        if (!c || c.approval_request_id !== e.requestId || c.status !== 'قيد الاعتماد') return null;
        if (to === 'معتمد') {
          await this.repo.update(em, c.id, { status: 'معتمد', approved_at: new Date(), approved_by: e.actor.id });
          await this.repo.addEvent(em, 'client-certificate.approved', c.id, { code: c.code, contractId: c.contract_id, customerId: c.customer_id, projectId: c.project_id, certNo: c.cert_no, periodDue: c.period_due, vatAmount: c.vat_amount, payable: c.payable, retentionAmount: c.retention_amount, taxUnapproved: c.tax_unapproved }, e.actor.id);
          await this.auto.post(em, 'client-certificate', c.id, e.actor);
          return c;
        }
        await this.repo.update(em, c.id, { status: to, ...(to === 'ملغي' ? { cancel_reason: 'ألغي من مسار الاعتماد' } : {}) });
        if (to === 'ملغي') await this.numbering.cancel(em, CERT_DOC_TYPE, c.id, e.actor.id, 'ألغي من مسار الاعتماد');
        return null;
      });
      // سجل التدقيق بيكتب باتصال لوحده، فبعد ما المعاملة تخلص
      if (approved) await this.audit.record({ action: 'client-certificate.approved', userId: e.actor.id, username: e.actor.username, entity: 'client_certificates', entityId: approved.id, details: { payable: approved.payable } });
    });
  }

  // ---------- الصلاحيات والنطاق
  private assert(u: AuthUser, action: 'view' | 'add' | 'edit') {
    if (!u.permissions.manageUsers && !hasPagePermission(u.permissions, PAGE, action)) throw new ForbiddenException(err(403, 'FORBIDDEN', 'مالكش صلاحية على مستخلصات العملاء'));
  }
  private inScope(u: AuthUser, projectId: string | null) { return u.role === 'admin' || !u.projectScope || (!!projectId && u.projectScope.includes(projectId)); }
  private async mustContract(u: AuthUser, id: string, em?: Tx, lock = false): Promise<ContractRef> {
    const c = await this.repo.contract(id, em, lock);
    if (!c || !this.inScope(u, c.project_id)) throw new NotFoundException(err(404, 'NOT_FOUND', 'العقد غير موجود'));
    return c;
  }
  private async mustCert(u: AuthUser, id: string, em?: Tx, lock = false): Promise<CertRow> {
    const c = await this.repo.get(id, em, lock);
    if (!c || !this.inScope(u, c.project_id)) throw new NotFoundException(err(404, 'NOT_FOUND', 'المستخلص غير موجود'));
    return c;
  }
  private dto(c: CertRow) {
    return { id: c.id, code: c.code, contractId: c.contract_id, customerId: c.customer_id, projectId: c.project_id, certNo: c.cert_no, certDate: dateOnly(c.cert_date), prevCertId: c.prev_cert_id,
      prevCumulativeGross: c.prev_cumulative_gross, prevCumulativeNet: c.prev_cumulative_net, currentWorks: c.current_works, extras: c.extras, excluded: c.excluded, deductions: c.deductions,
      laborOfficeDeduction: c.labor_office_deduction, insuranceDeduction: c.insurance_deduction, advanceDeduct: c.advance_deduct, retentionPct: c.retention_pct, withholdingPct: c.withholding_pct, vatPct: c.vat_pct, taxUnapproved: c.tax_unapproved,
      cumulativeGross: c.cumulative_gross, retentionAmount: c.retention_amount, withholdingAmount: c.withholding_amount, cumulativeNet: c.cumulative_net, periodDue: c.period_due,
      vatAmount: c.vat_amount, payable: c.payable, collected: c.collected, status: c.status, approvalRequestId: c.approval_request_id, approvedAt: c.approved_at,
      cancelReason: c.cancel_reason, notes: c.notes, rev: c.rev, createdBy: c.created_by, createdAt: c.created_at, updatedAt: c.updated_at };
  }

  /** الحساب + التحقق (periodDue مايبقاش سالب) */
  private calc(prev: CertRow | null, i: { approvedVat?: string[]; approvedWht?: string[]; currentWorks: string; extras: string; excluded: string; deductions: string; laborOfficeDeduction: string; insuranceDeduction: string; advanceDeduct: string; retentionPct: string; withholdingPct: string; vatPct: string }) {
    const out = computeCertificate({ prevGross: prev?.cumulative_gross ?? '0', prevNet: prev?.cumulative_net ?? '0', ...i });
    if (Money.of(out.periodDue).isNegative()) throw new UnprocessableEntityException(err(422, 'NEGATIVE_PERIOD', 'مستحق الفترة سالب — راجع الاستقطاعات/المقدم التراكمية'));
    if (Money.of(out.cumulativeGross).isNegative()) throw new UnprocessableEntityException(err(422, 'NEGATIVE_GROSS', 'إجمالي التراكمي سالب'));
    return out;
  }
  private nz(v: string | undefined, d = '0') { return Money.of(v ?? d).round().toFixed(); }

  // ---------- القراءة
  async list(u: AuthUser, f: { customerId?: string; contractId?: string; status?: string }) {
    this.assert(u, 'view');
    return (await this.repo.list(f)).filter((c) => this.inScope(u, c.project_id)).map((c) => this.dto(c));
  }
  async options(u: AuthUser) {
    this.assert(u, 'view');
    const contracts = (await this.repo.contracts()).filter((c) => this.inScope(u, c.project_id)).map((c) => ({ id: c.id, code: c.code, title: c.title, customerId: c.customer_id, projectId: c.project_id, retentionPct: c.retention_pct }));
    return { contracts, customers: await this.repo.names('clients.customers'), can: { add: u.permissions.manageUsers || hasPagePermission(u.permissions, PAGE, 'add'), edit: u.permissions.manageUsers || hasPagePermission(u.permissions, PAGE, 'edit') } };
  }
  async preview(u: AuthUser, contractId: string, date?: string) {
    this.assert(u, 'view');
    const c = await this.mustContract(u, contractId);
    const prev = await this.repo.lastApproved(contractId);
    const eng = await this.engineVat(c, date || new Date().toISOString().slice(0, 10));
    const whtEng = await this.engineWht(date || new Date().toISOString().slice(0, 10));
    const o = await this.slices(c, date || new Date().toISOString().slice(0, 10));
    return { vatOptions: o.vat, whtOptions: o.wht, engineVatPct: eng?.pct ?? null, engineVatCode: eng?.code ?? null, engineWhtPct: whtEng?.pct ?? null, engineWhtCode: whtEng?.code ?? null, contractId, retentionPct: c.retention_pct, prevCertId: prev?.id ?? null, prevCode: prev?.code ?? null, prevCumulativeGross: prev?.cumulative_gross ?? '0', prevCumulativeNet: prev?.cumulative_net ?? '0', prevWithholdingPct: prev?.withholding_pct ?? '0', prevVatPct: prev?.vat_pct ?? '0' };
  }
  async get(u: AuthUser, id: string) { this.assert(u, 'view'); return this.dto(await this.mustCert(u, id)); }

  // ---------- الإنشاء والتعديل
  async create(u: AuthUser, dto: CreateCertificateDto, req: Request) {
    this.assert(u, 'add');
    const contract = await this.mustContract(u, dto.contractId);
    await this.partyActive.assertActive('customer', contract.customer_id);
    if (!['ساري', 'موقوف'].includes(contract.status)) throw new ConflictException(err(409, 'CONTRACT_CLOSED', `العقد حالته «${contract.status}»`));
    const id = await this.tx.run(async (em) => {
      await this.auto.assertAfterOpening(em, dto.certDate);
      await this.mustContract(u, dto.contractId, em, true); // قفل العقد لتسلسل رقم المستخلص
      const prev = await this.repo.lastApproved(dto.contractId, em);
      const eng = await this.engineVat(contract, dto.certDate, em);
      const wht = await this.engineWht(dto.certDate, em);
      const inp = { ...(await this.approvedPcts(contract, dto.certDate, eng?.pct, wht?.pct, em)), currentWorks: this.nz(dto.currentWorks), extras: this.nz(dto.extras), excluded: this.nz(dto.excluded), deductions: this.nz(dto.deductions), laborOfficeDeduction: this.nz(dto.laborOfficeDeduction), insuranceDeduction: this.nz(dto.insuranceDeduction), advanceDeduct: this.nz(dto.advanceDeduct),
        retentionPct: dto.retentionPct ?? contract.retention_pct, withholdingPct: dto.withholdingPct ?? '0', vatPct: dto.vatPct ?? eng?.pct ?? '0' };
      const out = this.calc(prev, inp);
      const id = await this.repo.newId(em);
      const y = year();
      const n = await this.numbering.issue(em, `client-certificate:${y}`, CERT_DOC_TYPE, id, u.id);
      await this.repo.insert(em, id, { code: codeOf(y, n), contract_id: dto.contractId, customer_id: contract.customer_id, project_id: contract.project_id, cert_no: await this.repo.nextNo(em, dto.contractId),
        cert_date: dto.certDate, prev_cert_id: prev?.id ?? null, prev_cumulative_gross: prev?.cumulative_gross ?? '0', prev_cumulative_net: prev?.cumulative_net ?? '0',
        current_works: inp.currentWorks, extras: inp.extras, excluded: inp.excluded, deductions: inp.deductions, labor_office_deduction: inp.laborOfficeDeduction, insurance_deduction: inp.insuranceDeduction, advance_deduct: inp.advanceDeduct,
        retention_pct: inp.retentionPct, withholding_pct: inp.withholdingPct, vat_pct: inp.vatPct, tax_unapproved: out.taxUnapproved,
        cumulative_gross: out.cumulativeGross, retention_amount: out.retentionAmount, withholding_amount: out.withholdingAmount, cumulative_net: out.cumulativeNet,
        period_due: out.periodDue, vat_amount: out.vatAmount, payable: out.payable, notes: dto.notes ?? null, created_by: u.id });
      return id;
    });
    await this.audit.record({ action: 'client-certificate.create', userId: u.id, username: u.username, entity: 'client_certificates', entityId: id, details: { contractId: dto.contractId }, req });
    return this.dto((await this.repo.get(id))!);
  }

  async update(u: AuthUser, id: string, dto: UpdateCertificateDto, req: Request) {
    this.assert(u, 'edit');
    const before = await this.mustCert(u, id);
    if (before.created_by !== u.id) throw new ForbiddenException(err(403, 'FORBIDDEN', 'التعديل لمنشئ المستخلص'));
    if (before.status !== 'مسودة') throw new ConflictException(err(409, 'IMMUTABLE', 'المستخلص مابيتعدّلش بعد الإرسال — ألغه وأنشئ بديل'));
    await this.tx.run(async (em) => {
      const c = await this.mustCert(u, id, em, true);
      if (dto.rev !== c.rev) throw new ConflictException(err(409, 'CONFLICT', 'المستخلص اتعدّل من حد تاني — حدّث الصفحة'));
      if (c.status !== 'مسودة') throw new ConflictException(err(409, 'IMMUTABLE', 'المستخلص مابيتعدّلش بعد الإرسال'));
      const prev = await this.repo.lastApproved(c.contract_id, em); // نحدّث «السابق» لو اتغير
      const upDate = dto.certDate ?? dateOnly(c.cert_date) ?? '';
      await this.auto.assertAfterOpening(em, upDate);
      const contract = await this.mustContract(u, c.contract_id, em);
      const eng = await this.engineVat(contract, upDate, em);
      const wht = await this.engineWht(upDate, em);
      const inp = { ...(await this.approvedPcts(contract, upDate, eng?.pct, wht?.pct, em)), currentWorks: this.nz(dto.currentWorks, c.current_works), extras: this.nz(dto.extras, c.extras), excluded: this.nz(dto.excluded, c.excluded), deductions: this.nz(dto.deductions, c.deductions), laborOfficeDeduction: this.nz(dto.laborOfficeDeduction, c.labor_office_deduction), insuranceDeduction: this.nz(dto.insuranceDeduction, c.insurance_deduction),
        advanceDeduct: this.nz(dto.advanceDeduct, c.advance_deduct), retentionPct: dto.retentionPct ?? c.retention_pct, withholdingPct: dto.withholdingPct ?? c.withholding_pct, vatPct: dto.vatPct ?? c.vat_pct };
      const out = this.calc(prev, inp);
      await this.repo.update(em, id, { cert_date: dto.certDate ?? dateOnly(c.cert_date), notes: dto.notes ?? c.notes, prev_cert_id: prev?.id ?? null, prev_cumulative_gross: prev?.cumulative_gross ?? '0', prev_cumulative_net: prev?.cumulative_net ?? '0',
        current_works: inp.currentWorks, extras: inp.extras, excluded: inp.excluded, deductions: inp.deductions, labor_office_deduction: inp.laborOfficeDeduction, insurance_deduction: inp.insuranceDeduction, advance_deduct: inp.advanceDeduct,
        retention_pct: inp.retentionPct, withholding_pct: inp.withholdingPct, vat_pct: inp.vatPct, tax_unapproved: out.taxUnapproved,
        cumulative_gross: out.cumulativeGross, retention_amount: out.retentionAmount, withholding_amount: out.withholdingAmount, cumulative_net: out.cumulativeNet,
        period_due: out.periodDue, vat_amount: out.vatAmount, payable: out.payable });
    });
    await this.audit.record({ action: 'client-certificate.update', userId: u.id, username: u.username, entity: 'client_certificates', entityId: id, details: { before: this.dto(before), changes: { ...dto } }, req });
    return this.dto((await this.repo.get(id))!);
  }

  // ---------- الاعتماد
  async submit(u: AuthUser, id: string, req: Request) {
    this.assert(u, 'edit');
    const c = await this.mustCert(u, id);
    if (c.created_by !== u.id) throw new ForbiddenException(err(403, 'FORBIDDEN', 'الإرسال لمنشئ المستخلص'));
    if (c.status !== 'مسودة') throw new ConflictException(err(409, 'NOT_DRAFT', `المستخلص حالته «${c.status}»`));
    await this.partyActive.assertActive('customer', c.customer_id);
    await this.auto.assertAfterOpening(undefined, dateOnly(c.cert_date)!);
    const prev = await this.repo.lastApproved(c.contract_id);
    if ((prev?.id ?? null) !== c.prev_cert_id) throw new ConflictException(err(409, 'STALE_PREVIOUS', 'المستخلص السابق اتغير — احفظ المسودة تاني لتحديث الحساب'));
    if (await this.tx.run((em) => this.repo.inReview(c.contract_id, id, em))) throw new ConflictException(err(409, 'ALREADY_IN_REVIEW', 'فيه مستخلص تاني للعقد ده قيد الاعتماد'));
    const r = await this.approvals.submit({ documentType: CERT_DOC_TYPE, documentId: id, amount: Money.of(c.period_due).abs().toFixed() }, u, req);
    await this.tx.run((em) => this.repo.update(em, id, { status: 'قيد الاعتماد', approval_request_id: r.id }));
    await this.audit.record({ action: 'client-certificate.submit', userId: u.id, username: u.username, entity: 'client_certificates', entityId: id, details: { requestId: r.id }, req });
    return this.dto((await this.repo.get(id))!);
  }

  async cancel(u: AuthUser, id: string, dto: CancelCertificateDto, req: Request) {
    this.assert(u, 'edit');
    if (!dto.reason?.trim()) throw new BadRequestException(err(400, 'REASON_REQUIRED', 'سبب الإلغاء إلزامي'));
    const c = await this.mustCert(u, id);
    if (c.created_by !== u.id && !u.permissions.manageUsers) throw new ForbiddenException(err(403, 'FORBIDDEN', 'الإلغاء للمنشئ أو المدير'));
    if (c.status === 'ملغي') throw new ConflictException(err(409, 'NOT_CANCELLABLE', 'المستخلص ملغي أصلاً'));
    if (['محصّل', 'محصّل جزئياً'].includes(c.status) || Money.of(c.collected).cmp('0') > 0) throw new ConflictException(err(409, 'COLLECTED', 'المستخلص عليه تحصيل — مينفعش يتلغى'));
    if (c.status === 'قيد الاعتماد' && c.approval_request_id) await this.approvals.close(c.approval_request_id, 'cancel', dto.reason, u, req);
    await this.tx.run(async (em) => {
      const cur = await this.repo.get(id, em, true);
      if (dto.rev !== cur!.rev && c.status !== 'قيد الاعتماد') throw new ConflictException(err(409, 'CONFLICT', 'المستخلص اتعدّل من حد تاني — حدّث الصفحة'));
      if (cur!.status === 'معتمد') {
        await this.auto.assertNotInOpening(em, dateOnly(cur!.cert_date)!);
        if (await this.repo.laterLive(cur!.contract_id, cur!.cert_no, em)) throw new ConflictException(err(409, 'NOT_LATEST', 'فيه مستخلص أحدث — الغي الأحدث الأول'));
        await this.repo.addEvent(em, 'client-certificate.cancelled', id, { code: cur!.code, contractId: cur!.contract_id, payable: cur!.payable, reason: dto.reason }, u.id);
      }
      if (cur!.status !== 'ملغي') {
        await this.repo.update(em, id, { status: 'ملغي', cancel_reason: dto.reason!.trim() });
        await this.numbering.cancel(em, CERT_DOC_TYPE, id, u.id, dto.reason!);
        await this.auto.reverse(em, 'client-certificate', id, u, dto.reason!.trim());
      }
    });
    await this.audit.record({ action: 'client-certificate.cancel', userId: u.id, username: u.username, entity: 'client_certificates', entityId: id, details: { from: c.status, reason: dto.reason }, req });
    return this.dto((await this.repo.get(id))!);
  }
}
