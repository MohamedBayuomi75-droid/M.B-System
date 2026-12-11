import { adminToken, bearer, createTestApp, newUser, sync, TestApp } from './app';

/** 13م.8ب — إيقاف/أرشفة الأطراف بسبب إلزامي (بديل الحذف). بيانات اختبار بس. */
describe('party deactivation', () => {
  let t: TestApp;
  let admin: string;
  let viewer: { token: string };
  let k = 0;
  const api = (tok: string) => ({
    post: (p: string, b: object = {}) => t.http().post(p).set(bearer(tok)).set({ 'idempotency-key': `ps-${Date.now()}-${++k}` }).send(b),
    get: (p: string) => t.http().get(p).set(bearer(tok)),
  });
  const P = '/api/v1/party-status';
  const up = (collection: string, id: string, set: object) => ({ collection, id, op: 'upsert', baseRev: 0, set: { id, ...set } });

  beforeAll(async () => {
    t = await createTestApp();
    admin = await adminToken(t);
    viewer = await newUser(t, admin, 'ps_viewer', 'viewer');
    await sync(t, admin, { changes: [
      up('ledger.suppliers', 'S1', { name: 'مورد 1', openingBalance: 0, extraFields: [], attachments: [] }),
      up('ledger.suppliers', 'S2', { name: 'مورد 2', openingBalance: 0, extraFields: [], attachments: [] }),
      up('warehouses.items', 'PI1', { name: 'صنف' }),
      up('warehouses.items', 'PI2', { name: 'صنف 2' }),
      up('warehouses.locations', 'PL1', { name: 'مخزن' }),
      up('projects', 'PR1', { name: 'مشروع', status: 'active' }),
      up('projects', 'PR2', { name: 'مشروع 2', status: 'مكتمل' }),
    ] });
  });
  afterAll(async () => t?.close());

  it('403 before 400, reason mandatory, unknown kind 404', async () => {
    expect((await api(viewer.token).post(`${P}/supplier/S1/deactivate`, { nope: 1 })).status).toBe(403);
    expect((await api(admin).post(`${P}/supplier/S1/deactivate`, { reason: 'x' })).status).toBe(400);
    expect((await api(admin).post(`${P}/bogus/S1/deactivate`, { reason: 'سبب كافي' })).status).toBe(404);
  });

  it('supplier: blocked while balance open, allowed at zero; history kept; new invoice/payment refused when inactive', async () => {
    const inv = await api(admin).post('/api/v1/supplier-invoices', { supplierId: 'S1', invoiceNo: 'P-1', date: '2027-04-01', isReturn: false, baseValue: '100', project: 'مشروع' });
    expect(inv.status).toBe(201);
    const blocked = await api(admin).post(`${P}/supplier/S1/deactivate`, { reason: 'تجربة الإيقاف' });
    expect([blocked.status, blocked.body.code]).toEqual([409, 'OPEN_TRANSACTIONS']);
    const ok = await api(admin).post(`${P}/supplier/S2/deactivate`, { reason: 'مورد متوقف عن التعامل' });
    expect(ok.status).toBe(200);
    expect(ok.body.inactive).toBe(true);
    expect((await api(admin).post(`${P}/supplier/S2/deactivate`, { reason: 'تاني' })).status).toBe(409);
    const newInv = await api(admin).post('/api/v1/supplier-invoices', { supplierId: 'S2', invoiceNo: 'P-2', date: '2027-04-01', isReturn: false, baseValue: '50', project: 'مشروع' });
    expect([newInv.status, newInv.body.code]).toEqual([409, 'PARTY_INACTIVE']);
    const re = await api(admin).post(`${P}/supplier/S2/reactivate`, { reason: 'رجع يتعامل' });
    expect(re.body.inactive).toBe(false);
    expect(re.body.history).toHaveLength(1);
    expect((await t.ds.query(`SELECT count(*)::int AS n FROM party_deactivations WHERE entity_id='S2'`))[0].n).toBe(1); // مفيش حذف
    expect((await t.ds.query(`SELECT count(*)::int AS n FROM audit_log WHERE action IN ('party.deactivate','party.reactivate')`))[0].n).toBeGreaterThanOrEqual(2);
  });

  it('item: blocked with stock, allowed at zero, receipts refused when inactive', async () => {
    expect((await api(admin).post('/api/v1/inventory/receipts', { itemId: 'PI1', locationId: 'PL1', qty: '2', unitCost: '5' })).status).toBe(201);
    expect((await api(admin).post(`${P}/item/PI1/deactivate`, { reason: 'صنف قديم' })).body.code).toBe('OPEN_TRANSACTIONS');
    expect((await api(admin).post(`${P}/item/PI2/deactivate`, { reason: 'صنف قديم' })).status).toBe(200);
    expect((await api(admin).post('/api/v1/inventory/receipts', { itemId: 'PI2', locationId: 'PL1', qty: '1', unitCost: '5' })).body.code).toBe('PARTY_INACTIVE');
  });

  it('project: running blocked, completed allowed', async () => {
    expect((await api(admin).post(`${P}/project/PR1/deactivate`, { reason: 'مشروع شغال' })).body.code).toBe('OPEN_TRANSACTIONS');
    expect((await api(admin).post(`${P}/project/PR2/deactivate`, { reason: 'مشروع خلص' })).status).toBe(200);
    expect((await api(admin).get(`${P}/project`)).body).toHaveLength(1);
  });
});
