import { cashRows, incomeRows, lastYear } from './statement-rows';

describe('statement rows', () => {
  const s = (code: string, total: string, previous?: string) => ({ groups: [{ code, name: 'بند', total, previous }], total, previous });
  it('shows project gross profit before overheads, then net profit', () => {
    const rows = incomeRows({ income: { companyLayout: { revenue: s('41', '100.00'), costs: s('51', '60.00'), grossProfit: '40.00', expenses: s('61', '55.00'), netProfit: '-15.00' } } });
    expect(rows.filter((r) => r.id).map((r) => [r.id, r.amount])).toEqual([['glIsRevenue', '100.00'], ['glIsCosts', '60.00'], ['glIsGross', '40.00'], ['glIsExpenses', '55.00'], ['glIsNet', '-15.00']]);
    expect(rows.at(-1)!.label).toBe('صافي الخسارة');
    expect(rows.every((r) => r.change === undefined)).toBe(true);
  });
  it('adds the exact change when comparing two periods', () => {
    const rows = cashRows({ sections: [{ key: 'operating', name: 'الأنشطة التشغيلية', total: '10.00', previous: '12.50', lines: [] }], netChange: '10.00', opening: '1.00', closing: '11.00', previous: { netChange: '12.50', opening: '0.00', closing: '12.50' } });
    expect(rows.find((r) => r.id === 'glCfOperating')!.change).toBe('-2.50');
    expect(rows.find((r) => r.id === 'glCfClosing')!.change).toBe('-1.50');
  });
  it('same period last year', () => { expect([lastYear('2028-02-29'), lastYear('2027-01-31'), lastYear('')]).toEqual(['2027-02-28', '2026-01-31', '']); });
});
