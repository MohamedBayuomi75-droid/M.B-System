import { bucketOf, fifo, summarize } from './open-items-rules';

describe('الذمم: التخصيص بالأقدم وأعمار الديون', () => {
  const item = (date: string, amount: string, dueDate: string | null = null) => ({ date, dueDate, amount });

  it('الدفعة غير المخصصة بتقفل الأقدم الأول والباقي بيفضل بتاريخه', () => {
    const r = fifo([item('2027-03-01', '50'), item('2027-01-01', '100'), item('2027-02-01', '80')], '120.5');
    expect(r.rows.map((x) => [x.date, x.amount])).toEqual([['2027-02-01', '59.500000'], ['2027-03-01', '50.000000']]);
    expect(r.credit).toBe('0.000000');
  });

  it('الزيادة عن كل المستندات بترجع رصيد دائن', () => {
    expect(fifo([item('2027-01-01', '10')], '25')).toEqual({ rows: [], credit: '15.000000' });
  });

  it('الشريحة من تاريخ الاستحقاق ولو مفيش فمن تاريخ المستند', () => {
    expect(bucketOf('2027-04-01', '2027-03-02', null)).toEqual({ age: 30, bucket: 'd30', overdue: false });
    expect(bucketOf('2027-04-01', '2027-03-01', null)).toEqual({ age: 31, bucket: 'd60', overdue: true });
    expect(bucketOf('2027-04-01', '2027-01-01', null)).toEqual({ age: 90, bucket: 'd90', overdue: true });
    expect(bucketOf('2027-04-01', '2026-12-31', null)).toEqual({ age: 91, bucket: 'over', overdue: true });
    expect(bucketOf('2027-04-01', '2027-01-01', '2027-05-01')).toEqual({ age: 0, bucket: 'd30', overdue: false });
    expect(bucketOf('2027-04-01', '2027-01-01', '2027-03-31')).toEqual({ age: 1, bucket: 'd30', overdue: true });
  });

  it('الإجمالي = مجموع الشرائح بالظبط', () => {
    expect(summarize([{ amount: '0.1', bucket: 'd30' }, { amount: '0.2', bucket: 'over' }])).toEqual({ total: '0.300000', d30: '0.100000', d60: '0.000000', d90: '0.000000', over: '0.200000' });
  });
});
