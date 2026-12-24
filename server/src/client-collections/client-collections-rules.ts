import { Money } from '../common/money';

/** قواعد التحصيل (نقية بـ Money): المتبقي على المستخلص، وحالته بعد التحصيل */
/** كل طريقة ليها أثر معروف في الدفتر («أخرى» اتشالت من التسجيل الجديد: كانت بتتحفظ من غير أي قيد) */
export const METHODS = ['تحويل بنكي', 'شيك', 'نقدي', 'دفعة مقدمة'] as const;
export const ADVANCE = 'دفعة مقدمة';
export const codeOf = (y: number, n: number) => `CR-${y}-${String(n).padStart(5, '0')}`;
export const year = (d: Date = new Date()) => d.getUTCFullYear();
export const remaining = (payable: string, collected: string): string => Money.of(payable).minus(collected).round().toFixed();
/** حالة المستخلص حسب المحصّل: 0 = معتمد، جزء = محصّل جزئياً، كامل = محصّل */
export function certStatus(payable: string, collected: string): 'معتمد' | 'محصّل جزئياً' | 'محصّل' {
  const c = Money.of(collected);
  if (c.isZero()) return 'معتمد';
  return c.cmp(Money.of(payable)) >= 0 ? 'محصّل' : 'محصّل جزئياً';
}
