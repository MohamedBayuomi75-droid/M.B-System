import { templateOf } from './posting-templates';

describe('stock-issue template and raw-material conversions', () => {
  it('skips an issue that is half of a conversion (inventory to inventory, no journal)', () => {
    const t = templateOf('stock-issue')!;
    const r = t.build({ type: 'out', qty: 2, unitCost: 5, date: '2027-04-01', conversionId: 'MV-0009' } as never, {} as never);
    expect('skip' in r).toBe(true);
    expect('skip' in r && r.skip).toMatch(/قالبه لوحده/);
  });
});
