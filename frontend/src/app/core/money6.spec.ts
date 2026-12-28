import { diff6, micro, plain6, show2, show6, sum6 } from './money6';

describe('money6: exact form totals', () => {
  it('adds six decimals exactly, where floats drift', () => {
    expect(show6(sum6(['0.1', '0.2']))).toBe('0.30');
    expect(show6(sum6(['12345678901234.123456', '0.000001']))).toBe('12,345,678,901,234.123457');
    expect(sum6(['0.000001', '0.000001'])).toBe(2n);
  });
  it('tells a one-millionth imbalance from a balanced entry', () => {
    const debit = sum6(['100.000001'])!, credit = sum6(['100'])!;
    expect(debit === credit).toBe(false);
    expect(show6(debit - credit)).toBe('0.000001');
  });
  it('rounds shown amounts to two decimals, half up', () => {
    expect([show2(micro('1234.565')), show2(micro('-0.005')), show2(micro('156800.5')), show2(null)]).toEqual(['1,234.57', '-0.01', '156,800.50', '—']);
  });
  it('rejects malformed amounts and treats empty as zero', () => {
    expect([micro(''), micro(' '), micro(undefined)]).toEqual([0n, 0n, 0n]);
    expect([micro('1,5'), micro('abc'), micro('1.1234567')]).toEqual([null, null, null]);
    expect(show6(sum6(['1', 'x']))).toBe('—');
  });
  it('formats differences and input values', () => {
    expect([diff6('10.00', '12.50'), diff6('5', '5')]).toEqual(['-2.50', '0.00']);
    expect([plain6('12.345678'), plain6('100.000000'), plain6('0.000000')]).toEqual(['12.345678', '100', '']);
  });
});
