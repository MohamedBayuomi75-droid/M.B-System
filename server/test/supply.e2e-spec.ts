import { adminToken, bearer, createTestApp, newUser, sync, TestApp } from './app';

/** التوريدات G8: أسعار التوريد + صرف «توريد لعميل» (سعر من القايمة أو يدوي، FIFO، بدون سالب). بيانات اختبار بس. */
describe('supply prices & supply issue', () => {
  let t: TestApp; let admin: string; let keeper: { id: string; token: string }; let none: { id: string; token: string }; let k = 0;
  const api = (tok: string) => ({
    post: (p: string, b: object = {}) => t.http().post(p).set(bearer(tok)).set({ 'idempotency-key': `sup-${Date.now()}-${++k}` }).send(b),
    get: (p: string) => t.http().get(p).set(bearer(tok)),
  });
  const mv = async (id: string) => (await t.ds.query(`SELECT data FROM legacy_records WHERE collection='warehouses.movements' AND id=$1`, [id]))[0].data;

  beforeAll(async () => {
    t = await createTestApp(); admin = await adminToken(t);
    keeper = await newUser(t, admin, 'sup_keeper', 'warehouse');
    none = await newUser(t, admin, 'sup_none', 'custom', { pages: [] });
    await sync(t, admin, { changes: [
      { collection: 'warehouses.items', id: 'sx1', op: 'upsert', baseRev: 0, set: { id: 'sx1', name: 'رمل تجريبي' } },
      { collection: 'warehouses.locations', id: 'SL1', op: 'upsert', baseRev: 0, set: { id: 'SL1', name: 'مخزن توريد' } },
      { collection: 'clients.customers', id: 'scu1', op: 'upsert', baseRev: 0, set: { id: 'scu1', name: 'عميل توريد' } },
      { collection: 'projects', id: 'sp1', op: 'upsert', baseRev: 0, set: { id: 'sp1', name: 'مشروع توريد' } },
    ] });
    await api(keeper.token).post('/api/v1/inventory/receipts', { itemId: 'sx1', locationId: 'SL1', qty: '100', unitCost: '10', date: '2027-01-01' });
  });
  afterAll(async () => t?.close());

  it('prices: 403 first, create/duplicate/expire, validation', async () => {
    expect((await api(none.token).get('/api/v1/supply/prices')).status).toBe(403);
    expect((await api(none.token).post('/api/v1/supply/prices', {})).status).toBe(403);
    const p = { customerId: 'scu1', itemId: 'sx1', price: '15.5', validFrom: '2027-01-01' };
    const c = await api(keeper.token).post('/api/v1/supply/prices', p);
    expect(c.status).toBe(201); expect(c.body.price).toBe('15.500000');
    expect((await api(keeper.token).post('/api/v1/supply/prices', p)).status).toBe(409);
    expect((await api(keeper.token).post('/api/v1/supply/prices', { ...p, customerId: 'nope', validFrom: '2027-02-01' })).status).toBe(400);
    expect((await api(keeper.token).get('/api/v1/supply/prices')).body.length).toBe(1);
    const e = await api(keeper.token).post(`/api/v1/supply/prices/${c.body.id}/expire`);
    expect(e.status).toBe(200);
    await api(keeper.token).post('/api/v1/supply/prices', { ...p, validFrom: '2027-01-01', price: '15.5' }); // بعد الإنهاء مسموح تكرار نفس التاريخ
  });

  it('supply issue: price from the list, manual override, FIFO cost, no negative stock, fields need a customer', async () => {
    const base = { itemId: 'sx1', locationId: 'SL1', projectId: 'sp1', supplyCustomerId: 'scu1', date: '2027-01-05' };
    const a = await api(keeper.token).post('/api/v1/inventory/issues', { ...base, qty: '10', vehicleNo: 'س ع 123', haulier: 'مقاول نقل', cubic: '2', trips: '5', haulFee: '300' });
    expect(a.status).toBe(201);
    const ma = await mv(a.body.id);
    expect(ma).toMatchObject({ supplyCustomerId: 'scu1', clientPrice: '15.500000', clientTotal: '155.000000', priceSource: 'price-list', vehicleNo: 'س ع 123', haulFee: '300.000000' });
    const b = await api(keeper.token).post('/api/v1/inventory/issues', { ...base, qty: '4', clientPrice: '20.25' });
    expect(b.status).toBe(201);
    expect(await mv(b.body.id)).toMatchObject({ clientPrice: '20.250000', clientTotal: '81.000000', priceSource: 'manual' });
    const rr = await api(keeper.token).get('/api/v1/supply/reports?from=2027-01-01&to=2027-12-31'); const rp = rr.body.reports;
    expect(rp.map((r: { key: string }) => r.key)).toHaveLength(8);
    const by = (k: string) => rp.find((r: { key: string }) => r.key === k).rows;
    expect(by('daily-issues')).toHaveLength(2);
    expect(by('customer-totals')[0].slice(1)).toEqual(['2', '236.000000', '140.000000', '300.000000', '-204.000000']);
    expect(by('vehicle-totals')[0]).toEqual(['س ع 123', 'مقاول نقل', '1', '10.000000', '5.000000', '300.000000']);
    expect(by('haulier-balances')[0].slice(1)).toEqual(['1', '0.000000', '300.000000', '300.000000']);
    expect((await api(none.token).get('/api/v1/supply/reports')).status).toBe(403);
    expect((await api(keeper.token).post('/api/v1/inventory/issues', { ...base, qty: '1000' })).status).toBe(409);
    expect((await api(keeper.token).post('/api/v1/inventory/issues', { ...base, qty: '1', date: '2026-12-01' })).status).toBe(400); // قبل أي سعر ساري
    expect((await api(keeper.token).post('/api/v1/inventory/issues', { itemId: 'sx1', locationId: 'SL1', qty: '1', vehicleNo: 'x' })).status).toBe(400);
    expect((await api(keeper.token).post('/api/v1/inventory/issues', { itemId: 'sx1', locationId: 'SL1', qty: '1', supplyCustomerId: 'scu1' })).status).toBe(400); // من غير مشروع
  });
});
