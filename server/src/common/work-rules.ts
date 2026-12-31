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

/** حساب خصم الغياب للموظف: مرتب ثابت، أو خصم أيام الغياب */
export const SALARY_MODES = ['fixed', 'deductAbsence'] as const;
export type SalaryMode = (typeof SALARY_MODES)[number];
export const salaryModeAt = (settings: J | null | undefined, date: unknown): SalaryMode => (ruleAt(settings, 'employeeSalaryMode', date) === 'deductAbsence' ? 'deductAbsence' : 'fixed');

/** نسبة تكلفة يوم توقف المعدة (% من اليومية). رقم ثابت، أو قاعدة بتاريخ سريان لو اتغيّرت */
export const IDLE_PERCENT_DEFAULT = 50;
const idleNum = (v: unknown): number => { const n = Number(v); return v !== undefined && v !== null && v !== '' && Number.isFinite(n) && n >= 0 ? n : IDLE_PERCENT_DEFAULT; };
export interface IdleRule { base: number; history: { from: string; value: number }[]; key: string }
export type IdlePercent = number | IdleRule;
export function idlePercentOf(settings: J | null | undefined): IdlePercent {
  const base = idleNum(settings?.equipmentIdlePercent), history = historyOf(settings, 'equipmentIdlePercent').map((x) => ({ from: x.from, value: idleNum(x.value) }));
  return history.length ? { base, history, key: JSON.stringify([base, history]) } : base;
}
export function idleAt(rule: IdlePercent, date: unknown): number {
  if (typeof rule === 'number') return rule;
  const d = String(date || '').slice(0, 10);
  let v = rule.base;
  for (const x of rule.history) { if (x.from > d) break; v = x.value; }
  return v;
}
/** قيمة ثابتة للمقارنة بين نسخ البيانات (بصمات الحسابات المحفوظة) */
export const idleKey = (rule: IdlePercent | undefined): unknown => (rule && typeof rule === 'object' ? rule.key : rule);

/** قواعد بتسري فورًا (مابتدخلش في مبالغ مترحّلة) */
const intIn = (v: unknown, min: number, max: number, dflt: number): number => { const n = Number(v); return v !== undefined && v !== null && v !== '' && Number.isInteger(n) && n >= min && n <= max ? n : dflt; };
export const LEAVE_DAYS_DEFAULT = 21, RETIREMENT_AGE_DEFAULT = 60;
export const defaultLeaveDays = (settings: J | null | undefined): number => intIn(settings?.defaultLeaveDays, 1, 365, LEAVE_DAYS_DEFAULT);
export const excludeFridays = (settings: J | null | undefined): boolean => !!settings?.leaveExcludeFridays;
export const retirementAge = (settings: J | null | undefined): number => intIn(settings?.retirementAge, 40, 80, RETIREMENT_AGE_DEFAULT);
/** سعر الوقود الافتراضي (نص عشري) أو '' لو مش متحدد */
export const defaultFuelPrice = (settings: J | null | undefined): string => { const v = String(settings?.defaultFuelPrice ?? '').trim(); return /^\d+(\.\d+)?$/.test(v) ? v : ''; };
