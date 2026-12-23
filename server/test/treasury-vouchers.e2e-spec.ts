import { adminToken, bearer, createTestApp, newUser, sync, TestApp } from './app';

/** الدفعة 2: السندات RV/CPV/TV، منع تجاوز الرصيد، عُهد المواقع، وإيداع الشيك */
describe('treasury vouchers, funds guard, custody and cheque deposit', () => {
  let t: TestApp;
  let admin: string;
  let outsider: string;
  let k = 0;
  const G = '/api/v1/gl';
  const V = `${G}/vouchers`;
  const get = (path: string, tok = admin) => t.http().get(path).set(bearer(tok));
  const post = (path: string, body: Record<string, unknown> = {}, tok = admin) => t.http().post(path).set(bearer(tok)).set('Idempotency-Key', `tv-key-${++k}`).send(body);
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(new Date());
  let acc: Record<string, string> = {};
  const tr: Record<string, string> = {};
  const voucher = (over: Record<string, unknown>) => ({ type: 'RV', date: today, treasuryId: tr.main, accountId: acc['3111'], amount: '1000', description: 'سند اختبار', ...over });
  /** قيد الاختبار بيترحّل مباشرة في القاعدة (دورة الاعتماد متغطية في gl-journals) */
  const forcePost = (id: string) => t.ds.query(`UPDATE gl_journals SET status = 'posted', number = 'T-' || left(id, 20), posted_by = gen_random_uuid(), posted_at = now() WHERE id = $1`, [id]);

  beforeAll(async () => {
    t = await createTestApp();
    admin = await adminToken(t);
    outsider = (await newUser(t, admin, 'tv_out', 'warehouse')).token;
    expect((await sync(t, admin, { changes: [{ collection: 'clients.customers', id: 'cu1', op: 'upsert', baseRev: 0, set: { id: 'cu1', name: 'عميل اختبار' } }] })).status).toBe(200);
    expect((await post(`${G}/accounts/load-template`)).status).toBe(201);
    expect((await post(`${G}/fiscal-years`, { year: Number(today.slice(0, 4)) })).status).toBe(201);
    acc = Object.fromEntries((await t.ds.query(`SELECT code, id FROM gl_accounts`)).map((r: { code: string; id: string }) => [r.code, r.id]));
    for (const [key, code, kind] of [['main', '1211', 'cash'], ['bank', '1213', 'bank']]) {
      const r = await post(`${G}/treasuries`, { code: key, name: key, kind, accountId: acc[code] });
      expect(r.status).toBe(201);
      tr[key] = r.body.id;
    }
  });
  afterAll(async () => t?.close());

  it('custody is a treasury kind on 1212 only, with the person responsible', async () => {
    const bad = await post(`${G}/treasuries`, { code: 'c-bad', name: 'x', kind: 'custody', accountId: acc['1214'] ?? acc['1211'], custodian: 'أحمد' });
    expect(bad.status).toBe(400);
    const r = await post(`${G}/treasuries`, { code: 'site1', name: 'عُهدة الموقع', kind: 'custody', accountId: acc['1212'], custodian: 'أحمد' });
    expect([r.status, r.body.kind, r.body.custodian]).toEqual([201, 'custody', 'أحمد']);
    tr.site = r.body.id;
  });

  it('403 before validation', async () => {
    expect((await post(V, {}, outsider)).status).toBe(403);
  });

  it('receipt voucher: numbered draft journal, treasury debited', async () => {
    const r = await post(V, voucher({ amount: '1000.000001' }));
    expect([r.status, r.body.voucherNo, r.body.status]).toEqual([201, `RV-${today.slice(0, 4)}-00001`, 'draft']);
    expect(r.body.lines.map((l: { accountId: string; debit: string; credit: string }) => [l.accountId, l.debit, l.credit])).toEqual([
      [acc['1211'], '1000.00', '0.00'], [acc['3111'], '0.00', '1000.00']]);
    await forcePost(r.body.id);
  });

  it('payment voucher and transfer cannot exceed what is available', async () => {
    const over = await post(V, voucher({ type: 'PV', accountId: acc['3111'], amount: '1000.000002' }));
    expect([over.status, over.body.code]).toEqual([409, 'INSUFFICIENT_FUNDS']);
    const transfer = await post(V, voucher({ type: 'TV', toTreasuryId: tr.site, accountId: undefined, amount: '600' }));
    expect([transfer.status, transfer.body.voucherNo]).toEqual([201, `TV-${today.slice(0, 4)}-00001`]);
    await forcePost(transfer.body.id);
    const rows = (await get(`${G}/treasuries`)).body.rows;
    const of = (code: string) => rows.find((x: { code: string }) => x.code === code);
    expect([of('main').available, of('site1').balance, of('site1').available]).toEqual(['400.000001', '600.00', '600.000000']);
  });

  it('the same treasury on both sides of a transfer is refused', async () => {
    const r = await post(V, voucher({ type: 'TV', toTreasuryId: tr.main, accountId: undefined, amount: '1' }));
    expect(r.status).toBe(400);
  });

  it('cheque: deposit at a bank, then the clearing notice defaults to that bank', async () => {
    const c = await post('/api/v1/client-collections', { customerId: 'cu1', collectionDate: today, amount: '500', method: 'شيك', refNo: '77' });
    expect([c.status, c.body.message]).toEqual([201, undefined]);
    const items = [{ sourceType: 'client-collection', sourceId: String(c.body.id) }];
    expect((await post('/api/v1/cheques/deposits', { date: today, treasuryId: tr.main, items }, admin)).status).toBe(400); // لازم حساب بنك
    const d = await post('/api/v1/cheques/deposits', { date: today, treasuryId: tr.bank, items });
    expect(d.status).toBe(201);
    const pend = (await get('/api/v1/cheques/pending?direction=in')).body.rows;
    expect(pend[0]).toMatchObject({ depositDate: today, depositTreasuryId: tr.bank });
    expect((await post('/api/v1/cheques/deposits', { date: today, treasuryId: tr.bank, items })).status).toBe(409);
    const n = await post('/api/v1/cheques/notices', { outcome: 'cleared', date: today, items });
    expect(n.status).toBe(201);
    const [row] = await t.ds.query(`SELECT treasury_id FROM cheque_settlements`);
    expect(row.treasury_id).toBe(tr.bank);
  });
});
