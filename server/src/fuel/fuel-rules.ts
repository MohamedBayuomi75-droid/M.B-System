/**
 * 13م.4د (DEC-0156): «صرف الوقود» (openFuelModal + renderEquipmentFuelTable في renderer/modules/hr/pages-equipment.js و pages-ops.js) — دوال صافية.
 * الحساب بـ Money (6 خانات، HALF_UP) مش Number، والتخزين في نفس سجلات fuelLogs (أرقام JSON زي القديمة).
 */
import { Money } from '../common/money';

/* eslint-disable @typescript-eslint/no-explicit-any */
export type J = Record<string, any>;

/** التكلفة: المكتوبة لو موجودة (> 0)، وإلا اللترات × سعر اللتر (recalc في القديمة) — كله 6 خانات HALF_UP */
export function fuelCost(liters: string, pricePerLiter: string, cost: string): Money {
  const c = cost?.trim() ? Money.of(cost) : null;
  if (c && !c.isZero()) return c.round();
  const p = pricePerLiter?.trim() ? Money.of(pricePerLiter) : null;
  if (p && !p.isZero() && liters?.trim()) return Money.of(liters).times(p).round();
  return Money.zero();
}
/** قيمة التخزين (رقم JSON زي سجلات الواجهة القديمة) من Money بعد التقريب */
export const toStored = (m: Money): number => Number(m.round().toFixed());

/** renderEquipmentFuelTable: الأحدث أولًا، مع فلتر المعدة والفترة والبحث بالاسم */
export function filterFuel<T extends J>(list: T[], f: { equipmentId?: string; from?: string; to?: string; q?: string }, nameOf: (t: T) => string): T[] {
  let out = list.slice().sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
  if (f.equipmentId) out = out.filter((t) => t.equipmentId === f.equipmentId);
  if (f.from) out = out.filter((t) => String(t.date || '') >= f.from!);
  if (f.to) out = out.filter((t) => String(t.date || '') <= f.to!);
  const s = String(f.q || '').trim().toLowerCase();
  if (s) out = out.filter((t) => nameOf(t).toLowerCase().includes(s) || String(t.project || '').toLowerCase().includes(s));
  return out;
}
/** إجماليات الظاهر (لترات وتكلفة) بـ Money */
export function fuelTotals(list: J[]): { liters: string; cost: string; count: number } {
  return {
    liters: Money.sum(list.map((t) => Money.fromNumberUnsafe(Number(t.liters) || 0))).toFixed(),
    cost: Money.sum(list.map((t) => Money.fromNumberUnsafe(Number(t.cost) || 0))).toFixed(),
    count: list.length,
  };
}
