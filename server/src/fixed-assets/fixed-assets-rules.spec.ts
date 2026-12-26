import { addMonths, installments, lastDay, monthlyOf, remainingOf, sideOf } from './fixed-assets-rules';

const A = (o: Record<string, unknown> = {}) => ({ cost: '1000', salvage: '100', opening: '0', lifeMonths: 7 as number | null, annualRate: null as string | null, from: '2027-01', ...o });
const run = (a: ReturnType<typeof A>, month: string, done = new Map<string, string>(), floor?: string) => installments(a, done, month, floor).map((x) => [x.month, x.amount.toFixed()]);

describe('straight-line depreciation', () => {
  it('months', () => {
    expect([addMonths('2027-12', 1), addMonths('2027-01', -1), lastDay('2028-02'), lastDay('2027-02')]).toEqual(['2028-01', '2026-12', '2028-02-29', '2027-02-28']);
    expect(['project', 'equipment', 'admin', 'shared', 'supply'].map(sideOf)).toEqual(['ops', 'ops', 'admin', 'admin', 'admin']);
  });
  it('monthly amount by life or by the rate the user typed, 6 decimals HALF_UP', () => {
    expect([monthlyOf(A()).toFixed(), monthlyOf(A({ lifeMonths: null, annualRate: '20' })).toFixed(), monthlyOf(A({ lifeMonths: null })).toFixed()]).toEqual(['128.571429', '15.000000', '0.000000']);
  });
  it('the last instalment takes the rounding remainder and depreciation stops at the salvage value', () => {
    const xs = run(A(), '2030-01');
    expect(xs.length).toBe(7);
    expect(xs[6]).toEqual(['2027-07', '128.571426']);
    expect(xs.reduce((s, x) => s + Number(x[1]), 0).toFixed(6)).toBe('900.000000');
  });
  it('skips months already run, catches up on missed ones, and respects the opening month', () => {
    expect(run(A(), '2027-03', new Map([['2027-02', '128.571429']]))).toEqual([['2027-01', '128.571429'], ['2027-03', '128.571429']]);
    expect(run(A(), '2027-03', new Map(), '2027-03')).toEqual([['2027-03', '128.571429']]);
    expect(run(A(), '2026-12')).toEqual([]);
  });
  it('opening accumulated counts, land has no depreciation', () => {
    expect(run(A({ opening: '800' }), '2027-12')).toEqual([['2027-01', '100.000000']]);
    expect(run(A({ opening: '900' }), '2027-12')).toEqual([]);
    expect(run(A({ lifeMonths: null }), '2027-12')).toEqual([]);
    expect(remainingOf(A({ salvage: '950' }), '200').toFixed()).toBe('0.000000');
  });
});
