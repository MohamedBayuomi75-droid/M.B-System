import { Money } from '../common/money';
import { bucketOf, cover, fifo, settle, summarize } from './open-items-rules';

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

  it('مستندات الطرف بتوصل لرصيده بالظبط: الزيادة بتقفل الأقدم، والنقص ظاهر لوحده، والرصيد السالب فلوس للطرف التاني', () => {
    const docs = [item('2027-02-01', '80'), item('2027-01-01', '100')];
    const of = (net: string) => { const r = settle(docs, Money.of(net)); return [r.rows.map((x) => [x.date, x.amount]), r.rest, r.credit]; };
    expect(of('180')).toEqual([[['2027-01-01', '100.000000'], ['2027-02-01', '80.000000']], '0.000000', '0.000000']);
    expect(of('59.5')).toEqual([[['2027-02-01', '59.500000']], '0.000000', '0.000000']);
    expect(of('200.25')).toEqual([[['2027-01-01', '100.000000'], ['2027-02-01', '80.000000']], '20.250000', '0.000000']);
    expect([of('0'), of('-7.5')]).toEqual([[[], '0.000000', '0.000000'], [[], '0.000000', '7.500000']]);
  });

  it('الفلوس اللي لينا عند الطرف من أول الدفعات في الترتيب لحد ما تكمّل، واللي مالوش دفعة لوحده', () => {
    const pays = [item('2027-03-06', '400'), item('2027-03-03', '900')];
    const of = (amount: string) => { const r = cover(pays, amount); return [r.rows.map((x) => [x.date, x.amount]), r.rest]; };
    expect(of('300')).toEqual([[['2027-03-06', '300.000000']], '0.000000']);
    expect(of('500')).toEqual([[['2027-03-06', '400.000000'], ['2027-03-03', '100.000000']], '0.000000']);
    expect(of('1300.5')).toEqual([[['2027-03-06', '400.000000'], ['2027-03-03', '900.000000']], '0.500000']);
    expect(of('0')).toEqual([[], '0.000000']);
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
