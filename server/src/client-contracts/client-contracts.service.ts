import { PartyStatusService } from '../party-status/party-status.service';
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, OnModuleInit, UnprocessableEntityException } from '@nestjs/common';
import type { Request } from 'express';
import { ApprovalsService } from '../approvals/approvals.service';
import { AuditService } from '../audit/audit.service';
import type { AuthUser } from '../auth/auth.types';
import { hasPagePermission } from '../authz/effective-permissions';
import { Money } from '../common/money';
import { dateOnly } from '../common/date-only';
import { TransactionRunner } from '../common/transaction';
import { NumberingService } from '../numbering/numbering.service';
import { canMoveContract, codeOf, currentValue, isNegative, year } from './client-contracts-rules';
import { CancelDto, ContractStatusDto, CreateChangeOrderDto, CreateContractDto, UpdateChangeOrderDto, UpdateContractDto } from './client-contracts.dto';
import { ChangeOrderRow, ClientContractsRepository, ContractRow } from './client-contracts.repository';

export const PAGE = 'clients.contracts';
export const VO_DOC_TYPE = 'client-change-order';
const FINAL: Record<string, string> = { Approved: 'معتمد', Rejected: 'مرفوض', Returned: 'مسودة', Cancelled: 'ملغي', Withdrawn: 'مسودة' };
const err = (s: number, code: string, message: string) => ({ statusCode: s, code, message });

/**
 * عقود العملاء وأوامر التغيير (13م.6أ). القيمة الحالية = الأصلية + مجموع الأوامر المعتمدة، بتتحسب هنا بـ Money جوه معاملة الاعتماد.
 * أمر التغيير: مسودة ← إرسال لمحرك الاعتمادات (فصل المهام إلزامي) ← معتمد (مابيتعدّلش، والتصحيح بأمر عكسي). الصلاحية على الصفحة clients.contracts.
 */
@Injectable()
export class ClientContractsService implements OnModuleInit {
  constructor(private readonly repo: ClientContractsRepository, private readonly tx: TransactionRunner, private readonly numbering: NumberingService,
    private readonly approvals: ApprovalsService, private readonly audit: AuditService, private readonly partyStatus: PartyStatusService) {}

  onModuleInit() {
    this.approvals.onFinalStatus(VO_DOC_TYPE, async (e) => {
      const to = FINAL[e.status]; if (!to) return;
      const approved = await this.tx.run(async (em) => {
        const o = await this.repo.getOrder(e.documentId, em, true);
        if (!o || o.approval_request_id !== e.requestId || o.status !== 'قيد الاعتماد') return null;
        const c = (await this.repo.get(o.contract_id, em, true))!;
        if (to === 'معتمد') {
          const after = currentValue(c.original_value, [...(await this.repo.approvedAmounts(em, c.id)), o.amount]);
          if (isNegative(after)) throw new UnprocessableEntityException(err(422, 'NEGATIVE_CONTRACT', 'أمر التغيير ده هيخلّي قيمة العقد سالبة'));
          await this.repo.updateOrder(em, o.id, { status: 'معتمد', approved_at: new Date(), approved_by: e.actor.id });
          await this.repo.updateContract(em, c.id, { current_value: after });
          return { id: o.id, details: { amount: o.amount, newValue: after } };
        }
        await this.repo.updateOrder(em, o.id, { status: to, ...(to === 'ملغي' ? { cancel_reason: 'ألغي من مسار الاعتماد' } : {}) });
        if (to === 'ملغي') await this.numbering.cancel(em, VO_DOC_TYPE, o.id, e.actor.id, 'ألغي من مسار الاعتماد');
        return null;
      });
      // سجل التدقيق بيكتب باتصال لوحده، فبعد ما المعاملة تخلص
      if (approved) await this.audit.record({ action: 'client-contract.change-order.approved', userId: e.actor.id, username: e.actor.username, entity: 'client_change_orders', entityId: approved.id, details: approved.details });
    });
  }

  // ---------- الصلاحيات والنطاق
  private assert(u: AuthUser, action: 'view' | 'add' | 'edit') {
    if (!u.permissions.manageUsers && !hasPagePermission(u.permissions, PAGE, action)) throw new ForbiddenException(err(403, 'FORBIDDEN', 'مالكش صلاحية على عقود العملاء'));
  }
  private inScope(u: AuthUser, projectId: string | null) {
    return u.role === 'admin' || !u.projectScope || (!!projectId && u.projectScope.includes(projectId));
  }
  private async mustContract(u: AuthUser, id: string, em?: import('./client-contracts.repository').Tx, lock = false): Promise<ContractRow> {
    const c = await this.repo.get(id, em, lock);
    if (!c || !this.inScope(u, c.project_id)) throw new NotFoundException(err(404, 'NOT_FOUND', 'العقد غير موجود'));
    return c;
  }
  private cdto(c: ContractRow) {
    return { id: c.id, code: c.code, legacyRef: c.legacy_ref, customerId: c.customer_id, projectId: c.project_id, title: c.title, startDate: dateOnly(c.start_date), endDate: dateOnly(c.end_date),
      originalValue: c.original_value, currentValue: c.current_value, retentionPct: c.retention_pct, advancePct: c.advance_pct, paymentTerms: c.payment_terms, status: c.status,
      boqRef: c.boq_ref, notes: c.notes, rev: c.rev, createdAt: c.created_at, updatedAt: c.updated_at };
  }
  private odto(o: ChangeOrderRow) {
    return { id: o.id, code: o.code, contractId: o.contract_id, title: o.title, orderDate: dateOnly(o.order_date), amount: o.amount, reason: o.reason, itemsNote: o.items_note, status: o.status,
      approvalRequestId: o.approval_request_id, approvedAt: o.approved_at, cancelReason: o.cancel_reason, rev: o.rev, createdBy: o.created_by, createdAt: o.created_at };
  }

  // ---------- العقود
  async list(u: AuthUser, f: { customerId?: string; projectId?: string; status?: string }) {
    this.assert(u, 'view');
    return (await this.repo.list(f)).filter((c) => this.inScope(u, c.project_id)).map((c) => this.cdto(c));
  }
  async options(u: AuthUser) {
    this.assert(u, 'view');
    const projects = (await this.repo.names('projects')).filter((p) => this.inScope(u, p.id));
    return { customers: await this.repo.names('clients.customers'), projects, can: { add: u.permissions.manageUsers || hasPagePermission(u.permissions, PAGE, 'add'), edit: u.permissions.manageUsers || hasPagePermission(u.permissions, PAGE, 'edit') } };
  }
  async get(u: AuthUser, id: string) {
    this.assert(u, 'view');
    const c = await this.mustContract(u, id);
    return { ...this.cdto(c), changeOrders: (await this.repo.listOrders(id)).map((o) => this.odto(o)), boqs: (await this.repo.linkedBoqs(id)).map((b) => ({ id: b.id, code: b.code, title: b.title, total: b.total, status: b.status, link: b.contract_link })) };
  }

  async create(u: AuthUser, dto: CreateContractDto, req: Request) {
    this.assert(u, 'add');
    if (!(await this.repo.exists('clients.customers', dto.customerId))) throw new BadRequestException(err(400, 'UNKNOWN_CUSTOMER', 'العميل غير موجود'));
    await this.partyStatus.assertActive('customer', dto.customerId);
    if (dto.projectId) {
      if (!(await this.repo.exists('projects', dto.projectId))) throw new BadRequestException(err(400, 'UNKNOWN_PROJECT', 'المشروع غير موجود'));
      if (!this.inScope(u, dto.projectId)) throw new ForbiddenException(err(403, 'FORBIDDEN', 'المشروع خارج نطاقك'));
    } else if (u.projectScope && u.role !== 'admin') throw new ForbiddenException(err(403, 'FORBIDDEN', 'لازم تحدد مشروع من نطاقك'));
    if (dto.startDate && dto.endDate && dto.endDate < dto.startDate) throw new BadRequestException(err(400, 'BAD_DATES', 'تاريخ النهاية قبل البداية'));
    const value = Money.of(dto.originalValue).round().toFixed();
    const id = await this.tx.run(async (em) => {
      const id = await this.repo.newId(em);
      const y = year();
      const n = await this.numbering.issue(em, `client-contract:${y}`, 'client-contract', id, u.id);
      await this.repo.insert(em, { code: codeOf('CT', y, n), legacyRef: dto.legacyRef ?? null, customerId: dto.customerId, projectId: dto.projectId ?? null, title: dto.title.trim(),
        startDate: dto.startDate ?? null, endDate: dto.endDate ?? null, value, retentionPct: dto.retentionPct ?? '0', advancePct: dto.advancePct ?? '0',
        paymentTerms: dto.paymentTerms ?? null, boqRef: dto.boqRef ?? null, notes: dto.notes ?? null, by: u.id }, id);
      return id;
    });
    await this.audit.record({ action: 'client-contract.create', userId: u.id, username: u.username, entity: 'client_contracts', entityId: id, details: { customerId: dto.customerId, value }, req });
    return this.cdto((await this.repo.get(id))!);
  }

  async update(u: AuthUser, id: string, dto: UpdateContractDto, req: Request) {
    this.assert(u, 'edit');
    const before = await this.mustContract(u, id);
    if (before.status === 'ملغي') throw new ConflictException(err(409, 'CANCELLED', 'العقد ملغي'));
    if (dto.projectId !== undefined) {
      if (!(await this.repo.exists('projects', dto.projectId))) throw new BadRequestException(err(400, 'UNKNOWN_PROJECT', 'المشروع غير موجود'));
      if (!this.inScope(u, dto.projectId)) throw new ForbiddenException(err(403, 'FORBIDDEN', 'المشروع خارج نطاقك'));
    }
    const startDate = dto.startDate ?? dateOnly(before.start_date); const endDate = dto.endDate ?? dateOnly(before.end_date);
    if (startDate && endDate && endDate < startDate) throw new BadRequestException(err(400, 'BAD_DATES', 'تاريخ النهاية قبل البداية'));
    await this.tx.run(async (em) => {
      const c = await this.mustContract(u, id, em, true);
      if (dto.rev !== c.rev) throw new ConflictException(err(409, 'CONFLICT', 'العقد اتعدّل من حد تاني — حدّث الصفحة'));
      const set: Record<string, unknown> = {};
      const map: Record<string, string> = { title: 'title', projectId: 'project_id', startDate: 'start_date', endDate: 'end_date', retentionPct: 'retention_pct', advancePct: 'advance_pct', paymentTerms: 'payment_terms', boqRef: 'boq_ref', notes: 'notes' };
      for (const [k, col] of Object.entries(map)) if ((dto as unknown as Record<string, unknown>)[k] !== undefined) set[col] = (dto as unknown as Record<string, unknown>)[k];
      if (dto.originalValue !== undefined) {
        const ov = Money.of(dto.originalValue).round().toFixed();
        const cur = currentValue(ov, await this.repo.approvedAmounts(em, id));
        if (isNegative(cur)) throw new UnprocessableEntityException(err(422, 'NEGATIVE_CONTRACT', 'القيمة الأصلية مع الأوامر المعتمدة هتبقى سالبة'));
        set.original_value = ov; set.current_value = cur;
      }
      if (Object.keys(set).length) await this.repo.updateContract(em, id, set);
    });
    await this.audit.record({ action: 'client-contract.update', userId: u.id, username: u.username, entity: 'client_contracts', entityId: id, details: { before: this.cdto(before), changes: { ...dto } }, req });
    return this.cdto((await this.repo.get(id))!);
  }

  async setStatus(u: AuthUser, id: string, dto: ContractStatusDto, req: Request) {
    this.assert(u, 'edit');
    const before = await this.mustContract(u, id);
    if (dto.status === 'ملغي' && !dto.reason?.trim()) throw new BadRequestException(err(400, 'REASON_REQUIRED', 'سبب الإلغاء إلزامي'));
    if (!canMoveContract(before.status, dto.status)) throw new ConflictException(err(409, 'BAD_TRANSITION', `مينفعش من «${before.status}» إلى «${dto.status}»`));
    if (dto.status === 'ملغي' && (await this.repo.openOrApprovedCount(id)) > 0) throw new ConflictException(err(409, 'HAS_CHANGE_ORDERS', 'العقد عليه أوامر تغيير معتمدة أو قيد الاعتماد — مينفعش يتلغى'));
    await this.tx.run(async (em) => {
      const c = await this.mustContract(u, id, em, true);
      if (dto.rev !== c.rev) throw new ConflictException(err(409, 'CONFLICT', 'العقد اتعدّل من حد تاني — حدّث الصفحة'));
      await this.repo.updateContract(em, id, { status: dto.status });
    });
    await this.audit.record({ action: 'client-contract.status', userId: u.id, username: u.username, entity: 'client_contracts', entityId: id, details: { from: before.status, to: dto.status, reason: dto.reason }, req });
    return this.cdto((await this.repo.get(id))!);
  }

  // ---------- أوامر التغيير
  private async mustOrder(u: AuthUser, id: string, em?: import('./client-contracts.repository').Tx, lock = false) {
    const o = await this.repo.getOrder(id, em, lock);
    if (!o) throw new NotFoundException(err(404, 'NOT_FOUND', 'أمر التغيير غير موجود'));
    await this.mustContract(u, o.contract_id, em);
    return o;
  }
  async getOrder(u: AuthUser, id: string) { this.assert(u, 'view'); return this.odto(await this.mustOrder(u, id)); }

  async createOrder(u: AuthUser, contractId: string, dto: CreateChangeOrderDto, req: Request) {
    this.assert(u, 'add');
    const c = await this.mustContract(u, contractId);
    if (!['ساري', 'موقوف'].includes(c.status)) throw new ConflictException(err(409, 'CONTRACT_CLOSED', `العقد حالته «${c.status}» — مينفعش أمر تغيير`));
    const amount = Money.of(dto.amount).round();
    if (amount.isZero()) throw new BadRequestException(err(400, 'ZERO_AMOUNT', 'قيمة أمر التغيير مش ممكن تبقى صفر'));
    const id = await this.tx.run(async (em) => {
      await this.mustContract(u, contractId, em, true);
      const id = await this.repo.newId(em);
      const y = year();
      const n = await this.numbering.issue(em, `client-change-order:${y}`, VO_DOC_TYPE, id, u.id);
      await this.repo.insertOrder(em, id, { code: codeOf('VO', y, n), contractId, title: dto.title.trim(), orderDate: dto.orderDate, amount: amount.toFixed(), reason: dto.reason.trim(), itemsNote: dto.itemsNote ?? null, by: u.id });
      return id;
    });
    await this.audit.record({ action: 'client-contract.change-order.create', userId: u.id, username: u.username, entity: 'client_change_orders', entityId: id, details: { contractId, amount: amount.toFixed() }, req });
    return this.odto((await this.repo.getOrder(id))!);
  }

  async updateOrder(u: AuthUser, id: string, dto: UpdateChangeOrderDto, req: Request) {
    this.assert(u, 'edit');
    const o = await this.mustOrder(u, id);
    if (o.created_by !== u.id) throw new ForbiddenException(err(403, 'FORBIDDEN', 'التعديل لمنشئ الأمر'));
    if (o.status !== 'مسودة') throw new ConflictException(err(409, 'IMMUTABLE', 'أمر التغيير مابيتعدّلش بعد الإرسال — ألغه أو اعمل أمر عكسي'));
    await this.tx.run(async (em) => {
      const cur = await this.mustOrder(u, id, em, true);
      if (dto.rev !== cur.rev) throw new ConflictException(err(409, 'CONFLICT', 'الأمر اتعدّل من حد تاني — حدّث الصفحة'));
      if (cur.status !== 'مسودة') throw new ConflictException(err(409, 'IMMUTABLE', 'أمر التغيير مابيتعدّلش بعد الإرسال'));
      const set: Record<string, unknown> = {};
      if (dto.title !== undefined) set.title = dto.title.trim();
      if (dto.orderDate !== undefined) set.order_date = dto.orderDate;
      if (dto.reason !== undefined) set.reason = dto.reason.trim();
      if (dto.itemsNote !== undefined) set.items_note = dto.itemsNote;
      if (dto.amount !== undefined) {
        const a = Money.of(dto.amount).round();
        if (a.isZero()) throw new BadRequestException(err(400, 'ZERO_AMOUNT', 'قيمة أمر التغيير مش ممكن تبقى صفر'));
        set.amount = a.toFixed();
      }
      if (Object.keys(set).length) await this.repo.updateOrder(em, id, set);
    });
    await this.audit.record({ action: 'client-contract.change-order.update', userId: u.id, username: u.username, entity: 'client_change_orders', entityId: id, details: { before: this.odto(o), changes: { ...dto } }, req });
    return this.odto((await this.repo.getOrder(id))!);
  }

  async submitOrder(u: AuthUser, id: string, req: Request) {
    this.assert(u, 'edit');
    const o = await this.mustOrder(u, id);
    if (o.created_by !== u.id) throw new ForbiddenException(err(403, 'FORBIDDEN', 'الإرسال لمنشئ الأمر'));
    if (o.status !== 'مسودة') throw new ConflictException(err(409, 'NOT_DRAFT', `الأمر حالته «${o.status}»`));
    const c = (await this.repo.get(o.contract_id))!;
    if (!['ساري', 'موقوف'].includes(c.status)) throw new ConflictException(err(409, 'CONTRACT_CLOSED', `العقد حالته «${c.status}»`));
    const projected = currentValue(c.original_value, [...(await this.tx.run((em) => this.repo.approvedAmounts(em, c.id))), o.amount]);
    if (isNegative(projected)) throw new UnprocessableEntityException(err(422, 'NEGATIVE_CONTRACT', 'أمر التغيير ده هيخلّي قيمة العقد سالبة'));
    const r = await this.approvals.submit({ documentType: VO_DOC_TYPE, documentId: id, amount: Money.of(o.amount).abs().toFixed() }, u, req);
    await this.tx.run((em) => this.repo.updateOrder(em, id, { status: 'قيد الاعتماد', approval_request_id: r.id }));
    await this.audit.record({ action: 'client-contract.change-order.submit', userId: u.id, username: u.username, entity: 'client_change_orders', entityId: id, details: { requestId: r.id }, req });
    return this.odto((await this.repo.getOrder(id))!);
  }

  /** الإلغاء بسبب لحد قبل الاعتماد؛ المعتمد = أمر عكسي (مفيش تعديل ولا مسح بعد الاعتماد) */
  async cancelOrder(u: AuthUser, id: string, dto: CancelDto, req: Request) {
    this.assert(u, 'edit');
    if (!dto.reason?.trim()) throw new BadRequestException(err(400, 'REASON_REQUIRED', 'سبب الإلغاء إلزامي'));
    const o = await this.mustOrder(u, id);
    if (o.created_by !== u.id && !u.permissions.manageUsers) throw new ForbiddenException(err(403, 'FORBIDDEN', 'الإلغاء للمنشئ أو المدير'));
    if (o.status === 'معتمد') throw new ConflictException(err(409, 'APPROVED', 'الأمر معتمد — التصحيح بأمر تغيير عكسي'));
    if (!['مسودة', 'قيد الاعتماد', 'مرفوض'].includes(o.status)) throw new ConflictException(err(409, 'NOT_CANCELLABLE', `الأمر حالته «${o.status}»`));
    if (o.status === 'قيد الاعتماد' && o.approval_request_id) await this.approvals.close(o.approval_request_id, 'cancel', dto.reason, u, req);
    await this.tx.run(async (em) => {
      const cur = await this.repo.getOrder(id, em, true);
      if (cur!.status !== 'ملغي') {
        await this.repo.updateOrder(em, id, { status: 'ملغي', cancel_reason: dto.reason!.trim() });
        await this.numbering.cancel(em, VO_DOC_TYPE, id, u.id, dto.reason!);
      } else await this.repo.updateOrder(em, id, { cancel_reason: dto.reason!.trim() });
    });
    await this.audit.record({ action: 'client-contract.change-order.cancel', userId: u.id, username: u.username, entity: 'client_change_orders', entityId: id, details: { from: o.status, reason: dto.reason }, req });
    return this.odto((await this.repo.getOrder(id))!);
  }
}
