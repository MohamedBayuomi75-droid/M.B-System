import { Money } from '../common/money';

/**
 * قواعد تكلفة المخزون (13م.8أ — B-20/B-50): دوال نقية بـ Money (6 خانات، HALF_UP) من غير JS Number.
 * المتوسط المتحرك بالصنف على كل المخازن (زي الواجهة القديمة helpers.js whAddMovement) لكن بدقة 6 خانات بدل خانتين.
 */
export const costOf = (avg: string | null | undefined, last: string | null | undefined): Money => {
  const a = Money.of(avg || '0'); if (!a.isZero()) return a;
  return Money.of(last || '0');
};

/** استلام: متوسط جديد = (كمية قديمة × متوسط قديم + كمية جديدة × تكلفة) ÷ (قديمة + جديدة) — لو مفيش رصيد قبل كده المتوسط = تكلفة الاستلام */
export function receiveAverage(oldQty: string, oldAvg: Money, qty: string, unitCost: string): { avgCost: Money; lastCost: Money } {
  const oq = Money.of(oldQty);
  const c = Money.of(unitCost);
  const avg = oq.cmp('0') > 0
    ? oq.times(oldAvg).plus(Money.of(qty).times(c)).div(oq.plus(qty)).round()
    : c.round();
  return { avgCost: avg, lastCost: c.round() };
}

/** قيمة = كمية × تكلفة، بتقريب 6 خانات HALF_UP لكل بند */
export const valueOf = (qty: string, cost: Money): Money => Money.of(qty).times(cost).round();

/** فرق الجرد = الفعلي − الدفتري */
export const varianceOf = (counted: string, system: string): Money => Money.of(counted).minus(system);

export const codeOf = (y: number, n: number) => `SC-${y}-${String(n).padStart(5, '0')}`;
export const year = (d: Date = new Date()) => d.getUTCFullYear();
export const todayISO = (d: Date = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export interface MoveRow { type: string; item_id: string; qty: string; location_id: string; to_location_id: string; unit_cost: string | null }
/**
 * إعادة بناء الرصيد والمتوسط المتحرك لكل صنف من حركات لحد تاريخ (باك لوج #5) — نفس قاعدة `receiveAverage` على إجمالي المخازن (B-20).
 * - استلام (in) بتكلفة: متوسط جديد. استلام من غير تكلفة / تسوية بالزيادة: الكمية بتزيد بنفس المتوسط الحالي.
 * - صرف/تسوية بالنقص: الكمية بتنقص والمتوسط ثابت. التحويل: صفر على الإجمالي، وبيأثر على رصيد المخزن بس.
 * - لو المتوسط المعاد بناؤه صفر (مفيش تكلفة مسجلة في الحركات) → `noHistoricalCost` والمستدعي بيرجع لتكلفة الصنف الحالية ويعلّمها تقديرية.
 * الكميات بـ Money (6 خانات) — مفيش Number.
 */
export function replayMovements(rows: MoveRow[], locationId: string | null): Map<string, { qty: Money; avg: Money }> {
  const total = new Map<string, { qty: Money; avg: Money }>();
  const loc = new Map<string, Money>();
  for (const r of rows) {
    const t = total.get(r.item_id) ?? { qty: Money.of('0'), avg: Money.of('0') };
    const q = Money.of(r.qty || '0');
    let dTotal = Money.of('0');
    if (r.type === 'in') {
      if (r.unit_cost != null) t.avg = receiveAverage(t.qty.toFixed(), t.avg, r.qty, r.unit_cost).avgCost;
      dTotal = q;
    } else if (r.type === 'adjust_in') dTotal = q;
    else if (r.type === 'out' || r.type === 'adjust_out') dTotal = q.neg();
    t.qty = t.qty.plus(dTotal);
    total.set(r.item_id, t);
    if (locationId) {
      const k = r.item_id;
      let d = Money.of('0');
      if (r.type === 'in' || r.type === 'adjust_in') { if (r.location_id === locationId) d = q; }
      else if (r.type === 'out' || r.type === 'adjust_out') { if (r.location_id === locationId) d = q.neg(); }
      else if (r.type === 'transfer') { if (r.location_id === locationId) d = q.neg(); if (r.to_location_id === locationId) d = d.plus(q); }
      loc.set(k, (loc.get(k) ?? Money.of('0')).plus(d));
    }
  }
  if (!locationId) return total;
  const out = new Map<string, { qty: Money; avg: Money }>();
  for (const [k, v] of total) out.set(k, { qty: loc.get(k) ?? Money.of('0'), avg: v.avg });
  return out;
}
