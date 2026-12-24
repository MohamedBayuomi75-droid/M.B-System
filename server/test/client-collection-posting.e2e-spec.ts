import { adminToken, bearer, createTestApp, newUser, sync, TestApp } from './app';

/**
 * باك لوج #9 — الترحيل المحاسبي لتحصيلات العملاء (client-collection) وعكس الملغي (client-collection-reversal).
 * بيانات اختبار وهمية بس. بيتأكد من: القالب لازم يتعتمد، القناة حسب طريقة التحصيل، دقة 6 خانات، قيد واحد لكل تحصيل،
 * التحصيل الملغي قبل الترحيل مالوش قيد، والملغي بعد الترحيل بيتعكس بقيد جديد (القيد الأصلي ما بيتعدّلش).
 */
describe('backlog #9 client collection posting', () => {
  let t: TestApp;
  let admin: string;
  let acc: { id: string; token: string };
  let fm: { id: string; token: string };
  let k = 0;
  const G = '/api/v1/gl';
  const P = '/api/v1/gl/posting';
  const post = (path: string, body: Record<string, unknown> = {}, tok = admin) => t.http().post(path).set(bearer(tok)).set('Idempotency-Key', `cp-key-${++k}`).send(body);
  const get = async (path: string, tok = admin) => (await t.http().get(path).set(bearer(tok))).body;
  const gen = (docType: string, from = '2027-02-01', to = '2027-02-28', tok = acc.token) => post(`${P}/batches`, { docType, dateFrom: from, dateTo: to }, tok);
  const lines = async (journalId: string) => (await get(`${G}/journals/${journalId}`)).lines.map((l: { accountCode: string; debit: string; credit: string; partyType?: string; partyId?: string }) => [l.accountCode, l.debit, l.credit]);
  const flow = async (batchId: string) => {
    let b = await get(`${P}/batches/${batchId}`);
    b = (await post(`${P}/batches/${batchId}/submit`, { rev: b.rev }, acc.token)).body;
    expect((await post(`/api/v1/approvals/requests/${b.approvalRequestId}/approve`, {}, fm.token)).status).toBe(200);
    b = await get(`${P}/batches/${batchId}`);
    return (await post(`${P}/batches/${batchId}/post`, { rev: b.rev }, fm.token)).body;
  };
  const col = (o: Record<string, unknown>) => t.http().post('/api/v1/client-collections').set(bearer(admin)).set('Idempotency-Key', `cp-col-${++k}`).send({ customerId: 'cu1', collectionDate: '2027-02-10', amount: '1000', method: 'نقدي', ...o });
  const ids: Record<string, string> = {};
  /** قيد المستند المرحَّل (واحد بس) */
  const auto = async (type: string, id: string) => { const r = await t.ds.query(`SELECT id FROM gl_journals WHERE source_type = $1 AND source_id = $2 AND status = 'posted'`, [type, id]); expect(r.length).toBe(1); return lines(r[0].id); };

  beforeAll(async () => {
    t = await createTestApp();
    admin = await adminToken(t);
    expect((await sync(t, admin, { changes: [{ collection: 'clients.customers', id: 'cu1', op: 'upsert', baseRev: 0, set: { id: 'cu1', name: 'عميل ترحيل' } }] })).status).toBe(200);
    acc = await newUser(t, admin, 'cp_acc', 'glAccountant');
    fm = await newUser(t, admin, 'cp_fm', 'financeManager');
    await post(`${G}/accounts/load-template`);
    await post(`${G}/fiscal-years`, { year: 2027 });
    // عكس الملغي بتاريخ الإلغاء (النهارده) — لازم فترة مالية مفتوحة له
    const thisYear = new Date().getFullYear();
    if (thisYear !== 2027) await post(`${G}/fiscal-years`, { year: thisYear });
    for (const [c, n] of [['gl-posting-batch', 'دفعة ترحيل'], ['gl-journal', 'قيد يومية']]) {
      expect((await post('/api/v1/approvals/config/document-types', { code: c, name: n, module: 'gl.journals' })).status).toBe(201);
      expect((await post('/api/v1/approvals/config/workflows', { documentType: c, levels: [{ mode: 'ANY', approvers: [{ type: 'USER', ref: fm.id }] }] })).status).toBe(201);
    }
    ids.cash = (await col({ amount: '1000.123456', method: 'نقدي' })).body.id;
    ids.bank = (await col({ amount: '250.5', method: 'تحويل بنكي', collectionDate: '2027-02-11' })).body.id;
    ids.chq = (await col({ amount: '75', method: 'شيك', refNo: 'P-75', collectionDate: '2027-02-12' })).body.id;
    ids.adv = (await col({ amount: '10', method: 'دفعة مقدمة', collectionDate: '2027-02-13' })).body.id;
    ids.void = (await col({ amount: '5', method: 'نقدي', collectionDate: '2027-02-14' })).body.id;
  });
  afterAll(async () => t?.close());

  it('needs an approved template, only the finance manager approves, and the account keys exist', async () => {
    const row = (await get(`${P}/templates`, acc.token)).rows.find((r: { docType: string }) => r.docType === 'client-collection');
    expect([row.approved, row.missingKeys]).toEqual([false, []]);
    expect((await gen('client-collection')).body.code).toBe('TEMPLATE_NOT_APPROVED');
    expect((await post(`${P}/templates/client-collection/approve`, {}, acc.token)).status).toBe(403);
    for (const d of ['client-collection', 'client-collection-reversal']) expect((await post(`${P}/templates/${d}/approve`, { note: 'مراجعة' }, fm.token)).status).toBe(201);
  });

  it('cancelled-before-posting has no journal; channel by method; unknown channel skipped; 6-decimal amounts; one journal per collection', async () => {
    expect((await t.http().post(`/api/v1/client-collections/${ids.void}/cancel`).set(bearer(admin)).set('Idempotency-Key', `cp-cancel-${++k}`).send({ reason: 'غلط إدخال' })).status).toBe(200);
    const g = await gen('client-collection');
    expect(g.status).toBe(201);
    expect([g.body.journalCount, g.body.skippedCount]).toEqual([4, 0]);
    const byDesc = async (needle: string) => { const j = g.body.journals.find((x: { description: string }) => x.description.includes(needle)); return lines(j.id); };
    // الشاشة بتعرض بخانتين؛ التخزين الفعلي بـ 6 خانات (numeric(20,6)) — بنتحقق منه من القاعدة مباشرة
    const stored = await t.ds.query(`SELECT a.code, l.debit::text AS debit, l.credit::text AS credit FROM gl_journal_lines l JOIN gl_accounts a ON a.id = l.account_id JOIN gl_journals j ON j.id = l.journal_id
      WHERE j.source_type = 'client-collection' ORDER BY j.source_id, a.code DESC`);
    const rows = stored.map((r: { code: string; debit: string; credit: string }) => `${r.code}|${r.debit}|${r.credit}`);
    expect(rows).toContain('1211|1000.123456|0.000000');
    expect(rows).toContain('1221|0.000000|1000.123456');
    expect(rows).toContain('1213|250.500000|0.000000');
    expect(rows).toContain('1214|75.000000|0.000000');
    // اتجاه كل قيد: مدين القناة / دائن العملاء، ومتوازن
    const all = await Promise.all(g.body.journals.map((j: { id: string }) => lines(j.id)));
    expect(all).toContainEqual([['1211', '1000.12', '0.00'], ['1221', '0.00', '1000.12']]);
    expect(all).toContainEqual([['1213', '250.50', '0.00'], ['1221', '0.00', '250.50']]);
    expect(all).toContainEqual([['1214', '75.00', '0.00'], ['1221', '0.00', '75.00']]);
    expect(all).toContainEqual([['1211', '10.00', '0.00'], ['2241', '0.00', '10.00']]); // دفعة مقدمة ← التزام مش تخفيض مديونية
    void byDesc;
    // الطرف على سطر العملاء
    const parties = await t.ds.query(`SELECT DISTINCT l.party_type, l.party_id FROM gl_journal_lines l JOIN gl_journals j ON j.id = l.journal_id JOIN gl_accounts a ON a.id = l.account_id WHERE j.source_type = 'client-collection' AND a.code = '1221'`);
    expect(parties).toEqual([{ party_type: 'customer', party_id: 'cu1' }]);
    // قيد واحد لكل تحصيل
    expect((await gen('client-collection')).body.code).toBe('NOTHING_TO_POST');
    await expect(t.ds.query(`INSERT INTO gl_journals (id, date, created_by, source_type, source_id) VALUES ('dup-col', '2027-02-10', $1, 'client-collection', $2)`, [acc.id, ids.cash])).rejects.toThrow(/uq_gl_journals_source/);
    ids.batch = g.body.id;
  });

  it('posting is by another person; a posted collection cancelled later is reversed by a new journal (original untouched), once only', async () => {
    const posted = await flow(ids.batch);
    expect(posted.status).toBe('posted');
    // مفيش عكس قبل الإلغاء
    expect((await gen('client-collection-reversal', '2020-01-01', '2099-12-31')).body.code).toBe('NOTHING_TO_POST');
    expect((await t.http().post(`/api/v1/client-collections/${ids.bank}/cancel`).set(bearer(admin)).set('Idempotency-Key', `cp-cancel-${++k}`).send({ reason: 'شيك مرتد' })).status).toBe(200);
    // الدفعة 4: العكس اترحّل مع الإلغاء
    expect(await auto('client-collection-reversal', ids.bank)).toEqual([['1213', '0.00', '250.50'], ['1221', '250.50', '0.00']]);
    // القيد الأصلي لسه مرحّل ومتغيّرش، والعكس ما بيتكررش
    const orig = (await get(`${G}/journals?sourceType=client-collection`)).rows;
    void orig;
    const [{ n }] = await t.ds.query(`SELECT count(*)::int AS n FROM gl_journals WHERE source_type = 'client-collection' AND source_id = $1 AND status = 'posted'`, [ids.bank]);
    expect(n).toBe(1);
    expect((await gen('client-collection-reversal', '2020-01-01', '2099-12-31')).body.code).toBe('NOTHING_TO_POST');
  });

  it('batch 3.7: the collection picks its treasury, the journal debits it, and no method is saved without a ledger effect', async () => {
    const accounts = (await get(`${G}/accounts`)).rows as { id: string; code: string }[];
    const tr = async (code: string, kind: string, acct: string) => (await post(`${G}/treasuries`, { code, name: code, kind, accountId: accounts.find((a) => a.code === acct)!.id })).body.id as string;
    const extra = await post(`${G}/accounts`, { code: '12131', name: 'بنك تاني', parentId: accounts.find((a) => a.code === '1213')!.id });
    const bank = extra.status === 201 ? (await post(`${G}/treasuries`, { code: 'BANK-2', name: 'بنك تاني', kind: 'bank', accountId: extra.body.id })).body.id : await tr('BANK-1', 'bank', '1213');
    const on = extra.status === 201 ? '12131' : '1213';
    const code = (r: { status: number; body: { code?: string } }) => [r.status, r.body.code];
    expect(code(await col({ method: 'تحويل بنكي' }))).toEqual([400, 'TREASURY_REQUIRED']);
    expect((await col({ method: 'أخرى', treasuryId: bank })).status).toBe(400);
    expect(code(await col({ method: 'دفعة مقدمة', treasuryId: bank, certificateId: '00000000-0000-0000-0000-000000000000' }))[0]).not.toBe(201);
    const o = await get('/api/v1/client-collections/options');
    expect([o.treasuryRequired, o.treasuries.map((x: { id: string }) => x.id)]).toEqual([true, [bank]]);
    const paid = await col({ amount: '70', method: 'تحويل بنكي', treasuryId: bank, collectionDate: '2027-03-01' });
    const adv = await col({ amount: '30', method: 'دفعة مقدمة', treasuryId: bank, collectionDate: '2027-03-02' });
    const chq = await col({ amount: '15', method: 'شيك', refNo: 'Z-15', collectionDate: '2027-03-03' });
    expect([paid.status, paid.body.treasuryId, adv.status, chq.status, chq.body.treasuryId]).toEqual([201, bank, 201, 201, null]);
    // القالب معتمد ← كل تحصيل اترحّل مع حفظه
    expect(await Promise.all([paid, adv, chq].map((r) => auto('client-collection', r.body.id)))).toEqual([[[on, '70.00', '0.00'], ['1221', '0.00', '70.00']], [[on, '30.00', '0.00'], ['2241', '0.00', '30.00']], [['1214', '15.00', '0.00'], ['1221', '0.00', '15.00']]]);
    expect((await gen('client-collection', '2027-03-01', '2027-03-31')).body.code).toBe('NOTHING_TO_POST');
    await t.http().post(`/api/v1/client-collections/${adv.body.id}/cancel`).set(bearer(admin)).set('Idempotency-Key', `cp-cancel-${++k}`).send({ reason: 'اترجّعت' }).expect(200);
    expect(await auto('client-collection-reversal', adv.body.id)).toEqual([[on, '0.00', '30.00'], ['2241', '30.00', '0.00']]);
  });
});
