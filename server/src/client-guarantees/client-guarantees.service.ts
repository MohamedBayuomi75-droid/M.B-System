import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type { Request } from 'express';
import { AuditService } from '../audit/audit.service';
import type { AuthUser } from '../auth/auth.types';
import { hasPagePermission } from '../authz/effective-permissions';
import { Money } from '../common/money';
import { dateOnly } from '../common/date-only';
import { TransactionRunner } from '../common/transaction';
import { NumberingService } from '../numbering/numbering.service';
import { codeOf, daysUntil, effStatus, isDate, isLive, PENDING, SEIZE_ACCOUNTS, TENDER_TYPE, todayISO, totals, year } from './client-guarantees-rules';
import { EventRow } from './guarantee-events.repository';
import { GuaranteeEventsService, KIND_LABEL } from './guarantee-events.service';
import { CancelGuaranteeDto, CloseDto, CreateGuaranteeDto, RenewDto, StatusDto, UpdateGuaranteeDto } from './client-guarantees.dto';
import { ClientGuaranteesRepository, GuaranteeRow, Tx } from './client-guarantees.repository';
import { PartyActiveService } from '../party-status/party-active.service';

export const PAGE = 'clients.guarantees';
export const DOC_TYPE = 'client-guarantee';
const err = (s: number, code: string, message: string) => ({ statusCode: s, code, message });
const d10 = dateOnly;

/**
 * خطابات ضمان العملاء (13م.6هـ). الساري/قيد التجديد بس هو اللي بيتعدّل أو يتجدد؛ التحرير والمصادرة والإلغاء حالات نهائية.
 * الغطاء النقدي والعمولة (الدفعة 5): الإصدار والتمديد والاسترداد والمصادرة اللي ليهم فلوس بيتسجّلوا حركة بانتظار اعتماد حد تاني، والاعتماد بيرحّل القيد (guarantee-events).
 * مفيش حذف: الإلغاء بسبب والرقم بيفضل (NO_GAPS). «منتهي» بتتحسب من تاريخ الانتهاء. كل تغيير في سجل التدقيق.
 */
@Injectable()
export class ClientGuaranteesService {
  constructor(private readonly repo: ClientGuaranteesRepository, private readonly tx: TransactionRunner, private readonly numbering: NumberingService, private readonly audit: AuditService, private readonly partyActive: PartyActiveService,
    private readonly events: GuaranteeEventsService) {}

  private assert(u: AuthUser, action: 'view' | 'add' | 'edit') {
    if (!u.permissions.manageUsers && !hasPagePermission(u.permissions, PAGE, action)) throw new ForbiddenException(err(403, 'FORBIDDEN', 'مالكش صلاحية على خطابات الضمان'));
  }
  private inScope(u: AuthUser, projectId: string | null) { return u.role === 'admin' || !u.projectScope || (!!projectId && u.projectScope.includes(projectId)); }
  private dto(g: GuaranteeRow, u?: AuthUser, pending?: EventRow) {
    const today = todayISO();
    return { id: g.id, code: g.code, customerId: g.customer_id, contractId: g.contract_id, projectId: g.project_id, type: g.type, letterNo: g.letter_no, issuer: g.issuer, amount: g.amount, pct: g.pct,
      issueDate: d10(g.issue_date), expiryDate: d10(g.expiry_date), status: g.status, effectiveStatus: effStatus(g.status, d10(g.expiry_date), today), daysLeft: isLive(g.status) ? daysUntil(d10(g.expiry_date), today) : null,
      closedDate: d10(g.closed_date), closedNote: g.closed_note, cancelReason: g.cancel_reason, notes: g.notes, rev: g.rev, createdBy: g.created_by, createdAt: g.created_at,
      tender: g.type === TENDER_TYPE, tenderName: g.tender_name, coverAmount: g.cover_amount, coverPct: g.cover_pct, commission: g.commission, coverHeld: g.cover_held, fund: g.fund, treasuryId: g.treasury_id, treasuryName: g.treasury_name ?? null,
      pendingEvent: u && pending ? this.events.view(u, pending) : null };
  }
  private async must(u: AuthUser, id: string, em?: Tx, lock = false): Promise<GuaranteeRow> {
    const g = await this.repo.get(id, em, lock);
    if (!g || !this.inScope(u, g.project_id)) throw new NotFoundException(err(404, 'NOT_FOUND', 'الضمان غير موجود'));
    return g;
  }
  private soon(g: GuaranteeRow, soonDays: number) { const d = daysUntil(d10(g.expiry_date)); return d != null && d >= 0 && d <= soonDays; }
  private mustLive(g: GuaranteeRow) {
    if (!isLive(g.status)) throw new ConflictException(err(409, 'NOT_LIVE', `الضمان حالته «${g.status}» — حالة نهائية`));
  }
  private stale(dto: { rev: number }, g: GuaranteeRow) {
    if (dto.rev !== g.rev) throw new ConflictException(err(409, 'CONFLICT', 'الضمان اتعدّل من حد تاني — حدّث الصفحة'));
  }

  async list(u: AuthUser, f: { customerId?: string; contractId?: string; type?: string; status?: string }) {
    this.assert(u, 'view');
    const [all, soonDays] = await Promise.all([this.repo.list(f), this.repo.soonDays()]);
    let rows = all.filter((g) => this.inScope(u, g.project_id));
    const t = totals(rows.map((g) => ({ amount: g.amount, status: g.status, expiry_date: d10(g.expiry_date) })), todayISO(), soonDays);
    const held = Money.sum(rows.map((g) => g.cover_held));
    if (f.status) rows = rows.filter((g) => (f.status === 'قرب الانتهاء' ? isLive(g.status) && this.soon(g, soonDays) : effStatus(g.status, d10(g.expiry_date)) === f.status));
    const waiting = new Map((await this.events.pending()).filter((e) => e.guarantee_id).map((e) => [e.guarantee_id!, e]));
    const pending = waiting.size, retained = f.contractId ? Money.of(await this.repo.retained(f.contractId)).round().toFixed() : null;
    return { items: rows.map((g) => this.dto(g, u, waiting.get(g.id))), totals: { ...t, soonDays, coverHeld: held.toFixed(), pending }, retained };
  }
  async options(u: AuthUser) {
    this.assert(u, 'view');
    const projects = (await this.repo.names('projects')).filter((p) => this.inScope(u, p.id));
    const contracts = (await this.repo.contracts()).filter((c) => this.inScope(u, c.project_id)).map((c) => ({ id: c.id, code: c.code, title: c.title, customerId: c.customer_id, projectId: c.project_id }));
    return { seizeAccounts: SEIZE_ACCOUNTS, openingDate: await this.events.openingDate(), customers: await this.repo.names('clients.customers'), projects, contracts,
      can: { add: u.permissions.manageUsers || hasPagePermission(u.permissions, PAGE, 'add'), edit: u.permissions.manageUsers || hasPagePermission(u.permissions, PAGE, 'edit') } };
  }
  async get(u: AuthUser, id: string) {
    this.assert(u, 'view');
    const g = await this.must(u, id);
    const events = await this.events.ofOwner(id);
    return { ...this.dto(g, u, events.find((e) => e.status === PENDING)), events: events.map((e) => this.events.view(u, e)), renewals: (await this.repo.renewals(id)).map((r) => ({ id: r.id, fromDate: d10(r.from_date), toDate: d10(r.to_date), letterNo: r.letter_no, note: r.note, createdAt: r.created_at })) };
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
    if (!isDate(dto.issueDate) || (dto.expiryDate && !isDate(dto.expiryDate))) throw new BadRequestException(err(400, 'BAD_DATES', 'التاريخ غير صالح'));
    const money = this.cover(dto, amount);
    if (money.fund === 'treasury' && projectId) await this.partyActive.assertActive('project', projectId);
    const id = await this.tx.run(async (em) => {
      const id = await this.repo.newId(em);
      const y = year();
      const n = await this.numbering.issue(em, `client-guarantee:${y}`, DOC_TYPE, id, u.id);
      await this.repo.insert(em, id, { code: codeOf(y, n), customer_id: dto.customerId, contract_id: dto.contractId ?? null, project_id: projectId, type: dto.type, letter_no: dto.letterNo ?? null, issuer: dto.issuer ?? null,
        amount: amount.toFixed(), pct: dto.pct ?? null, issue_date: dto.issueDate, expiry_date: dto.expiryDate ?? null, notes: dto.notes ?? null, created_by: u.id,
        ...money, treasury_id: dto.treasuryId || null, tender_name: dto.tenderName?.trim() || null, status: money.fund === 'treasury' ? PENDING : 'ساري', cover_held: money.fund === 'opening' ? money.cover_amount : '0' });
      if (money.fund === 'treasury') await this.events.add(em, u, this.issueEvent((await this.repo.get(id, em))!));
      return id;
    });
    await this.audit.record({ action: 'client-guarantee.create', userId: u.id, username: u.username, entity: 'client_guarantees', entityId: id, details: { customerId: dto.customerId, amount: amount.toFixed(), type: dto.type }, req });
    return this.get(u, id);
  }
  /** الغطاء بالمبلغ أو بالنسبة، والعمولة، ومصدرهم. من غير فلوس = خطاب تتبّعي ساري على طول زي الأول */
  private cover(d: { coverAmount?: string; coverPct?: string; commission?: string; fund?: string }, amount: Money) {
    const cover = d.coverAmount !== undefined && d.coverAmount !== '' ? Money.of(d.coverAmount).round() : d.coverPct ? amount.percent(d.coverPct).round() : Money.zero(), commission = Money.of(d.commission || '0').round();
    if (cover.cmp(amount) > 0) throw new BadRequestException(err(400, 'COVER_TOO_BIG', 'الغطاء النقدي أكبر من مبلغ الخطاب'));
    const fund = cover.plus(commission).isZero() ? 'none' : d.fund === 'opening' ? 'opening' : 'treasury';
    if (fund === 'opening' && !commission.isZero()) throw new BadRequestException(err(400, 'OPENING_COMMISSION', 'الخطاب ضمن الأرصدة الافتتاحية — عمولته اتسجّلت قبلها'));
    return { cover_amount: cover.toFixed(), cover_pct: d.coverPct || null, commission: commission.toFixed(), fund };
  }
  private issueEvent(g: GuaranteeRow) {
    return { guaranteeId: g.id, kind: 'issue' as const, date: d10(g.issue_date)!, cover: Money.of(g.cover_amount), commission: Money.of(g.commission), treasuryId: g.treasury_id, tender: g.type === TENDER_TYPE, projectId: g.project_id, letterNo: g.letter_no };
  }
  private prev(g: GuaranteeRow) { return { status: g.status, expiry_date: d10(g.expiry_date), letter_no: g.letter_no, cover_held: g.cover_held }; }

  async update(u: AuthUser, id: string, dto: UpdateGuaranteeDto, req: Request) {
    this.assert(u, 'edit');
    const before = await this.must(u, id);
    if (before.status !== PENDING) this.mustLive(before);
    await this.tx.run(async (em) => {
      const g = await this.must(u, id, em, true), draft = g.status === PENDING;
      this.stale(dto, g); if (!draft) this.mustLive(g);
      const events = draft ? await this.events.ofOwner(id, em) : await this.events.assertNone(id, em);
      this.locked(dto, g, events);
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
      const amount = Money.of(String(set.amount ?? g.amount)), changed = [dto.coverAmount, dto.coverPct, dto.commission, dto.fund].some((v) => v !== undefined);
      if (dto.tenderName !== undefined) set.tender_name = dto.tenderName.trim() || null;
      if (dto.treasuryId !== undefined && draft) set.treasury_id = dto.treasuryId || null;
      if (changed || (draft && dto.amount !== undefined)) {
        const m = this.cover({ coverAmount: dto.coverAmount ?? (dto.coverPct ? undefined : g.cover_amount), coverPct: dto.coverPct, commission: dto.commission ?? g.commission, fund: dto.fund ?? g.fund }, amount);
        if (draft && m.fund !== 'treasury') throw new BadRequestException(err(400, 'NO_COVER', 'الخطاب بانتظار اعتماد حركته المالية — لو مالوش غطاء ولا عمولة الغِه وسجّله من جديد'));
        if (!draft && m.fund === 'treasury') throw new ConflictException(err(409, 'POSTED', 'الغطاء والعمولة بيتسجّلوا وقت الإصدار. للغطاء القديم اختار «ضمن الأرصدة الافتتاحية»'));
        Object.assign(set, m, m.fund === 'opening' ? { cover_held: m.cover_amount } : {});
      } else if (Money.of(g.cover_amount).cmp(amount) > 0) throw new BadRequestException(err(400, 'COVER_TOO_BIG', 'الغطاء النقدي أكبر من مبلغ الخطاب'));
      if (Object.keys(set).length) await this.repo.update(em, id, set);
      const waitingIssue = draft ? events.find((e) => e.status === PENDING) : undefined;
      if (waitingIssue) await this.events.revise(em, u, waitingIssue.id, this.issueEvent((await this.repo.get(id, em))!));
    });
    await this.audit.record({ action: 'client-guarantee.update', userId: u.id, username: u.username, entity: 'client_guarantees', entityId: id, details: { before: this.dto(before), changes: { ...dto } }, req });
    return this.get(u, id);
  }
  /** الإصدار المعتمد له قيد: النوع والمبلغ والتاريخ والغطاء مابيتعدّلوش */
  private locked(dto: UpdateGuaranteeDto, g: GuaranteeRow, events: EventRow[]) {
    if (!events.some((e) => e.status === 'معتمد')) return;
    const now: Record<string, string | null> = { type: g.type, amount: g.amount, issueDate: d10(g.issue_date), coverAmount: g.cover_amount, commission: g.commission, coverPct: g.cover_pct, fund: g.fund, treasuryId: g.treasury_id };
    const same = (a: string, b: string) => (/^[\d.]+$/.test(a) && /^[\d.]+$/.test(b) ? Money.of(a).eq(b) : a === b);
    for (const [k, v] of Object.entries(now)) { const n = (dto as unknown as Record<string, string | undefined>)[k]; if (n !== undefined && !same(n || '', v ?? '')) throw new ConflictException(err(409, 'POSTED', 'الخطاب له حركة مالية معتمدة — النوع والمبلغ وتاريخ الإصدار والغطاء مابيتعدّلوش')); }
  }

  async setStatus(u: AuthUser, id: string, dto: StatusDto, req: Request) {
    this.assert(u, 'edit');
    await this.must(u, id);
    const from = await this.tx.run(async (em) => {
      const g = await this.must(u, id, em, true);
      this.stale(dto, g); this.mustLive(g); await this.events.assertNone(id, em);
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
      this.stale(dto, g); this.mustLive(g); await this.events.assertNone(id, em);
      const cur = d10(g.expiry_date), fee = Money.of(dto.commission || '0').round();
      if (!isDate(dto.newExpiry)) throw new BadRequestException(err(400, 'BAD_DATES', 'التاريخ غير صالح'));
      if (dto.newExpiry < d10(g.issue_date)!) throw new BadRequestException(err(400, 'BAD_DATES', 'تاريخ الانتهاء الجديد قبل الإصدار'));
      if (cur && dto.newExpiry <= cur) throw new BadRequestException(err(400, 'NOT_LATER', 'تاريخ الانتهاء الجديد لازم يكون بعد الحالي'));
      if (!fee.isZero()) {
        const date = dto.date ?? todayISO();
        if (date < d10(g.issue_date)!) throw new BadRequestException(err(400, 'BAD_DATES', 'تاريخ التمديد قبل الإصدار'));
        await this.events.add(em, u, { guaranteeId: id, kind: 'renew', date, commission: fee, treasuryId: dto.treasuryId, tender: g.type === TENDER_TYPE, projectId: g.project_id, newExpiry: dto.newExpiry, letterNo: dto.letterNo || null, note: dto.note, prev: this.prev(g) });
        await this.repo.update(em, id, {});
        return;
      }
      await this.repo.addRenewal(em, { guaranteeId: id, from: cur, to: dto.newExpiry, letterNo: dto.letterNo ?? null, note: dto.note ?? null, by: u.id });
      await this.repo.update(em, id, { expiry_date: dto.newExpiry, status: 'ساري', ...(dto.letterNo ? { letter_no: dto.letterNo } : {}) });
    });
    await this.audit.record({ action: 'client-guarantee.renew', userId: u.id, username: u.username, entity: 'client_guarantees', entityId: id, details: { to: dto.newExpiry, commission: dto.commission ?? '0' }, req });
    return this.get(u, id);
  }

  async close(u: AuthUser, id: string, dto: CloseDto, to: 'محرَّر' | 'مصادَر', req: Request) {
    this.assert(u, 'edit');
    if (to === 'مصادَر' && !dto.note?.trim()) throw new BadRequestException(err(400, 'REASON_REQUIRED', 'سبب المصادرة إلزامي'));
    await this.must(u, id);
    await this.tx.run(async (em) => {
      const g = await this.must(u, id, em, true);
      this.stale(dto, g); this.mustLive(g); await this.events.assertNone(id, em);
      const date = dto.date ?? todayISO(), seize = to === 'مصادَر', held = Money.of(g.cover_held), extra = seize ? Money.of(dto.extra || '0').round() : Money.zero();
      if (!isDate(date) || (!held.plus(extra).isZero() && date < d10(g.issue_date)!)) throw new BadRequestException(err(400, 'BAD_DATES', 'التاريخ غير صالح أو قبل إصدار الخطاب'));
      if (held.plus(extra).cmp(g.amount) > 0) throw new BadRequestException(err(400, 'BAD_AMOUNT', 'المصادَر أكبر من مبلغ الخطاب'));
      if (!held.plus(extra).isZero()) {
        const accountKey = seize ? dto.accountKey || 'expense.penalties' : null;
        if (accountKey === 'cost.guarantee_fees' && !g.project_id) throw new BadRequestException(err(400, 'PROJECT_REQUIRED', 'حساب 5161 لخطابات المشروعات بس — اختار 6512 غرامات وجزاءات'));
        await this.events.add(em, u, { guaranteeId: id, kind: seize ? 'seize' : 'release', date, cover: held, extra, treasuryId: dto.treasuryId, tender: g.type === TENDER_TYPE, accountKey, projectId: g.project_id, note: dto.note, prev: this.prev(g) });
        await this.repo.update(em, id, {});
        return;
      }
      await this.repo.update(em, id, { status: to, closed_date: dto.date ?? todayISO(), closed_note: dto.note?.trim() ?? null });
    });
    await this.audit.record({ action: to === 'محرَّر' ? 'client-guarantee.release' : 'client-guarantee.seize', userId: u.id, username: u.username, entity: 'client_guarantees', entityId: id, details: { note: dto.note, extra: dto.extra }, req });
    return this.get(u, id);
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
      const reason = dto.reason!.trim();
      if (g.status === PENDING) { for (const e of (await this.events.ofOwner(id, em)).filter((x) => x.status === PENDING)) await this.events.drop(em, u, e.id, reason); }
      else {
        this.mustLive(g);
        const live = (await this.events.assertNone(id, em)).filter((e) => e.status === 'معتمد'), later = live.find((e) => e.kind !== 'issue'), issue = live.find((e) => e.kind === 'issue');
        if (later) throw new ConflictException(err(409, 'HAS_EVENTS', `على الخطاب حركة «${KIND_LABEL[later.kind]}» معتمدة (${later.code}) — الغِها الأول`));
        if (g.fund === 'opening' && !Money.of(g.cover_held).isZero()) throw new ConflictException(err(409, 'OPENING_COVER', 'غطا الخطاب داخل في الأرصدة الافتتاحية — استخدم «تحرير» عشان يرجع للبنك'));
        if (issue && !u.docActions?.cancel) throw new ForbiddenException(err(403, 'FORBIDDEN', 'إلغاء خطاب له قيد محتاج صلاحية «إلغاء»'));
        if (issue) await this.events.undoIssue(em, u, issue.id, reason);
      }
      await this.repo.update(em, id, { cover_held: '0', status: 'ملغي', cancel_reason: dto.reason!.trim() });
      await this.numbering.cancel(em, DOC_TYPE, id, u.id, dto.reason!);
    });
    await this.audit.record({ action: 'client-guarantee.cancel', userId: u.id, username: u.username, entity: 'client_guarantees', entityId: id, details: { reason: dto.reason }, req });
    return this.dto((await this.repo.get(id))!);
  }
}
