import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type { Request } from 'express';
import { AuditService } from '../audit/audit.service';
import type { AuthUser } from '../auth/auth.types';
import { hasPagePermission } from '../authz/effective-permissions';
import { Money } from '../common/money';
import { dateOnly } from '../common/date-only';
import { TransactionRunner } from '../common/transaction';
import { NumberingService } from '../numbering/numbering.service';
import { codeOf, daysUntil, effStatus, isLive, todayISO, totals, year } from './client-guarantees-rules';
import { CancelGuaranteeDto, CloseDto, CreateGuaranteeDto, RenewDto, StatusDto, UpdateGuaranteeDto } from './client-guarantees.dto';
import { ClientGuaranteesRepository, GuaranteeRow, Tx } from './client-guarantees.repository';
import { PartyActiveService } from '../party-status/party-active.service';

export const PAGE = 'clients.guarantees';
export const DOC_TYPE = 'client-guarantee';
const err = (s: number, code: string, message: string) => ({ statusCode: s, code, message });
const d10 = dateOnly;

/**
 * خطابات ضمان العملاء (13م.6هـ). الساري/قيد التجديد بس هو اللي بيتعدّل أو يتجدد؛ التحرير والمصادرة والإلغاء حالات نهائية.
 * مفيش حذف: الإلغاء بسبب والرقم بيفضل (NO_GAPS). «منتهي» بتتحسب من تاريخ الانتهاء. كل تغيير في سجل التدقيق.
 */
@Injectable()
export class ClientGuaranteesService {
  constructor(private readonly repo: ClientGuaranteesRepository, private readonly tx: TransactionRunner, private readonly numbering: NumberingService, private readonly audit: AuditService, private readonly partyActive: PartyActiveService) {}

  private assert(u: AuthUser, action: 'view' | 'add' | 'edit') {
    if (!u.permissions.manageUsers && !hasPagePermission(u.permissions, PAGE, action)) throw new ForbiddenException(err(403, 'FORBIDDEN', 'مالكش صلاحية على خطابات الضمان'));
  }
  private inScope(u: AuthUser, projectId: string | null) { return u.role === 'admin' || !u.projectScope || (!!projectId && u.projectScope.includes(projectId)); }
  private dto(g: GuaranteeRow) {
    const today = todayISO();
    return { id: g.id, code: g.code, customerId: g.customer_id, contractId: g.contract_id, projectId: g.project_id, type: g.type, letterNo: g.letter_no, issuer: g.issuer, amount: g.amount, pct: g.pct,
      issueDate: d10(g.issue_date), expiryDate: d10(g.expiry_date), status: g.status, effectiveStatus: effStatus(g.status, d10(g.expiry_date), today), daysLeft: isLive(g.status) ? daysUntil(d10(g.expiry_date), today) : null,
      closedDate: d10(g.closed_date), closedNote: g.closed_note, cancelReason: g.cancel_reason, notes: g.notes, rev: g.rev, createdBy: g.created_by, createdAt: g.created_at };
  }
  private async must(u: AuthUser, id: string, em?: Tx, lock = false): Promise<GuaranteeRow> {
    const g = await this.repo.get(id, em, lock);
    if (!g || !this.inScope(u, g.project_id)) throw new NotFoundException(err(404, 'NOT_FOUND', 'الضمان غير موجود'));
    return g;
  }
  private mustLive(g: GuaranteeRow) {
    if (!isLive(g.status)) throw new ConflictException(err(409, 'NOT_LIVE', `الضمان حالته «${g.status}» — حالة نهائية`));
  }
  private stale(dto: { rev: number }, g: GuaranteeRow) {
    if (dto.rev !== g.rev) throw new ConflictException(err(409, 'CONFLICT', 'الضمان اتعدّل من حد تاني — حدّث الصفحة'));
  }

  async list(u: AuthUser, f: { customerId?: string; contractId?: string; type?: string; status?: string }) {
    this.assert(u, 'view');
    let rows = (await this.repo.list(f)).filter((g) => this.inScope(u, g.project_id));
    const t = totals(rows.map((g) => ({ amount: g.amount, status: g.status, expiry_date: d10(g.expiry_date) })));
    if (f.status) rows = rows.filter((g) => effStatus(g.status, d10(g.expiry_date)) === f.status);
    const retained = f.contractId ? Money.of(await this.repo.retained(f.contractId)).round().toFixed() : null;
    return { items: rows.map((g) => this.dto(g)), totals: t, retained };
  }
  async options(u: AuthUser) {
    this.assert(u, 'view');
    const projects = (await this.repo.names('projects')).filter((p) => this.inScope(u, p.id));
    const contracts = (await this.repo.contracts()).filter((c) => this.inScope(u, c.project_id)).map((c) => ({ id: c.id, code: c.code, title: c.title, customerId: c.customer_id, projectId: c.project_id }));
    return { customers: await this.repo.names('clients.customers'), projects, contracts,
      can: { add: u.permissions.manageUsers || hasPagePermission(u.permissions, PAGE, 'add'), edit: u.permissions.manageUsers || hasPagePermission(u.permissions, PAGE, 'edit') } };
  }
  async get(u: AuthUser, id: string) {
    this.assert(u, 'view');
    const g = await this.must(u, id);
    return { ...this.dto(g), renewals: (await this.repo.renewals(id)).map((r) => ({ id: r.id, fromDate: d10(r.from_date), toDate: d10(r.to_date), letterNo: r.letter_no, note: r.note, createdAt: r.created_at })) };
  }

  async create(u: AuthUser, dto: CreateGuaranteeDto, req: Request) {
    this.assert(u, 'add');
    if (!(await this.repo.exists('clients.customers', dto.customerId))) throw new BadRequestException(err(400, 'UNKNOWN_CUSTOMER', 'العميل غير موجود'));
    await this.partyActive.assertActive('customer', dto.customerId);
    const amount = Money.of(dto.amount).round();
    if (amount.isZero() || amount.isNegative()) throw new BadRequestException(err(400, 'BAD_AMOUNT', 'مبلغ الضمان لازم يكون أكبر من صفر'));
    if (dto.expiryDate && dto.expiryDate < dto.issueDate) throw new BadRequestException(err(400, 'BAD_DATES', 'تاريخ الانتهاء قبل الإصدار'));
    let projectId = dto.projectId ?? null;
    if (dto.contractId) {
      const c = await this.repo.contract(dto.contractId);
      if (!c || !this.inScope(u, c.project_id)) throw new NotFoundException(err(404, 'NOT_FOUND', 'العقد غير موجود'));
      if (c.customer_id !== dto.customerId) throw new BadRequestException(err(400, 'CUSTOMER_MISMATCH', 'العقد ده لعميل تاني'));
      projectId = c.project_id;
    } else if (projectId) {
      if (!(await this.repo.exists('projects', projectId))) throw new BadRequestException(err(400, 'UNKNOWN_PROJECT', 'المشروع غير موجود'));
      if (!this.inScope(u, projectId)) throw new ForbiddenException(err(403, 'FORBIDDEN', 'المشروع خارج نطاقك'));
    } else if (u.projectScope && u.role !== 'admin') throw new ForbiddenException(err(403, 'FORBIDDEN', 'لازم تحدد مشروع أو عقد من نطاقك'));
    const id = await this.tx.run(async (em) => {
      const id = await this.repo.newId(em);
      const y = year();
      const n = await this.numbering.issue(em, `client-guarantee:${y}`, DOC_TYPE, id, u.id);
      await this.repo.insert(em, id, { code: codeOf(y, n), customer_id: dto.customerId, contract_id: dto.contractId ?? null, project_id: projectId, type: dto.type, letter_no: dto.letterNo ?? null, issuer: dto.issuer ?? null,
        amount: amount.toFixed(), pct: dto.pct ?? null, issue_date: dto.issueDate, expiry_date: dto.expiryDate ?? null, notes: dto.notes ?? null, created_by: u.id });
      return id;
    });
    await this.audit.record({ action: 'client-guarantee.create', userId: u.id, username: u.username, entity: 'client_guarantees', entityId: id, details: { customerId: dto.customerId, amount: amount.toFixed(), type: dto.type }, req });
    return this.dto((await this.repo.get(id))!);
  }

  async update(u: AuthUser, id: string, dto: UpdateGuaranteeDto, req: Request) {
    this.assert(u, 'edit');
    const before = await this.must(u, id);
    this.mustLive(before);
    await this.tx.run(async (em) => {
      const g = await this.must(u, id, em, true);
      this.stale(dto, g); this.mustLive(g);
      const set: Record<string, unknown> = {};
      if (dto.type !== undefined) set.type = dto.type;
      if (dto.letterNo !== undefined) set.letter_no = dto.letterNo;
      if (dto.issuer !== undefined) set.issuer = dto.issuer;
      if (dto.pct !== undefined) set.pct = dto.pct;
      if (dto.notes !== undefined) set.notes = dto.notes;
      if (dto.amount !== undefined) {
        const a = Money.of(dto.amount).round();
        if (a.isZero() || a.isNegative()) throw new BadRequestException(err(400, 'BAD_AMOUNT', 'مبلغ الضمان لازم يكون أكبر من صفر'));
        set.amount = a.toFixed();
      }
      const issue = dto.issueDate ?? d10(g.issue_date)!; const expiry = dto.expiryDate ?? d10(g.expiry_date);
      if (expiry && expiry < issue) throw new BadRequestException(err(400, 'BAD_DATES', 'تاريخ الانتهاء قبل الإصدار'));
      if (dto.issueDate !== undefined) set.issue_date = dto.issueDate;
      if (dto.expiryDate !== undefined) set.expiry_date = dto.expiryDate;
      if (Object.keys(set).length) await this.repo.update(em, id, set);
    });
    await this.audit.record({ action: 'client-guarantee.update', userId: u.id, username: u.username, entity: 'client_guarantees', entityId: id, details: { before: this.dto(before), changes: { ...dto } }, req });
    return this.dto((await this.repo.get(id))!);
  }

  async setStatus(u: AuthUser, id: string, dto: StatusDto, req: Request) {
    this.assert(u, 'edit');
    await this.must(u, id);
    const from = await this.tx.run(async (em) => {
      const g = await this.must(u, id, em, true);
      this.stale(dto, g); this.mustLive(g);
      await this.repo.update(em, id, { status: dto.status });
      return g.status;
    });
    await this.audit.record({ action: 'client-guarantee.status', userId: u.id, username: u.username, entity: 'client_guarantees', entityId: id, details: { from, to: dto.status }, req });
    return this.dto((await this.repo.get(id))!);
  }

  async renew(u: AuthUser, id: string, dto: RenewDto, req: Request) {
    this.assert(u, 'edit');
    await this.must(u, id);
    await this.tx.run(async (em) => {
      const g = await this.must(u, id, em, true);
      this.stale(dto, g); this.mustLive(g);
      const cur = d10(g.expiry_date);
      if (dto.newExpiry < d10(g.issue_date)!) throw new BadRequestException(err(400, 'BAD_DATES', 'تاريخ الانتهاء الجديد قبل الإصدار'));
      if (cur && dto.newExpiry <= cur) throw new BadRequestException(err(400, 'NOT_LATER', 'تاريخ الانتهاء الجديد لازم يكون بعد الحالي'));
      await this.repo.addRenewal(em, { guaranteeId: id, from: cur, to: dto.newExpiry, letterNo: dto.letterNo ?? null, note: dto.note ?? null, by: u.id });
      await this.repo.update(em, id, { expiry_date: dto.newExpiry, status: 'ساري', ...(dto.letterNo ? { letter_no: dto.letterNo } : {}) });
    });
    await this.audit.record({ action: 'client-guarantee.renew', userId: u.id, username: u.username, entity: 'client_guarantees', entityId: id, details: { to: dto.newExpiry }, req });
    return this.get(u, id);
  }

  async close(u: AuthUser, id: string, dto: CloseDto, to: 'محرَّر' | 'مصادَر', req: Request) {
    this.assert(u, 'edit');
    if (to === 'مصادَر' && !dto.note?.trim()) throw new BadRequestException(err(400, 'REASON_REQUIRED', 'سبب المصادرة إلزامي'));
    await this.must(u, id);
    await this.tx.run(async (em) => {
      const g = await this.must(u, id, em, true);
      this.stale(dto, g); this.mustLive(g);
      await this.repo.update(em, id, { status: to, closed_date: dto.date ?? todayISO(), closed_note: dto.note?.trim() ?? null });
    });
    await this.audit.record({ action: to === 'محرَّر' ? 'client-guarantee.release' : 'client-guarantee.seize', userId: u.id, username: u.username, entity: 'client_guarantees', entityId: id, details: { note: dto.note }, req });
    return this.dto((await this.repo.get(id))!);
  }

  async cancel(u: AuthUser, id: string, dto: CancelGuaranteeDto, req: Request) {
    this.assert(u, 'edit');
    if (!dto.reason?.trim()) throw new BadRequestException(err(400, 'REASON_REQUIRED', 'سبب الإلغاء إلزامي'));
    const pre = await this.must(u, id);
    if (pre.created_by !== u.id && !u.permissions.manageUsers) throw new ForbiddenException(err(403, 'FORBIDDEN', 'الإلغاء للمنشئ أو المدير'));
    await this.tx.run(async (em) => {
      const g = await this.must(u, id, em, true);
      this.stale(dto, g);
      if (g.status === 'ملغي') throw new ConflictException(err(409, 'ALREADY_CANCELLED', 'الضمان ملغي أصلاً'));
      if (!isLive(g.status)) throw new ConflictException(err(409, 'NOT_LIVE', `الضمان حالته «${g.status}» — حالة نهائية`));
      await this.repo.update(em, id, { status: 'ملغي', cancel_reason: dto.reason!.trim() });
      await this.numbering.cancel(em, DOC_TYPE, id, u.id, dto.reason!);
    });
    await this.audit.record({ action: 'client-guarantee.cancel', userId: u.id, username: u.username, entity: 'client_guarantees', entityId: id, details: { reason: dto.reason }, req });
    return this.dto((await this.repo.get(id))!);
  }
}
