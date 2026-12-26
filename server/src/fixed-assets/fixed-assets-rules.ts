import { Money } from '../common/money';

export const PENDING = 'بانتظار الاعتماد', ACTIVE = 'نشط', APPROVED = 'معتمد', REJECTED = 'مرفوض', CANCELLED = 'ملغي', SOLD = 'مباع', SCRAPPED = 'مستبعد', FULLY = 'مهلك بالكامل';
/** فئات الأصول وحساباتها (الكود للعرض؛ القيد بيستخدم مفتاح الحساب) */
export const CATEGORIES = [
  { code: 'buildings', label: 'أراضي ومباني', account: '1111', accumulated: '1121' },
  { code: 'equipment', label: 'معدات وآلات إنشائية', account: '1112', accumulated: '1122' },
  { code: 'vehicles', label: 'سيارات ووسائل نقل', account: '1113', accumulated: '1123' },
  { code: 'furniture', label: 'أثاث وأجهزة مكتبية', account: '1114', accumulated: '1124' },
  { code: 'tools', label: 'عدد وأدوات', account: '1115', accumulated: '1125' },
] as const;
export const FUNDS = [{ code: 'treasury', label: 'خزنة / بنك' }, { code: 'credit', label: 'آجل على مورد' }, { code: 'opening', label: 'رصيد افتتاحي (من غير حركة نقدية)' }] as const;
export const DISPOSAL_KINDS = ['بيع', 'استبعاد'] as const;

export const monthOf = (date: string) => date.slice(0, 7);
export function addMonths(month: string, n: number): string {
  const i = Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7)) - 1 + n;
  return `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`;
}
export const lastDay = (month: string) => `${month}-${String(new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate()).padStart(2, '0')}`;
export const isDate = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(d)) && new Date(d).toISOString().slice(0, 10) === d;
/** مركز مشروع أو أسطول المعدات = تكلفة تشغيل (5136)، وغير كده إهلاك إداري (6311) */
export const sideOf = (centerKind: string): 'ops' | 'admin' => (centerKind === 'project' || centerKind === 'equipment' ? 'ops' : 'admin');
export const SIDE_ACCOUNT = { ops: '5136', admin: '6311' } as const;

export interface DepAsset { cost: string; salvage: string; opening: string; lifeMonths: number | null; annualRate: string | null; from: string }
export const depreciable = (a: Pick<DepAsset, 'lifeMonths' | 'annualRate'>) => a.lifeMonths != null || a.annualRate != null;
/** القسط الشهري الثابت: (التكلفة − التخريدية) ÷ العمر بالشهور، أو × النسبة السنوية ÷ 12 */
export function monthlyOf(a: DepAsset): Money {
  const base = Money.of(a.cost).minus(a.salvage);
  if (a.lifeMonths != null) return base.div(String(a.lifeMonths)).round();
  return a.annualRate != null ? base.percent(a.annualRate).div('12').round() : Money.zero();
}
/** اللي لسه يتهلك فوق القيمة التخريدية */
export const remainingOf = (a: DepAsset, depreciated: string | Money) => Money.of(a.cost).minus(a.salvage).minus(a.opening).minus(depreciated).max0();
/**
 * أقساط الشهور اللي ماتشغّلتش لحد `month` (الشهر الناقص بيتلحق). آخر قسط بياخد باقي التقريب بالظبط، والوقوف عند القيمة التخريدية.
 * `done`: الشهور اللي ليها قسط شغّال. `floor`: أول شهر مسموح (شهر الأرصدة الافتتاحية).
 */
export function installments(a: DepAsset, done: ReadonlyMap<string, string>, month: string, floor?: string | null): { month: string; amount: Money }[] {
  if (!depreciable(a)) return [];
  const monthly = monthlyOf(a), out: { month: string; amount: Money }[] = [];
  let left = remainingOf(a, Money.sum(done.values()));
  for (let k = floor && floor > a.from ? floor : a.from; k <= month && left.cmp('0') > 0; k = addMonths(k, 1)) {
    if (done.has(k)) continue;
    const amount = left.cmp(monthly.plus('0.01')) <= 0 ? left : monthly;
    if (amount.cmp('0') <= 0) break;
    out.push({ month: k, amount }); left = left.minus(amount);
  }
  return out;
}
