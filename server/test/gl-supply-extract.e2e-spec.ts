import { adminToken, bearer, createTestApp, newUser, sync, TestApp } from './app';

/** مستخلص التوريد G8: إنشاء/اعتماد/إلغاء + قيده بالترحيل (قالب غير معتمد لحد المدير المالي). بيانات اختبار بس. */
describe('supply extract + GL', () => {
  let t: TestApp; let admin: string; let acc: { id: string; token: string }; let fm: { id: string; token: string }; let none: { id: string; token: string }; let k = 0;
  const G = '/api/v1/gl'; const P = '/api/v1/gl/posting'; const SX = '/api/v1/supply'; const INV = '/api/v1/inventory';
  const post = (path: string, body: Record<string, unknown> = {}, tok = admin) => t.http().post(path).set(bearer(tok)).set('Idempotency-Key', `sx-key-${++k}`).send(body);
  const get = async (path: string, tok = admin) => (await t.http().get(path).set(bearer(tok))).body;
  const stored = async (type: string, sourceId: string) => (await t.ds.query(
    `SELECT a.code, l.debit::text AS d, l.credit::text AS c, coalesce(l.party_id, '') AS party FROM gl_journal_lines l JOIN gl_accounts a ON a.id = l.account_id JOIN gl_journals j ON j.id = l.journal_id
      WHERE j.source_type = $1 AND j.source_id = $2 AND j.status <> 'cancelled' ORDER BY a.code, l.debit DESC`, [type, sourceId]))
    .map((r: { code: string; d: string; c: string; party: string }) => `${r.code}|${r.d}|${r.c}|${r.party}`);
  const gen = (docType: string) => post(`${P}/batches`, { docType, dateFrom: '2027-01-01', dateTo: '2027-12-31' }, acc.token);
  const flow = async (batchId: string) => {
    let b = await get(`${P}/batches/${batchId}`);
    b = (await post(`${P}/batches/${batchId}/submit`, { rev: b.rev }, acc.token)).body;
    expect((await post(`/api/v1/approvals/requests/${b.approvalRequestId}/approve`, {}, fm.token)).status).toBe(200);
    b = await get(`${P}/batches/${batchId}`);
    return (await post(`${P}/batches/${batchId}/post`, { rev: b.rev }, fm.token)).body;
  };
  let extractId = '';

  beforeAll(async () => {
    t = await createTestApp(); admin = await adminToken(t);
    await sync(t, admin, { changes: [
      { collection: 'clients.customers', id: 'cu1', op: 'upsert', baseRev: 0, set: { id: 'cu1', name: 'عميل توريد' } },
      { collection: 'projects', id: 'p1', op: 'upsert', baseRev: 0, set: { id: 'p1', name: 'مشروع توريد', code: 'PRJ-010' } },
      { collection: 'warehouses.items', id: 'sx1', op: 'upsert', baseRev: 0, set: { id: 'sx1', name: 'رمل' } },
      { collection: 'warehouses.locations', id: 'SL1', op: 'upsert', baseRev: 0, set: { id: 'SL1', name: 'مخزن' } },
    ] });
    acc = await newUser(t, admin, 'sx_acc', 'glAccountant'); fm = await newUser(t, admin, 'sx_fm', 'financeManager'); none = await newUser(t, admin, 'sx_none', 'custom', { pages: [] });
    await post(`${G}/accounts/load-template`); await post(`${G}/cost-centers/sync-projects`); await post(`${G}/fiscal-years`, { year: 2027 });
    const thisYear = new Date().getFullYear(); if (thisYear !== 2027) await post(`${G}/fiscal-years`, { year: thisYear });
    for (const [c, n, who] of [['gl-posting-batch', 'دفعة ترحيل', fm.id], ['gl-journal', 'قيد يومية', fm.id]]) {
      expect((await post('/api/v1/approvals/config/document-types', { code: c, name: n, module: 'gl.journals' })).status).toBe(201);
      expect((await post('/api/v1/approvals/config/workflows', { documentType: c, levels: [{ mode: 'ANY', approvers: [{ type: 'USER', ref: who }] }] })).status).toBe(201);
    }
    expect((await post(`${SX}/prices`, { customerId: 'cu1', itemId: 'sx1', price: '15.5', validFrom: '2027-01-01' })).status).toBe(201);
    expect((await post(`${INV}/receipts`, { itemId: 'sx1', locationId: 'SL1', qty: '100', unitCost: '10', date: '2027-01-02' })).status).toBe(201);
    expect((await post(`${INV}/issues`, { itemId: 'sx1', locationId: 'SL1', qty: '10', projectId: 'p1', supplyCustomerId: 'cu1', date: '2027-02-01', haulFee: '300', vehicleNo: '1' })).status).toBe(201);
  });
  afterAll(async () => t?.close());

  it('extract: 403 first, preview, create from unbilled, no double billing, approve', async () => {
    expect((await t.http().get(`${SX}/extracts`).set(bearer(none.token))).status).toBe(403);
    expect((await post(`${SX}/extracts`, {}, none.token)).status).toBe(403);
    const pv = await get(`${SX}/unbilled?customerId=cu1&projectId=p1`);
    expect(pv.rows).toHaveLength(1); expect(pv.rows[0]).toMatchObject({ qty: '10', cost: '100.000000', revenue: '155.000000' });
    const c = await post(`${SX}/extracts`, { customerId: 'cu1', projectId: 'p1', date: '2027-03-01' });
    expect(c.status).toBe(201); expect(c.body).toMatchObject({ revenue: '155.000000', cost: '100.000000', haulFee: '300.000000', status: 'مسودة' });
    expect(c.body.code).toMatch(/^TSE-\d{4}-\d{5}$/);
    extractId = c.body.id;
    expect((await post(`${SX}/extracts`, { customerId: 'cu1', projectId: 'p1', date: '2027-03-01' })).status).toBe(409); // اتفوترت
    expect((await get(`${SX}/unbilled?customerId=cu1&projectId=p1`)).rows).toHaveLength(0);
    const a = await post(`${SX}/extracts/${extractId}/approve`);
    expect(a.status).toBe(200); expect(a.body).toMatchObject({ status: 'معتمد', margin: '-245.000000' });
    expect((await post(`${SX}/extracts/${extractId}/approve`)).status).toBe(409);
  });

  it('posting: stock-issue skips the supply movement; supply-extract journals revenue, FIFO cost and haul fee; cancel reverses the journal and frees the supplies', async () => {
    for (const d of ['stock-issue', 'supply-extract']) expect((await post(`${P}/templates/${d}/approve`, { note: 'مراجعة' }, fm.token)).status).toBe(201);
    const si = await gen('stock-issue');
    expect(si.status).toBe(400); expect(si.body.code).toBe('NOTHING_TO_POST'); // الصرف الوحيد توريد لعميل فاتخطّى
    expect(await t.ds.query(`SELECT 1 FROM gl_journals WHERE source_type = 'stock-issue' AND status <> 'cancelled'`)).toHaveLength(0); // الصرف متخطّى مش متولّد
    const b = await gen('supply-extract');
    expect(b.status).toBe(201);
    const posted = await flow(b.body.id);
    expect(posted.status).toBeDefined();
    expect(await stored('supply-extract', extractId)).toEqual([
      '1221|155.000000|0.000000|cu1', '1231|0.000000|100.000000|', '2223|0.000000|300.000000|', '4131|0.000000|155.000000|', '5171|300.000000|0.000000|', '5171|100.000000|0.000000|']);
    expect((await post(`${SX}/extracts/${extractId}/cancel`, { reason: 'تجربة' })).status).toBe(200);
    expect(await stored('supply-extract-reversal', extractId)).toEqual([
      '1221|0.000000|155.000000|cu1', '1231|100.000000|0.000000|', '2223|300.000000|0.000000|', '4131|155.000000|0.000000|', '5171|0.000000|100.000000|', '5171|0.000000|300.000000|']);
    expect((await get(`${SX}/unbilled?customerId=cu1&projectId=p1`)).rows).toHaveLength(1);
  });
});
