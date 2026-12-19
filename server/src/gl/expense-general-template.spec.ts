import { templateOf } from './posting-templates';

describe('expense-general template (site petty expenses not tied to a person)', () => {
  const t = templateOf('expense-general')!;
  const ctx = { adminCc: 'cc-admin', ccByProjectId: () => null, ccByProjectName: (n: string) => (n === 'مشروع أ' ? 'cc-a' : null) } as never;
  type Out = { lines: { key?: string; cc?: string; debit?: { toFixed: (n: number) => string }; credit?: { toFixed: (n: number) => string } }[] };

  it('debits site expenses on the project cost center and credits the site cash box', () => {
    const r = t.build({ id: 'x1', date: '2027-02-01', type: 'نثريات', amount: 1250.5, project: 'مشروع أ' } as never, ctx) as Out;
    expect(r.lines.map((l) => [l.key, l.cc ?? '', l.debit?.toFixed(2) ?? '', l.credit?.toFixed(2) ?? ''])).toEqual([['cost.site_misc', 'cc-a', '1250.50', ''], ['cash.sites', '', '', '1250.50']]);
  });

  it('falls back to the admin cost center when the project is unknown', () => {
    const r = t.build({ id: 'x2', date: '2027-02-01', type: 'نثريات', amount: 10 } as never, ctx) as Out;
    expect(r.lines[0].cc).toBe('cc-admin');
  });

  it('leaves person advances and equipment expenses to their own templates, and zero amounts out', () => {
    for (const d of [{ personId: 'w1', personKind: 'worker', amount: 5 }, { equipmentId: 'e1', amount: 5 }, { amount: 0 }]) {
      expect('skip' in t.build({ ...d, date: '2027-02-01' } as never, ctx)).toBe(true);
    }
    expect('skip' in templateOf('expense-advance')!.build({ type: 'نثريات', amount: 5, date: '2027-02-01' } as never, {} as never)).toBe(true);
  });
});
