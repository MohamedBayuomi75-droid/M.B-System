import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type { AuthUser } from '../auth/auth.types';
import { hasPagePermission } from '../authz/effective-permissions';
import { Money } from '../common/money';
import { cairoTodayIso } from '../parties/parties.service';
import { allocateCash, CASH_LINES, CASH_SECTIONS } from './cash-flow-rules';
import type { CompareQuery, LedgerQuery, LedgerReportQuery } from './gl.dto';
import { ACCOUNT_TYPES, accountTypeLabel, J, labelOf, normalSideOf } from './gl-rules';
import { JournalsRepository } from './journals.repository';
import { LedgerRepository } from './ledger.repository';
import { PARTY_LABELS, partyKey, partySide } from './parties';
import { PartiesRepository } from './parties.repository';
import { sourceLabel } from './posting-templates';

const bad = (message: string, code = 'VALIDATION') => new BadRequestException({ statusCode: 400, code, message });
const missing = (message: string) => new NotFoundException({ statusCode: 404, code: 'NOT_FOUND', message });
interface CashFigures { opening: Money; closing: Money; lines: Map<string, Map<string, Money>> }

/** دفتر الأستاذ (بالحساب أو الطرف أو مركز التكلفة) وقائمة التدفقات النقدية — من القيود المرحّلة بس */
@Injectable()
export class LedgerService {
  constructor(private readonly repo: LedgerRepository, private readonly journals: JournalsRepository, private readonly parties: PartiesRepository) {}

  private assert(u: AuthUser, page: string) {
    if (!hasPagePermission(u.permissions, page, 'view')) throw new ForbiddenException({ statusCode: 403, code: 'FORBIDDEN', message: '🔒 ماعندكش صلاحية' });
  }
  async partyList(type: string) { return { type, label: PARTY_LABELS[type], rows: await this.parties.list(type) }; }

  /** كشف حساب واحد: الرصيد الافتتاحي، والحركات بالرصيد الجاري (بطبيعة الحساب)، والختامي. الحساب الأب = مجموع فروعه */
  statement(u: AuthUser, accountId: string, q: LedgerQuery) { this.assert(u, 'gl.statements'); return this.build({ from: q.from, to: q.to, costCenterId: q.costCenterId, accountId }); }

  /** دفتر الأستاذ: حساب أو طرف أو مركز تكلفة (أو أكتر من واحد مع بعض) في فترة */
  ledger(u: AuthUser, q: LedgerReportQuery) {
    this.assert(u, 'gl.reports');
    if (!!q.partyType !== !!q.partyId) throw bad('اختار نوع الطرف والطرف نفسه');
    if (!q.accountId && !q.partyId && !q.costCenterId) throw bad('اختار حساب أو طرف أو مركز تكلفة');
    return this.build(q);
  }

  private async build(q: LedgerReportQuery) {
    const [accounts, centers] = await Promise.all([this.journals.accounts(), this.journals.costCenters()]);
    const byId = new Map(accounts.map((a) => [a.id, a]));
    const a = q.accountId ? byId.get(q.accountId) : null;
    if (q.accountId && !a) throw missing('الحساب غير موجود');
    const cc = q.costCenterId ? centers.find((c) => c.id === q.costCenterId) : null;
    if (q.costCenterId && !cc) throw missing('مركز التكلفة غير موجود');
    if (q.partyType && q.partyId && !(await this.parties.names([{ type: q.partyType, id: q.partyId }])).size) throw missing('الطرف غير موجود');
    const filter = { accountIds: a ? this.family(accounts, a.id) : undefined, partyType: q.partyType, partyId: q.partyId, costCenterId: q.costCenterId, from: q.from, to: q.to };
    const [lines, prior] = await Promise.all([this.repo.lines(filter), q.from ? this.repo.before(filter, q.from) : { debit: '0', credit: '0' }]);
    const side = a ? normalSideOf(a.type, a.code) : q.partyType ? partySide(q.partyType) : 'debit';
    const sign = (d: string, c: string) => (side === 'debit' ? Money.of(d).minus(c) : Money.of(c).minus(d));
    const names = await this.parties.names([...lines.map((l) => ({ type: l.party_type, id: l.party_id })), { type: q.partyType, id: q.partyId }]);
    const nameOf = (type?: string | null, id?: string | null) => (type && id ? names.get(partyKey(type, id)) || id : '');
    const opening = sign(prior.debit, prior.credit);
    let bal = opening, debit = Money.zero(), credit = Money.zero();
    const rows = lines.map((l) => {
      bal = bal.plus(sign(l.debit, l.credit)); debit = debit.plus(l.debit); credit = credit.plus(l.credit);
      const acc = byId.get(l.account_id);
      return { journalId: l.journal_id, number: l.number, date: l.date, description: l.description || l.journal_description, accountCode: acc?.code, accountName: acc?.name, costCenter: l.cc_code || '',
        party: nameOf(l.party_type, l.party_id), sourceType: l.source_type, sourceId: l.source_id, sourceLabel: sourceLabel(l.source_type),
        debit: Money.of(l.debit).toFixed(2), credit: Money.of(l.credit).toFixed(2), balance: bal.toFixed(2) };
    });
    return {
      account: a ? { id: a.id, code: a.code, name: a.name, type: a.type, typeLabel: accountTypeLabel(a.type, a.code), normalSide: side, includesChildren: a.child_count > 0 } : null,
      party: q.partyType && q.partyId ? { type: q.partyType, typeLabel: PARTY_LABELS[q.partyType], id: q.partyId, name: nameOf(q.partyType, q.partyId) } : null,
      costCenter: cc ? { id: cc.id, code: cc.code, name: cc.name } : null,
      filter: { from: q.from || '', to: q.to || '', costCenterId: q.costCenterId || '' }, normalSide: side, opening: opening.toFixed(2), rows,
      totals: { debit: debit.toFixed(2), credit: credit.toFixed(2) }, closing: bal.toFixed(2),
    };
  }
  /** الحساب وكل فروعه */
  private family(accounts: J[], id: string): string[] {
    const ids = new Set([id]); let grew = true;
    while (grew) { grew = false; for (const x of accounts) if (x.parent_id && ids.has(x.parent_id) && !ids.has(x.id)) { ids.add(x.id); grew = true; } }
    return [...ids];
  }

  /** قائمة التدفقات النقدية (الطريقة المباشرة) للفترة، ومقارنة بفترة تانية اختياري */
  async cashFlow(u: AuthUser, q: CompareQuery) {
    this.assert(u, 'gl.reports');
    const { from, to, compare } = comparePeriods(q);
    const [accounts, cashIds] = await Promise.all([this.journals.accounts(), this.repo.cashAccountIds()]);
    const byId = new Map(accounts.map((a) => [a.id, a]));
    const [cur, prev] = await Promise.all([this.cashFigures(byId, cashIds, from, to), compare ? this.cashFigures(byId, cashIds, compare.from, compare.to) : null]);
    const sumOf = (f: CashFigures, keys: string[]) => keys.reduce((t, k) => [...(f.lines.get(k)?.values() ?? [])].reduce((s, v) => s.plus(v), t), Money.zero());
    const withPrev = (value: (f: CashFigures) => Money, name: string) => ({ [name]: value(cur).toFixed(2), ...(prev ? { previous: value(prev).toFixed(2) } : {}) });
    const sections = CASH_SECTIONS.map(([key, name]) => {
      const defs = CASH_LINES.filter((l) => l.section === key && (cur.lines.has(l.key) || prev?.lines.has(l.key)));
      return {
        key, name, ...withPrev((f) => sumOf(f, defs.map((d) => d.key)), 'total'),
        lines: defs.map((d) => {
          const ids = new Set([...(cur.lines.get(d.key)?.keys() ?? []), ...(prev?.lines.get(d.key)?.keys() ?? [])]);
          const list = [...ids].map((id) => ({ accountId: id, code: byId.get(id)?.code ?? '', name: byId.get(id)?.name ?? '', ...withPrev((f) => f.lines.get(d.key)?.get(id) ?? Money.zero(), 'amount') })).sort((x, y) => x.code.localeCompare(y.code));
          return { key: d.key, name: d.name, ...withPrev((f) => sumOf(f, [d.key]), 'amount'), accounts: list };
        }),
      };
    });
    const all = CASH_LINES.map((l) => l.key);
    const totals = (f: CashFigures) => { const net = sumOf(f, all); return { opening: f.opening.toFixed(2), netChange: net.toFixed(2), closing: f.closing.toFixed(2), balanced: f.opening.plus(net).eq(f.closing) }; };
    return { from, to, sections, ...totals(cur), previous: prev && compare ? { ...compare, ...totals(prev) } : null };
  }
  private async cashFigures(byId: Map<string, J>, cashIds: string[], from: string, to: string): Promise<CashFigures> {
    const cash = new Set(cashIds);
    const [rows, bal] = await Promise.all([this.repo.cashJournals(cashIds, from, to), this.repo.cashBalances(cashIds, from, to)]);
    const byJournal = new Map<string, typeof rows>();
    for (const r of rows) (byJournal.get(r.journal_id) ?? byJournal.set(r.journal_id, []).get(r.journal_id)!).push(r);
    const lines: CashFigures['lines'] = new Map();
    for (const list of byJournal.values()) {
      for (const x of allocateCash(list.map((r) => ({ accountId: r.account_id, code: byId.get(r.account_id)?.code ?? '', partyType: r.party_type, settles: r.settles, net: Money.of(r.net), cash: cash.has(r.account_id) })))) {
        const m = lines.get(x.line) ?? lines.set(x.line, new Map()).get(x.line)!;
        m.set(x.accountId, (m.get(x.accountId) ?? Money.zero()).plus(x.amount));
      }
    }
    return { opening: Money.of(bal.opening), closing: Money.of(bal.closing), lines };
  }
}

/** الفترة (افتراضي: من أول السنة لحد النهاردة) وفترة المقارنة لو مطلوبة */
export function comparePeriods(q: CompareQuery): { from: string; to: string; compare: { from: string; to: string } | null } {
  const to = q.to || cairoTodayIso(), from = q.from || `${to.slice(0, 4)}-01-01`;
  if (from > to) throw bad('بداية الفترة بعد نهايتها');
  if (!q.compareFrom && !q.compareTo) return { from, to, compare: null };
  if (!q.compareFrom || !q.compareTo) throw bad('اكتب بداية ونهاية فترة المقارنة');
  if (q.compareFrom > q.compareTo) throw bad('بداية فترة المقارنة بعد نهايتها');
  return { from, to, compare: { from: q.compareFrom, to: q.compareTo } };
}
