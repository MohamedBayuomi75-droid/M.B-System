import { Money } from '../common/money';

/** تقارير الحسابات (13م.6ح): ربحية المشروع من جهة العملاء — دوال نقية بـ Money */
export interface ProjRaw { project_id: string | null; contract_value: string; certified: string; retained: string; collected: string }
export interface ProjRow { projectId: string; name: string; contractValue: string; certified: string; collected: string; outstanding: string; retained: string; cost: string | null; margin: string | null }

/** صف مشروع: المتبقي = معتمد − محصّل، والهامش = معتمد − التكلفة لو التكلفة متاحة (بصلاحية صاحبها) */
export function projectRow(r: ProjRaw, name: string, cost: string | null): ProjRow {
  const certified = Money.of(r.certified).round();
  return { projectId: r.project_id ?? '', name, contractValue: Money.of(r.contract_value).round().toFixed(), certified: certified.toFixed(), collected: Money.of(r.collected).round().toFixed(),
    outstanding: certified.minus(r.collected).round().toFixed(), retained: Money.of(r.retained).round().toFixed(), cost: cost === null ? null : Money.of(cost).round().toFixed(), margin: cost === null ? null : certified.minus(cost).round().toFixed() };
}
export function totals(rows: ProjRow[]) {
  const sum = (pick: (r: ProjRow) => string) => Money.sum(rows.map(pick).concat(['0'])).round().toFixed();
  const withCost = rows.every((r) => r.cost !== null) && rows.length > 0;
  return { contractValue: sum((r) => r.contractValue), certified: sum((r) => r.certified), collected: sum((r) => r.collected), outstanding: sum((r) => r.outstanding), retained: sum((r) => r.retained),
    cost: withCost ? sum((r) => r.cost!) : null, margin: withCost ? sum((r) => r.margin!) : null };
}
