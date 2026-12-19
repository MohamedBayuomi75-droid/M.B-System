import { templateOf, PostCtx } from './posting-templates';

const ctx = { ccByProjectName: () => 'CC1', ccByProjectId: () => 'CC1', adminCc: 'ADM', equipmentCc: null, treasuryAccount: () => null } as unknown as PostCtx;
const build = (d: Record<string, unknown>) => templateOf('cost')!.build(d, ctx) as { lines: { debit?: { toFixed(): string }; credit?: { toFixed(): string } }[] };

describe('cost posting template (v2): no whole-pound rounding', () => {
  it('is version 2', () => { expect(templateOf('cost')!.version).toBe(2); });
  it('keeps piasters on a single amount', () => {
    const b = build({ date: '2027-01-12', projectId: 'p1', amount: 125.5, item: 'نثريات' });
    expect(b.lines[0].debit!.toFixed()).toBe('125.500000');
    expect(b.lines[1].credit!.toFixed()).toBe('125.500000');
  });
  it('sums fractional lines exactly (no float drift)', () => {
    const b = build({ date: '2027-01-12', projectId: 'p1', lines: [{ item: 'أ', amount: 0.1 }, { item: 'ب', amount: 0.2 }, { item: 'ج', amount: '10.25' }] });
    expect(b.lines[0].debit!.toFixed()).toBe('10.550000');
    expect(b.lines[1].credit!.toFixed()).toBe('10.550000');
  });
  it('skips a zero amount', () => { expect(build({ date: '2027-01-12', amount: 0 })).toHaveProperty('skip'); });
});
