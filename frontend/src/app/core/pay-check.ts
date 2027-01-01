import { fmtDate, plain } from './legacy-format';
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
/** الباقي من المستند بعد المبلغ المكتوب: null لو المبلغ فاضي أو صفر أو مكتوب غلط، وصفر لو قد المتبقي أو أكتر */
export function gapOf(remaining: string | null | undefined, amount: unknown): bigint | null { const n = typed(amount, 6); if (!n) return null; const g = amountOf(remaining) - n; return g > 0n ? g : 0n; }
/** لأقرب قرش: كسر أقل من نص قرش معناه مفيش باقي */
export function rounded(v: string | bigint): bigint { const n = typeof v === 'bigint' ? v : amountOf(v), a = ((n < 0n ? -n : n) + 5000n) / 10000n * 10000n; return n < 0n ? -a : a; }

/** مستحق الشخص قبل السلفة، وسلفته المفتوحة */
export interface DueBox { gross: string; advance: string }
/** أكتر خصم مسموح من السلفة: رصيدها أو المستحق، الأقل فيهم */
export function mostDeduct(p: DueBox): bigint { const g = amountOf(p.gross), a = amountOf(p.advance); return g < a ? g : a; }
/** «خصم من السلفة الآن» زي ما اتكتب: الفاضي صفر، وnull لو مكتوب غلط أو أكبر من المسموح */
export function deductOf(p: DueBox, text: unknown): bigint | null { const n = plain(text) ? typed(text) : 0n; return n === null || n > mostDeduct(p) ? null : n; }
/** الصافي اللي يتدفع بعد الخصم */
export const netOf = (p: DueBox, text: unknown): bigint => amountOf(p.gross) - (deductOf(p, text) ?? 0n);
/** العمولة البنكية: الفاضي صفر، وnull لو مكتوبة غلط */
export const feeOf = (text: unknown): bigint | null => (plain(text) ? typed(text) : 0n);

/** zero: معاه خصم من السلفة، فالصفر معناه تسوية من غير فلوس */
export interface PayLine { key: string; payable: string; text: string; zero?: boolean }
/** bad: صفر أو مكتوب غلط · over: الزيادة عن الباقي لكل شخص (سلفة) · after: المتاح بعد الدفع والعمولة · short: العجز في الخزنة */
export function checkPay(lines: readonly PayLine[], available: string | null | undefined, fee = 0n) {
  const bad: string[] = [], over = new Map<string, bigint>();
  let total = 0n;
  for (const l of lines) {
    const n = typed(l.text); if (n === null || (!n && !l.zero)) { bad.push(l.key); continue; }
    total += n;
    const more = n - amountOf(l.payable); if (more > 0n) over.set(l.key, more);
  }
  const after = available === null || available === undefined ? null : amountOf(available) - total - fee;
  return { total, bad, over, after, short: after !== null && after < 0n ? -after : null };
}

/** سطر صغير جنب الدفعة في قوايم الأقسام: الشيك اللي ارتدّ، وعمولة التحويل اللي خرجت معاها */
export function payExtra(p: { bouncedOn?: string | null; chequeBounced?: string | null; bankFee?: string | number | null }): string {
  const bounced = p.bouncedOn || p.chequeBounced, fee = amountOf(String(p.bankFee ?? ''));
  return [bounced ? `الشيك ارتدّ ${fmtDate(bounced)}` : '', fee ? `عمولة ${cash(fee)}` : ''].filter(Boolean).join(' · ');
}

/** توزيع مبلغ على ناس بنسبة اللي لكل واحد، بالقرش: المجموع مظبوط، ومحدش بياخد أكتر من اللي له. null لو صفر أو أكبر من مجموعهم */
export function divide(total: bigint, due: readonly bigint[]): bigint[] | null {
  const PIASTRE = 10000n, sum = due.reduce((a, n) => a + n, 0n);
  if (total <= 0n || total > sum) return null;
  const parts = due.map((n) => total * n / (sum * PIASTRE) * PIASTRE), rest = due.map((n, i) => ({ i, left: total * n - parts[i] * sum }));
  // القروش اللي بتفضل من التقريب: قرش قرش للي كسره أكبر
  let over = total - parts.reduce((a, n) => a + n, 0n);
  for (const r of rest.sort((a, b) => (b.left > a.left ? 1 : b.left < a.left ? -1 : a.i - b.i))) { if (over < PIASTRE) break; parts[r.i] += PIASTRE; over -= PIASTRE; }
  return parts;
}

export interface SpreadLine { id: string; remaining: string; checked?: boolean; amount?: string }
/** توزيع دفعة المورد على فواتيره: sum الموزّع، وrest الباقي من غير فاتورة (سالب = التوزيع أكبر من المبلغ) */
export function spread(amount: unknown, lines: readonly SpreadLine[]): { sum: bigint; rest: bigint; bad: boolean } {
  let sum = 0n, bad = false;
  for (const l of lines) if (l.checked) { const n = typed(l.amount, 6); if (!n || n > amountOf(l.remaining)) bad = true; sum += n ?? 0n; }
  return { sum, rest: (typed(amount, 6) ?? 0n) - sum, bad };
}
