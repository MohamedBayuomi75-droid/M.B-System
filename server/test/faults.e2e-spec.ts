import { createHash } from 'node:crypto';
import { Client } from 'pg';
import { adminToken, bearer, createTestApp, newUser, sync, TestApp } from './app';
import { ADMIN_URL } from './db';

/**
 * 12.6 (الأعطال وإعادة المحاولة — خطة v1.4.5، المرحلة 12، د-1/§2.3): السيرفر لازم يفضل سليم والبيانات كاملة لما حاجة تقع في النص.
 *  1. **اتصال القاعدة بيقع في نص الحفظ** (بعد ما السجل اتكتب وقبل الـ commit): مفيش نص عملية — لا سجل ولا تغيير ولا رقم اتحجز —
 *     والسيرفر بيرد بخطأ مفهوم، وإعادة المحاولة **بنفس المفتاح** بتنجح مرة واحدة بالرقم اللي عليه الدور (من غير فجوة).
 *  2. **القاعدة نفسها بتقع وترجع:** الطلبات بتفشل بخطأ (مش بتعلّق ولا السيرفر بيقع)، والفحص الصحي بيقول، وبعد ما ترجع كل حاجة بتشتغل.
 *  3. **السيرفر بيتقفل ويشتغل تاني على نفس القاعدة:** البيانات زي ما هي، والدخول شغّال، والطلب المتكرر بنفس المفتاح بيرجّع نفس الرد من غير تكرار.
 *  4. **الرد ضاع بعد ما العملية اتسجّلت:** إعادة المحاولة بنفس المفتاح = نفس الرد (Idempotent-Replay) ومفيش دفعة مكررة.
 *  5. **السيرفر وقع والعملية لسه شغّالة:** المفتاح مابيفضلش «لسه بيتنفذ» للأبد — بيرجع رد واضح إن النتيجة مش معروفة.
 * الأعطال بتتعمل بـ trigger في القاعدة المؤقتة بتاعة الاختبار بس (بيقفل اتصال الطلب نفسه)، ومفيش حاجة منها في الكود.
 */
describe('12.6 faults: no half-done saves, recovery, restart and safe retry', () => {
  let t: TestApp;
  let admin: string, acc: string, sid: string;
  let k = 0;
  const SI = '/api/v1/supplier-invoices', SP = '/api/v1/supplier-payments';
  const post = (path: string, body: Record<string, unknown>, key = `fault-key-${++k}`, tok = acc) => t.http().post(path).set(bearer(tok)).set('Idempotency-Key', key).send(body);
  const count = async (sql: string, args: unknown[] = []) => Number((await t.ds.query(sql, args))[0].n);
  const dbName = () => new URL(t.dbUrl).pathname.slice(1);
  /** أي إضافة في جدول التغييرات للمجموعة دي بتقفل اتصال الطلب نفسه — يعني الحفظ وقع بعد ما كتب السجل وقبل الـ commit */
  const breakSaves = async (collection: string) => {
    await t.ds.query(`CREATE TABLE IF NOT EXISTS zz_fault (collection text PRIMARY KEY)`);
    await t.ds.query(`CREATE OR REPLACE FUNCTION zz_fault_fn() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN IF EXISTS (SELECT 1 FROM zz_fault WHERE collection = NEW.collection) THEN PERFORM pg_terminate_backend(pg_backend_pid()); END IF; RETURN NEW; END $$`);
    await t.ds.query(`DROP TRIGGER IF EXISTS zz_fault_tr ON changes; CREATE TRIGGER zz_fault_tr BEFORE INSERT ON changes FOR EACH ROW EXECUTE FUNCTION zz_fault_fn()`);
    await t.ds.query(`INSERT INTO zz_fault VALUES ($1) ON CONFLICT DO NOTHING`, [collection]);
  };
  const healSaves = async () => { await t.ds.query(`DELETE FROM zz_fault`); };
  const admin_ = async (sql: string) => { const c = new Client({ connectionString: ADMIN_URL }); await c.connect(); try { await c.query(sql); } finally { await c.end(); } };
  const invoice = (no: string) => ({ supplierId: sid, isReturn: false, invoiceNo: no, date: '2027-02-01', baseValue: '1000', vat: '0', withheld: '0', stampDuty: '0', category: 'حديد', project: 'مشروع' });

  beforeAll(async () => {
    t = await createTestApp();
    admin = await adminToken(t);
    acc = (await newUser(t, admin, 'fault_acc', 'ledgerAccountant')).token;
    sid = (await t.http().post('/api/v1/suppliers').set(bearer(acc)).send({ name: 'مورد الأعطال', openingBalance: '0' }).expect(201)).body.id;
  });
  afterAll(async () => t?.close());

  it('1) the DB connection dies mid-save: nothing is half-written, no number is used, and the same key then succeeds once', async () => {
    const first = await post(SI, invoice('F-1'));
    expect(first.status).toBe(201);
    const before = { recs: await count(`SELECT count(*) n FROM legacy_records WHERE collection = 'ledger.invoices'`), changes: await count(`SELECT count(*) n FROM changes`) };
    await breakSaves('ledger.invoices');
    const key = 'fault-mid-save-1';
    const broken = await post(SI, invoice('F-2'), key);
    expect(broken.status).toBeGreaterThanOrEqual(500);
    expect(JSON.stringify(broken.body)).not.toMatch(/terminat|pg_|SELECT|INSERT/i); // مفيش تفاصيل داخلية للمستخدم
    expect(await count(`SELECT count(*) n FROM legacy_records WHERE collection = 'ledger.invoices'`)).toBe(before.recs);
    expect(await count(`SELECT count(*) n FROM changes`)).toBe(before.changes);
    expect(await count(`SELECT count(*) n FROM legacy_records WHERE collection = 'ledger.invoices' AND data->>'invoiceNo' = 'F-2'`)).toBe(0);
    // السيرفر لسه شغّال (الاتصال اللي وقع اتشال من الـ pool)
    for (let i = 0; i < 5; i++) expect((await t.http().get(SI).set(bearer(acc))).status).toBe(200);
    await healSaves();
    const retry = await post(SI, invoice('F-2'), key);
    expect(retry.status).toBe(201);
    const n1 = Number(String(first.body.internalNo).slice(-5)), n2 = Number(String(retry.body.internalNo).slice(-5));
    expect(n2).toBe(n1 + 1); // NO_GAPS: الرقم اللي اتحجز في المحاولة اللي وقعت رجع
    expect(await count(`SELECT count(*) n FROM legacy_records WHERE collection = 'ledger.invoices' AND data->>'invoiceNo' = 'F-2'`)).toBe(1);
  });

  it('1b) the same for the generic sync path (a batch of records is all-or-nothing)', async () => {
    await breakSaves('workers');
    const changes = [1, 2, 3].map((i) => ({ collection: 'workers', id: `fw${i}`, op: 'upsert', baseRev: 0, set: { id: `fw${i}`, name: `عامل ${i}`, dailyWage: 200 } }));
    const r = await sync(t, admin, { changes });
    expect(r.status).toBeGreaterThanOrEqual(500);
    expect(await count(`SELECT count(*) n FROM legacy_records WHERE collection = 'workers' AND id LIKE 'fw%'`)).toBe(0);
    await healSaves();
    const ok = await sync(t, admin, { changes });
    expect([ok.status, ok.body.conflicts]).toEqual([200, []]);
    expect(await count(`SELECT count(*) n FROM legacy_records WHERE collection = 'workers' AND id LIKE 'fw%'`)).toBe(3);
  });

  it('2) the database goes down and comes back: requests fail cleanly, health says so, and everything works again', async () => {
    await admin_(`ALTER DATABASE "${dbName()}" WITH ALLOW_CONNECTIONS false`);
    await admin_(`SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '${dbName()}' AND pid <> pg_backend_pid()`);
    try {
      const h = await t.http().get('/api/health');
      expect(h.status).toBe(503);
      const r = await t.http().get(SI).set(bearer(acc));
      expect(r.status).toBeGreaterThanOrEqual(500);
      const w = await post(SI, invoice('F-DOWN'));
      expect(w.status).toBeGreaterThanOrEqual(500);
    } finally {
      await admin_(`ALTER DATABASE "${dbName()}" WITH ALLOW_CONNECTIONS true`);
    }
    let h = 0;
    for (let i = 0; i < 50 && h !== 200; i++) { h = (await t.http().get('/api/health')).status; if (h !== 200) await new Promise((r) => setTimeout(r, 100)); }
    expect(h).toBe(200);
    expect((await t.http().get(SI).set(bearer(acc))).status).toBe(200);
    const again = await post(SI, invoice('F-DOWN'));
    expect(again.status).toBe(201);
  });

  it('4) the response is lost after the payment was saved: retrying with the same key replays it, no second payment', async () => {
    const inv = (await post(SI, invoice('F-PAY'))).body;
    const body = { supplierId: sid, date: '2027-02-02', direction: 'pay', amount: '300', allocations: [{ invoiceId: inv.id, amount: '300' }] };
    const key = 'fault-lost-response-1';
    const a = await post(SP, body, key);
    expect(a.status).toBe(201);
    const b = await post(SP, body, key); // نفس الضغطة بعد ما الرد ضاع
    expect([b.status, b.headers['idempotent-replay'], b.body.internalNo]).toEqual([201, 'true', a.body.internalNo]);
    expect(await count(`SELECT count(*) n FROM legacy_records WHERE collection = 'ledger.payments' AND data->>'invoiceId' = $1`, [inv.id])).toBe(1);
  });

  it('5) the server died while a request was running: its key does not stay "in progress" forever', async () => {
    // زي ما السيرفر وقع بعد ما سجّل المفتاح وقبل ما يسجّل الرد
    const [{ id: uid }] = await t.ds.query(`SELECT id FROM users WHERE username = 'fault_acc'`);
    const body = { supplierId: sid, date: '2027-02-03', direction: 'pay', amount: '1' };
    await t.ds.query(`INSERT INTO idempotency_keys (user_id, key, method, path, request_hash, created_at) VALUES ($1, 'fault-crashed-1', 'POST', '/api/v1/supplier-payments', 'x', now() - interval '10 minutes')`, [uid]);
    const r = await post(SP, body, 'fault-crashed-1');
    // مش «لسه بيتنفذ» (اللي كان بيفضل للأبد)، ومش تنفيذ تاني (ممكن تكون اتسجّلت): رد واضح بإن النتيجة مش معروفة
    expect([r.status, r.body.code]).toEqual([409, 'IDEMPOTENCY_UNKNOWN']);
    expect(r.body.message).toMatch(/حدّث/);
    // المفتاح الجديد (الشاشة بعد التحديث) بيشتغل عادي
    expect((await post(SP, { ...body, amount: '2' }, 'fault-after-crash-1')).status).toBe(201);
    // والطلب اللي لسه شغّال فعلًا (من شوية) لسه «لسه بيتنفذ»
    const hash = createHash('sha256').update(`POST ${SP}\n${JSON.stringify(body)}`).digest('hex');
    await t.ds.query(`INSERT INTO idempotency_keys (user_id, key, method, path, request_hash) VALUES ($1, 'fault-running-1', 'POST', '/api/v1/supplier-payments', $2)`, [uid, hash]);
    expect((await post(SP, body, 'fault-running-1')).body.code).toBe('IDEMPOTENCY_IN_PROGRESS');
  });

  it('3) the server restarts on the same database: data intact, sessions still valid, replay still works', async () => {
    const key = 'fault-restart-1';
    const inv = await post(SI, invoice('F-RESTART'), key);
    expect(inv.status).toBe(201);
    const recs = await count(`SELECT count(*) n FROM legacy_records`);
    const db = { url: t.dbUrl, drop: async () => { await admin_(`DROP DATABASE IF EXISTS "${new URL(t.dbUrl).pathname.slice(1)}" WITH (FORCE)`); } };
    await t.stop();
    t = await createTestApp({}, { db });
    expect(await count(`SELECT count(*) n FROM legacy_records`)).toBe(recs);
    expect((await t.http().get(`${SI}/${inv.body.id}`).set(bearer(acc))).status).toBe(200); // نفس التوكن بعد إعادة التشغيل
    const again = await post(SI, invoice('F-RESTART'), key);
    expect([again.status, again.headers['idempotent-replay'], again.body.id]).toEqual([201, 'true', inv.body.id]);
    expect(await count(`SELECT count(*) n FROM legacy_records WHERE collection = 'ledger.invoices' AND data->>'invoiceNo' = 'F-RESTART'`)).toBe(1);
  });
});
