import { describe, expect, it } from 'vitest';
import { buildRows, parseCellNumber } from './report-export';

describe('parseCellNumber (backlog #7)', () => {
  it('reads plain, grouped, negative and Arabic-digit numbers with their decimals', () => {
    expect(parseCellNumber('1250')).toEqual({ n: 1250, dec: 0 });
    expect(parseCellNumber('1,250.50')).toEqual({ n: 1250.5, dec: 2 });
    expect(parseCellNumber('1000.123456')).toEqual({ n: 1000.123456, dec: 6 });
    expect(parseCellNumber('-75.5')).toEqual({ n: -75.5, dec: 1 });
    expect(parseCellNumber('١٢٣٫٤٥')).toEqual({ n: 123.45, dec: 2 });
    expect(parseCellNumber('0.5')).toEqual({ n: 0.5, dec: 1 });
  });
  it('keeps codes, leading zeros, long digit strings, dates and text as text', () => {
    for (const v of ['007', 'WRK-001', '2027-03-01', '12/03/2027', 'abc', '1,2', '', '1,25.5', '12345678901234567', '٪', '12%'])
      expect(parseCellNumber(v)).toBeNull();
  });
});

describe('buildRows (backlog #7)', () => {
  const head = ['الكود', 'الاسم', 'المبلغ', 'الأيام', 'ملاحظات'];
  it('turns fully numeric columns into numbers (SUM-able) with their max decimals; code/text columns stay text', () => {
    const r = buildRows(head, [['001', 'أحمد', '1,000.50', '3', ''], ['002', 'سعيد', '250.123456', '', '10']]);
    expect(r.rows[0]).toEqual(['001', 'أحمد', 1000.5, 3, '']);
    expect(r.rows[1]).toEqual(['002', 'سعيد', 250.123456, '', 10]);
    expect(r.decimals).toEqual([null, null, 6, 0, 0]);
  });
  it('a column with any non-numeric cell stays text entirely (no partial conversion)', () => {
    const r = buildRows(['القيمة'], [['10'], ['غير محدد']]);
    expect(r.rows).toEqual([['10'], ['غير محدد']]);
  });
  it('explicit numCols convert those columns even for numbers passed as numbers', () => {
    const r = buildRows(['أ', 'ب'], [['x', 5.5], ['y', '7.25']], [1]);
    expect(r.rows).toEqual([['x', 5.5], ['y', 7.25]]);
    expect(r.decimals[1]).toBe(2);
  });
  it('does not touch amounts: 15-digit-safe values round-trip exactly', () => {
    const r = buildRows(['المبلغ'], [['123456789.123456']]);
    expect(String(r.rows[0][0])).toBe('123456789.123456');
  });
});
