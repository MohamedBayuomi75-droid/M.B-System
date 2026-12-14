import { adminToken, bearer, createTestApp, newUser, sync, TestApp } from './app';

/** كشف حساب المشرف الكامل (زي صفحة الديسكتوب): المشرف وعماله ومعداته، بفلتر الفترة والمشروع. بيانات صناعية. */
describe('supervisor statement API', () => {
  let t: TestApp;
  let admin: string;
  const D = '/api/v1/dues';
  const up = (collection: string, id: string, set: Record<string, unknown>) => ({ collection, id, op: 'upsert', baseRev: 0, set: { id, ...set } });
  const W = (id: string, pid: string, set: Record<string, unknown>) => up('workerAttendance', id, { personType: 'worker', personKind: 'worker', personId: pid, workerId: pid, status: 'present', days: 1, deduction: 0, ...set });
  const PAY = (id: string, set: Record<string, unknown>) => up('workerPayments', id, { type: 'pay', scope: 'self', notes: '', ...set });
  const get = async (q = '', id = 's1') => (await t.http().get(`${D}/supervisor-statement/${id}${q}`).set(bearer(admin)).expect(200)).body;

  beforeAll(async () => {
    t = await createTestApp();
    admin = await adminToken(t);
    expect((await sync(t, admin, { changes: [
      up('supervisors', 's1', { code: 'SUP-001', name: 'سامي المشرف', status: 'active', dailyWage: 400, departmentId: '__core_supervisors__' }),
      up('workers', 'w1', { code: 'WRK-001', name: 'عامل أول', status: 'active', dailyWage: 100, supervisorId: 's1', departmentId: '__core_workers_temp__' }),
      up('workers', 'w2', { code: 'WRK-002', name: 'بدر الشركة', status: 'active', dailyWage: 200, supervisorId: 's1', departmentId: '__core_workers_perm__' }),
      up('workers', 'w9', { code: 'WRK-009', name: 'عامل مشرف تاني', status: 'active', dailyWage: 999 }),
      up('equipment', 'q1', { code: 'EQ-001', name: 'لودر', status: 'active', supervisorId: 's1', dailyCost: 1000 }),
      up('equipmentDaily', 'ed1', { equipmentId: 'q1', date: '2026-03-02', days: 1, project: 'برج أ' }),
      W('a1', 'w1', { date: '2026-03-01', dayWage: 100, project: 'برج أ' }), W('a2', 'w1', { date: '2026-03-02', dayWage: 100, project: 'برج ب' }),
      W('a3', 'w2', { date: '2026-04-01', dayWage: 200, project: 'برج أ' }), W('a9', 'w9', { date: '2026-03-01', dayWage: 999, project: 'برج أ' }),
      up('workerAttendance', 'b1', { personType: 'supervisor', personId: 's1', supervisorId: 's1', workerId: '', date: '2026-03-01', status: 'present', days: 1, dayWage: 400, project: 'برج أ' }),
      PAY('p1', { personType: 'worker', personId: 'w1', workerId: 'w1', date: '2026-03-05', amount: 50, project: 'برج أ' }),
      PAY('p2', { personType: 'worker', personId: 'w1', workerId: 'w1', date: '2026-03-06', amount: 10 }),
      PAY('p3', { personType: 'supervisor', personId: 's1', workerId: '', date: '2026-03-07', amount: 70, project: 'برج ب' }),
      up('costs', 'cs1', { personKind: 'worker', personId: 'w1', date: '2026-03-03', amount: 25, item: 'مواصلات', project: 'برج ب' }),
      up('expenses', 'ex1', { personKind: 'supervisor', personId: 's1', date: '2026-03-02', amount: 30, project: 'برج أ', notes: 'سلفة' }),
    ] })).status).toBe(200);
  });
  afterAll(async () => t?.close());

  it('totals match the dues table, and the project groups add up to the workers column', async () => {
    const s = await get();
    const row = (await t.http().get(`${D}/table?tab=supervisors`).set(bearer(admin)).expect(200)).body.rows.find((r: { id: string }) => r.id === 's1');
    expect([s.total.due, s.total.bal]).toEqual([String(row.totalDue), String(row.bal)]);
    expect([s.workers.baseDue, s.workers.costs, s.workers.bonus, s.workers.due, s.workers.paid, s.workers.bal]).toEqual(['400', '25', '0', '425', '60', '365']);
    expect([s.own.baseDue, s.own.expenses, s.own.paid, s.own.bal]).toEqual(['400', '30', '70', '300']);
    expect([s.equipment.cost, s.equipment.paid, s.equipment.bal]).toEqual(['1000', '0', '1000']);
    expect([s.total.due, s.total.expenses, s.total.paid, s.total.bal, s.workerCount, s.days]).toEqual(['1825', '30', '130', '1665', 2, 4]);
    expect(s.groups.map((g: { project: string }) => g.project)).toEqual(['برج أ', 'برج ب', 'غير محدد']);
    const sum = (f: string) => s.groups.reduce((a: number, g: { totals: Record<string, string> }) => a + Number(g.totals[f]), 0);
    for (const f of ['baseDue', 'costs', 'due', 'paid', 'bal']) expect([f, sum(f)]).toEqual([f, Number(s.workers[f])]);
    expect(s.ownLogs.map((l: { date: string; net: string }) => [l.date, l.net])).toEqual([['2026-03-01', '400']]);
    expect(s.equipmentLogs.map((l: { name: string; cost: string }) => [l.name, l.cost])).toEqual([['لودر', '1000']]);
    expect(s.expenses.map((e: { amount: string }) => e.amount)).toEqual(['30']);
    expect(s.costs.map((e: { name: string; item: string; amount: string }) => [e.name, e.item, e.amount])).toEqual([['عامل أول', 'مواصلات', '25']]);
    expect(s.projects).toEqual(['برج أ', 'برج ب']);
  });

  it('project and period filters', async () => {
    const a = await get(`?project=${encodeURIComponent('برج أ')}`);
    expect([a.workers.baseDue, a.workers.costs, a.workers.paid, a.own.baseDue, a.own.paid, a.own.expenses, a.equipment.cost]).toEqual(['300', '0', '50', '400', '0', '30', '1000']);
    expect([a.total.bal, a.workerCount, a.groups.length, a.projects.length]).toEqual(['1620', 2, 1, 2]);
    const apr = await get('?from=2026-04-01&to=2026-04-30');
    expect([apr.workerCount, apr.workers.baseDue, apr.own.baseDue, apr.equipment.cost, apr.total.bal, apr.ownLogs.length]).toEqual([1, '200', '0', '0', '200', 0]);
  });

  it('lists days on more than one site, for the supervisor and their workers, whatever the project filter', async () => {
    expect((await get()).multiSite).toEqual([]);
    expect((await sync(t, admin, { changes: [
      W('m1', 'w1', { date: '2026-03-01', dayWage: 100, days: 0.5, project: 'برج ب' }),
      W('m2', 'w2', { date: '2026-04-01', dayWage: 200, status: 'absent', project: 'برج ب' }),
      up('workerAttendance', 'm3', { personType: 'supervisor', personId: 's1', supervisorId: 's1', workerId: '', date: '2026-03-01', status: 'present', days: 1, dayWage: 400, project: '' }),
    ] })).status).toBe(200);
    const want = [
      { date: '2026-03-01', name: 'سامي المشرف (المشرف)', sites: ['برج أ', 'غير محدد'], days: 2 },
      { date: '2026-03-01', name: 'عامل أول', sites: ['برج أ', 'برج ب'], days: 1.5 },
    ];
    expect((await get()).multiSite).toEqual(want);
    expect((await get(`?project=${encodeURIComponent('برج أ')}`)).multiSite).toEqual(want);
    expect((await get('?from=2026-04-01')).multiSite).toEqual([]);
  });

  it('403 before 404/400, and needs the dues page', async () => {
    const clerk = (await newUser(t, admin, 'stmt_clerk', 'custom', { editData: true, pages: [{ page: 'supervisors', view: true, add: true, edit: true, delete: false }] })).token;
    expect((await t.http().get(`${D}/supervisor-statement/s1`).set(bearer(clerk))).status).toBe(403);
    expect((await t.http().get(`${D}/supervisor-statement/none?from=bad`).set(bearer(clerk))).status).toBe(403);
    expect((await t.http().get(`${D}/supervisor-statement/none`).set(bearer(admin))).status).toBe(404);
    expect((await t.http().get(`${D}/supervisor-statement/s1?from=bad`).set(bearer(admin))).status).toBe(400);
    expect((await t.http().get(`${D}/supervisor-statement/s1?from=2026-05-01&to=2026-04-01`).set(bearer(admin))).status).toBe(400);
  });
});
