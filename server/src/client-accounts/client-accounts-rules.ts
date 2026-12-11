import { Money } from '../common/money';

/** دوال نقية بـ Money لكشف حساب العميل وملخصاته (13م.6و). مدين = مستخلص معتمد (المطلوب تحصيله)، دائن = تحصيل مسجّل. المحتجز رصيد منفصل (قرار م-4 رقم 5). */
export interface Move { date: string; type: 'مستخلص' | 'تحصيل'; ref: string; desc: string; debit: string; credit: string; projectId: string | null }
export interface StatementRow extends Move { balance: string }

const ORDER: Record<Move['type'], number> = { 'مستخلص': 0, 'تحصيل': 1 };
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
