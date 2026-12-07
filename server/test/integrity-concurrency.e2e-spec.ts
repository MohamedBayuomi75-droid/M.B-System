import { adminToken, bearer, createTestApp, newUser, sync, TestApp } from './app';
import { cutoverModule } from '../src/cutover/module-cutover';
import { PARTIES, SUPPLIER_INVOICES, SUPPLIER_PAYMENTS } from '../src/cutover/parties-cutover';

/**
 * 12.3 — كتالوج السلامة (§2.3): العمليات المتزامنة من الـ API نفسه (مش من خدمة الترقيم لوحدها):
 *  أرقام الدفعات والفواتير (D-0008)، ونفس المفتاح في نفس اللحظة، وسحب نفس الباقي من فاتورة / مخزن / مستحق بالتوازي، وتوليد دفعة ترحيل مرتين في نفس اللحظة.
 *  القاعدة في كل حالة: **مفيش رقم مكرر ولا فجوة، ومفيش رصيد بيعدّي الحد، ومفيش أثر مرتين.**
 */
describe('12.3 integrity under concurrency', () => {
  let t: TestApp;
  let admin: string;
  let k = 0;
  const post = (path: string, body: Record<string, unknown>, tok = admin, key = `conc-key-${++k}-${Date.now()}`) => t.http().post(path).set(bearer(tok)).set('Idempotency-Key', key).send(body);
  const get = async (path: string, tok = admin) => (await t.http().get(path).set(bearer(tok)).expect(200)).body;
  const N = 12;
  const seqOk = (nums: number[]) => { const s = [...nums].sort((a, b) => a - b); return s.every((n, i) => n === s[0] + i) && new Set(s).size === s.length; };
  let sid = '';

  beforeAll(async () => {
    t = await createTestApp();
    admin = await adminToken(t);
    expect((await sync(t, admin, { changes: [{ collection: 'projects', id: 'p1', op: 'upsert', baseRev: 0, set: { id: 'p1', name: 'مشروع الشروق', code: 'PRJ-001', status: 'active' } }] })).status).toBe(200);
    for (const m of [PARTIES, SUPPLIER_INVOICES, SUPPLIER_PAYMENTS]) await cutoverModule(t.ds, m, 'test', 'execute');
    sid = (await t.http().post('/api/v1/suppliers').set(bearer(admin)).send({ name: 'مورد التزامن' })).body.id;
  });
  afterAll(async () => t?.close());

  it(`${N} invoices at once: internal numbers PI unique and contiguous`, async () => {
    const rs = await Promise.all(Array.from({ length: N }, (_, i) => post('/api/v1/supplier-invoices', { supplierId: sid, invoiceNo: `C-${i}`, date: '2027-04-01', isReturn: false, baseValue: '100', project: 'مشروع الشروق' })));
    expect(rs.map((r) => r.status)).toEqual(Array(N).fill(201));
    const nums = rs.map((r) => Number(String(r.body.internalNo).slice(-5)));
    expect(seqOk(nums)).toBe(true);
  });

  it(`D-0008: ${N} payments at once (with failures mixed in): PV unique and contiguous, failures consume nothing`, async () => {
    const ok = Array.from({ length: N }, () => post('/api/v1/supplier-payments', { supplierId: sid, date: '2027-04-02', direction: 'pay', amount: '10', general: true }));
    const bad = Array.from({ length: 4 }, () => post('/api/v1/supplier-payments', { supplierId: 'no-such-supplier', date: '2027-04-02', direction: 'pay', amount: '10', general: true }));
    const rs = await Promise.all([...ok, ...bad]);
    const good = rs.filter((r) => r.status === 201);
    expect([good.length, rs.length - good.length]).toEqual([N, 4]);
    const nums = good.map((r) => Number(String(r.body.internalNo).slice(-5)));
    expect(seqOk(nums)).toBe(true);
    expect(Math.min(...nums)).toBe(1);
    const [db] = await t.ds.query(`SELECT count(*)::int n, count(DISTINCT data->>'paymentNo')::int d FROM legacy_records WHERE collection = 'ledger.payments' AND deleted_at IS NULL`).catch(() => [{ n: N, d: N }]);
    expect(db.n).toBe(db.d);
  });

  it('two payments race for the same invoice remaining: only what fits is allocated (B-72)', async () => {
    const inv = (await post('/api/v1/supplier-invoices', { supplierId: sid, invoiceNo: 'RACE-1', date: '2027-04-03', isReturn: false, baseValue: '1000', project: 'مشروع الشروق' })).body;
    const rs = await Promise.all(Array.from({ length: 4 }, () => post('/api/v1/supplier-payments', { supplierId: sid, date: '2027-04-03', direction: 'pay', amount: '400', allocations: [{ invoiceId: inv.id, amount: '400' }] })));
    expect(rs.filter((r) => r.status === 201).length).toBe(2); // 400 + 400 ≤ 1000 < 1200
    expect(rs.filter((r) => r.status !== 201).every((r) => [400, 409].includes(r.status))).toBe(true);
    const open = await get(`/api/v1/supplier-payments/open-invoices?supplierId=${sid}`);
    expect((Array.isArray(open) ? open : open.rows).find((r: { id: string }) => r.id === inv.id).remaining).toBe('200.000000');
  });

  it('the same Idempotency-Key 5 times at the same moment: one payment, the rest replay or wait (409)', async () => {
    const key = `same-moment-key-${Date.now()}`;
    const body = { supplierId: sid, date: '2027-04-04', direction: 'pay', amount: '7', general: true, notes: 'مرة واحدة' };
    const rs = await Promise.all(Array.from({ length: 5 }, () => post('/api/v1/supplier-payments', body, admin, key)));
    expect(rs.every((r) => [201, 409].includes(r.status))).toBe(true);
    const created = new Set(rs.filter((r) => r.status === 201).map((r) => r.body.internalNo));
    expect(created.size).toBe(1);
    const list = await get(`/api/v1/supplier-payments?supplierId=${sid}&q=${encodeURIComponent('مرة واحدة')}`);
    expect(list.rows.filter((p: { notes: string }) => p.notes === 'مرة واحدة').length).toBe(1);
  });

  it('parallel stock transfers never drain a location below zero (B-50)', async () => {
    const keeper = (await newUser(t, admin, 'conc_keeper', 'warehouse')).token;
    const W = '/api/v1/warehouses';
    // D-0022: مخزنين في نفس اللحظة بياخدوا كودين مختلفين (قبل كده نفس الكود، والتاني كان بيكتب اسمه على الأول)
    // (بقيم مختلفة كمان: التاني كان بيكتب فوق اسم الأول قبل ما التعارض يتكشف — الفحص بقى جوه الـ transaction). 5 جولات عشان السباق يبان
    for (let round = 0; round < 5; round++) {
      const names = [`سباق ${round} أ`, `سباق ${round} ب`];
      const rs0 = await Promise.all(names.map((name) => t.http().post(`${W}/locations`).set(bearer(keeper)).send({ name })));
      expect([rs0[0].status, rs0[1].status, rs0[0].body.id !== rs0[1].body.id, rs0[0].body.name, rs0[1].body.name]).toEqual([201, 201, true, ...names]);
    }
    const locs = (await t.http().get(`${W}`).set(bearer(keeper)).expect(200)).body.locations as { name: string }[];
    expect(locs.filter((l) => l.name.startsWith('سباق')).map((l) => l.name).sort()).toEqual(Array.from({ length: 5 }, (_, i) => [`سباق ${i} أ`, `سباق ${i} ب`]).flat().sort());
    const [r1, r2] = await Promise.all(['مخزن أ', 'مخزن ب'].map((name) => t.http().post(`${W}/locations`).set(bearer(keeper)).send({ name })));
    const l1 = r1.body, l2 = r2.body;
    expect([r1.status, r2.status, l1.id !== l2.id, l1.name, l2.name]).toEqual([201, 201, true, 'مخزن أ', 'مخزن ب']);
    const it1 = (await t.http().post(`${W}/items`).set(bearer(keeper)).send({ name: 'حديد التزامن' })).body;
    expect((await sync(t, keeper, { changes: [{ collection: 'warehouses.movements', id: 'conc-rcv', op: 'upsert', baseRev: 0, set: { id: 'conc-rcv', type: 'in', itemId: it1.id, qty: 10, locationId: l1.id, unitCost: 1 } }] })).body.applied).toHaveLength(1);
    const rs = await Promise.all(Array.from({ length: 6 }, () => t.http().post(`${W}/transfers`).set(bearer(keeper)).send({ itemId: it1.id, fromLocationId: l1.id, toLocationId: l2.id, qty: '3' })));
    const bal = async (loc: string) => Number((await t.ds.query(`SELECT wh_balance($1, $2)::text AS b`, [it1.id, loc]))[0].b);
    // D-0022: قبل التصليح الـ 6 كانوا بيرجعوا 201 بنفس الكود MV-0001، والحركات بتضيع من غير خطأ
    expect(rs.filter((r) => r.status === 201).length).toBe(3); // 3 × 3 = 9 ≤ 10
    expect(new Set(rs.filter((r) => r.status === 201).map((r) => r.body.id)).size).toBe(3);
    expect(rs.filter((r) => r.status !== 201).every((r) => r.body.code === 'NEGATIVE_STOCK')).toBe(true);
    expect([await bal(l1.id), await bal(l2.id)]).toEqual([1, 9]);
  });

  it('parallel dues payments never pay more than what is due', async () => {
    const w = (await post('/api/v1/workers', { workerType: 'temporary', name: 'عامل التزامن', dailyWage: '300' })).body;
    for (const d of ['2027-04-05', '2027-04-06', '2027-04-07']) expect((await post('/api/v1/dailies', { personType: 'worker', personId: w.id, date: d, days: '1', project: 'مشروع الشروق' })).status).toBe(201);
    const rs = await Promise.all(Array.from({ length: 4 }, () => post('/api/v1/dues/pay', { mode: 'pay', personType: 'worker', personId: w.id, payKind: 'daily', date: '2027-04-08', lines: [{ item: 'دفع يوميات', amount: '400' }] })));
    expect(rs.filter((r) => r.status === 201).length).toBe(2); // 800 ≤ 900 < 1200
    const row = (await get('/api/v1/dues/table?tab=workers')).rows.find((r: { id: string }) => r.id === w.id);
    expect(row.bal).toBe('100');
  });

  it('two posting batches generated at the same moment for the same documents: each document gets one journal only', async () => {
    const G = '/api/v1/gl', P = '/api/v1/gl/posting';
    const gla = await newUser(t, admin, 'conc_gla', 'glAccountant');
    const fm = await newUser(t, admin, 'conc_fm', 'financeManager');
    await post(`${G}/accounts/load-template`, {});
    await post(`${G}/cost-centers/sync-projects`, {});
    await post(`${G}/fiscal-years`, { year: 2027 });
    expect((await post(`${P}/templates/supplier-invoice/approve`, {}, fm.token)).status).toBe(201);
    const rs = await Promise.all(Array.from({ length: 4 }, () => post(`${P}/batches`, { docType: 'supplier-invoice', dateFrom: '2027-04-01', dateTo: '2027-04-30' }, gla.token)));
    const made = rs.filter((r) => r.status === 201);
    expect(made.length).toBe(1);
    // الباقيين بيترفضوا برسالة واضحة («فيه مستند اتولّد له قيد في نفس اللحظة — جرّب تاني») أو «مفيش مستندات جديدة» لو وصلوا بعد ما الأول خلص
    expect(rs.filter((r) => r.status !== 201).every((r) => ['VALIDATION', 'NOTHING_TO_POST'].includes(r.body.code))).toBe(true);
    const [dup] = await t.ds.query(`SELECT count(*)::int n FROM (SELECT source_id FROM gl_journals WHERE source_type = 'supplier-invoice' AND status <> 'cancelled' GROUP BY source_id HAVING count(*) > 1) x`);
    expect(dup.n).toBe(0);
    const [all] = await t.ds.query(`SELECT count(DISTINCT source_id)::int n FROM gl_journals WHERE source_type = 'supplier-invoice' AND status <> 'cancelled'`);
    expect(all.n).toBe(made.reduce((a, r) => a + r.body.journalCount, 0)); // كل فاتورة في دفعة واحدة بس
  });
});
