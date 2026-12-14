import { adminToken, bearer, createTestApp, newUser, sync, TestApp } from './app';

/** «تفاصيل المشروع»: دفتر حركات مجموعه = تكلفة الداشبورد بالظبط، والأشخاص بتاريخ انضمامهم، والسلف برّه التكلفة. بيانات صناعية. */
describe('project details API', () => {
  let t: TestApp;
  let admin: string;
  const URL = '/api/v1/project-cost/details';
  const P = 'مشروع الشروق';
  const up = (collection: string, id: string, set: Record<string, unknown>) => ({ collection, id, op: 'upsert', baseRev: 0, set: { id, ...set } });
  const get = async (id = 'pA', q = '', tok = admin) => (await t.http().get(`${URL}/${id}${q}`).set(bearer(tok)).expect(200)).body;
  const sumOf = (rows: { amount: string }[]) => Math.round(rows.reduce((a, r) => a + Number(r.amount), 0) * 1e6) / 1e6;

  beforeAll(async () => {
    t = await createTestApp();
    admin = await adminToken(t);
    expect((await sync(t, admin, { changes: [
      up('projects', 'pA', { code: 'PRJ-001', name: P, status: 'active', budget: 1000, value: 5000 }),
      up('workers', 'w1', { code: 'WRK-001', name: 'عامل أول', status: 'active', dailyWage: 300 }),
      up('workers', 'w2', { code: 'WRK-002', name: 'عامل متعين', status: 'active', dailyWage: 100, project: P, projectSince: '2026-02-01' }),
      up('supervisors', 's1', { code: 'SUP-001', name: 'سامي المشرف', status: 'active', dailyWage: 400 }),
      up('employees', 'e1', { code: 'EMP-001', name: 'مهندس سيد', status: 'active', project: P, position: 'مهندس موقع', projectSince: '2026-01-10' }),
      up('equipment', 'q1', { code: 'EQ-001', name: 'لودر', status: 'active', dailyCost: 1000 }),
      up('equipmentDaily', 'ed1', { equipmentId: 'q1', date: '2026-03-02', days: 1, project: P }),
      up('workerAttendance', 'a1', { personType: 'worker', personId: 'w1', workerId: 'w1', date: '2026-03-01', status: 'present', days: 1.5, dayWage: 300, project: P, deduction: 0 }),
      up('workerAttendance', 'a2', { personType: 'worker', personId: 'w1', workerId: 'w1', date: '2026-04-01', status: 'present', days: 1, dayWage: 300, project: P, deduction: 0 }),
      up('workerAttendance', 'a3', { personType: 'supervisor', personId: 's1', supervisorId: 's1', workerId: '', date: '2026-03-01', status: 'present', days: 1, dayWage: 400, project: P, deduction: 0 }),
      up('expenses', 'x1', { date: '2026-03-07', project: P, lines: [{ item: 'شاي', amount: 40 }, { item: 'مياه', amount: 60 }] }),
      up('expenses', 'x2', { date: '2026-03-08', project: P, personKind: 'worker', personId: 'w1', amount: 50, notes: 'سلفة' }),
      up('ledger.suppliers', 'sp1', { name: 'مورد' }),
      up('ledger.invoices', 'i1', { supplierId: 'sp1', invoiceNo: 'F-1', date: '2026-03-12', project: P, baseValue: 100, vat: 14, stampDuty: 0, totalInvoice: 114, withheld: 4, netInvoice: 110, isReturn: false }),
      up('costs', 'c1', { personKind: 'worker', personId: 'w1', date: '2026-03-03', amount: 75, item: 'مواصلات', project: P, section: '', notes: '', extraFields: [] }),
    ] })).status).toBe(200);
  });
  afterAll(async () => t?.close());

  it('ledger adds up to the dashboard cost, and advances stay outside it', async () => {
    const d = await get();
    const report = (await t.http().get('/api/v1/reports/projects?projectId=pA').set(bearer(admin)).expect(200)).body.rows[0];
    expect(d.can.costs).toBe(true);
    expect(sumOf(d.ledger)).toBe(Number(d.totals.total));
    expect(sumOf(d.ledger)).toBe(Number(report.costTotal));
    expect(sumOf(d.ledger.filter((r: { type: string }) => r.type === 'labor'))).toBe(Number(d.totals.labor));
    expect([...new Set(d.ledger.map((r: { type: string }) => r.type))].sort()).toEqual(['cost', 'equip', 'expense', 'labor', 'supplier']);
    expect(d.advances.map((r: { amount: string; who: string }) => [r.who, r.amount])).toEqual([['عامل أول', '50']]);
    expect([d.project.name, d.project.code]).toEqual([P, 'PRJ-001']);
    expect([d.collected, d.netCollected]).toEqual(['0', '-' + report.costTotal.replace(/\.?0+$/, '')]);
  });

  it('people with join dates, engineers and equipment', async () => {
    const d = await get();
    expect(d.people.map((p: { kind: string; name: string; join: string; current: boolean; days: number }) => [p.kind, p.name, p.join, p.current, p.days])).toEqual([
      ['worker', 'عامل متعين', '2026-02-01', true, 0], ['supervisor', 'سامي المشرف', '2026-03-01', false, 1], ['worker', 'عامل أول', '2026-03-01', false, 2.5],
    ]);
    const w1 = d.people[2];
    expect([w1.leave, w1.labor, w1.costs, w1.advances]).toEqual(['2026-04-01', '750', '75', '50']);
    expect(d.engineers.map((e: { name: string; since: string }) => [e.name, e.since])).toEqual([['مهندس سيد', '2026-01-10']]);
    expect(d.equipment.map((e: { name: string; join: string; days: number; cost: string }) => [e.name, e.join, e.days, e.cost])).toEqual([['لودر', '2026-03-02', 1, '1000']]);
  });

  it('period filter', async () => {
    const d = await get('pA', '?from=2026-04-01&to=2026-04-30');
    expect(d.ledger.map((r: { date: string; amount: string }) => [r.date, r.amount])).toEqual([['2026-04-01', '300']]);
    expect(d.totals.total).toBe('300');
    expect(d.advances).toEqual([]);
  });

  it('403 before 404/400; no amounts without the costs page', async () => {
    const stranger = (await newUser(t, admin, 'det_stranger', 'custom', { editData: true, pages: [{ page: 'ledger.suppliers', view: true, add: false, edit: false, delete: false }] })).token;
    expect((await t.http().get(`${URL}/none?from=bad`).set(bearer(stranger))).status).toBe(403);
    expect((await t.http().get(`${URL}/none`).set(bearer(admin))).status).toBe(404);
    expect((await t.http().get(`${URL}/pA?from=bad`).set(bearer(admin))).status).toBe(400);
    const pm = (await newUser(t, admin, 'det_pm', 'custom', { editData: true, pages: [{ page: 'projects', view: true, add: false, edit: false, delete: false }] })).token;
    const d = await get('pA', '', pm);
    expect([d.can.costs, d.ledger, d.totals, d.advances, d.collected]).toEqual([false, null, null, null, null]);
    for (const p of d.people) expect([p.labor, p.costs, p.advances]).toEqual([null, null, null]);
    for (const e of d.equipment) expect(e.cost).toBeNull();
  });

  it('step comments: many, soft delete and restore, and they satisfy a required note', async () => {
    const path = '/api/v1/projects/pA/path';
    const view = async () => (await t.http().get(path).set(bearer(admin)).expect(200)).body;
    const act = async (body: Record<string, unknown>) => t.http().post(path).set(bearer(admin)).send({ rev: (await view()).rev, ...body });
    const step = async () => (await view()).stages.flatMap((x: { steps: { key: string }[] }) => x.steps).find((x: { key: string }) => x.key === 'boq');
    expect((await act({ action: 'comment', stepKey: 'boq', note: '  ' })).body.code).toBe('TEXT_REQUIRED');
    expect((await act({ action: 'comment', stepKey: 'boq', note: 'أول' })).status).toBe(201);
    await act({ action: 'comment', stepKey: 'boq', note: 'تاني' });
    const [first] = (await step()).comments;
    expect((await act({ action: 'deleteComment', stepKey: 'boq', commentId: first.id })).status).toBe(201);
    expect((await step()).comments.map((c: { text: string; deletedAt?: string }) => [c.text, !!c.deletedAt])).toEqual([['أول', true], ['تاني', false]]);
    expect((await act({ action: 'deleteComment', stepKey: 'boq', commentId: first.id })).body.code).toBe('UNKNOWN_COMMENT');
    await act({ action: 'restoreComment', stepKey: 'boq', commentId: first.id });
    expect((await step()).comments[0].deletedAt).toBe('');
    expect((await view()).history.map((h: { action: string }) => h.action)).toEqual(expect.arrayContaining(['إضافة تعليق', 'حذف تعليق', 'استرجاع تعليق']));
  });

  it('step attachments: counted on the step, guarded by project permissions', async () => {
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
    const url = (rec: string) => `/api/attachments?collection=project-steps&recordId=${encodeURIComponent(rec)}`;
    const upload = (tok: string, rec: string) => t.http().post(url(rec)).set(bearer(tok)).attach('file', png, 'محضر.png');
    expect((await upload(admin, 'pA:boq')).status).toBe(201);
    const d = (await t.http().get('/api/v1/projects/pA/path').set(bearer(admin)).expect(200)).body;
    expect(d.stages.flatMap((x: { steps: { key: string; files: number }[] }) => x.steps).filter((x: { files: number }) => x.files).map((x: { key: string; files: number }) => [x.key, x.files])).toEqual([['boq', 1]]);
    expect(d.employees.map((e: { name: string }) => e.name)).toEqual(['مهندس سيد']);
    const viewer = (await newUser(t, admin, 'det_view', 'custom', { editData: true, pages: [{ page: 'projects', view: true, add: false, edit: false, delete: false }] })).token;
    expect((await t.http().get(url('pA:boq')).set(bearer(viewer))).body).toHaveLength(1);
    expect((await upload(viewer, 'pA:boq')).status).toBe(403);
    expect((await t.http().get('/api/v1/projects/pA/path').set(bearer(viewer))).body.employees).toEqual([]);
    const stranger = (await newUser(t, admin, 'det_no', 'custom', { editData: true, pages: [{ page: 'ledger.suppliers', view: true, add: false, edit: false, delete: false }] })).token;
    expect((await t.http().get(url('none:boq')).set(bearer(stranger))).status).toBe(403);
    expect((await upload(admin, 'none:boq')).status).toBe(404);
    expect((await upload(admin, 'pA')).status).toBe(404);
  });
});
