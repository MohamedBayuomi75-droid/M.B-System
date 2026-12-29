import { plain } from './legacy-format';
import { formatMoney } from './money';
import { micro, show6 } from './money6';

/** أرقام نوافذ الدفع قبل الحفظ (تنبيه بس، والسيرفر هو الحكم): جمع وطرح بأعداد صحيحة من غير كسور عائمة */

/** المبلغ المكتوب بأرقام عربي أو إنجليزي؛ null لو فاضي أو مكتوب غلط. الأشخاص بيتدفع لهم بالقرش (خانتين)، وباقي المستندات بخانات رصيدها */
export function typed(v: unknown, places = 2): bigint | null {
  const t = plain(v), m = /^\d{1,14}(?:\.(\d{1,6}))?$/.exec(t);
  return m && (m[1] ?? '').length <= places ? micro(t) : null;
}
/** للإرسال ولخانة الكتابة: 1234.50 (وبكل الخانات لو أكتر من اتنين) */
export const exact = (n: bigint): string => show6(n).replace(/,/g, '');
/** للعرض: 1,234.50 */
export const cash = (n: bigint): string => formatMoney(exact(n));
export const amountOf = (v: string | null | undefined): bigint => micro(v) ?? 0n;
/** لأقرب قرش: كسر أقل من نص قرش معناه مفيش باقي */
export function rounded(v: string | bigint): bigint { const n = typeof v === 'bigint' ? v : amountOf(v), a = ((n < 0n ? -n : n) + 5000n) / 10000n * 10000n; return n < 0n ? -a : a; }

export interface PayLine { key: string; payable: string; text: string }
/** bad: صفر أو مكتوب غلط · over: الزيادة عن الباقي لكل شخص (سلفة) · after: المتاح بعد الدفع · short: العجز في الخزنة */
export function checkPay(lines: readonly PayLine[], available: string | null | undefined) {
  const bad: string[] = [], over = new Map<string, bigint>();
  let total = 0n;
  for (const l of lines) {
    const n = typed(l.text); if (!n) { bad.push(l.key); continue; }
    total += n;
    const more = n - amountOf(l.payable); if (more > 0n) over.set(l.key, more);
  }
  const after = available === null || available === undefined ? null : amountOf(available) - total;
  return { total, bad, over, after, short: after !== null && after < 0n ? -after : null };
}

export interface SpreadLine { id: string; remaining: string; checked?: boolean; amount?: string }
/** توزيع دفعة المورد على فواتيره: sum الموزّع، وrest الباقي من غير فاتورة (سالب = التوزيع أكبر من المبلغ) */
export function spread(amount: unknown, lines: readonly SpreadLine[]): { sum: bigint; rest: bigint; bad: boolean } {
  let sum = 0n, bad = false;
  for (const l of lines) if (l.checked) { const n = typed(l.amount, 6); if (!n || n > amountOf(l.remaining)) bad = true; sum += n ?? 0n; }
  return { sum, rest: (typed(amount, 6) ?? 0n) - sum, bad };
}
