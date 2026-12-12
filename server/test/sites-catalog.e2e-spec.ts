import { adminToken, bearer, createTestApp, newUser, TestApp } from './app';

/** D5: المواقع (تحويل لمشروع) وكتالوج بنود المقايسة — بيانات صناعية بس */
describe('D5: sites + BOQ catalog', () => {
  let t: TestApp;
  let admin: string;
  let n = 0;
  const H = () => ({ ...bearer(admin) });
  const k = () => `sc-key-${++n}-${Date.now()}`;
  const post = (url: string, body: unknown, tok = admin) => t.http().post(url).set(bearer(tok)).set('Idempotency-Key', k()).send(body as object);
  const patch = (url: string, body: unknown) => t.http().patch(url).set(H()).set('Idempotency-Key', k()).send(body as object);

  beforeAll(async () => { t = await createTestApp(); admin = await adminToken(t); });
  afterAll(async () => t?.close());

  it('permissions: none/viewer cannot read or write', async () => {
    const none = (await newUser(t, admin, 'sc_none', 'custom')).token;
    const viewer = (await newUser(t, admin, 'sc_viewer', 'viewer')).token;
    for (const u of ['/api/v1/sites', '/api/v1/boq-catalog']) expect((await t.http().get(u).set(bearer(none))).status).toBe(403);
    expect((await t.http().get('/api/v1/sites').set(bearer(viewer))).status).toBe(200);
    expect((await post('/api/v1/sites', { name: 'موقع' }, viewer)).status).toBe(403);
    expect((await post('/api/v1/boq-catalog', { name: 'بند' }, viewer)).status).toBe(403);
  });

  it('sites: create, duplicate, status flow, lost needs reason, convert once into a project', async () => {
    const cu = await post('/api/v1/customers', { name: 'عميل المواقع' });
    expect(cu.status).toBe(201);
    const a = await post('/api/v1/sites', { name: 'موقع الشروق', address: 'القاهرة الجديدة', estValue: '2500000.5', customerId: cu.body.id });
    expect(a.status).toBe(201);
    expect([a.body.code, a.body.status, a.body.estValue]).toEqual(['SITE-0001', 'new', '2500000.500000']);
    expect((await post('/api/v1/sites', { name: 'موقع الشروق', address: 'القاهرة الجديدة' })).body.code).toBe('DUPLICATE_SITE');
    expect((await post('/api/v1/sites', { name: 'x', estValue: '1,5' })).status).toBe(400);

    const id = a.body.id;
    // الكود ثابت
    expect((await patch(`/api/v1/sites/${id}`, { rev: a.body.rev, name: 'موقع الشروق', code: 'ZZ-1' })).body.code).toBe('CODE_LOCKED');
    const v = await post(`/api/v1/sites/${id}/status`, { rev: a.body.rev, status: 'visited' });
    expect(v.body.status).toBe('visited');
    expect((await post(`/api/v1/sites/${id}/status`, { rev: v.body.rev, status: 'lost' })).body.code).toBe('REASON_REQUIRED');
    expect((await post(`/api/v1/sites/${id}/status`, { rev: 1, status: 'quoted' })).status).toBe(409); // rev قديم

    const noCus = await post('/api/v1/sites', { name: 'موقع من غير عميل' });
    expect((await post(`/api/v1/sites/${noCus.body.id}/convert`, { rev: noCus.body.rev })).body.code).toBe('CUSTOMER_REQUIRED');
    const c = await post(`/api/v1/sites/${id}/convert`, { rev: v.body.rev });
    expect([c.status, c.status === 201 ? '' : JSON.stringify(c.body).slice(0, 200)]).toEqual([201, '']);
    expect(c.body.site.status).toBe('won');
    expect(c.body.project.code).toMatch(/^PRJ-/);
    const proj = await t.http().get(`/api/v1/projects/${c.body.project.id}`).set(H());
    expect([proj.status, proj.body.name]).toEqual([200, 'موقع الشروق']);
    // مرة واحدة + الحالة اتقفلت
    expect((await post(`/api/v1/sites/${id}/convert`, { rev: c.body.site.rev })).body.code).toBe('ALREADY_CONVERTED');
    expect((await post(`/api/v1/sites/${id}/status`, { rev: c.body.site.rev, status: 'new' })).body.code).toBe('SITE_CONVERTED');
    // الخسران: يتحفظ ومايتحوّلش إلا بعد إعادة الفتح
    const b = await post('/api/v1/sites', { name: 'موقع تاني' });
    const lost = await post(`/api/v1/sites/${b.body.id}/status`, { rev: b.body.rev, status: 'lost', reason: 'السعر' });
    expect(lost.body.lostReason).toBe('السعر');
    expect((await post(`/api/v1/sites/${b.body.id}/convert`, { rev: lost.body.rev })).body.code).toBe('SITE_LOST');
    const list = await t.http().get('/api/v1/sites?status=won').set(H());
    expect(list.body.total).toBe(1);
  });

  it('catalog: auto code, locked code, money normalised, deactivate instead of delete, active filter', async () => {
    const a = await post('/api/v1/boq-catalog', { name: 'خرسانة مسلحة', unit: 'م3', price: '1850.5' });
    expect(a.status).toBe(201);
    expect([a.body.code, a.body.price, a.body.active]).toEqual(['ITM-0001', '1850.500000', true]);
    expect((await post('/api/v1/boq-catalog', { name: 'مكرر', code: 'itm-0001' })).body.code).toBe('DUPLICATE_CODE');
    expect((await patch(`/api/v1/boq-catalog/${a.body.id}`, { rev: a.body.rev, name: 'خرسانة', code: 'X-9' })).body.code).toBe('CODE_LOCKED');
    const off = await patch(`/api/v1/boq-catalog/${a.body.id}`, { rev: a.body.rev, name: 'خرسانة مسلحة', unit: 'م3', price: '1900', active: false });
    expect([off.status, off.body.price, off.body.active]).toEqual([200, '1900.000000', false]);
    expect((await t.http().get('/api/v1/boq-catalog?active=1').set(H())).body.total).toBe(0);
    expect((await t.http().get('/api/v1/boq-catalog').set(H())).body.total).toBe(1);
  });
});
