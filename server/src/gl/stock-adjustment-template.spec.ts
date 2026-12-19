import { Money } from '../common/money';
import { templateOf } from './posting-templates';

describe('stock-adjustment template (inventory count variances)', () => {
  const t = templateOf('stock-adjustment')!;
  const ctx = { adminCc: 'cc-admin' } as never;
  type Out = { date: string; lines: { key?: string; cc?: string; debit?: Money; credit?: Money }[] };
  const build = (d: Record<string, unknown>) => t.build(d as never, ctx) as Out | { skip: string };

  it('shortage: debits the variance account (admin cost center), credits inventory, at the pinned cost', () => {
    const r = build({ type: 'adjust_out', qty: 2, unitCost: 300, date: '2027-04-01', adjustmentKind: 'deficit' }) as Out;
    expect(r.lines.map((l) => [l.key, l.debit?.toFixed(2) ?? '', l.credit?.toFixed(2) ?? ''])).toEqual([['cost.inventory_variance', '600.00', ''], ['inventory.materials', '', '600.00']]);
    expect(r.lines[0].cc).toBe('cc-admin');
  });

  it('surplus is the exact opposite', () => {
    const r = build({ type: 'adjust_in', qty: 1, unitCost: 10, date: '2027-04-01', adjustmentKind: 'increase' }) as Out;
    expect(r.lines.map((l) => [l.key, l.debit?.toFixed(2) ?? '', l.credit?.toFixed(2) ?? ''])).toEqual([['inventory.materials', '10.00', ''], ['cost.inventory_variance', '', '10.00']]);
  });

  it('skips receipts, issues, transfers, invoice-linked adjustments and zero-cost adjustments', () => {
    for (const d of [{ type: 'in', qty: 1, unitCost: 1 }, { type: 'out', qty: 1, unitCost: 1 }, { type: 'transfer', qty: 1 }, { type: 'adjust_in', qty: 1, unitCost: 1, supplierInvoiceId: 'x' }, { type: 'adjust_out', qty: 1, unitCost: 0 }]) {
      expect('skip' in build({ ...d, date: '2027-04-01' })).toBe(true);
    }
  });

  it('the other stock templates leave adjustments to this one', () => {
    expect('skip' in (templateOf('stock-issue')!.build({ type: 'adjust_out', qty: 1, unitCost: 1, date: '2027-04-01' } as never, {} as never))).toBe(true);
  });
});
