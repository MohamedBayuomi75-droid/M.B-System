import { describe, expect, it } from 'vitest';
import { compactMoneyText } from './ui-enhancer.service';

describe('compactMoneyText — عرض مختصر للمبالغ (تقريب نصّي HALF_UP)', () => {
  it('بيقرّب لخانتين من غير Number', () => {
    expect(compactMoneyText('1234.567891')).toBe('1234.57');
    expect(compactMoneyText('0.004999')).toBe('0.00');
    expect(compactMoneyText('0.005000')).toBe('0.01');
    expect(compactMoneyText('999.995000')).toBe('1000.00');
    expect(compactMoneyText('10.100000')).toBe('10.10');
  });
  it('بيحافظ على الأرقام العربية والفواصل والإشارة والملحقات', () => {
    expect(compactMoneyText('١٬٢٣٤٫٥٦٧٨٩٠')).toBe('١٬٢٣٤٫٥٧');
    expect(compactMoneyText('⁦-1,234.567000⁩')).toBe('⁦-1,234.57⁩');
    expect(compactMoneyText('٠٫٠٠٠٠٠٠ ج.م')).toBe('٠٫٠٠ ج.م');
  });
  it('مابيلمسش اللي مش مبلغ بخانات زيادة', () => {
    expect(compactMoneyText('12.5')).toBeNull();
    expect(compactMoneyText('1,234.56')).toBeNull();
    expect(compactMoneyText('45')).toBeNull();
    expect(compactMoneyText('1.2345 / 3.0000')).toBeNull();
  });
});
