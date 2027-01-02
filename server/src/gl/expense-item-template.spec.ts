import { EXPENSE_ITEM_TEMPLATE } from './expense-item-template';

describe('expense-item template v1 (general expense document, not yet registered)', () => {
  const t = EXPENSE_ITEM_TEMPLATE;
  const ctx = { adminCc: 'cc-admin', ccByProjectId: (id: string) => (id === 'p1' ? 'cc-p1' : null), ccByProjectName: () => null } as never;
  type L = { key?: string; accountId?: string; cc?: string | null; debit?: { toFixed: (n: number) => string }; credit?: { toFixed: (n: number) => string } };
  const rows = (r: unknown) => (r as { lines: L[] }).lines.map((l) => [l.key ?? l.accountId, l.cc ?? '', l.debit?.toFixed(2) ?? '', l.credit?.toFixed(2) ?? '']);
  const doc = { id: 'g1', date: '2027-02-01', description: 'نقل ردم', debitAccountId: 'acc-5151', amount: '12600.00' };

  it('cash from the main treasury, the site custody and the bank map to their account keys', () => {
    expect(rows(t.build({ ...doc, payMethod: 'cash', projectId: 'p1' } as never, ctx))).toEqual([['acc-5151', 'cc-p1', '12600.00', ''], ['cash.main', '', '', '12600.00']]);
    expect(rows(t.build({ ...doc, payMethod: 'sites', projectId: 'p1' } as never, ctx))[1]).toEqual(['cash.sites', '', '', '12600.00']);
    expect(rows(t.build({ ...doc, payMethod: 'bank', projectId: 'p1' } as never, ctx))[1]).toEqual(['bank.current', '', '', '12600.00']);
  });

  it('credit expense uses the chosen payable account and needs it', () => {
    expect(rows(t.build({ ...doc, payMethod: 'credit', creditAccountId: 'acc-2242' } as never, ctx))).toEqual([['acc-5151', 'cc-admin', '12600.00', ''], ['acc-2242', '', '', '12600.00']]);
    expect(t.build({ ...doc, payMethod: 'credit' } as never, ctx)).toEqual({ skip: 'المصروف الآجل محتاج حساب الالتزام', missing: true });
  });

  it('an explicit cost center wins, and a zero, negative or unknown-method document is skipped', () => {
    expect((t.build({ ...doc, payMethod: 'cash', costCenterId: 'cc-x', projectId: 'p1' } as never, ctx) as { lines: L[] }).lines[0].cc).toBe('cc-x');
    for (const d of [{ amount: '0' }, { amount: '-5' }, { payMethod: 'barter' }, { debitAccountId: '' }]) expect('skip' in t.build({ ...doc, payMethod: 'cash', ...d } as never, ctx)).toBe(true);
  });

  it('keeps six decimals exactly and balances', () => {
    const r = t.build({ ...doc, payMethod: 'cash', amount: '10.123456' } as never, ctx) as { lines: L[] };
    expect([r.lines[0].debit!.toFixed(6), r.lines[1].credit!.toFixed(6)]).toEqual(['10.123456', '10.123456']);
  });
});
