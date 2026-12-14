import { adminToken, bearer, createTestApp, newUser, sync, TestApp } from './app';

/** طلب التغيير الوظيفي (قرار 2026-12-13): مؤقت ← دائم باعتماد رئيس الموارد البشرية — بيانات صناعية بس */
describe('person change requests', () => {
  let t: TestApp;
  let admin: string;
  let head: { token: string; id: string };
  const api = '/api/v1/person-changes';
  const get = (tok: string, q: string) => t.http().get(`${api}?${q}`).set(bearer(tok));
  const post = (tok: string, body: object) => t.http().post(api).set(bearer(tok)).set('Idempotency-Key', `key-${Math.random()}`).send(body);
  const worker = async () => (await t.http().get('/api/v1/workers/pc_w').set(bearer(admin))).body;

  beforeAll(async () => {
    t = await createTestApp();
    admin = await adminToken(t);
    head = await newUser(t, admin, 'pc_head', 'hr') as unknown as { token: string; id: string };
    const r = await sync(t, admin, { changes: [{ collection: 'workers', id: 'pc_w', op: 'upsert', baseRev: 0, set: { id: 'pc_w', code: 'WRK-900', name: 'عامل صناعي', workerType: 'temporary', type: 'temporary', dailyWage: 200, departmentId: '__core_workers_temp__', status: 'active' } }] });
    expect(r.status).toBeLessThan(300);
  });
  afterAll(async () => t?.close());

  const change = { kind: 'worker', id: 'pc_w', departmentId: '__core_workers_perm__', position: 'نجار', salary: '6000', reason: 'تثبيت' };

  it('403 before 400 without edit permission; approver setting is for the admin only', async () => {
    const viewer = (await newUser(t, admin, 'pc_view', 'viewer')).token;
    expect((await post(viewer, {})).status).toBe(403);
    expect((await t.http().put(`${api}/approver`).set(bearer(head.token)).send({ userId: head.id })).status).toBe(403);
  });

  it('asks for an approver first, then applies the change only after approval', async () => {
    expect((await post(admin, change)).body.code).toBe('NO_WORKFLOW');
    expect((await t.http().put(`${api}/approver`).set(bearer(admin)).send({ userId: head.id })).status).toBe(200);
    expect((await post(admin, { ...change, salary: '' })).status).toBe(400);
    expect((await post(admin, { kind: 'worker', id: 'pc_w', reason: 'x' })).status).toBe(400);
    const r = await post(admin, change);
    expect(r.status).toBe(201);
    expect((await post(admin, change)).status).toBe(409);
    expect((await worker()).workerType).toBe('temporary');

    const inbox = (await t.http().get('/api/v1/approvals/inbox').set(bearer(head.token))).body;
    expect(JSON.stringify(inbox)).toContain('عامل صناعي');
    const ap = await t.http().post(`/api/v1/approvals/requests/${r.body.requestId}/approve`).set(bearer(head.token)).set('Idempotency-Key', 'approve-change-1').send({});
    expect(ap.status).toBeLessThan(300);

    const w = await worker();
    expect(w).toMatchObject({ workerType: 'company', departmentId: '__core_workers_perm__', position: 'نجار' });
    expect(Number(w.salary)).toBe(6000);
    const h = (await get(admin, 'kind=worker&id=pc_w')).body.history;
    expect(h[0]).toMatchObject({ status: 'Approved', reason: 'تثبيت' });
    expect(h[0].changes.map((c: { field: string }) => c.field)).toEqual(expect.arrayContaining(['القسم', 'الوظيفة', 'الراتب']));
  });

  it('rejection leaves the person unchanged', async () => {
    const r = await post(admin, { kind: 'worker', id: 'pc_w', position: 'حداد', reason: 'تجربة' });
    expect(r.status).toBe(201);
    await t.http().post(`/api/v1/approvals/requests/${r.body.requestId}/reject`).set(bearer(head.token)).set('Idempotency-Key', 'reject-change-1').send({ comment: 'لا' });
    expect((await worker()).position).toBe('نجار');
    expect((await get(admin, 'kind=worker&id=pc_w')).body.history[0].status).toBe('Rejected');
  });
});
