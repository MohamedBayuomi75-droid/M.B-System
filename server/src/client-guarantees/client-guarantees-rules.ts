import { THRESHOLD_DEFAULTS } from '../common/alert-periods';
import { Money } from '../common/money';

export const TYPES = ['ضمان ابتدائي (مناقصة)', 'ضمان دفعة مقدمة', 'ضمان حسن تنفيذ', 'ضمان أعمال صيانة', 'ضمان نهائي', 'ضمان احتجاز', 'خطاب ضمان بنكي', 'أخرى'] as const;
export const TENDER_TYPE = TYPES[0];
export const PENDING = 'بانتظار الاعتماد';
/** حسابات المصادرة وتسييل الخطاب الوارد اللي المستخدم بيختار منها */
export const SEIZE_ACCOUNTS = [{ key: 'expense.penalties', label: '6512 غرامات وجزاءات' }, { key: 'cost.guarantee_fees', label: '5161 مصاريف خطابات الضمان (على المشروع)' }] as const;
export const INCOME_ACCOUNTS = [{ key: 'income.compensation', label: '4216 تعويضات محصّلة' }, { key: 'income.misc', label: '4213 إيرادات متنوعة' }] as const;
export const RECEIVED_TYPES = ['ضمان نهائي / حسن تنفيذ', 'ضمان دفعة مقدمة', 'ضمان ابتدائي', 'ضمان أعمال صيانة', 'أخرى'] as const;
export const isDate = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(d)) && new Date(d).toISOString().slice(0, 10) === d;
export const codeOf = (y: number, n: number) => `GR-${y}-${String(n).padStart(5, '0')}`;
export const year = (d: Date = new Date()) => d.getUTCFullYear();
export const todayISO = () => new Date().toISOString().slice(0, 10);

export const isLive = (status: string) => status === 'ساري' || status === 'قيد التجديد';
/** الحالة المعروضة: الساري/قيد التجديد اللي تاريخ انتهائه عدّى = «منتهي» من غير تعديل البيانات */
export function effStatus(status: string, expiry: string | null, today = todayISO()): string {
  return isLive(status) && expiry && String(expiry).slice(0, 10) < today ? 'منتهي' : status;
}
export function daysUntil(expiry: string | null, today = todayISO()): number | null {
  if (!expiry) return null;
  return Math.round((Date.parse(String(expiry).slice(0, 10) + 'T00:00:00Z') - Date.parse(today + 'T00:00:00Z')) / 86400000);
}
export interface Totals { live: string; liveCount: number; expired: string; expiredCount: number; soon: number; released: string; seized: string }
export function totals(rows: { amount: string; status: string; expiry_date: string | null }[], today = todayISO(), soonDays = THRESHOLD_DEFAULTS.guaranteeSoonDays): Totals {
  let live = Money.zero(), expired = Money.zero(), released = Money.zero(), seized = Money.zero();
  let liveCount = 0, expiredCount = 0, soon = 0;
  for (const r of rows) {
    const s = effStatus(r.status, r.expiry_date, today);
    if (s === 'ساري' || s === 'قيد التجديد') { live = live.plus(r.amount); liveCount++; const d = daysUntil(r.expiry_date, today); if (d != null && d <= soonDays) soon++; }
    else if (s === 'منتهي') { expired = expired.plus(r.amount); expiredCount++; }
    else if (s === 'محرَّر') released = released.plus(r.amount);
    else if (s === 'مصادَر') seized = seized.plus(r.amount);
  }
  return { live: live.round().toFixed(), liveCount, expired: expired.round().toFixed(), expiredCount, soon, released: released.round().toFixed(), seized: seized.round().toFixed() };
}
