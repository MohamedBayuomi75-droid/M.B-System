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
