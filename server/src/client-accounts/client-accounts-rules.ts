import { Money } from '../common/money';

/** دوال نقية بـ Money لكشف حساب العميل وملخصاته (13م.6و). مدين = مستخلص معتمد (المطلوب تحصيله)، دائن = تحصيل مسجّل (والفرق اللي اتقفل معاه سطر لوحده). المحتجز رصيد منفصل (قرار م-4 رقم 5). */
export interface Move { date: string; type: 'مستخلص' | 'تحصيل' | 'فرق تحصيل'; ref: string; desc: string; debit: string; credit: string; projectId: string | null }
export interface StatementRow extends Move { balance: string }

const ORDER: Record<Move['type'], number> = { 'مستخلص': 0, 'تحصيل': 1, 'فرق تحصيل': 2 };
export const sortMoves = (m: Move[]): Move[] => [...m].sort((a, b) => a.date.localeCompare(b.date) || ORDER[a.type] - ORDER[b.type] || a.ref.localeCompare(b.ref));

export function buildStatement(cardOpening: string, moves: Move[], from?: string, to?: string) {
  const sorted = sortMoves(moves);
  let opening = Money.of(cardOpening);
  const inRange: Move[] = [];
  for (const m of sorted) {
    if (from && m.date < from) opening = opening.plus(m.debit).minus(m.credit);
    else if (to && m.date > to) continue;
    else inRange.push(m);
  }
  opening = opening.round();
  let bal = opening, debit = Money.zero(), credit = Money.zero();
  const rows: StatementRow[] = inRange.map((m) => {
    bal = bal.plus(m.debit).minus(m.credit).round();
    debit = debit.plus(m.debit); credit = credit.plus(m.credit);
    return { ...m, balance: bal.toFixed() };
  });
  return { opening: opening.toFixed(), rows, periodDebit: debit.round().toFixed(), periodCredit: credit.round().toFixed(), closing: bal.toFixed() };
}

export interface CertLite { customer_id: string; contract_id: string; cert_no: number; payable: string; retention_amount: string; project_id: string | null }
/** المحتجز التراكمي لكل عقد = محتجز آخر مستخلص معتمد للعقد (المبالغ تراكمية) */
export function retainedByCustomer(certs: CertLite[]): Map<string, string> {
  const last = new Map<string, CertLite>();
  for (const c of certs) { const k = c.contract_id; const cur = last.get(k); if (!cur || c.cert_no > cur.cert_no) last.set(k, c); }
  const out = new Map<string, Money>();
  for (const c of last.values()) out.set(c.customer_id, (out.get(c.customer_id) ?? Money.zero()).plus(c.retention_amount));
  return new Map([...out].map(([k, v]) => [k, v.round().toFixed()]));
}
export const sum = (xs: string[]): string => Money.sum(xs.map((x) => Money.of(x))).round().toFixed();

export interface ProjectBalance { customerId: string; projectId: string | null; billed: string; collected: string; balance: string; retained: string }
/** أرصدة العملاء حسب المشروع (زي H@rdsoft): مستخلصات − تحصيلات لكل (عميل، مشروع)، والتحصيل من غير مشروع في سطر مستقل (مشروع = null). المحتجز من آخر مستخلص لكل عقد */
export function balancesByProject(certs: (CertLite & { id: string })[], colls: { customer_id: string; project_id: string | null; amount: string }[]): ProjectBalance[] {
  const key = (c: string, p: string | null) => `${c}\u0000${p ?? ''}`;
  const acc = new Map<string, { customerId: string; projectId: string | null; billed: Money; collected: Money; certs: CertLite[] }>();
  const slot = (c: string, p: string | null) => { const k = key(c, p); let s = acc.get(k); if (!s) { s = { customerId: c, projectId: p, billed: Money.zero(), collected: Money.zero(), certs: [] }; acc.set(k, s); } return s; };
  for (const c of certs) { const s = slot(c.customer_id, c.project_id); s.billed = s.billed.plus(c.payable); s.certs.push(c); }
  for (const c of colls) { const s = slot(c.customer_id, c.project_id); s.collected = s.collected.plus(c.amount); }
  return [...acc.values()].map((s) => ({ customerId: s.customerId, projectId: s.projectId, billed: s.billed.round().toFixed(), collected: s.collected.round().toFixed(),
    balance: s.billed.minus(s.collected).round().toFixed(), retained: retainedByCustomer(s.certs).get(s.customerId) ?? '0.000000' }));
}
