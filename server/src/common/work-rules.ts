/**
 * «قواعد العمل» اللي بتدخل في الحساب (مستند settings) — مصدر واحد لكل القراءات.
 * القاعدة اللي بتغيّر فلوس بتتغيّر **من تاريخ سريان**: القيمة الأصلية في الحقل نفسه، والتغييرات بعدها في `<الحقل>History` بشكل [{ from, value }].
 * اليوم اللي قبل أول تاريخ سريان بيتحسب بالقيمة الأصلية، فالفترات المقفولة والمستحقات المرحّلة مابتتغيّرش.
 */
type J = Record<string, unknown>;
export interface DatedValue<T = unknown> { from: string; value: T }
export const WORK_DAYS_DEFAULT = 26;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** تغييرات القاعدة مرتّبة من الأقدم للأحدث (السطور الغلط بتتساب) */
export function historyOf(settings: J | null | undefined, key: string): DatedValue[] {
  const h = settings?.[`${key}History`];
  return (Array.isArray(h) ? (h as DatedValue[]) : []).filter((x) => x && DAY.test(String(x.from))).sort((a, b) => a.from.localeCompare(b.from));
}
/** قيمة القاعدة في يوم معيّن */
export function ruleAt(settings: J | null | undefined, key: string, date: unknown): unknown {
  let v = settings?.[key];
  const d = String(date || '').slice(0, 10);
  for (const x of historyOf(settings, key)) { if (x.from > d) break; v = x.value; }
  return v;
}
/** إضافة تغيير بتاريخ سريان (نفس التاريخ = استبدال) */
export function withChange(settings: J, key: string, from: string, value: unknown): DatedValue[] {
  return [...historyOf(settings, key).filter((x) => x.from !== from), { from, value }].sort((a, b) => a.from.localeCompare(b.from));
}
export const workDaysAt = (settings: J | null | undefined, date: unknown): number => Number(ruleAt(settings, 'workDaysPerMonth', date)) || WORK_DAYS_DEFAULT;
