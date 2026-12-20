import { Money } from '../common/money';

/**
 * معادلة F-03 للمستخلص التراكمي (قرار م-4 رقم 1، بالمقترح) — دوال نقية بـ Money (6 خانات HALF_UP لكل مبلغ محسوب):
 *   التراكمي        = السابق + الحالي + الإضافات − المستبعد
 *   المحتجز         = التراكمي × نسبة الاحتجاز
 *   الخصم تحت الحساب = التراكمي × نسبة الاستقطاع (يدوي، غير معتمد)
 *   الصافي التراكمي = التراكمي − المحتجز − الخصم تحت الحساب − استرداد المقدم − خصم مكتب العمل − خصم التأمينات − استقطاعات أخرى
 *   مستحق الفترة    = الصافي التراكمي − صافي المستخلصات السابقة
 *   ق.م             = (التراكمي − السابق) × نسبة ق.م (يدوي، غير معتمد) — فوق مستحق الفترة
 *   المطلوب تحصيله   = مستحق الفترة + ق.م
 * مفيش JS Number في أي خطوة.
 */
export interface CertIn { engineVatPct?: string | null; engineWhtPct?: string | null; prevGross: string; prevNet: string; currentWorks: string; extras: string; excluded: string; deductions: string; laborOfficeDeduction?: string; insuranceDeduction?: string; advanceDeduct: string; retentionPct: string; withholdingPct: string; vatPct: string }
export interface CertOut { cumulativeGross: string; retentionAmount: string; withholdingAmount: string; cumulativeNet: string; periodDue: string; vatAmount: string; payable: string; taxUnapproved: boolean }

const r = (m: Money) => m.round();
export function computeCertificate(i: CertIn): CertOut {
  const prevGross = Money.of(i.prevGross);
  const cumGross = r(prevGross.plus(i.currentWorks).plus(i.extras).minus(i.excluded));
  const retention = r(cumGross.percent(i.retentionPct));
  const withholding = r(cumGross.percent(i.withholdingPct));
  const cumNet = r(cumGross.minus(retention).minus(withholding).minus(i.advanceDeduct).minus(i.deductions).minus(i.laborOfficeDeduction ?? '0').minus(i.insuranceDeduction ?? '0'));
  const periodDue = r(cumNet.minus(i.prevNet));
  const vat = r(r(cumGross.minus(prevGross)).percent(i.vatPct));
  return {
    cumulativeGross: cumGross.toFixed(), retentionAmount: retention.toFixed(), withholdingAmount: withholding.toFixed(), cumulativeNet: cumNet.toFixed(),
    periodDue: periodDue.toFixed(), vatAmount: vat.toFixed(), payable: r(periodDue.plus(vat)).toFixed(),
    // النسبة (ق.م أو الخصم تحت الحساب) المطابقة لنسبة المحرك المعتمدة مش «غير معتمدة»
    taxUnapproved: (!Money.of(i.withholdingPct).isZero() && !(i.engineWhtPct != null && Money.of(i.withholdingPct).cmp(i.engineWhtPct) === 0)) || (!Money.of(i.vatPct).isZero() && !(i.engineVatPct != null && Money.of(i.vatPct).cmp(i.engineVatPct) === 0)),
  };
}
export const codeOf = (y: number, n: number) => `CC-${y}-${String(n).padStart(5, '0')}`;
export const year = (d: Date = new Date()) => d.getUTCFullYear();
export const APPROVED_STATES = ['معتمد', 'محصّل جزئياً', 'محصّل'];
