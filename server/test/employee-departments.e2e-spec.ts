import { adminToken, bearer, createTestApp, newUser, sync, TestApp } from './app';

/** أقسام الموظفين اللي المستخدم بيديرها (قرار 2026-12-13) — بيانات صناعية بس */
describe('employee departments', () => {
  let t: TestApp;
  let admin: string;
  const api = '/api/v1/employee-departments';
  const post = (url: string, body: object, tok = admin, key = `k${Math.random()}`) => t.http().post(url).set(bearer(tok)).set('Idempotency-Key', key).send(body);
  const patch = (url: string, body: object, tok = admin) => t.http().patch(url).set(bearer(tok)).send(body);
  const list = (q = '') => t.http().get(`/api/v1/employees${q}`).set(bearer(admin));

  beforeAll(async () => {
    t = await createTestApp();
    admin = await adminToken(t);
    const r = await sync(t, admin, { changes: [{ collection: 'departments', id: '__core_employees__', op: 'upsert', baseRev: 0, set: { id: '__core_employees__', name: 'الموظفين', kind: 'employees', system: true, custom: {} } }] }); // custom: {} زي بيانات الديسكتوب (خانات مخصصة)
    expect(r.status).toBeLessThan(300);
  });
  afterAll(async () => t?.close());

  it('403 before 400 for users without the permission', async () => {
    const viewer = (await newUser(t, admin, 'ed_view', 'viewer')).token;
    expect((await post(api, {}, viewer)).status).toBe(403);
    expect((await patch(`${api}/nope`, {}, viewer)).status).toBe(403);
  });

  it('adds a department, keeps an employee in it, and rejects duplicates and unknown ids', async () => {
    const d = await post(api, { name: 'الحسابات' });
    expect(d.status).toBe(201);
    expect((await post(api, { name: 'الحسابات' })).status).toBe(400);
    expect((await post(api, { name: 'الموظفين' })).status).toBe(400);
    expect((await post('/api/v1/employees', { name: 'س', departmentId: 'nope' })).status).toBe(400);
    const e = await post('/api/v1/employees', { name: 'موظف صناعي', departmentId: d.body.id });
    expect(e.status).toBe(201);
    expect(e.body.departmentId).toBe(d.body.id);
    // تعديل من غير departmentId بيحافظ على القسم
    const u = await patch(`/api/v1/employees/${e.body.id}`, { name: 'موظف صناعي', rev: e.body.rev });
    expect(u.body.departmentId).toBe(d.body.id);
    const r = await list();
    expect(r.body.boards.find((b: { id: string }) => b.id === d.body.id)).toMatchObject({ name: 'الحسابات', count: 1 });
    expect(r.body.departmentOptions.map((x: { name: string }) => x.name)).toEqual(['الموظفين', 'الحسابات']);

    // استقالة ثم رجوع: بيرجع لنفس القسم
    const gone = await patch(`/api/v1/employees/${e.body.id}`, { name: 'موظف صناعي', status: 'resigned', rev: u.body.rev });
    expect(gone.body.departmentId).toBe('__resigned_employee__');
    const back = await patch(`/api/v1/employees/${e.body.id}`, { name: 'موظف صناعي', status: 'active', rev: gone.body.rev });
    expect(back.body.departmentId).toBe(d.body.id);
  });

  it('renames and deactivates: no longer selectable, members stay', async () => {
    const d = await post(api, { name: 'المخازن' });
    const p = await patch(`${api}/${d.body.id}`, { name: 'أمناء المخازن', active: false });
    expect(p.status).toBe(200);
    expect(p.body).toMatchObject({ name: 'أمناء المخازن', active: false });
    const r = await list();
    expect(r.body.departmentOptions.map((x: { id: string }) => x.id)).not.toContain(d.body.id);
    expect((await post('/api/v1/employees', { name: 'تاني', departmentId: d.body.id })).status).toBe(400);
    expect((await patch(`${api}/__core_employees__`, { active: false })).status).toBe(404);
  });
});
