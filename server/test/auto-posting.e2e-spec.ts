import { adminToken, bearer, createTestApp, newUser, sync, TestApp } from './app';

/**
 * الدفعة 4 — الترحيل التلقائي: حفظ/اعتماد المستند بيرحّل قيده في نفس المعاملة، والإلغاء بسبب بيرحّل عكسه،
 * والفترة المقفولة بتوقف العملية كلها، ومفيش قيد متكرر. القواعد كلها شغّالة من غير اعتماد، والمستند المالي اللي قيده ناقصه حاجة بيترفض كله.
 */
describe('auto-posting: approve posts, cancel reverses, in one transaction', () => {
  let t: TestApp;
  let admin: string, approver: string;
  let fm: { id: string; token: string };
  let k = 0;
  const G = '/api/v1/gl', P = `${G}/posting`, PAY = '/api/v1/supplier-payments', R = '/api/v1/revenue-invoices';
  const code: Record<string, string> = {};
  let cash = '';
  const post = (path: string, body: Record<string, unknown> = {}, tok = admin, key = `ap-key-${++k}`) => t.http().post(path).set(bearer(tok)).set('Idempotency-Key', key).send(body);
  const get = async (path: string, tok = admin) => (await t.http().get(path).set(bearer(tok))).body;
  const up = (collection: string, id: string, set: Record<string, unknown>) => ({ collection, id, op: 'upsert', baseRev: 0, set: { id, ...set } });
  const rec = async (collection: string, id: string) => (await t.ds.query(`SELECT data, rev, deleted_at FROM legacy_records WHERE collection = $1 AND id = $2`, [collection, id]))[0];
  /** قيود المستند: [النوع، الحالة، رقم؟، السطور] */
  const journals = async (id: string) => (await t.ds.query(`SELECT j.source_type AS type, j.status, j.number, j.source, j.reversed_by IS NOT NULL AS reversed, to_char(j.date, 'YYYY-MM-DD') AS date,
      (SELECT array_agg(a.code || '|' || l.debit || '|' || l.credit || '|' || coalesce(l.party_id, '') ORDER BY l.line_no) FROM gl_journal_lines l JOIN gl_accounts a ON a.id = l.account_id WHERE l.journal_id = j.id) AS lines
    FROM gl_journals j WHERE j.source_id = $1 ORDER BY j.source_type`, [id])) as { type: string; status: string; number: string; source: string; reversed: boolean; date: string; lines: string[] }[];
  const balance = async (c = '1211') => (await t.ds.query(`SELECT coalesce(sum(l.debit - l.credit), 0)::numeric(20,2)::text AS b FROM gl_journal_lines l JOIN gl_journals j ON j.id = l.journal_id JOIN gl_accounts a ON a.id = l.account_id WHERE j.status = 'posted' AND a.code = $1`, [c]))[0].b;
  const pay = (over: Record<string, unknown> = {}, key?: string) => post(PAY, { supplierId: 's1', date: '2027-01-08', direction: 'pay', method: 'نقدي', amount: '300.123456', general: true, advance: true, treasuryId: cash, ...over }, admin, key);
  /** كل اللي بيتكتب مع المستند: لو اترفض، الأعداد دي ماتتغيّرش */
  const written = async () => (await t.ds.query(`SELECT (SELECT count(*) FROM legacy_records WHERE deleted_at IS NULL)::int AS docs, (SELECT count(*) FROM gl_journals)::int AS journals, (SELECT count(*) FROM document_numbers)::int AS numbers`))[0];
  /** يوقف حساب في الدليل لحد ما `fn` تخلص */
  const without = async (accountCode: string, fn: () => Promise<void>) => {
    const set = (active: boolean) => t.ds.query(`UPDATE gl_accounts SET active = $2 WHERE code = $1`, [accountCode, active]);
    await set(false);
    try { await fn(); } finally { await set(true); }
  };

  beforeAll(async () => {
    t = await createTestApp();
    admin = await adminToken(t);
    approver = (await newUser(t, admin, 'ap_admin2', 'admin')).token;
    fm = await newUser(t, admin, 'ap_fm', 'financeManager');
    expect((await sync(t, admin, { changes: [
      up('projects', 'p1', { name: 'برج النيل', code: 'PRJ-001' }), up('clients.customers', 'cu1', { name: 'عميل' }), up('ledger.suppliers', 's1', { name: 'مورد' }),
      up('workers', 'w1', { name: 'عامل', code: 'WRK-001', dailyWage: 200, department: 'company' }), up('employees', 'em1', { name: 'موظف', salary: 3000 }),
      up('warehouses.items', 'it1', { name: 'أسمنت' }), up('warehouses.locations', 'L1', { name: 'مخزن' }),
    ] })).status).toBe(200);
    await post(`${G}/accounts/load-template`);
    for (const r of (await get(`${G}/accounts`)).rows) code[r.code] = r.id;
    await post(`${G}/expense-items/sync`);
    await post(`${G}/cost-centers/sync-projects`);
    expect((await post(`${G}/fiscal-years`, { year: 2027 })).status).toBe(201);
    // العكس بتاريخ يوم الإلغاء لو بعد تاريخ المستند
    const now = new Date().getFullYear();
    if (now !== 2027) await post(`${G}/fiscal-years`, { year: now });
    cash = (await post(`${G}/treasuries`, { code: 'CASH-1', name: 'الخزنة', kind: 'cash', accountId: code['1211'] })).body.id;
    await t.ds.query(`INSERT INTO gl_journals (id, date, status, source, total, created_by) VALUES ('fund', '2027-01-01', 'draft', 'manual', 5000, gen_random_uuid())`);
    await t.ds.query(`INSERT INTO gl_journal_lines (journal_id, line_no, account_id, debit, credit) VALUES ('fund', 1, $1, 5000, 0), ('fund', 2, $2, 0, 5000)`, [code['1211'], code['3111']]);
    await t.ds.query(`UPDATE gl_journals SET status = 'posted', number = 'FUND', posted_by = gen_random_uuid(), posted_at = now() WHERE id = 'fund'`);
    for (const [c, n] of [['gl-posting-batch', 'دفعة ترحيل'], ['gl-journal', 'قيد يومية']]) {
      await post('/api/v1/approvals/config/document-types', { code: c, name: n, module: 'gl.journals' });
      expect((await post('/api/v1/approvals/config/workflows', { documentType: c, levels: [{ mode: 'ANY', approvers: [{ type: 'USER', ref: fm.id }] }] })).status).toBe(201);
    }
  });
  afterAll(async () => t?.close());

  it('the ledger is active for good, and every rule works from the first document: nothing waits for an approval', async () => {
    expect((await t.ds.query(`SELECT mode FROM gl_activation_state`))[0].mode).toBe('active');
    expect((await t.ds.query(`SELECT count(*)::int AS n FROM gl_posting_templates`))[0].n).toBe(0);
    const p = await pay();
    expect([p.status, (await journals(p.body.id)).map((j) => [j.type, j.status])]).toEqual([201, [['supplier-payment', 'posted']]]);
    expect((await post(`${PAY}/${p.body.id}/cancel`, { rev: p.body.rev, reason: 'تجربة' })).status).toBeLessThan(300);
    expect((await journals(p.body.id)).map((j) => j.type)).toEqual(['supplier-payment', 'supplier-payment-reversal']);
  });

  it('a financial document whose entry lacks an account is refused whole with the reason, from the screen and from the old sync path', async () => {
    await without('2211', async () => {
      const before = await written();
      const no = await pay({ amount: '50' });
      expect([no.status, no.body.code, await written()]).toEqual([400, 'ENTRY_INCOMPLETE', before]);
      expect(no.body.message).toMatch(/دفعة مورد.*2211.*موقوف/);
      const s = await sync(t, admin, { changes: [up('ledger.invoices', 'i-stop', { supplierId: 's1', invoiceNo: 'S-1', date: '2027-01-09', netInvoice: 100, vat: 0, withheld: 0 })] });
      expect([s.status, s.body.code, await written()]).toEqual([400, 'ENTRY_INCOMPLETE', before]);
      expect(s.body.message).toMatch(/فاتورة مورد S-1.*2211/);
    });
    const ok = await pay({ amount: '50' });
    expect([ok.status, (await journals(ok.body.id)).length]).toEqual([201, 1]);
    expect((await post(`${PAY}/${ok.body.id}/cancel`, { rev: ok.body.rev, reason: 'تجربة' })).status).toBeLessThan(300);
  });

  it('movements with no entry by nature are saved whatever the chart lacks; a movement that has one is not', async () => {
    const I = '/api/v1/inventory';
    expect((await sync(t, admin, { changes: [up('warehouses.locations', 'L2', { name: 'مخزن الموقع' }), up('warehouses.items', 'it2', { name: 'رمل' })] })).status).toBe(200);
    await without('1231', async () => {
      const receipt = await post(`${I}/receipts`, { itemId: 'it2', locationId: 'L1', qty: '10', unitCost: '5', date: '2027-01-02' });
      const transfer = await post(`${I}/transfers`, { fromLocationId: 'L1', toLocationId: 'L2', date: '2027-01-03', lines: [{ itemId: 'it2', qty: '4' }] });
      const people = await sync(t, admin, { changes: [
        up('workerPayments', 'wp-due', { personType: 'worker', personId: 'w1', workerId: 'w1', type: 'due', date: '2027-01-04', amount: 75 }),
        up('attendance', '2027-01-04_w1', { workerId: 'w1', date: '2027-01-04', status: 'present', project: 'برج النيل' }),
      ] });
      expect([receipt.status, transfer.status, people.status]).toEqual([201, 201, 200]);
      const before = await written();
      const issue = await post(`${I}/issues`, { itemId: 'it2', locationId: 'L1', qty: '2', date: '2027-01-05', projectId: 'p1' });
      expect([issue.status, issue.body.code, await written()]).toEqual([400, 'ENTRY_INCOMPLETE', before]);
    });
    expect((await t.ds.query(`SELECT count(*)::int AS n FROM gl_journals WHERE source_type LIKE 'stock-%' OR source_id = 'wp-due'`))[0].n).toBe(0);
  });

  it('once the books have started, a date in no fiscal year is refused; a date before the first year is saved without an entry', async () => {
    const years = (await t.ds.query(`SELECT min(extract(year FROM start_date))::int AS first, max(extract(year FROM start_date))::int AS last FROM fiscal_periods`))[0] as { first: number; last: number };
    const before = await written();
    const late = await pay({ date: `${years.last + 1}-01-05`, amount: '10' });
    expect([late.status, late.body.code, await written()]).toEqual([400, 'NO_PERIOD', before]);
    expect(late.body.message).toContain(String(years.last + 1));
    const old = await pay({ date: `${years.first - 1}-12-20`, amount: '10' });
    expect([old.status, await journals(old.body.id)]).toEqual([201, []]);
    expect((await post(`${PAY}/${old.body.id}/cancel`, { rev: old.body.rev, reason: 'تجربة' })).status).toBeLessThan(300);
  });

  let payId = '';
  it('a supplier payment is posted with the save: 6 decimals, party kept, once per document, then locked', async () => {
    const p = await pay({}, 'ap-same-key'), again = await pay({}, 'ap-same-key');
    expect([p.status, again.body.id]).toEqual([201, p.body.id]);
    payId = p.body.id;
    const j = await journals(payId);
    expect(j.map((x) => [x.type, x.status, x.source, x.date, x.lines])).toEqual([['supplier-payment', 'posted', 'auto', '2027-01-08', ['2211|300.123456|0.000000|s1', '1211|0.000000|300.123456|']]]);
    expect(j[0].number).toMatch(/^JV-2027-\d{5}$/);
    expect(await balance()).toBe('4699.88');
    const edit = await t.http().patch(`${PAY}/${payId}`).set(bearer(admin)).send({ rev: p.body.rev, supplierId: 's1', date: '2027-01-08', direction: 'pay', method: 'نقدي', amount: '1' });
    expect([edit.status, edit.body.code]).toEqual([409, 'POSTED']);
    expect((await post(`${P}/batches`, { docType: 'supplier-payment', dateFrom: '2027-01-01', dateTo: '2027-01-31' })).body.code).toBe('NOTHING_TO_POST');
  });

  it('cancel with a reason posts the exact mirror and the money is back at once', async () => {
    const { rev } = await rec('ledger.payments', payId);
    expect((await post(`${PAY}/${payId}/cancel`, { rev })).body.code).toBe('REASON_REQUIRED');
    expect(await balance()).toBe('4699.88');
    expect((await post(`${PAY}/${payId}/cancel`, { rev, reason: 'مبلغ غلط' })).status).toBeLessThan(300);
    const [orig, back] = await journals(payId);
    expect([orig.type, orig.reversed, back.type, back.status, back.lines]).toEqual(['supplier-payment', true, 'supplier-payment-reversal', 'posted', ['2211|0.000000|300.123456|s1', '1211|300.123456|0.000000|']]);
    expect(await balance()).toBe('5000.00');
  });

  it('a closed period refuses the whole save and the cancel, and leaves nothing behind', async () => {
    const month = (await t.ds.query(`SELECT id FROM fiscal_periods WHERE start_date = '2027-02-01'`))[0];
    const live = await pay({ date: '2027-02-03', amount: '10' });
    expect((await journals(live.body.id)).map((j) => j.status)).toEqual(['posted']);
    await t.ds.query(`UPDATE fiscal_periods SET status = 'closed', closed_by = gen_random_uuid(), closed_at = now() WHERE id = $1`, [month.id]);
    const n = async () => (await t.ds.query(`SELECT (SELECT count(*) FROM legacy_records WHERE collection = 'ledger.payments')::int AS docs, (SELECT count(*) FROM gl_journals)::int AS js`))[0];
    const before = await n();
    const refused = await pay({ date: '2027-02-10', amount: '10' });
    expect([refused.status, refused.body.code]).toEqual([400, 'PERIOD_CLOSED']);
    // لو النهارده قبل فبراير 2027 العكس بتاريخ المستند (فترة مقفولة)
    if (new Date().toISOString().slice(0, 10) < '2027-02-28') {
      const c = await post(`${PAY}/${live.body.id}/cancel`, { rev: live.body.rev, reason: 'غلط' });
      expect([c.status, c.body.code]).toEqual([400, 'PERIOD_CLOSED']);
      expect((await rec('ledger.payments', live.body.id)).deleted_at).toBeNull();
    }
    expect(await n()).toEqual(before);
    await t.ds.query(`UPDATE fiscal_periods SET status = 'open', closed_by = NULL, closed_at = NULL WHERE id = $1`, [month.id]);
    expect((await post(`${PAY}/${live.body.id}/cancel`, { rev: live.body.rev, reason: 'غلط' })).status).toBeLessThan(300);
    expect(await balance()).toBe('5000.00');
  });

  it('documents from the old sync path post too; a project rename does not touch their journals', async () => {
    const s = await sync(t, admin, { changes: [up('costs', 'c1', { date: '2027-01-12', projectId: 'p1', project: 'برج النيل', section: 'نقل', amount: 250, lines: [{ item: 'وقود', amount: 250 }] })] });
    expect(s.status).toBe(200);
    const before = await journals('c1');
    expect(before.map((j) => [j.type, j.status])).toEqual([['cost', 'posted']]);
    const project = await rec('projects', 'p1');
    const renamed = await t.http().patch('/api/v1/projects/p1').set(bearer(admin)).send({ rev: project.rev, name: 'برج النيل الجديد' });
    expect([renamed.status, renamed.body.message]).toEqual([200, undefined]);
    expect((await rec('costs', 'c1')).data.project).toBe('برج النيل الجديد');
    expect(await journals('c1')).toEqual(before);
    const cost = await rec('costs', 'c1');
    expect((await post('/api/v1/costs/c1/cancel', { rev: cost.rev, reason: 'مكرر' })).status).toBeLessThan(300);
    expect((await journals('c1')).map((j) => [j.type, j.status, j.reversed])).toEqual([['cost', 'posted', true], ['cost-reversal', 'posted', false]]);
  });

  it('client collection: money already spent cannot be taken back by a cancel', async () => {
    const base = await balance();
    const c = await post('/api/v1/client-collections', { customerId: 'cu1', collectionDate: '2027-01-15', amount: '700', method: 'نقدي', treasuryId: cash });
    expect([c.status, (await journals(c.body.id))[0].lines]).toEqual([201, ['1211|700.000000|0.000000|', '1221|0.000000|700.000000|cu1']]);
    const spend = await pay({ amount: '5500' });
    expect(spend.status).toBe(201);
    const no = await post(`/api/v1/client-collections/${c.body.id}/cancel`, { reason: 'غلط' });
    expect([no.status, no.body.code]).toEqual([409, 'INSUFFICIENT_FUNDS']);
    expect((await post(`${PAY}/${spend.body.id}/cancel`, { rev: spend.body.rev, reason: 'غلط' })).status).toBeLessThan(300);
    expect((await post(`/api/v1/client-collections/${c.body.id}/cancel`, { reason: 'غلط' })).status).toBe(200);
    expect(await balance()).toBe(base);
  });

  it('general expense: posted on approval by a second person, reversed on cancel', async () => {
    const E = '/api/v1/general-expenses';
    const d = (await post(E, { expenseDate: '2027-03-01', description: 'نقل ردم', accountId: code['5151'], projectId: 'p1', payMethod: 'cash', docType: 'receipt', lines: [{ description: 'نقل', quantity: '1', unitPrice: '250' }] })).body;
    const sent = (await post(`${E}/${d.id}/submit`, { rev: d.rev })).body;
    expect(await journals(d.id)).toEqual([]);
    const ok = await post(`${E}/${d.id}/approve`, { rev: sent.rev }, approver);
    expect([ok.status, (await journals(d.id)).map((j) => [j.type, j.status])]).toEqual([200, [['expense-item', 'posted']]]);
    const c = await post(`${E}/${d.id}/cancel`, { rev: ok.body.rev, reason: 'فاتورة غلط' }, approver);
    expect([c.status, c.body.message]).toEqual([200, undefined]);
    expect((await journals(d.id)).map((j) => [j.type, j.status])).toEqual([['expense-item', 'posted'], ['expense-item-reversal', 'posted']]);
  });

  it('material sale: approval issues stock and posts; cancel returns the stock at its cost and reverses', async () => {
    expect((await post('/api/v1/inventory/receipts', { itemId: 'it1', locationId: 'L1', qty: '100', unitCost: '10', date: '2027-01-02' })).status).toBe(201);
    const qty = async () => (await t.ds.query(`SELECT sum(CASE data->>'type' WHEN 'in' THEN 1 ELSE -1 END * (data->>'qty')::numeric)::text AS q FROM legacy_records WHERE collection = 'warehouses.movements' AND deleted_at IS NULL AND data->>'itemId' = 'it1'`))[0].q;
    const stock = await balance('1231');
    const d = (await post(R, { kind: 'material_sale', customerId: 'cu1', projectId: 'p1', date: '2027-03-05', description: 'بيع أسمنت', amount: '100', settlement: 'cash', treasuryId: cash, itemId: 'it1', locationId: 'L1', qty: '5' })).body;
    // حساب تكلفة المبيعات موقوف: الرفض قبل ما البضاعة تتصرف، والفاتورة تفضل مسودة
    await without('5171', async () => {
      const no = await post(`${R}/${d.id}/approve`, { rev: d.rev }, approver);
      expect([no.status, no.body.code, await qty(), (await get(R)).rows.find((x: { id: string }) => x.id === d.id).status]).toEqual([400, 'ENTRY_INCOMPLETE', '100', 'مسودة']);
    });
    const ok = await post(`${R}/${d.id}/approve`, { rev: d.rev }, approver);
    expect([ok.status, await qty(), (await journals(d.id)).map((j) => j.status)]).toEqual([201, '95', ['posted']]);
    const c = await post(`${R}/${d.id}/cancel`, { rev: ok.body.rev, reason: 'العميل رجّع البضاعة' }, approver);
    expect([c.body.message, c.body.status, await qty()]).toEqual([undefined, 'ملغي', '100']);
    expect((await journals(d.id)).map((j) => j.type)).toEqual(['revenue-invoice', 'revenue-invoice-reversal']);
    expect(await balance('1231')).toBe(stock);
  });

  it('treasury voucher is posted by its approver; a plain manual journal still waits for posting', async () => {
    const v = (await post(`${G}/vouchers`, { type: 'RV', date: '2027-01-20', treasuryId: cash, accountId: code['3111'], amount: '40', description: 'سند' })).body;
    const m = (await post(`${G}/journals`, { date: '2027-01-20', description: 'تسوية', lines: [{ accountId: code['1211'], debit: '5', credit: '0' }, { accountId: code['3111'], debit: '0', credit: '5' }] })).body;
    expect([v.message, m.message]).toEqual([undefined, undefined]);
    const status = async (id: string) => { const j = await get(`${G}/journals/${id}`); return [j.status, !!j.number]; };
    for (const j of [v, m]) {
      const s = await post(`${G}/journals/${j.id}/submit`, { rev: j.rev });
      expect([s.status, s.body.message]).toEqual([201, undefined]);
      const a = await post(`/api/v1/approvals/requests/${s.body.approvalRequestId}/approve`, {}, fm.token);
      expect([a.status, a.body.message]).toEqual([200, undefined]);
    }
    expect([await status(v.id), await status(m.id)]).toEqual([['posted', true], ['approved', false]]);
  });

  it('month accruals are posted by approving the month, once', async () => {
    const outsider = (await newUser(t, admin, 'ap_out', 'warehouse')).token;
    expect((await t.http().get(`${P}/accruals?month=bad`).set(bearer(outsider))).status).toBe(403);
    expect((await t.http().get(`${P}/accruals?month=bad`).set(bearer(admin))).status).toBe(400);
    expect((await t.http().get(`${P}/accruals?month=2027-01`).set(bearer(outsider))).status).toBe(403);
    expect((await post(`${P}/accruals/approve`, { month: '2027-01' }, outsider)).status).toBe(403);
    const view = await get(`${P}/accruals?month=2027-01`);
    expect(view.types.map((x: { docType: string }) => x.docType)).toEqual(['labor-accrual', 'equipment-accrual', 'expense-prepaid']);
    // شهر خلص: قيد لكل شخص مرة واحدة
    const month = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth() - 1, 1)).toISOString().slice(0, 7);
    await post(`${G}/fiscal-years`, { year: Number(month.slice(0, 4)) });
    expect((await sync(t, admin, { changes: [up('attendance', `${month}-10_w1`, { workerId: 'w1', date: `${month}-10`, status: 'present', project: 'برج النيل الجديد' })] })).status).toBe(200);
    const seen = await get(`${P}/accruals?month=${month}`);
    const done = await post(`${P}/accruals/approve`, { month });
    expect([done.status, done.body.message, done.body.journals]).toEqual([200, undefined, seen.count]);
    expect(seen.count).toBeGreaterThan(0);
    expect((await post(`${P}/accruals/approve`, { month })).body.code).toBe('NOTHING_TO_POST');
  });
});
