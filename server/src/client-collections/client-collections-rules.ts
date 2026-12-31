import { Money } from '../common/money';
import { DIFFERENCE_KINDS, DIFFERENCES } from '../gl/payment-lines';

/** قواعد التحصيل (نقية بـ Money): المتبقي على المستخلص، وحالته بعد التحصيل */
/** كل طريقة ليها أثر معروف في الدفتر («أخرى» اتشالت من التسجيل الجديد: كانت بتتحفظ من غير أي قيد) */
export const METHODS = ['تحويل بنكي', 'شيك', 'نقدي', 'دفعة مقدمة'] as const;
export const ADVANCE = 'دفعة مقدمة';
export const codeOf = (y: number, n: number) => `CR-${y}-${String(n).padStart(5, '0')}`;
export const year = (d: Date = new Date()) => d.getUTCFullYear();
export const remaining = (payable: string, collected: string): string => Money.of(payable).minus(collected).round().toFixed();
/** حسابات إقفال الفرق للمستند ده: القايمة المقفولة، وضريبة الخصم ممنوعة لو متخصومة فيه أصلاً */
export function closingKinds(withheld: string) {
  const taken = !Money.of(withheld).isZero();
  return DIFFERENCE_KINDS.map((id) => { const blocked = id === 'withholding' && taken; return { id, label: DIFFERENCES[id].label, blocked, reason: blocked ? withheldText(withheld) : '' }; });
}
export const withheldText = (withheld: string) => `المستخلص ده متخصوم منه ضريبة خصم من المنبع ${Money.of(withheld).toFixed(2)}، فمابتتخصمش مرة تانية وقت التحصيل`;
type Refusal = [400 | 409, string, string];
/** الفرق اللي هيتقفل مع التحصيل: المتبقي كله بعد المبلغ. من غير نوع = صفر (تحصيل جزئي)، والرفض = [الحالة، الكود، الرسالة] */
export function closedDifference(i: { kind?: string; expected?: string; amount: string; left: string; withheld: string; onDocument: boolean }): string | Refusal {
  if (!i.kind) return i.expected === undefined ? '0.000000' : [400, 'DIFFERENCE_AMOUNT', 'اختار الفرق هيتقفل على إيه'];
  if (!i.onDocument) return [400, 'DIFFERENCE_NEEDS_DOCUMENT', 'إقفال الفرق بيبقى على مستخلص أو فاتورة — اختار المستند الأول'];
  if (i.expected === undefined) return [400, 'DIFFERENCE_AMOUNT', 'مبلغ الفرق ناقص'];
  const gap = Money.of(i.left).minus(i.amount).round();
  if (gap.isZero()) return [400, 'NO_DIFFERENCE', 'المبلغ قد المتبقي بالظبط — مفيش فرق يتقفل'];
  if (i.kind === 'withholding' && !Money.of(i.withheld).isZero()) return [409, 'WITHHOLDING_TAKEN', withheldText(i.withheld)];
  if (!gap.eq(i.expected)) return [409, 'DIFFERENCE_CHANGED', `المتبقي على المستند اتغيّر: الفرق بقى ${gap.toFixed(2)} — راجع المبلغ واحفظ تاني`];
  return gap.toFixed();
}
/** حالة المستخلص حسب المحصّل: 0 = معتمد، جزء = محصّل جزئياً، كامل = محصّل */
export function certStatus(payable: string, collected: string): 'معتمد' | 'محصّل جزئياً' | 'محصّل' {
  const c = Money.of(collected);
  if (c.isZero()) return 'معتمد';
  return c.cmp(Money.of(payable)) >= 0 ? 'محصّل' : 'محصّل جزئياً';
}
