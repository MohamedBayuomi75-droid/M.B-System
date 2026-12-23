import { adminToken, bearer, createTestApp, sync, TestApp } from './app';

/** المصروف العام: ربط المعدة، ورفض المشروع الموقوف، والتأمين الابتدائي أصل مش مصروف */
describe('general expense: equipment link and guards', () => {
  let t: TestApp;
  let admin: string;
  let item = '';
  let k = 0;
  const G = '/api/v1/general-expenses';
  const get = (path: string) => t.http().get(path).set(bearer(admin));
  const post = (path: string, body: Record<string, unknown> = {}) => t.http().post(path).set(bearer(admin)).set('Idempotency-Key', `gxe-key-${++k}`).send(body);
  const body = (over: Record<string, unknown> = {}) => ({ expenseDate: '2029-03-01', description: 'زيت ومستلزمات', accountId: item, payMethod: 'cash', lines: [{ description: 'زيت', quantity: '1', unitPrice: '100' }], ...over });

  beforeAll(async () => {
    t = await createTestApp();
    admin = await adminToken(t);
    expect((await sync(t, admin, { changes: [
      { collection: 'equipment', id: 'eq1', op: 'upsert', baseRev: 0, set: { id: 'eq1', name: 'لودر 1', code: 'EQ-001' } },
      { collection: 'projects', id: 'p-off', op: 'upsert', baseRev: 0, set: { id: 'p-off', name: 'مشروع موقوف', code: 'PRJ-009', status: 'completed' } },
    ] })).status).toBe(200);
    expect((await post('/api/v1/gl/accounts/load-template')).status).toBe(201);
    expect((await post('/api/v1/gl/expense-items/sync')).status).toBe(201);
    expect((await post('/api/v1/gl/cost-centers/sync-projects')).status).toBe(201);
    item = (await t.ds.query(`SELECT id FROM gl_accounts WHERE code = '6121'`))[0].id;
  });
  afterAll(async () => t?.close());

  it('saves, returns and clears the equipment', async () => {
    expect((await get(`${G}/options`)).body.equipment).toEqual([{ id: 'eq1', name: 'لودر 1' }]);
    const made = await post(G, body({ equipmentId: 'eq1' }));
    expect([made.status, made.body.equipmentId, made.body.equipmentName]).toEqual([201, 'eq1', 'لودر 1']);
    const cleared = await t.http().patch(`${G}/${made.body.id}`).set(bearer(admin)).send(body({ rev: made.body.rev }));
    expect([cleared.status, cleared.body.equipmentId]).toEqual([200, null]);
  });

  it('unknown equipment is refused', async () => {
    expect((await post(G, body({ equipmentId: 'nope' }))).status).toBe(400);
  });

  it('a deactivated project answers 409 PARTY_INACTIVE', async () => {
    await post('/api/v1/party-status/project/p-off/deactivate', { reason: 'المشروع خلص' }).expect(200);
    const res = await post(G, body({ projectId: 'p-off' }));
    expect([res.status, res.body.code]).toEqual([409, 'PARTY_INACTIVE']);
  });

  it('a bid bond is an asset, its bank commission is an expense', async () => {
    for (const description of ['تأمين ابتدائي لمناقصة المدرسة', 'سداد التأمين الابتدائى', 'تأمين المناقصة']) {
      const res = await post(G, body({ description }));
      expect([description, res.status, res.body.code]).toEqual([description, 400, 'BID_BOND_IS_ASSET']);
    }
    expect((await post(G, body({ description: 'عمولة خطاب ضمان التأمين الابتدائي' }))).status).toBe(201);
  });
});
