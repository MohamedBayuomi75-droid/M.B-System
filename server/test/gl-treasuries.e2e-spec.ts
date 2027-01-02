import { adminToken, bearer, createTestApp, newUser, sync, TestApp } from './app';

/**
 * 10.3 — الخزاين والبنوك (DEC-0148 د-8): الخزنة مربوطة بحساب تحليلي (أصول) واحد، ورصيدها من القيود المرحّلة؛
 * والدفعات الجديدة (دفعات الموردين، وصرف المستحقات) بتختار الخزنة — إلزامي من أول ما تتعرّف خزنة، والخزنة بتتحفظ على الدفعة.
 */
describe('10.3 treasuries and banks', () => {
  let t: TestApp;
  let admin: string;
  let acc: string;
  let k = 0;
  const G = '/api/v1/gl';
  const post = (path: string, body: Record<string, unknown> = {}, tok = admin) => t.http().post(path).set(bearer(tok)).set('Idempotency-Key', `tr-key-${++k}`).send(body);
  const get = async (path: string, tok = admin) => (await t.http().get(path).set(bearer(tok))).body;
  const code: Record<string, string> = {};
  const pay = (b: Record<string, unknown> = {}) => post('/api/v1/supplier-payments', { supplierId: 's1', date: '2027-01-10', direction: 'pay', method: 'نقدي', amount: '100', general: true, advance: true, ...b });
  const due = (b: Record<string, unknown> = {}) => post('/api/v1/dues/pay', { mode: 'pay', personType: 'worker', personId: 'w1', date: '2027-01-10', payKind: 'daily', lines: [{ item: 'دفع يوميات', amount: '50' }], advance: true, ...b });

  beforeAll(async () => {
    t = await createTestApp();
    admin = await adminToken(t);
    expect((await sync(t, admin, { changes: [
      { collection: 'ledger.suppliers', id: 's1', op: 'upsert', baseRev: 0, set: { name: 'مورد الخزاين', openingBalance: 0, extraFields: [], attachments: [] } },
      { collection: 'workers', id: 'w1', op: 'upsert', baseRev: 0, set: { name: 'عامل الخزاين', code: 'WRK-001', dailyWage: 200, department: 'company' } },
    ] })).status).toBe(200);
    acc = (await newUser(t, admin, 'tr_acc', 'glAccountant')).token;
    await post(`${G}/accounts/load-template`);
    for (const r of (await get(`${G}/accounts`)).rows) code[r.code] = r.id;
    await post(`${G}/fiscal-years`, { year: 2027 });
  });
  afterAll(async () => t?.close());

  it('before any treasury: payments work without one (not required yet)', async () => {
    expect((await get(`${G}/treasuries/options`)).required).toBe(false);
    expect((await pay()).status).toBe(201);
    expect((await due()).status).toBe(201);
  });

  it('treasury rules: postable active asset account, one treasury per account, unique code', async () => {
    const tr = (b: Record<string, unknown>) => post(`${G}/treasuries`, { code: 'CASH-1', name: 'الخزينة الرئيسية', kind: 'cash', accountId: code['1211'], ...b }, acc);
    expect((await tr({ accountId: code['121'] })).body.message).toBe('الحساب 121 مش تحليلي — اختار حساب من المستوى الأخير');
    expect((await tr({ accountId: code['3111'] })).body.message).toBe('حساب الخزنة لازم يبقى من الأصول');
    const fixed = await tr({ accountId: code['1111'] }); // أصل ثابت مش نقدية
    expect(fixed.status).toBe(400); expect(fixed.body.code).toBe('NOT_TREASURY_ACCOUNT');
    expect((await tr({ accountId: code['1214'] })).body.code).toBe('NOT_TREASURY_ACCOUNT'); // الشيكات تحت التحصيل لها دورتها
    const a = await tr({}); // الدفعتين اللي قبلها (100 و50) قيودهم على 1211 نفسه
    expect([a.status, a.body.kindLabel, a.body.accountCode, a.body.balance]).toEqual([201, 'خزنة', '1211', '-150.00']);
    expect((await tr({ code: 'CASH-2' })).body.message).toBe('الحساب 1211 مربوط بخزنة تانية');
    expect((await tr({ accountId: code['1213'] })).body.message).toBe('الكود CASH-1 مستخدم');
    const b = await tr({ code: 'BANK-1', name: 'بنك مصر — جاري', kind: 'bank', accountId: code['1213'], bankName: 'بنك مصر', accountNo: '1234' });
    expect([b.status, b.body.kindLabel, b.body.bankName]).toEqual([201, 'حساب بنك', 'بنك مصر']);
    const list = await get(`${G}/treasuries`, acc);
    expect([list.rows.map((r: { code: string }) => r.code), list.accounts.some((x: { code: string }) => x.code === '1211')]).toEqual([['CASH-1', 'BANK-1'], false]);
    // موقوفة: مش في الاختيارات
    const u = await t.http().patch(`${G}/treasuries/${b.body.id}`).set(bearer(acc)).send({ rev: b.body.rev, active: false });
    expect(u.body.active).toBe(false);
    expect((await get(`${G}/treasuries/options`)).rows.map((r: { code: string }) => r.code)).toEqual(['CASH-1']);
    await t.ds.query(`UPDATE treasuries SET active = true WHERE id = $1`, [b.body.id]);
  });

  it('after a treasury exists: new supplier payments and dues payments must pick one, and it is stored on the payment', async () => {
    const opts = await get(`${G}/treasuries/options`);
    expect([opts.required, opts.rows.length]).toEqual([true, 2]);
    expect((await pay()).body.code).toBe('TREASURY_REQUIRED');
    expect((await pay({ treasuryId: 'nope' })).body.code).toBe('TREASURY_UNKNOWN');
    const cash = opts.rows.find((r: { code: string }) => r.code === 'CASH-1').id;
    // رصيد للخزنة: الدفع بقى مايتعدّاش المتاح (الدفعة 3)
    await t.ds.query(`INSERT INTO gl_journals (id, date, status, source, total, created_by) VALUES ('fund-open', '2027-01-01', 'draft', 'manual', 1000, gen_random_uuid())`);
    await t.ds.query(`INSERT INTO gl_journal_lines (journal_id, line_no, account_id, debit, credit) VALUES ('fund-open', 1, $1, 1000, 0), ('fund-open', 2, $2, 0, 1000)`, [code['1211'], code['3111']]);
    await t.ds.query(`UPDATE gl_journals SET status = 'posted', number = 'FUND-OPEN', posted_by = gen_random_uuid(), posted_at = now() WHERE id = 'fund-open'`);
    const p = await pay({ treasuryId: cash });
    expect(p.status).toBe(201);
    const [rec] = await t.ds.query(`SELECT data->>'treasuryId' AS tr FROM legacy_records WHERE collection = 'ledger.payments' AND id = $1`, [p.body.id]);
    expect(rec.tr).toBe(cash);
    expect((await due()).body.code).toBe('TREASURY_REQUIRED');
    const d = await due({ treasuryId: cash });
    expect(d.status).toBe(201);
    const [w] = await t.ds.query(`SELECT data->>'treasuryId' AS tr FROM legacy_records WHERE collection = 'workerPayments' AND id = $1`, [d.body.ids[0]]);
    expect(w.tr).toBe(cash);
    // الخصومات مش حركة نقدية: من غير خزنة
    expect((await due({ mode: 'penalty', payKind: undefined, advance: undefined, lines: [{ item: 'تأخير', amount: '10' }] })).status).toBe(201);
  });

  it('treasury balance comes from posted journals, payments included', async () => {
    await post(`${G}/fiscal-years`, { year: 2027 });
    const fm = await newUser(t, admin, 'tr_fm', 'financeManager');
    await post('/api/v1/approvals/config/document-types', { code: 'gl-journal', name: 'قيد يومية', module: 'gl.journals' });
    await post('/api/v1/approvals/config/workflows', { documentType: 'gl-journal', levels: [{ mode: 'ANY', approvers: [{ type: 'USER', ref: fm.id }] }] });
    let j = (await post(`${G}/journals`, { date: '2027-01-05', lines: [{ accountId: code['1211'], debit: '5000', credit: '0' }, { accountId: code['3111'], debit: '0', credit: '5000' }] }, acc)).body;
    j = (await post(`${G}/journals/${j.id}/submit`, { rev: j.rev }, acc)).body;
    await post(`/api/v1/approvals/requests/${j.approvalRequestId}/approve`, {}, fm.token);
    j = await get(`${G}/journals/${j.id}`);
    expect((await post(`${G}/journals/${j.id}/post`, { rev: j.rev }, fm.token)).body.status).toBe('posted');
    const rows = (await get(`${G}/treasuries`, acc)).rows;
    // 1,000 + 5,000 − (100 + 50) قبل تعريف الخزنة − (100 + 50) بعده
    expect(rows.map((r: { code: string; balance: string }) => [r.code, r.balance])).toEqual([['CASH-1', '5700.00'], ['BANK-1', '0.00']]);
  });
});
