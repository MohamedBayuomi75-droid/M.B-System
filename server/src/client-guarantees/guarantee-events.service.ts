import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type { Request } from 'express';
import { AuditService } from '../audit/audit.service';
import type { AuthUser } from '../auth/auth.types';
import { hasPagePermission } from '../authz/effective-permissions';
import { dmy } from '../common/date-only';
import { Money } from '../common/money';
import { TransactionRunner } from '../common/transaction';
import { AutoPostingService } from '../gl/auto-posting.service';
import { FundsService } from '../gl/funds.service';
import { GlService } from '../gl/gl.service';
import { NumberingService } from '../numbering/numbering.service';
import { PartyActiveService } from '../party-status/party-active.service';
import { mayDecide } from './client-guarantees.guards';
import type { EventActionDto } from './client-guarantees.dto';
import { EventRow, GuaranteeEventsRepository, OwnerTable, Tx } from './guarantee-events.repository';
import { isDate, PENDING } from './client-guarantees-rules';

export const GUARANTEE_DOC = 'client-guarantee', EVENT_DOC = 'guarantee-event';
const APPROVED = 'معتمد', REJECTED = 'مرفوض', CANCELLED = 'ملغي';
export const KIND_LABEL: Record<string, string> = { issue: 'إصدار', renew: 'تمديد', release: 'استرداد الغطاء', seize: 'مصادرة', liquidate: 'تسييل' };
export const bad = (message: string, code = 'VALIDATION') => new BadRequestException({ statusCode: 400, code, message });
export const conflict = (message: string, code: string) => new ConflictException({ statusCode: 409, code, message });
const forbid = (message: string, code = 'FORBIDDEN') => new ForbiddenException({ statusCode: 403, code, message });
export interface NewEvent {
  guaranteeId?: string; receivedId?: string; kind: EventRow['kind']; date: string; cover?: Money; commission?: Money; extra?: Money; treasuryId?: string | null; tender?: boolean; accountKey?: string | null; projectId: string | null;
  newExpiry?: string | null; letterNo?: string | null; note?: string | null; prev?: Record<string, string | null>;
}

/**
 * الحركة المالية لخطاب الضمان (إصدار بغطاء أو عمولة، تمديد بعمولة، استرداد، مصادرة، تسييل وارد): بتتسجّل بانتظار الاعتماد،
 * والاعتماد من حد تاني بيطبّقها على الخطاب ويرحّل قيدها في نفس المعاملة. حركة واحدة منتظرة لكل خطاب.
 */
@Injectable()
export class GuaranteeEventsService {
  constructor(private readonly repo: GuaranteeEventsRepository, private readonly tx: TransactionRunner, private readonly numbering: NumberingService, private readonly auto: AutoPostingService, private readonly funds: FundsService,
    private readonly gl: GlService, private readonly partyActive: PartyActiveService, private readonly audit: AuditService) {}

  /** اللي بيخرج من الخزنة في الحركة */
  private outflow(e: { kind: string; cover: string | Money; commission: string | Money; extra: string | Money }): Money {
    if (e.kind === 'issue' || e.kind === 'renew') return Money.of(e.cover).plus(e.commission);
    return e.kind === 'seize' ? Money.of(e.extra) : Money.zero();
  }
  private async clean(em: Tx, e: NewEvent) {
    const cover = (e.cover ?? Money.zero()).round(), commission = (e.commission ?? Money.zero()).round(), extra = (e.extra ?? Money.zero()).round(), od = await this.repo.openingDate(em);
    if (!isDate(e.date)) throw bad('التاريخ غير صالح', 'BAD_DATES');
    if (od && e.date < od) throw bad(`تاريخ الحركة قبل الأرصدة الافتتاحية (${dmy(od)}) — لو الغطاء داخل في الافتتاحي اختار «ضمن الأرصدة الافتتاحية»`, 'BEFORE_OPENING');
    const cash = e.kind === 'seize' ? extra : cover.plus(commission).plus(extra);
    const treasury = cash.isZero() ? null : await this.gl.resolveTreasury(e.treasuryId, em);
    if (!cash.isZero() && !treasury) throw bad('عرّف خزنة أو بنك الأول من شاشة الخزنة والبنوك', 'TREASURY_REQUIRED');
    await this.auto.assertPeriodOpen(em, EVENT_DOC, e.date);
    const out = this.outflow({ kind: e.kind, cover, commission, extra });
    if (!out.isZero()) await this.funds.assertTreasury(em, treasury, out);
    return { kind: e.kind, event_date: e.date, cover: cover.toFixed(), commission: commission.toFixed(), extra: extra.toFixed(), treasury_id: treasury, tender: !!e.tender, account_key: e.accountKey ?? null, project_id: e.projectId,
      new_expiry: e.newExpiry ?? null, letter_no: e.letterNo ?? null, note: e.note?.trim() || null, prev: JSON.stringify(e.prev ?? {}) };
  }
  async add(em: Tx, u: AuthUser, e: NewEvent): Promise<string> {
    const row = await this.clean(em, e), id = await this.repo.newId(em), y = e.date.slice(0, 4);
    const code = `GE-${y}-${String(await this.numbering.issue(em, `guarantee-event:${y}`, EVENT_DOC, id, u.id)).padStart(5, '0')}`;
    await this.repo.insert(em, { id, code, guarantee_id: e.guaranteeId ?? null, received_id: e.receivedId ?? null, ...row, created_by: u.id });
    return id;
  }
  /** تعديل خطاب إصداره لسه بانتظار الاعتماد: الحركة بتمشي وراه */
  async revise(em: Tx, u: AuthUser, id: string, e: NewEvent): Promise<void> { await this.repo.update(em, id, { ...(await this.clean(em, e)), updated_by: u.id }); }
  /** إلغاء حركة منتظرة مع خطابها */
  async drop(em: Tx, u: AuthUser, id: string, reason: string): Promise<void> {
    await this.repo.update(em, id, { status: CANCELLED, cancel_reason: reason });
    await this.numbering.cancel(em, EVENT_DOC, id, u.id, reason);
  }
  /** إلغاء إصدار معتمد مع خطابه: قيد عكسي */
  async undoIssue(em: Tx, u: AuthUser, id: string, reason: string): Promise<void> { await this.drop(em, u, id, reason); await this.auto.reverse(em, EVENT_DOC, id, u, reason); }
  ofOwner(id: string, em?: Tx) { return this.repo.ofOwner(id, em); }
  pending() { return this.repo.pending(); }
  openingDate() { return this.repo.openingDate(); }
  async assertNone(ownerId: string, em: Tx): Promise<EventRow[]> {
    const xs = await this.repo.ofOwner(ownerId, em), p = xs.find((x) => x.status === PENDING);
    if (p) throw conflict(`على الخطاب حركة «${KIND_LABEL[p.kind]}» بانتظار الاعتماد (${p.code})`, 'PENDING_EVENT');
    return xs;
  }

  view(u: AuthUser, e: EventRow) {
    const mine = e.created_by === u.id || e.updated_by === u.id, edit = hasPagePermission(u.permissions, 'clients.guarantees', 'edit');
    return { id: e.id, code: e.code, kind: e.kind, kindLabel: KIND_LABEL[e.kind], date: e.event_date, cover: e.cover, commission: e.commission, extra: e.extra, treasuryId: e.treasury_id, treasuryName: e.treasury_name, accountKey: e.account_key, newExpiry: e.new_expiry, note: e.note,
      status: e.status, rev: e.rev, journal: e.journal, createdBy: e.created_by_name ?? '', approvedBy: e.approved_by_name ?? '', rejectReason: e.reject_reason, cancelReason: e.cancel_reason,
      can: { approve: e.status === PENDING && !mine && mayDecide(u, 'approve'), reject: e.status === PENDING && !mine && mayDecide(u, 'reject'), cancel: e.kind !== 'issue' && edit && (e.status === PENDING || (e.status === APPROVED && !!u.docActions?.cancel)) } };
  }

  // ---------- الاعتماد والرفض والإلغاء
  private async load(em: Tx, u: AuthUser, id: string, rev: number) {
    const e = await this.repo.get(id, em), table: OwnerTable = e?.guarantee_id ? 'client_guarantees' : 'received_guarantees';
    const g = e ? await this.repo.owner(em, table, (e.guarantee_id ?? e.received_id)!) : null;
    if (!e || !g || !(u.role === 'admin' || !u.projectScope || (!!g.project_id && u.projectScope.includes(g.project_id)))) throw new NotFoundException({ statusCode: 404, code: 'NOT_FOUND', message: 'الحركة غير موجودة' });
    if (e.rev !== rev) throw conflict('الحركة اتعدّلت من حد تاني — حدّث الصفحة', 'CONFLICT');
    return { e, g, table };
  }
  private decider(u: AuthUser, e: EventRow, verb: string) {
    if (e.status !== PENDING) throw bad('الحركة مش بانتظار الاعتماد', 'NOT_PENDING');
    if (e.created_by === u.id || e.updated_by === u.id) throw forbid(`اللي سجّل الحركة ما${verb}هاش (فصل المهام)`, 'SEPARATION_OF_DUTIES');
  }
  private done(e: EventRow) { return { id: e.id, code: e.code, owner: e.guarantee_id ? 'issued' : 'received', guaranteeId: e.guarantee_id ?? e.received_id }; }
  private log(u: AuthUser, action: string, e: EventRow, req: Request, extra: Record<string, unknown> = {}) {
    return this.audit.record({ action: `guarantee-event.${action}`, userId: u.id, username: u.username, entity: e.guarantee_id ? 'client_guarantees' : 'received_guarantees', entityId: (e.guarantee_id ?? e.received_id)!, details: { event: e.code, kind: e.kind, cover: e.cover, commission: e.commission, extra: e.extra, ...extra }, req });
  }

  async approve(u: AuthUser, id: string, dto: EventActionDto, req: Request) {
    const e = await this.tx.run(async (em) => {
      const { e, g, table } = await this.load(em, u, id, dto.rev);
      this.decider(u, e, 'يعتمد');
      if (e.kind === 'issue') { await this.partyActive.assertActive('customer', g.customer_id, em); await this.partyActive.assertActive('project', g.project_id, em); }
      const out = this.outflow(e);
      if (!out.isZero()) await this.funds.assertTreasury(em, e.treasury_id, out);
      await this.repo.update(em, id, { status: APPROVED, approved_by: u.id, approved_at: new Date().toISOString() });
      const closed = { closed_date: e.event_date, closed_note: e.note };
      if (e.kind === 'issue') await this.repo.updateOwner(em, table, g.id, { status: 'ساري', cover_held: e.cover });
      else if (e.kind === 'renew') {
        await this.repo.addRenewal(em, g.id, g.expiry_date, e.new_expiry!, e.letter_no, e.note, e.created_by);
        await this.repo.updateOwner(em, table, g.id, { status: 'ساري', expiry_date: e.new_expiry, ...(e.letter_no ? { letter_no: e.letter_no } : {}) });
      } else if (e.kind === 'liquidate') await this.repo.updateOwner(em, table, g.id, { status: 'مسيَّل', ...closed });
      else await this.repo.updateOwner(em, table, g.id, { status: e.kind === 'release' ? 'محرَّر' : 'مصادَر', cover_held: '0', ...closed });
      await this.auto.post(em, EVENT_DOC, id, u);
      return e;
    });
    await this.log(u, 'approve', e, req);
    return this.done(e);
  }
  async reject(u: AuthUser, id: string, dto: EventActionDto, req: Request) {
    const reason = this.reason(dto.reason, 'سبب الرفض');
    const e = await this.tx.run(async (em) => {
      const { e, g, table } = await this.load(em, u, id, dto.rev);
      this.decider(u, e, 'يرفض');
      await this.repo.update(em, id, { status: REJECTED, reject_reason: reason });
      await this.numbering.cancel(em, EVENT_DOC, id, u.id, reason);
      // رفض الإصدار = الخطاب نفسه مااتعملش؛ رقمه بيفضل محفوظ
      if (e.kind === 'issue') { await this.repo.updateOwner(em, table, g.id, { status: CANCELLED, cancel_reason: `رفض الإصدار: ${reason}` }); await this.numbering.cancel(em, GUARANTEE_DOC, g.id, u.id, reason); }
      return e;
    });
    await this.log(u, 'reject', e, req, { reason });
    return this.done(e);
  }
  /** إلغاء حركة منتظرة، أو آخر حركة معتمدة: قيد عكسي والخطاب يرجع لحالته قبلها */
  async cancel(u: AuthUser, id: string, dto: EventActionDto, req: Request) {
    const reason = this.reason(dto.reason, 'سبب الإلغاء');
    const e = await this.tx.run(async (em) => {
      const { e, g, table } = await this.load(em, u, id, dto.rev);
      if (e.kind === 'issue') throw conflict('الإصدار بيتلغي بإلغاء خطاب الضمان نفسه', 'CANCEL_GUARANTEE');
      if (e.status !== PENDING && e.status !== APPROVED) throw bad('الحركة مقفولة قبل كده', 'NOT_LIVE');
      if (e.status === APPROVED) {
        if (!u.docActions?.cancel) throw forbid('إلغاء حركة معتمدة محتاج صلاحية «إلغاء»');
        const all = await this.assertNone(g.id, em), last = all.filter((x) => x.status === APPROVED).at(-1);
        if (last?.id !== id || (e.kind === 'renew' && (g.expiry_date !== e.new_expiry || !['ساري', 'قيد التجديد'].includes(g.status)))) throw conflict('على الخطاب حركة أحدث — الغِ الأحدث الأول', 'HAS_LATER');
        const p = e.prev;
        if (e.kind === 'renew') { if (p.expiry_date) await this.repo.addRenewal(em, g.id, e.new_expiry, p.expiry_date, p.letter_no, `إلغاء التمديد ${e.code}: ${reason}`, u.id); await this.repo.updateOwner(em, table, g.id, { expiry_date: p.expiry_date, letter_no: p.letter_no, status: p.status }); }
        else await this.repo.updateOwner(em, table, g.id, { status: p.status, closed_date: null, closed_note: null, ...(table === 'client_guarantees' ? { cover_held: p.cover_held } : {}) });
      }
      await this.repo.update(em, id, { status: CANCELLED, cancel_reason: reason });
      await this.numbering.cancel(em, EVENT_DOC, id, u.id, reason);
      await this.auto.reverse(em, EVENT_DOC, id, u, reason);
      return e;
    });
    await this.log(u, 'cancel', e, req, { reason });
    return this.done(e);
  }
  private reason(v: string | undefined, what: string) { const r = (v || '').trim(); if (r.length < 3) throw bad(`${what} إلزامي`, 'REASON_REQUIRED'); return r; }
}
