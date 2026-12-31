import { Money } from '../common/money';
import { templateOf, PostCtx } from './posting-templates';

const ctx = { ccByProjectName: (n: string) => (n ? 'CC-' + n : null), ccByProjectId: () => null, adminCc: 'ADM', equipmentCc: 'EQ', treasuryAccount: () => null } as unknown as PostCtx;

describe('person costs are booked once, through the monthly accrual', () => {
  it('cost template skips a cost that sits on a person or equipment', () => {
    expect(templateOf('cost')!.version).toBe(3);
    expect(templateOf('cost')!.build({ date: '2027-01-12', personKind: 'worker', personId: 'w1', amount: 100 }, ctx)).toHaveProperty('skip');
  });
  it('accrual debits the cost part on its project, bonuses on admin, payable unchanged', () => {
    const d = { kind: 'worker', personId: 'w1', name: 'عامل', month: '2027-01', date: '2027-01-31', net: Money.of('1000'), base: Money.of('700'), extras: Money.of('300'), deductions: Money.zero(), advances: Money.zero(),
      byProject: new Map([['برج', Money.of('700')]]), costsByProject: new Map([['برج', Money.of('250')]]) };
    const b = templateOf('labor-accrual')!.build(d as never, ctx) as { lines: { cc?: string; debit?: Money; credit?: Money }[] };
    expect(templateOf('labor-accrual')!.version).toBe(4);
    expect(b.lines.map((l) => [l.cc ?? null, l.debit?.toFixed(2) ?? null, l.credit?.toFixed(2) ?? null])).toEqual([
      ['CC-برج', '700.00', null], ['CC-برج', '250.00', null], ['ADM', '50.00', null], [null, null, '1000.00']]);
  });
  // الدفعة 4: المشرف والسائق على حسابهم (5122)، والعامل على 5121، والموظف على 6111. الخصم بيقلّل نفس الحساب
  it.each([['worker', 'cost.labor'], ['driver', 'cost.site_staff'], ['supervisor', 'cost.site_staff'], ['employee', 'expense.admin_salaries']])('every wage line of a %s goes to %s', (kind, key) => {
    const d = { kind, personId: 'p1', name: 'شخص', month: '2027-01', date: '2027-01-31', net: Money.of('880'), base: Money.of('700'), extras: Money.of('300'), deductions: Money.of('120'), advances: Money.of('20'),
      byProject: new Map([['برج', Money.of('700')]]), costsByProject: new Map([['برج', Money.of('250')]]) };
    const b = templateOf('labor-accrual')!.build(d as never, ctx) as { lines: { key?: string; debit?: Money; credit?: Money }[] };
    const payable = kind === 'employee' ? 'payroll.employees_payable' : 'payroll.workers_payable';
    expect([...new Set(b.lines.map((l) => l.key))]).toEqual([key, payable]);
    const net = (k: string) => Money.sum(b.lines.filter((l) => l.key === k).map((l) => (l.debit ?? Money.zero()).minus(l.credit ?? Money.zero()).toFixed())).toFixed(2);
    // المستحق كله قبل السلفة: السلفة بتتخصم وقت الصرف باللي اتحدد بس
    expect([net(key), net(payable)]).toEqual(['900.00', '-900.00']);
  });
});
