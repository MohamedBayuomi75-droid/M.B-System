import { Money } from '../common/money';

/** مقارنة الحصر بالمقايسة بند بند (13م.6ز) — بالكود وإلا بالاسم، كله بـ Money (الكمية 3 خانات، القيمة 6) */
export interface CmpItem { code: string | null; name: string | null; qty: string; total: string; is_header?: boolean }
export type CmpState = 'مطابق' | 'حصر أكبر' | 'حصر أقل' | 'حصر بدون مقايسة' | 'مقايسة بدون حصر';
export interface CmpRow { key: string; code: string; label: string; sQty: string; sVal: string; bQty: string; bVal: string; dQty: string; dVal: string; state: CmpState }

export function keyOf(it: { code: string | null; name: string | null }): string {
  const c = (it.code ?? '').trim().toLowerCase();
  if (c) return `c:${c}`;
  const n = (it.name ?? '').trim().toLowerCase();
  return n ? `n:${n}` : '';
}
export function compareItems(survey: CmpItem[], boq: CmpItem[]) {
  const map = new Map<string, { code: string; label: string; sQty: Money; sVal: Money; bQty: Money; bVal: Money }>();
  const ensure = (it: CmpItem) => {
    const k = keyOf(it); if (!k) return null;
    let r = map.get(k);
    if (!r) { r = { code: it.code ?? '', label: it.name || it.code || '—', sQty: Money.zero(), sVal: Money.zero(), bQty: Money.zero(), bVal: Money.zero() }; map.set(k, r); }
    if (!r.code && it.code) r.code = it.code;
    return r;
  };
  for (const it of survey.filter((i) => !i.is_header)) { const r = ensure(it); if (r) { r.sQty = r.sQty.plus(it.qty); r.sVal = r.sVal.plus(it.total); } }
  for (const it of boq.filter((i) => !i.is_header)) { const r = ensure(it); if (r) { r.bQty = r.bQty.plus(it.qty); r.bVal = r.bVal.plus(it.total); } }
  const rows: CmpRow[] = [...map.entries()].map(([key, r]) => {
    const dQty = r.sQty.minus(r.bQty).round(3); const dVal = r.sVal.minus(r.bVal).round();
    const state: CmpState = !r.sQty.isZero() && r.bQty.isZero() ? 'حصر بدون مقايسة' : r.sQty.isZero() && !r.bQty.isZero() ? 'مقايسة بدون حصر' : dQty.isZero() ? 'مطابق' : dQty.isNegative() ? 'حصر أقل' : 'حصر أكبر';
    return { key, code: r.code, label: r.label, sQty: r.sQty.round(3).toFixed(), sVal: r.sVal.round().toFixed(), bQty: r.bQty.round(3).toFixed(), bVal: r.bVal.round().toFixed(), dQty: dQty.toFixed(), dVal: dVal.toFixed(), state };
  }).sort((a, b) => (a.code || a.label).localeCompare(b.code || b.label, 'ar'));
  const sV = Money.sum(rows.map((r) => r.sVal)); const bV = Money.sum(rows.map((r) => r.bVal));
  return { rows, sum: { sVal: sV.round().toFixed(), bVal: bV.round().toFixed(), dVal: sV.minus(bV).round().toFixed() } };
}
