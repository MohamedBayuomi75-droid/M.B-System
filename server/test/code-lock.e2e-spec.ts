import { adminToken, bearer, createTestApp, sync, TestApp } from './app';

/** D2: كود السجل ثابت بعد الإنشاء — بيانات اختبار صناعية بس */
describe('D2: code lock', () => {
  let t: TestApp;
  let admin: string;
  const up = (collection: string, id: string, set: Record<string, unknown>) => ({ collection, id, op: 'upsert', baseRev: 0, set: { id, ...set } });
  const H = () => ({ ...bearer(admin) });

  beforeAll(async () => {
    t = await createTestApp();
    admin = await adminToken(t);
    expect((await sync(t, admin, { changes: [
      up('clients.customers', 'clk1', { name: 'عميل القفل', code: 'LK-0001', status: 'active' }),
      up('projects', 'plk1', { code: 'PRJ-LK1', name: 'مشروع القفل', status: 'active', customerId: 'clk1', customerName: 'عميل القفل' }),
    ] })).status).toBe(200);
  });
  afterAll(async () => t?.close());

  it('projects: same/empty code keeps it, a different code → 409 CODE_LOCKED, nothing changes', async () => {
    const get = async () => (await t.http().get('/api/v1/projects/plk1').set(H())).body;
    const base = async (extra: Record<string, unknown>) => { const cur = await get(); return { rev: cur.rev, name: cur.name, customerId: 'clk1', status: cur.stage, ...extra }; };
    expect((await t.http().patch('/api/v1/projects/plk1').set(H()).send(await base({ code: 'prj-lk1', notes: 'a' }))).status).toBe(200);
    expect((await get()).code).toBe('PRJ-LK1');
    const r = await t.http().patch('/api/v1/projects/plk1').set(H()).send(await base({ code: 'PRJ-NEW' }));
    expect([r.status, r.body.code]).toEqual([409, 'CODE_LOCKED']);
    expect((await get()).code).toBe('PRJ-LK1');
  });

  it('customers: changing the code is rejected, resending it (or empty) is fine', async () => {
    const rev = async () => (await t.http().get('/api/v1/customers/clk1').set(H())).body.rev;
    const r = await t.http().patch('/api/v1/customers/clk1').set(H()).send({ rev: await rev(), code: 'ZZ-9' });
    expect([r.status, r.body.code]).toEqual([409, 'CODE_LOCKED']);
    expect((await t.http().patch('/api/v1/customers/clk1').set(H()).send({ rev: await rev(), code: 'LK-0001', city: 'القاهرة' })).status).toBe(200);
    expect((await t.http().patch('/api/v1/customers/clk1').set(H()).send({ rev: await rev(), code: '' })).status).toBe(200);
    expect((await t.http().get('/api/v1/customers/clk1').set(H())).body.code).toBe('LK-0001');
  });

  it('workers: a fresh record gets an auto code, then the code is locked', async () => {
    const c = await t.http().post('/api/v1/workers').set(H()).set('Idempotency-Key', 'code-lock-worker-key-1').send({ workerType: 'temporary', name: 'عامل القفل', dailyWage: '100', position: 'مساعد' });
    expect(c.status).toBe(201);
    const code = c.body.code as string;
    expect(code).toMatch(/^WRK-/);
    const r = await t.http().patch(`/api/v1/workers/${c.body.id}`).set(H()).send({ rev: c.body.rev, workerType: 'temporary', name: 'عامل القفل', dailyWage: '100', position: 'مساعد', code: 'WRK-999' });
    expect([r.status, r.body.code]).toEqual([409, 'CODE_LOCKED']);
    const ok = await t.http().patch(`/api/v1/workers/${c.body.id}`).set(H()).send({ rev: c.body.rev, workerType: 'temporary', name: 'عامل القفل ٢', dailyWage: '100', position: 'مساعد' });
    expect(ok.status).toBe(200);
    expect(ok.body.code).toBe(code);
  });
});
