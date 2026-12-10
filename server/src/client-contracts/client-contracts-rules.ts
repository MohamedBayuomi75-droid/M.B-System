import { Money } from '../common/money';

/** قواعد عقود العملاء (13م.6أ) — دوال نقية بـ Money (6 خانات HALF_UP)، من غير أي JS Number */
export const CONTRACT_STATUSES = ['ساري', 'منتهي', 'موقوف', 'ملغي'] as const;
export const VO_STATUSES = ['مسودة', 'قيد الاعتماد', 'معتمد', 'مرفوض', 'ملغي'] as const;

/** القيمة الحالية = الأصلية + مجموع أوامر التغيير المعتمدة */
export function currentValue(original: string, approved: string[]): string {
  return Money.of(original).plus(Money.sum(approved)).round().toFixed();
}
export const isNegative = (v: string) => Money.of(v).isNegative();

/** الانتقالات المسموحة لحالة العقد: ملغي نهائي، والباقي بينهم بحرية معقولة */
const NEXT: Record<string, string[]> = { 'ساري': ['منتهي', 'موقوف', 'ملغي'], 'موقوف': ['ساري', 'منتهي', 'ملغي'], 'منتهي': ['ساري'], 'ملغي': [] };
export const canMoveContract = (from: string, to: string) => (NEXT[from] ?? []).includes(to);

export const year = (d: Date = new Date()) => d.getUTCFullYear();
export const codeOf = (prefix: 'CT' | 'VO', y: number, n: number) => `${prefix}-${y}-${String(n).padStart(5, '0')}`;
