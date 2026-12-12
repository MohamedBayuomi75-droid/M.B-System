import { adminToken, bearer, createTestApp, newUser, TestApp } from './app';

/** بحث شامل من الهيدر — بيانات صناعية بس */
describe('global search', () => {
  let t: TestApp;
  let admin: string;
  let n = 0;
  const post = (url: string, body: unknown, tok = admin) => t.http().post(url).set(bearer(tok)).set('Idempotency-Key', `gs-${++n}-${Date.now()}`).send(body as object);
  const get = (q: string, tok = admin) => t.http().get(`/api/v1/search?q=${encodeURIComponent(q)}`).set(bearer(tok));

  beforeAll(async () => { t = await createTestApp(); admin = await adminToken(t); });
  afterAll(async () => t?.close());

  it('403 before 400 for users with no searchable page; 400 for short query', async () => {
    const none = (await newUser(t, admin, 'gs_none', 'custom')).token;
    expect((await get('x', none)).status).toBe(403);
    expect((await get('عميل', none)).status).toBe(403);
    expect((await t.http().get('/api/v1/search?q=ab')).status).toBe(401);
    expect((await get('x')).status).toBe(400);
    expect((await get('')).status).toBe(400);
  });

  it('finds records by name/code, only for the kinds the user may view', async () => {
    expect((await post('/api/v1/customers', { name: 'عميل البحث الأول' })).status).toBe(201);
    expect((await post('/api/v1/sites', { name: 'موقع البحث' })).status).toBe(201);
    const r = await get('البحث');
    expect(r.status).toBe(200);
    const types = r.body.groups.map((g: { type: string }) => g.type).sort();
    expect(types).toEqual(['customers', 'sites']);
    const c = r.body.groups.find((g: { type: string }) => g.type === 'customers');
    expect(c.items[0]).toEqual(expect.objectContaining({ name: 'عميل البحث الأول' }));
    expect(Object.keys(c.items[0]).sort()).toEqual(['code', 'id', 'name', 'sub']); // مفيش حقول حساسة
    // أمين مخازن: مالوش صفحة العملاء
    const viewer = (await newUser(t, admin, 'gs_wh', 'warehouse')).token;
    const v = await get('البحث', viewer);
    expect(v.status).toBe(200);
    expect(v.body.groups.map((g: { type: string }) => g.type)).not.toContain('customers');
  });
});
