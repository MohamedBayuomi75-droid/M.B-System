import { ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type { Request } from 'express';
import { AuditService } from '../audit/audit.service';
import type { AuthUser } from '../auth/auth.types';
import { hasPagePermission } from '../authz/effective-permissions';
import { Money } from '../common/money';
import { TransactionRunner } from '../common/transaction';
import { NumberingService } from '../numbering/numbering.service';
import { PartyActiveService } from '../party-status/party-active.service';
import type { CancelGuaranteeDto, CreateReceivedDto, LiquidateDto, RenewReceivedDto, ReturnReceivedDto, UpdateReceivedDto } from './client-guarantees.dto';
import { daysUntil, effStatus, INCOME_ACCOUNTS, isDate, isLive, PENDING, RECEIVED_TYPES, todayISO, year } from './client-guarantees-rules';
import type { EventRow } from './guarantee-events.repository';
import { bad, conflict, GuaranteeEventsService } from './guarantee-events.service';
import { ReceivedGuaranteesRepository, ReceivedRow, Tx } from './received-guarantees.repository';

const DOC = 'received-guarantee';
const PARTY = { subcontractor: 'مقاول باطن', supplier: 'مورد' } as const;

/** خطابات الضمان الواردة من مقاولي الباطن والموردين: سجل متابعة من غير أثر محاسبي، إلا لو الخطاب اتسيّل لصالحنا */
@Injectable()
export class ReceivedGuaranteesService {
  constructor(private readonly repo: ReceivedGuaranteesRepository, private readonly tx: TransactionRunner, private readonly numbering: NumberingService, private readonly audit: AuditService, private readonly partyActive: PartyActiveService, private readonly events: GuaranteeEventsService) {}

  private can(u: AuthUser, a: 'add' | 'edit') { return hasPagePermission(u.permissions, 'clients.guarantees', a); }
  private inScope(u: AuthUser, projectId: string | null) { return u.role === 'admin' || !u.projectScope || (!!projectId && u.projectScope.includes(projectId)); }
  private view(u: AuthUser, r: ReceivedRow, pending?: EventRow) {
    const today = todayISO();
    return { id: r.id, code: r.code, partyType: r.party_type, partyTypeLabel: PARTY[r.party_type], partyId: r.party_id, partyName: r.party_name, projectId: r.project_id, projectName: r.project_name, type: r.type, letterNo: r.letter_no, bank: r.bank, amount: r.amount,
      issueDate: r.issue_date, expiryDate: r.expiry_date, notes: r.notes, status: r.status, effectiveStatus: effStatus(r.status, r.expiry_date, today), daysLeft: isLive(r.status) ? daysUntil(r.expiry_date, today) : null, closedDate: r.closed_date, closedNote: r.closed_note,
      cancelReason: r.cancel_reason, rev: r.rev, pendingEvent: pending ? this.events.view(u, pending) : null };
  }
  async list(u: AuthUser) {
    const pending = new Map((await this.events.pending()).filter((e) => e.received_id).map((e) => [e.received_id!, e]));
    const [all, soonDays] = await Promise.all([this.repo.list(), this.repo.soonDays()]);
    const items = all.filter((r) => this.inScope(u, r.project_id)).map((r) => this.view(u, r, pending.get(r.id)));
    const of = (s: string) => items.filter((i) => i.effectiveStatus === s), live = of('ساري');
    return { items, totals: { live: Money.sum(live.map((i) => i.amount)).toFixed(), liveCount: live.length, soon: live.filter((i) => i.daysLeft != null && i.daysLeft <= soonDays).length, soonDays, expiredCount: of('منتهي').length,
      expired: Money.sum(of('منتهي').map((i) => i.amount)).toFixed(), liquidated: Money.sum(of('مسيَّل').map((i) => i.amount)).toFixed() } };
  }
  async options(u: AuthUser) {
    const [suppliers, subcontractors, projects] = await Promise.all([this.repo.suppliers(), this.repo.subcontractors(), this.repo.projects()]);
    return { suppliers, subcontractors, projects: projects.filter((p) => this.inScope(u, p.id)), types: RECEIVED_TYPES, incomeAccounts: INCOME_ACCOUNTS, can: { add: this.can(u, 'add'), edit: this.can(u, 'edit') } };
  }
  private async must(u: AuthUser, id: string, em?: Tx) {
    const r = await this.repo.get(id, em);
    if (!r || !this.inScope(u, r.project_id)) throw new NotFoundException({ statusCode: 404, code: 'NOT_FOUND', message: 'خطاب الضمان غير موجود' });
    return r;
  }
  async get(u: AuthUser, id: string) {
    const r = await this.must(u, id), events = await this.events.ofOwner(id);
    return { ...this.view(u, r, events.find((e) => e.status === PENDING)), events: events.map((e) => this.events.view(u, e)) };
  }
  private dates(issue: string, expiry: string | null | undefined) {
    if (!isDate(issue) || (expiry && !isDate(expiry))) throw bad('التاريخ غير صالح', 'BAD_DATES');
    if (expiry && expiry < issue) throw bad('تاريخ الانتهاء قبل الإصدار', 'BAD_DATES');
  }
  private async project(u: AuthUser, id: string | null, em?: Tx) {
    if (id && !(await this.repo.projectExists(id, em))) throw bad('المشروع غير موجود', 'UNKNOWN_PROJECT');
    if (!this.inScope(u, id)) throw new ForbiddenException({ statusCode: 403, code: 'FORBIDDEN', message: 'لازم تحدد مشروع من نطاقك' });
  }
  private async live(u: AuthUser, id: string, rev: number, em: Tx) {
    const r = await this.must(u, id, em);
    if (r.rev !== rev) throw conflict('الخطاب اتعدّل من حد تاني — حدّث الصفحة', 'CONFLICT');
    if (!isLive(r.status)) throw conflict(`الخطاب حالته «${r.status}» — حالة نهائية`, 'NOT_LIVE');
    await this.events.assertNone(id, em);
    return r;
  }
  private log(u: AuthUser, action: string, id: string, details: Record<string, unknown>, req: Request) { return this.audit.record({ action: `received-guarantee.${action}`, userId: u.id, username: u.username, entity: 'received_guarantees', entityId: id, details, req }); }

  async create(u: AuthUser, dto: CreateReceivedDto, req: Request) {
    const amount = Money.of(dto.amount).round(), party = await this.repo.party(dto.partyType, dto.partyId);
    if (party === null) throw bad(`${PARTY[dto.partyType as keyof typeof PARTY]} غير موجود`, 'UNKNOWN_PARTY');
    if (!party) throw new ConflictException({ statusCode: 409, code: 'PARTY_INACTIVE', message: 'مقاول الباطن موقوف — أعد تفعيله الأول' });
    if (dto.partyType === 'supplier') await this.partyActive.assertActive('supplier', dto.partyId);
    if (amount.isZero()) throw bad('مبلغ الخطاب لازم يكون أكبر من صفر', 'BAD_AMOUNT');
    this.dates(dto.issueDate, dto.expiryDate);
    await this.project(u, dto.projectId || null);
    const id = await this.tx.run(async (em) => {
      const id = await this.repo.newId(em), y = year(), code = `RG-${y}-${String(await this.numbering.issue(em, `received-guarantee:${y}`, DOC, id, u.id)).padStart(5, '0')}`;
      await this.repo.insert(em, { id, code, party_type: dto.partyType, party_id: dto.partyId, project_id: dto.projectId || null, type: dto.type, letter_no: dto.letterNo?.trim() || null, bank: dto.bank?.trim() || null, amount: amount.toFixed(),
        issue_date: dto.issueDate, expiry_date: dto.expiryDate || null, notes: dto.notes?.trim() || null, created_by: u.id });
      return id;
    });
    await this.log(u, 'create', id, { partyType: dto.partyType, partyId: dto.partyId, amount: amount.toFixed() }, req);
    return this.get(u, id);
  }
  async update(u: AuthUser, id: string, dto: UpdateReceivedDto, req: Request) {
    const { rev, ...changes } = dto;
    await this.tx.run(async (em) => {
      const r = await this.live(u, id, rev, em), set: Record<string, unknown> = {};
      this.dates(dto.issueDate ?? r.issue_date, dto.expiryDate ?? r.expiry_date);
      if (dto.projectId !== undefined) { await this.project(u, dto.projectId || null, em); set.project_id = dto.projectId || null; }
      if (dto.type) set.type = dto.type;
      if (dto.letterNo !== undefined) set.letter_no = dto.letterNo.trim() || null;
      if (dto.bank !== undefined) set.bank = dto.bank.trim() || null;
      if (dto.notes !== undefined) set.notes = dto.notes.trim() || null;
      if (dto.issueDate) set.issue_date = dto.issueDate;
      if (dto.expiryDate) set.expiry_date = dto.expiryDate;
      if (dto.amount !== undefined) { const a = Money.of(dto.amount).round(); if (a.isZero()) throw bad('مبلغ الخطاب لازم يكون أكبر من صفر', 'BAD_AMOUNT'); set.amount = a.toFixed(); }
      await this.repo.update(em, id, set);
    });
    await this.log(u, 'update', id, { changes }, req);
    return this.get(u, id);
  }
  async renew(u: AuthUser, id: string, dto: RenewReceivedDto, req: Request) {
    const from = await this.tx.run(async (em) => {
      const r = await this.live(u, id, dto.rev, em);
      this.dates(r.issue_date, dto.newExpiry);
      if (r.expiry_date && dto.newExpiry <= r.expiry_date) throw bad('تاريخ الانتهاء الجديد لازم يكون بعد الحالي', 'NOT_LATER');
      await this.repo.update(em, id, { expiry_date: dto.newExpiry });
      return r.expiry_date;
    });
    await this.log(u, 'renew', id, { from, to: dto.newExpiry, note: dto.note }, req);
    return this.get(u, id);
  }
  async giveBack(u: AuthUser, id: string, dto: ReturnReceivedDto, req: Request) {
    const date = dto.date ?? todayISO();
    if (!isDate(date)) throw bad('التاريخ غير صالح', 'BAD_DATES');
    await this.tx.run(async (em) => { await this.live(u, id, dto.rev, em); await this.repo.update(em, id, { status: 'مردود', closed_date: date, closed_note: dto.note?.trim() || null }); });
    await this.log(u, 'return', id, { date, note: dto.note }, req);
    return this.get(u, id);
  }
  /** التسييل حركة مالية: بتستنى اعتماد حد تاني، والاعتماد بيرحّل المتحصل */
  async liquidate(u: AuthUser, id: string, dto: LiquidateDto, req: Request) {
    const amount = Money.of(dto.amount).round();
    await this.tx.run(async (em) => {
      const r = await this.live(u, id, dto.rev, em);
      if (amount.isZero() || amount.cmp(r.amount) > 0) throw bad('المبلغ المحصّل لازم يكون أكبر من صفر ومايزيدش عن مبلغ الخطاب', 'BAD_AMOUNT');
      if (dto.date < r.issue_date) throw bad('تاريخ التسييل قبل إصدار الخطاب', 'BAD_DATES');
      await this.events.add(em, u, { receivedId: id, kind: 'liquidate', date: dto.date, extra: amount, treasuryId: dto.treasuryId, accountKey: dto.accountKey || 'income.compensation', projectId: r.project_id, note: dto.note, prev: { status: r.status } });
      await this.repo.update(em, id, {});
    });
    await this.log(u, 'liquidate', id, { amount: amount.toFixed(), date: dto.date }, req);
    return this.get(u, id);
  }
  async cancel(u: AuthUser, id: string, dto: CancelGuaranteeDto, req: Request) {
    const reason = (dto.reason || '').trim();
    if (reason.length < 3) throw bad('سبب الإلغاء إلزامي', 'REASON_REQUIRED');
    await this.tx.run(async (em) => { await this.live(u, id, dto.rev, em); await this.repo.update(em, id, { status: 'ملغي', cancel_reason: reason }); await this.numbering.cancel(em, DOC, id, u.id, reason); });
    await this.log(u, 'cancel', id, { reason }, req);
    return this.get(u, id);
  }
}
