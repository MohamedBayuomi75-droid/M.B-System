import { Money } from '../common/money';

/** مستخلص مقاول الباطن: أعمال الفترة = Σ(الكمية × السعر)؛ المحتجز والخصم وق.م على أعمال الفترة (6 خانات HALF_UP). */
export interface ExtractOut { lineValues: string[]; works: string; retentionAmount: string; withholdingAmount: string; vatAmount: string; payable: string; taxUnapproved: boolean }

export function computeExtract(lines: { qty: string; price: string }[], retentionPct: string, withholdingPct: string, vatPct: string, engine?: { vat?: string | null; wht?: string | null }): ExtractOut {
  const values = lines.map((l) => Money.of(l.qty).times(l.price).round());
  const works = Money.sum(values).round();
  const retention = works.percent(retentionPct).round();
  const wht = works.percent(withholdingPct).round();
  const vat = works.percent(vatPct).round();
  return {
    lineValues: values.map((v) => v.toFixed()), works: works.toFixed(), retentionAmount: retention.toFixed(), withholdingAmount: wht.toFixed(),
    vatAmount: vat.toFixed(), payable: works.minus(retention).minus(wht).plus(vat).round().toFixed(),
    taxUnapproved: (!Money.of(withholdingPct).isZero() && !(engine?.wht != null && Money.of(withholdingPct).cmp(engine.wht) === 0)) || (!Money.of(vatPct).isZero() && !(engine?.vat != null && Money.of(vatPct).cmp(engine.vat) === 0)), // النسبة المطابقة للمعتمدة مش «غير معتمدة»
  };
}
export const overContract = (contractQty: string, previous: string, current: string): boolean => Money.of(previous).plus(current).cmp(contractQty) > 0;
export const CONTRACT_STATUSES = ['مسودة', 'ساري', 'منتهي', 'ملغي'] as const;
export const CONTRACT_MOVES: Record<string, string[]> = { 'مسودة': ['ساري', 'ملغي'], 'ساري': ['منتهي', 'ملغي'], 'منتهي': ['ساري'], 'ملغي': [] };
