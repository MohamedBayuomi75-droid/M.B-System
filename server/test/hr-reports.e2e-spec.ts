import { adminToken, bearer, createTestApp, newUser, sync, TestApp } from './app';

/**
 * 13م.4هـ (DEC-0156 م-2، ق-4): تقارير الموارد البشرية محسوبة في السيرفر من نفس السجلات. قراءة بس.
 * المبالغ نصوص بـ Money، والفلاتر (فترة، نوع، مشروع، بحث)، والنطاق، والصلاحيات. كل البيانات مصطنعة.
 */
describe('13M.4e HR reports', () => {
  let t: TestApp;
  let admin: string;
  const up = (collection: string, id: string, set: Record<string, unknown>) => ({ collection, id, op: 'upsert', baseRev: 0, set: { id, ...set } });
  const get = (tok: string, qs: string) => t.http().get(`/api/v1/hr-reports?${qs}`).set(bearer(tok));

  beforeAll(async () => {
    t = await createTestApp();
    admin = await adminToken(t);
    expect((await sync(t, admin, { changes: [
      up('projects', 'pA', { name: 'مشروع ألف', code: 'P-1', status: 'active', budget: 1000.5 }), up('projects', 'pB', { name: 'مشروع باء', code: 'P-2', status: 'active', budget: 20 }),
      up('workers', 'w1', { code: 'WRK-001', name: 'عامل أول', departmentId: 'dw1' }), up('employees', 'e1', { code: 'EMP-001', name: 'موظف أول', departmentId: 'de1' }),
      up('equipment', 'q1', { code: 'EQ-001', name: 'لودر', departmentId: 'dq1' }),
      up('departments', 'dw1', { name: 'عمالة عامة', kind: 'workers' }),
      up('expenses', 'x1', { date: '2026-03-05', personKind: 'worker', personId: 'w1', type: 'وجبات', amount: 100.1, section: 'عام', project: 'مشروع ألف', projectId: 'pA' }),
      up('expenses', 'x2', { date: '2026-03-06', personKind: 'worker', personId: 'w1', type: 'مواصلات', amount: 0.2, section: 'عام', project: 'مشروع باء', projectId: 'pB' }),
      up('expenses', 'x3', { date: '2026-03-07', personKind: 'equipment', personId: 'q1', type: 'وجبات', amount: 0.1, section: 'عام', project: 'مشروع ألف', projectId: 'pA' }),
      up('expenses', 'x4', { date: '2025-01-01', personKind: 'worker', personId: 'w1', type: 'قديم', amount: 999, project: 'مشروع ألف', projectId: 'pA' }),
      up('leaves', 'l1', { employeeId: 'e1', type: 'annual', from: '2026-03-02', to: '2026-03-04', days: 3, status: 'approved' }),
      up('workerPenalties', 'wp1', { workerId: 'w1', date: '2026-03-08', amount: 50, reason: 'تأخير' }),
      up('workerPayments', 'pay1', { personType: 'worker', personId: 'w1', type: 'penalty', date: '2026-03-09', amount: 25.5, payCategory: 'غياب' }),
      up('workerPayments', 'pay2', { personType: 'worker', personId: 'w1', type: 'advance', date: '2026-03-09', amount: 700 }),
      up('resourceTransfers', 'tr1', { date: '2026-03-10', entityKind: 'worker', entityName: 'عامل أول', fromProject: 'مشروع ألف', toProject: 'مشروع باء', fromProjectId: 'pA', toProjectId: 'pB', reason: 'نقل' }),
    ] })).status).toBe(200);
  });
  afterAll(async () => t?.close());

  it('expenses: period filter, Money sums (no float drift), kind/type/project filters, options', async () => {
    const r = await get(admin, 'tab=expenses&year=2026&month=3');
    expect(r.status).toBe(200);
    expect(r.body.total).toBe(3);
    expect(r.body.stats.find((s: any) => s.label === 'إجمالي المصاريف').value).toBe('100.400000'); // 100.1 + 0.2 + 0.1 من غير انحراف عشري
    expect(r.body.rows.map((x: any) => x.name).sort()).toEqual(['عامل أول', 'عامل أول', 'لودر']);
    expect(r.body.options.types).toEqual(expect.arrayContaining(['وجبات', 'مواصلات']));
    const k = await get(admin, 'tab=expenses&year=2026&month=3&kind=equipment');
    expect(k.body.total).toBe(1);
    const ty = await get(admin, 'tab=expenses&year=2026&month=3&type=' + encodeURIComponent('وجبات'));
    expect(ty.body.total).toBe(2);
    const pj = await get(admin, 'tab=expenses&year=2026&month=3&project=' + encodeURIComponent('مشروع باء'));
    expect(pj.body.rows.map((x: any) => x.amount)).toEqual(['0.200000']);
    const all = await get(admin, 'tab=expenses&year=2025');
    expect(all.body.rows.map((x: any) => x.type)).toEqual(['قديم']);
  });

  it('other tabs: leaves, penalties (3 sources), transfers, projects, departments', async () => {
    const lv = await get(admin, 'tab=leaves&from=2026-03-01&to=2026-03-31');
    expect(lv.body.rows).toEqual([{ name: 'موظف أول', type: 'annual', from: '2026-03-02', to: '2026-03-04', days: '3', status: 'approved' }]);
    const pn = await get(admin, 'tab=penalties&year=2026&month=3');
    expect(pn.body.total).toBe(2);
    expect(pn.body.stats.find((s: any) => s.label === 'الإجمالي').value).toBe('75.500000'); // السلفة مش جزاء
    const tr = await get(admin, 'tab=transfers&year=2026&month=3&project=' + encodeURIComponent('مشروع باء'));
    expect(tr.body.rows[0]).toMatchObject({ name: 'عامل أول', from: 'مشروع ألف', to: 'مشروع باء' });
    const pr = await get(admin, 'tab=projects');
    expect(pr.body.rows.map((x: any) => x.budget)).toEqual(expect.arrayContaining(['1000.500000', '20.000000']));
    const dp = await get(admin, 'tab=departments');
    expect(dp.body.rows.find((x: any) => x.name === 'عمالة عامة')).toMatchObject({ worker: 1, employee: 0 });
  });

  it('validation, scope and permissions', async () => {
    expect((await get(admin, 'tab=nope')).status).toBe(400);
    expect((await get(admin, 'tab=expenses&from=2026-1-1&to=2026-12-31')).status).toBe(400);
    const none = await newUser(t, admin, 'rp_none', 'custom');
    expect((await get(none.token, 'tab=expenses')).status).toBe(403);
    expect((await t.http().get('/api/v1/hr-reports?tab=expenses')).status).toBe(401);
    const scoped = await newUser(t, admin, 'rp_scoped', 'custom', { projectScope: ['pA'], pages: [{ page: 'reports', view: true, add: false, edit: false, delete: false }] });
    const r = await get(scoped.token, 'tab=expenses&year=2026&month=3');
    expect(r.status).toBe(200);
    expect(r.body.rows.map((x: any) => x.project).sort()).toEqual(['مشروع ألف', 'مشروع ألف']); // نطاق المشاريع: مصروف مشروع باء مايظهرش
    const tr = await get(scoped.token, 'tab=performance&year=2026'); // مجموعة مش مسموحة لصفحة reports = فاضية مش خطأ
    expect(tr.status).toBe(200);
    expect(tr.body.total).toBe(0);
  });
});
