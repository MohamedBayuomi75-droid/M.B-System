import { adminToken, bearer, createTestApp, newUser, sync, TestApp } from './app';

/** 13م.8أ — تكلفة المخزون (متوسط متحرك 6 خانات)، التقييم، الجرد. كل البيانات بيانات اختبار. */
describe('inventory costing & stocktake', () => {
  let t: TestApp;
  let admin: string;
  let keeper: { id: string; token: string };
  let viewer: { id: string; token: string };
  let mgr: { id: string; token: string };
  let k = 0;
  const api = (tok: string) => ({
    post: (p: string, b: object = {}) => t.http().post(p).set(bearer(tok)).set({ 'idempotency-key': `inv-${Date.now()}-${++k}` }).send(b),
    get: (p: string) => t.http().get(p).set(bearer(tok)),
  });
  const I = '/api/v1/inventory';
  const item = async (id: string) => (await t.ds.query(`SELECT data FROM legacy_records WHERE collection='warehouses.items' AND id=$1`, [id]))[0].data;

  beforeAll(async () => {
    t = await createTestApp();
    admin = await adminToken(t);
    keeper = await newUser(t, admin, 'inv_keeper', 'warehouse');
    viewer = await newUser(t, admin, 'inv_viewer', 'viewer');
    mgr = await newUser(t, admin, 'inv_mgr', 'viewer');
    await sync(t, admin, { changes: [
      { collection: 'warehouses.items', id: 'ic1', op: 'upsert', baseRev: 0, set: { id: 'ic1', name: 'صنف تكلفة' } },
      { collection: 'warehouses.items', id: 'ic2', op: 'upsert', baseRev: 0, set: { id: 'ic2', name: 'صنف تاني' } },
      { collection: 'warehouses.locations', id: 'IL1', op: 'upsert', baseRev: 0, set: { id: 'IL1', name: 'مخزن أ' } },
    ] });
  });
  afterAll(async () => t?.close());

  it('403 before 400 without permission', async () => {
    expect((await api(viewer.token).post(`${I}/receipts`, { bogus: 1 })).status).toBe(403);
    expect((await api(viewer.token).post(`${I}/issues`, {})).status).toBe(403);
    expect((await api(viewer.token).post(`${I}/counts`, {})).status).toBe(403);
    expect((await api(keeper.token).post(`${I}/receipts`, { itemId: 'ic1', locationId: 'IL1', qty: 'x', unitCost: '1' })).status).toBe(400);
  });

  it('receipts compute moving weighted average at 6 decimals HALF_UP; issue freezes cost', async () => {
    const r1 = await api(keeper.token).post(`${I}/receipts`, { itemId: 'ic1', locationId: 'IL1', qty: '3', unitCost: '10' });
    expect(r1.status).toBe(201);
    const r2 = await api(keeper.token).post(`${I}/receipts`, { itemId: 'ic1', locationId: 'IL1', qty: '4', unitCost: '11.333333' });
    expect(r2.status).toBe(201);
    // (3*10 + 4*11.333333)/7 = 10.761904571428… → 10.761905
    expect(String((await item('ic1')).avgCost)).toBe('10.761905');
    expect(String((await item('ic1')).lastCost)).toBe('11.333333');
    const iss = await api(keeper.token).post(`${I}/issues`, { itemId: 'ic1', locationId: 'IL1', qty: '2' });
    expect(iss.status).toBe(201);
    const mv = { c: String((await t.ds.query(`SELECT data FROM legacy_records WHERE collection='warehouses.movements' AND data->>'type'='out' AND data->>'itemId'='ic1'`))[0].data.unitCost) };
    expect(mv.c).toBe('10.761905');
    expect(String((await item('ic1')).avgCost)).toBe('10.761905'); // الصرف مايغيّرش المتوسط
  });

  it('negative stock is refused with 409', async () => {
    const r = await api(keeper.token).post(`${I}/issues`, { itemId: 'ic1', locationId: 'IL1', qty: '100' });
    expect(r.status).toBe(409);
    expect(JSON.stringify(r.body)).toContain('NEGATIVE_STOCK');
    expect((await t.ds.query(`SELECT wh_balance('ic1','IL1')::text AS b`))[0].b).toMatch(/^5(\.0+)?$/);
  });

  it('valuation = qty × avg', async () => {
    const v = await api(keeper.token).get(`${I}/valuation`);
    expect(v.status).toBe(200);
    const row = (v.body.rows ?? v.body.items ?? []).find((x: { itemId: string }) => x.itemId === 'ic1');
    expect(row).toBeTruthy();
    expect(Number(row.value)).toBeCloseTo(5 * 10.761905, 5);
  });

  it('stocktake: numbering without gaps, lines, submit creates adjustments (NO_WORKFLOW surfaces), cancel releases number', async () => {
    const c1 = await api(keeper.token).post(`${I}/counts`, { locationId: 'IL1' });
    expect(c1.status).toBe(201);
    expect(c1.body.code).toMatch(/^SC-\d{4}-00001$/);
    const g = (await api(keeper.token).get(`${I}/counts/${c1.body.id}`)).body;
    expect(g.lines.find((l: { itemId: string }) => l.itemId === 'ic1').systemQty).toMatch(/^5/);
    const sv = await api(keeper.token).post(`${I}/counts/${c1.body.id}/lines`, { rev: g.rev, lines: [{ itemId: 'ic1', countedQty: '4' }] });
    expect(sv.status).toBe(200);
    expect((await api(viewer.token).post(`${I}/counts/${c1.body.id}/cancel`, { rev: 1, reason: 'xxx' })).status).toBe(403);
    const c2 = await api(keeper.token).post(`${I}/counts`, { locationId: 'IL1' });
    expect(c2.body.code).toMatch(/-00002$/);
    const g2 = (await api(keeper.token).get(`${I}/counts/${c2.body.id}`)).body;
    const cx = await api(keeper.token).post(`${I}/counts/${c2.body.id}/cancel`, { rev: g2.rev, reason: 'إلغاء اختبار' });
    expect(cx.status).toBe(200);
    // إرسال الفروق: من غير مسار اعتماد لازم يفشل برسالة واضحة (مش يعدّل المخزون)
    const sub = await api(keeper.token).post(`${I}/counts/${c1.body.id}/submit`, { rev: (await api(keeper.token).get(`${I}/counts/${c1.body.id}`)).body.rev });
    expect(sub.body.code).toBe("UNKNOWN_DOCUMENT_TYPE");
    expect((await t.ds.query(`SELECT wh_balance('ic1','IL1')::text AS b`))[0].b).toMatch(/^5(\.0+)?$/);
    // مسار اعتماد: بعد ضبطه الإرسال بينجح وبيربط التسوية
    await api(admin).post('/api/v1/approvals/config/document-types', { code: 'stock-adjustment', name: 'تسوية مخزنية', module: 'warehouses.home' });
    await api(admin).post('/api/v1/approvals/config/workflows', { documentType: 'stock-adjustment', levels: [{ mode: 'ANY', approvers: [{ type: 'USER', ref: mgr.id }] }] });
    const sub2 = await api(keeper.token).post(`${I}/counts/${c1.body.id}/submit`, { rev: (await api(keeper.token).get(`${I}/counts/${c1.body.id}`)).body.rev });
    expect(sub2.status).toBe(200);
    const after = (await api(keeper.token).get(`${I}/counts/${c1.body.id}`)).body;
    expect(after.status).toBe('submitted');
    expect(after.lines.find((l: { itemId: string }) => l.itemId === 'ic1').adjustmentId).toBeTruthy();
  });
});
