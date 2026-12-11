import { adminToken, bearer, createTestApp, newUser, sync, TestApp } from './app';

/** 13م.6ب — المقايسات وأعمال الحصر (بيانات اختبار وهمية بالكامل). */
describe('13م.6ب client BOQs + work surveys', () => {
  let t: TestApp;
  let admin: string;
  const u: Record<string, { id: string; token: string }> = {};
  let k = 0;
  const idem = () => ({ 'idempotency-key': `cq-test-${Date.now()}-${++k}` });
  const api = (tok: string) => ({
    post: (p: string, b: object = {}) => t.http().post(p).set(bearer(tok)).set(idem()).send(b),
    patch: (p: string, b: object) => t.http().patch(p).set(bearer(tok)).send(b),
    get: (p: string) => t.http().get(p).set(bearer(tok)),
  });
  const B = '/api/v1/client-boqs';
  const S = '/api/v1/client-surveys';
  const pages = (a: boolean, e: boolean, v = true) => ({ pages: ['clients.boqs', 'clients.workSurveys'].map((page) => ({ page, view: v, add: a, edit: e, delete: false })) });

  beforeAll(async () => {
    t = await createTestApp();
    admin = await adminToken(t);
    u.sales = await newUser(t, admin, 'cq_sales', 'custom', pages(true, true));
    u.reader = await newUser(t, admin, 'cq_reader', 'custom', pages(false, false));
    u.scoped = await newUser(t, admin, 'cq_scoped', 'custom', { ...pages(true, true), projectScope: ['p2'] });
    u.none = await newUser(t, admin, 'cq_none', 'custom', { pages: [] });
    expect((await sync(t, admin, { changes: [
      { collection: 'clients.customers', id: 'cu1', op: 'upsert', baseRev: 0, set: { id: 'cu1', name: 'عميل اختبار' } },
      { collection: 'projects', id: 'p1', op: 'upsert', baseRev: 0, set: { id: 'p1', name: 'مشروع 1' } },
      { collection: 'projects', id: 'p2', op: 'upsert', baseRev: 0, set: { id: 'p2', name: 'مشروع 2' } },
    ] })).status).toBe(200);
  });
  afterAll(async () => t?.close());

  it('survey quantities by method are computed by Money on the server; headers count zero', async () => {
    const r = await api(u.sales.token).post(S, { customerId: 'cu1', projectId: 'p1', workType: 'خرسانة', items: [
      { name: 'قسم أ', isHeader: true },
      { name: 'قواعد', unit: 'م3', method: 'حجم', length: '2.5', width: '1.2', height: '0.3', count: '4', price: '100.10' },
      { name: 'بلاط', unit: 'م2', method: 'مساحة', length: '3', width: '2', price: '50' },
      { name: 'سور', unit: 'م', method: 'طول', length: '10.5', count: '2', price: '10' },
      { name: 'أبواب', unit: 'عدد', method: 'عدد', count: '7', price: '1.10' },
      { name: 'بند يدوي', method: 'يدوي', qty: '3', price: '0.10' },
    ] });
    expect(r.status).toBe(201);
    expect(r.body.code).toMatch(/^WS-\d{4}-00001$/);
    const it = r.body.items;
    expect(it.map((x: any) => x.qty)).toEqual(['0.000000', '3.600000', '6.000000', '21.000000', '7.000000', '3.000000']);
    expect(it[1].total).toBe('360.360000'); // 3.6 × 100.10
    expect(it[0].total).toBe('0.000000');
    expect(it[4].total).toBe('7.700000');
    expect(it[5].total).toBe('0.300000');
    // 360.36 + 300 + 210 + 7.7 + 0.3 = 878.36
    expect(r.body.total).toBe('878.360000');
  });

  it('BOQ: gap-free numbering under concurrency, total = Σ items, link only the customer\'s surveys', async () => {
    const rs = await Promise.all([1, 2, 3, 4].map((i) => api(u.sales.token).post(B, { customerId: 'cu1', projectId: 'p1', title: `مقايسة ${i}`, items: [{ name: 'بند', unit: 'م3', qty: '10.5', price: '100.10' }, { name: 'بند 2', qty: '0.1', price: '0.2' }] })));
    rs.forEach((r) => expect(r.status).toBe(201));
    expect(rs.map((r) => Number(r.body.code.split('-')[2])).sort()).toEqual([1, 2, 3, 4]);
    expect(rs[0].body.total).toBe('1051.070000'); // 10.5×100.10 = 1051.05 + 0.1×0.2 = 0.02
    const sv = (await api(u.sales.token).get(`${S}?customerId=cu1`)).body[0];
    expect((await api(u.sales.token).get(`${B}/survey-codes?customerId=cu1`)).body).toContain(sv.code);
    const ok = await api(u.sales.token).post(B, { customerId: 'cu1', projectId: 'p1', title: 'مربوطة', surveyIds: [sv.code] });
    expect(ok.body.surveyIds).toEqual([sv.code]);
    expect((await api(u.sales.token).post(B, { customerId: 'cu1', projectId: 'p1', title: 'غلط', surveyIds: ['WS-9999-00001'] })).body.code).toBe('UNKNOWN_SURVEY');
  });
  it('precision: 0.1 × 3 stays exact (no float), money must be a decimal string', async () => {
    const r = await api(u.sales.token).post(B, { customerId: 'cu1', projectId: 'p1', title: 'دقة', items: [{ name: 'x', qty: '3', price: '0.1' }, { name: 'y', qty: '3', price: '0.2' }] });
    expect(r.body.total).toBe('0.900000');
    expect((await api(u.sales.token).post(B, { customerId: 'cu1', projectId: 'p1', title: 'رقم', items: [{ name: 'x', qty: 3, price: 0.1 }] })).status).toBe(400);
    expect((await api(u.sales.token).post(B, { customerId: 'cu1', projectId: 'p1', title: 'سالب', items: [{ name: 'x', qty: '-3', price: '1' }] })).status).toBe(400);
  });

  it('update needs rev, replaces items atomically, audit keeps the before; cancel needs a reason and keeps the number', async () => {
    const c = (await api(u.sales.token).post(B, { customerId: 'cu1', projectId: 'p1', title: 'للتعديل', items: [{ name: 'a', qty: '1', price: '10' }] })).body;
    const up = await api(u.sales.token).patch(`${B}/${c.id}`, { rev: c.rev, title: 'معدّلة', items: [{ name: 'b', qty: '2', price: '7.5' }, { name: 'c', qty: '1', price: '1' }] });
    expect(up.body).toMatchObject({ title: 'معدّلة', rev: c.rev + 1, total: '16.000000' });
    expect(up.body.items.length).toBe(2);
    expect((await api(u.sales.token).patch(`${B}/${c.id}`, { rev: c.rev, title: 'قديم' })).body.code).toBe('CONFLICT');
    const au = await t.ds.query(`SELECT details FROM audit_log WHERE action = 'client-boq.update' AND entity_id = $1`, [c.id]);
    expect(JSON.stringify(au[0].details)).toContain('"name":"a"');
    expect((await api(u.sales.token).post(`${B}/${c.id}/cancel`, { rev: up.body.rev })).body.code).toBe('REASON_REQUIRED');
    const x = await api(u.sales.token).post(`${B}/${c.id}/cancel`, { rev: up.body.rev, reason: 'مقايسة مكررة' });
    expect(x.body.status).toBe('ملغي');
    expect((await t.ds.query(`SELECT status FROM document_numbers WHERE document_id = $1`, [c.id]))[0].status).toBe('cancelled');
    expect((await api(u.sales.token).patch(`${B}/${c.id}`, { rev: x.body.rev, title: 'بعد الإلغاء' })).body.code).toBe('CANCELLED');
    // الصف لسه موجود (مفيش مسح)
    expect((await t.ds.query(`SELECT 1 FROM client_boqs WHERE id = $1`, [c.id])).length).toBe(1);
  });

  it('survey status flow incl. cancel with reason', async () => {
    const s = (await api(u.sales.token).post(S, { customerId: 'cu1', projectId: 'p1', workType: 'حالات' })).body;
    const a = await api(u.sales.token).post(`${S}/${s.id}/status`, { rev: s.rev, status: 'معتمد' });
    expect(a.body.status).toBe('معتمد');
    expect((await api(u.sales.token).post(`${S}/${s.id}/status`, { rev: a.body.rev, status: 'ملغي' })).body.code).toBe('REASON_REQUIRED');
    expect((await api(u.sales.token).post(`${S}/${s.id}/status`, { rev: a.body.rev, status: 'ملغي', reason: 'اتلغى للاختبار' })).body.status).toBe('ملغي');
  });

  it('permissions: 403 before 400, project scope, unknown refs', async () => {
    expect((await api(u.none.token).get(B)).status).toBe(403);
    expect((await api(u.none.token).get(S)).status).toBe(403);
    expect((await api(u.reader.token).post(B, { bad: true })).status).toBe(403);
    expect((await api(u.reader.token).post(S, { bad: true })).status).toBe(403);
    expect((await api(u.reader.token).patch(`${B}/00000000-0000-4000-8000-000000000001`, {})).status).toBe(403);
    expect((await api(u.sales.token).post(B, { customerId: 'nope', title: 'عنوان' })).body.code).toBe('UNKNOWN_CUSTOMER');
    expect((await api(u.sales.token).post(B, { customerId: 'cu1', projectId: 'nope', title: 'عنوان' })).body.code).toBe('UNKNOWN_PROJECT');
    const c = (await api(u.sales.token).post(B, { customerId: 'cu1', projectId: 'p1', title: 'نطاق' })).body;
    expect((await api(u.scoped.token).get(`${B}/${c.id}`)).status).toBe(404);
    expect((await api(u.scoped.token).post(B, { customerId: 'cu1', projectId: 'p1', title: 'عنوان' })).status).toBe(403);
    expect((await api(u.scoped.token).post(B, { customerId: 'cu1', projectId: 'p2', title: 'عنوان' })).status).toBe(201);
    expect((await api(u.reader.token).get(`${B}/${c.id}`)).status).toBe(200);
  });
});
