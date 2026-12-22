import { compRows, compRowsNew, CostCtx, J } from './cost-rules';

/** 11.8: compRowsNew (للمؤشرات) = صفوف comprehensive بالظبط — نفس الأسماء ونفس الترتيب ونفس الجديد — بيانات مولّدة */
describe('compRowsNew = comprehensive rows (names, order, new)', () => {
  const ctx = (): CostCtx => {
    const projects: J[] = [], expenses: J[] = [], att: J[] = [];
    for (let i = 0; i < 40; i++) projects.push({ id: `p${i}`, name: `مشروع ${i}`, budget: i % 3 ? 10000 : 0 });
    for (let i = 0; i < 120; i++) {
      const p = `مشروع ${i % 40}`;
      // تعادلات مقصودة في الجديد (نفس المبلغ لمشاريع كتير) + صفوف القديم بس (السطور صفر والمبلغ لأ) + أسماء نصية مش مسجلة
      if (i % 7 === 0) expenses.push({ id: `x${i}`, project: `قديم بس ${i % 3}`, date: `2026-0${1 + (i % 3)}-12`, amount: 300 + (i % 5) * 50, lines: [{ amount: 0 }] });
      else expenses.push({ id: `x${i}`, project: i % 11 === 0 ? `اسم حر ${i % 4}` : p, date: `2026-0${1 + (i % 3)}-15`, amount: 1000 });
    }
    const workers = [{ id: 'w1', name: 'عامل', dailyWage: 200 }];
    for (let i = 0; i < 30; i++) att.push({ id: `a${i}`, personType: 'worker', personId: 'w1', workerId: 'w1', date: `2026-02-${String(1 + (i % 28)).padStart(2, '0')}`, status: 'present', days: 1, project: `مشروع ${i % 5}` });
    return { projects, people: { worker: workers, supervisor: [], driver: [] }, employees: [], equipment: [], att, flags: new Map(), eqDaily: [], fuelLogs: [], equipmentLogs: [], projectDaily: [],
      expenses, costs: [], invoices: [], suppliers: [], movements: [], items: [], clientInvoices: [{ project: 'مشروع 39', paid: 50 }], idlePercent: 50 };
  };
  for (const [from, to] of [['', ''], ['2026-02-01', '2026-02-28'], ['2026-03-01', '2026-03-31']]) {
    it(`period ${from || 'all'}…${to || 'all'}`, () => {
      const c = ctx();
      const want = compRows(c, '', from, to).sort((a, b) => Number(b.new.total) - Number(a.new.total) || b.legacy.total - a.legacy.total);
      const got = compRowsNew(c, from, to);
      expect(want.some((r) => !Number(r.new.total) && !r.collected)).toBe(true); // فيه صفوف ظاهرة بالقديم بس
      expect(got.map((r) => [r.name, r.registered, r.collected, r.new])).toEqual(want.map((r) => [r.name, r.registered, r.collected, r.new]));
    });
  }
});

/** تعريف معتمد (2026-12-13): «المصاريف» اللي على شخص سلفة بتتخصم من قبضه، مش تكلفة زيادة على المشروع. مصروف المعدة تكلفة حقيقية. */
describe('project cost: person advances are not cost', () => {
  const ctx = (): CostCtx => {
    const projects: J[] = [{ id: 'p', name: 'مشروع', budget: 0 }];
    const workers = [{ id: 'w1', name: 'عامل', dailyWage: 1500 }];
    const att = [{ id: 'a1', personType: 'worker', personId: 'w1', workerId: 'w1', date: '2026-02-01', status: 'present', days: 1, project: 'مشروع' }];
    const expenses: J[] = [
      { id: 'adv', project: 'مشروع', date: '2026-02-01', personKind: 'worker', personId: 'w1', amount: 100 },
      { id: 'eq', project: 'مشروع', date: '2026-02-01', personKind: 'equipment', personId: 'e1', amount: 40 },
      { id: 'free', project: 'مشروع', date: '2026-02-01', amount: 7 },
    ];
    return { projects, people: { worker: workers, supervisor: [], driver: [] }, employees: [], equipment: [], att, flags: new Map(), eqDaily: [], fuelLogs: [], equipmentLogs: [], projectDaily: [],
      expenses, costs: [], invoices: [], suppliers: [], movements: [], items: [], clientInvoices: [], idlePercent: 50 };
  };
  it('counts the wage once and keeps real expenses (equipment, unassigned)', () => {
    const [row] = compRowsNew(ctx());
    expect([row.new.labor, row.new.expenses, row.new.total]).toEqual(['1500', '47', '1547']);
  });
});

describe('project cost: partly received supplier invoice', () => {
  const ctx = (movements: J[]): CostCtx => ({ projects: [{ id: 'p', name: 'مشروع', budget: 0 }], people: { worker: [], supervisor: [], driver: [] }, employees: [], equipment: [], att: [], flags: new Map(), eqDaily: [], fuelLogs: [], equipmentLogs: [], projectDaily: [],
    expenses: [], costs: [], suppliers: [], items: [], clientInvoices: [], idlePercent: 50, movements,
    invoices: [{ id: 'i', project: 'مشروع', date: '2026-02-01', quantity: '10', unitPrice: '100', totalInvoice: 1140, netInvoice: 1140 }] });
  const suppliers = (m: J[]) => compRowsNew(ctx(m))[0]?.new.suppliers ?? '0';
  const got = (qty: number) => ({ id: 'm' + qty, type: 'in', supplierInvoiceId: 'i', invoiceLine: 0, qty, unitCost: 100 });
  it('a return counts against the project only for what never left the warehouse', () => {
    const c = ctx([got(4), got(6), { id: 'o', type: 'out', supplierReturnId: 'r', supplierInvoiceId: 'i', qty: 3, unitCost: 90, invoicePrice: 100 }]);
    c.invoices.push({ id: 'r', project: 'مشروع', date: '2026-02-02', isReturn: true, linkedInvoiceId: 'i', quantity: '5', unitPrice: '100', totalInvoice: 500, netInvoice: 500 });
    expect(compRowsNew(c)[0].new.suppliers).toBe('-200');
  });
  it('keeps the part that has not reached the warehouse', () => {
    expect([suppliers([]), suppliers([got(4)]), suppliers([got(4), got(6)])]).toEqual(['1140', '684', '0']);
  });
});
