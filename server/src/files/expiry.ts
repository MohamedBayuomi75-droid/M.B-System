import { THRESHOLD_DEFAULTS, Thresholds } from '../common/alert-periods';

/** مدد تنبيه انتهاء المستندات (من الإعدادات): «التنبيه المبكر» بيشمل القريب (دوال نقية) */
export const EXPIRY_FILTERS = ['all', 'expired', 'soon', 'later'] as const;
export type ExpiryFilter = (typeof EXPIRY_FILTERS)[number];
export type ExpiryState = 'expired' | 'soon' | 'later';
export type ExpiryPeriods = Pick<Thresholds, 'archiveSoonDays' | 'archiveLaterDays'>;

export const daysLeft = (expiry: string, today: string): number => Math.round((Date.parse(`${expiry}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86400000);
/** آخر يوم في الصلاحية لسه ساري؛ null = مفيش تاريخ أو لسه بدري */
export function expiryState(expiry: string | null, today: string, p: ExpiryPeriods = THRESHOLD_DEFAULTS): ExpiryState | null {
  if (!expiry) return null;
  const n = daysLeft(expiry, today);
  return n < 0 ? 'expired' : n <= p.archiveSoonDays ? 'soon' : n <= p.archiveLaterDays ? 'later' : null;
}
const days = (n: number) => (n === 1 ? 'يوم' : n === 2 ? 'يومين' : `${n} ${n <= 10 ? 'أيام' : 'يوم'}`);
export const expiryText = (n: number): string => (n < 0 ? `انتهى من ${days(-n)}` : n === 0 ? 'ينتهي النهاردة' : `باقي ${days(n)}`);
export const inExpiryFilter = (st: ExpiryState | null, f: ExpiryFilter): boolean => !!st && (f === 'all' || st === f || (f === 'later' && st === 'soon'));
