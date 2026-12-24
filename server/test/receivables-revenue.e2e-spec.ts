import { adminToken, bearer, createTestApp, newUser, sync, TestApp } from './app';

/** الدفعة 3: الذمم وأعمارها، ومنع تجاوز الرصيد على الدفعات، وفواتير الإيرادات، وتكلفة المشروع وبنود المقايسة */
describe('open items, funds guard on payments, non-contracting revenue and project cost', () => {
  let t: TestApp;
  let admin: string;
  let approver: string;
  let fm: { id: string; token: string };
  let outsider: string;
  let k = 0;
  const G = '/api/v1/gl', P = `${G}/posting`, R = '/api/v1/revenue-invoices', O = `${G}/open-items`;
  const get = async (path: string, tok = admin) => (await t.http().get(path).set(bearer(tok))).body;
  const post = (path: string, body: Record<string, unknown> = {}, tok = admin) => t.http().post(path).set(bearer(tok)).set('Idempotency-Key', `rr-key-${++k}`).send(body);
  let acc: Record<string, string> = {};
  let main = '';
  const open = async (side: string) => get(`${O}?side=${side}&asOf=2027-04-15`);
  const of = (x: { rows: { partyId: string; kind: string; amount: string; bucket: string }[] }, party: string) => x.rows.filter((r) => r.partyId === party).map((r) => [r.kind, r.amount, r.bucket]);
  const up = (collection: string, id: string, set: Record<string, unknown>) => ({ collection, id, op: 'upsert', baseRev: 0, set: { id, ...set } });

  beforeAll(async () => {
    t = await createTestApp();
    admin = await adminToken(t);
    approver = (await newUser(t, admin, 'rr_admin2', 'admin')).token;
    fm = await newUser(t, admin, 'rr_fm', 'financeManager');
    outsider = (await newUser(t, admin, 'rr_out', 'warehouse')).token;
    expect((await sync(t, admin, { changes: [
      up('projects', 'p1', { name: 'برج النيل', code: 'PRJ-001' }), up('clients.customers', 'cu1', { name: 'عميل اختبار' }), up('ledger.suppliers', 's1', { name: 'مورد اختبار' }),
      up('ledger.invoices', 'i1', { supplierId: 's1', invoiceNo: 'F-1', date: '2027-01-01', netInvoice: 1000, totalInvoice: 1000 }),
      up('ledger.invoices', 'i2', { supplierId: 's1', invoiceNo: 'F-2', date: '2027-03-01', netInvoice: 500, totalInvoice: 500 }),
      up('employees', 'em1', { name: 'موظف اختبار', salary: 3000 }),
      up('warehouses.items', 'it1', { name: 'أسمنت' }), up('warehouses.locations', 'L1', { name: 'مخزن' }),
    ] })).status).toBe(200);
    expect((await post(`${G}/accounts/load-template`)).status).toBe(201);
    expect((await post(`${G}/expense-items/sync`)).status).toBe(201);
    expect((await post(`${G}/cost-centers/sync-projects`)).status).toBe(201);
    expect((await post(`${G}/fiscal-years`, { year: 2027 })).status).toBe(201);
    const now = new Date().getFullYear();
    if (now !== 2027) await post(`${G}/fiscal-years`, { year: now });
    acc = Object.fromEntries((await t.ds.query(`SELECT code, id FROM gl_accounts`)).map((r: { code: string; id: string }) => [r.code, r.id]));
    const tr = await post(`${G}/treasuries`, { code: 'main', name: 'الخزينة', kind: 'cash', accountId: acc['1211'] });
    expect(tr.status).toBe(201);
    main = tr.body.id;
    expect((await post('/api/v1/inventory/receipts', { itemId: 'it1', locationId: 'L1', qty: '100', unitCost: '10', date: '2027-01-02' })).status).toBe(201);
  });
  afterAll(async () => t?.close());

  const pay = (amount: string, invoiceId = 'i1') => post('/api/v1/supplier-payments', { supplierId: 's1', date: '2027-01-20', direction: 'pay', method: 'نقدي', amount, treasuryId: main, allocations: [{ invoiceId, amount }] });

  it('a supplier payment and a salary cannot exceed the treasury balance, counting unposted payments', async () => {
    const empty = await pay('600');
    expect([empty.status, empty.body.code]).toEqual([409, 'INSUFFICIENT_FUNDS']);
    await t.ds.query(`INSERT INTO gl_journals (id, date, status, source, total, created_by) VALUES ('rr-open', '2027-01-01', 'draft', 'manual', 1000, gen_random_uuid())`);
    await t.ds.query(`INSERT INTO gl_journal_lines (journal_id, line_no, account_id, debit, credit) VALUES ('rr-open', 1, $1, 1000, 0), ('rr-open', 2, $2, 0, 1000)`, [acc['1211'], acc['3111']]);
    await t.ds.query(`UPDATE gl_journals SET status = 'posted', number = 'RR-OPEN', posted_by = gen_random_uuid(), posted_at = now() WHERE id = 'rr-open'`);
    expect((await pay('600')).status).toBe(201);
    const second = await pay('600');
    expect([second.status, second.body.code]).toEqual([409, 'INSUFFICIENT_FUNDS']);
    const salary = await post('/api/v1/dues/pay', { mode: 'pay', personType: 'employee', personId: 'em1', payKind: 'salary', salary: '3000', treasuryId: main, date: '2027-01-31', advance: true });
    expect([salary.status, salary.body.code]).toEqual([409, 'INSUFFICIENT_FUNDS']);
  });

  it('open items: 403 first, supplier invoices by age, linked payment deducted', async () => {
    expect((await t.http().get(`${O}?side=bad`).set(bearer(outsider))).status).toBe(403);
    const p = await open('payable');
    if (!p.rows) console.log('OI', JSON.stringify(p));
    expect(of(p, 's1')).toEqual([['supplier', '400.000000', 'over'], ['supplier', '500.000000', 'd60']]);
    expect(p.rows.find((r: { ref: string }) => r.ref === 'F-1').action).toEqual({ type: 'supplier-payment', supplierId: 's1', invoiceId: 'i1' });
  });

  let invoice = { id: '', rev: 0 };
  it('a credit revenue invoice needs a second person, then shows as receivable until collected', async () => {
    expect((await post(R, {}, outsider)).status).toBe(403);
    const c = await post(R, { kind: 'supervision', customerId: 'cu1', projectId: 'p1', date: '2027-03-01', description: 'إشراف مارس', amount: '800', settlement: 'credit' });
    expect([c.status, c.body.status, c.body.accountName?.slice(0, 4)]).toEqual([201, 'مسودة', '4141']);
    invoice = c.body;
    expect((await post(`${R}/${invoice.id}/approve`, { rev: invoice.rev })).body.code).toBe('SEPARATION_OF_DUTIES');
    expect(of(await open('receivable'), 'cu1')).toEqual([]);
    const a = await post(`${R}/${invoice.id}/approve`, { rev: invoice.rev }, approver);
    expect([a.status, a.body.status]).toEqual([201, 'معتمد']);
    expect(of(await open('receivable'), 'cu1')).toEqual([['revenue', '800.000000', 'd60']]);
    const collect = (amount: string) => post('/api/v1/client-collections', { customerId: 'cu1', revenueInvoiceId: invoice.id, collectionDate: '2027-03-10', amount, method: 'تحويل بنكي', treasuryId: main });
    expect((await collect('300')).status).toBe(201);
    expect((await collect('500.000001')).body.code).toBe('OVER_COLLECTION');
    expect(of(await open('receivable'), 'cu1')).toEqual([['revenue', '500.000000', 'd60']]);
  });

  let sale = '';
  it('selling surplus material issues stock once; too much stays a draft', async () => {
    const mk = async (qty: string) => (await post(R, { kind: 'material_sale', customerId: 'cu1', projectId: 'p1', date: '2027-03-05', description: 'بيع أسمنت فائض', amount: '100', settlement: 'cash', treasuryId: main, itemId: 'it1', locationId: 'L1', qty })).body;
    const big = await mk('500');
    expect((await post(`${R}/${big.id}/approve`, { rev: big.rev }, approver)).status).toBeGreaterThanOrEqual(400);
    expect((await get(R)).rows.find((r: { id: string }) => r.id === big.id).status).toBe('مسودة');
    const ok = await mk('5');
    const a = await post(`${R}/${ok.id}/approve`, { rev: ok.rev }, approver);
    expect([a.status, a.body.cost]).toEqual([201, '50.000000']);
    sale = ok.id;
    const moves = await t.ds.query(`SELECT data->>'qty' AS q, data->>'project' AS p FROM legacy_records WHERE collection = 'warehouses.movements' AND data->>'revenueInvoiceId' = $1`, [ok.id]);
    expect(moves).toEqual([{ q: '5', p: null }]);
  });

  it('posting: the sale journals cash, revenue 4131, cost 5171 and inventory; stock issue skips it', async () => {
    for (const [c, n] of [['gl-posting-batch', 'دفعة ترحيل'], ['gl-journal', 'قيد يومية']]) {
      expect((await post('/api/v1/approvals/config/document-types', { code: c, name: n, module: 'gl.journals' })).status).toBe(201);
      expect((await post('/api/v1/approvals/config/workflows', { documentType: c, levels: [{ mode: 'ANY', approvers: [{ type: 'USER', ref: fm.id }] }] })).status).toBe(201);
    }
    for (const d of ['stock-issue', 'revenue-invoice']) expect((await post(`${P}/templates/${d}/approve`, { note: 'مراجعة' }, fm.token)).status).toBe(201);
    const gen = (docType: string) => post(`${P}/batches`, { docType, dateFrom: '2027-01-01', dateTo: '2027-12-31' });
    expect((await gen('stock-issue')).body.code).toBe('NOTHING_TO_POST');
    const b = await gen('revenue-invoice');
    if (b.status !== 201) console.log('GEN', JSON.stringify(b.body));
    expect(b.status).toBe(201);
    const lines = await t.ds.query(`SELECT a.code, l.debit::text AS d, l.credit::text AS c FROM gl_journal_lines l JOIN gl_accounts a ON a.id = l.account_id JOIN gl_journals j ON j.id = l.journal_id
      WHERE j.source_type = 'revenue-invoice' AND j.source_id = $1 ORDER BY a.code`, [sale]);
    expect(lines.map((r: { code: string; d: string; c: string }) => `${r.code}|${r.d}|${r.c}`)).toEqual([
      '1211|100.000000|0.000000', '1231|0.000000|50.000000', '4131|0.000000|100.000000', '5171|50.000000|0.000000']);
  });

  it('project cost takes approved project expenses only, linked to a BOQ item with its own budget', async () => {
    const boq = await post('/api/v1/client-boqs', { customerId: 'cu1', projectId: 'p1', title: 'مقايسة', items: [{ code: 'A1', name: 'خرسانة', unit: 'م3', qty: '10', price: '100' }] });
    expect(boq.status).toBe(201);
    const before = (await get('/api/v1/project-cost/by-project')).p1.total;
    const item = (await get('/api/v1/project-cost/boq?projectId=p1')).items[0];
    expect((await t.http().put(`/api/v1/project-cost/boq/${item.id}/budget`).set(bearer(admin)).send({ budget: '700' })).status).toBe(200);
    const E = '/api/v1/general-expenses';
    const d = (await post(E, { expenseDate: '2027-03-01', description: 'نقل ردم', accountId: acc['5151'], projectId: 'p1', boqItemId: item.id, payMethod: 'cash', docType: 'receipt', lines: [{ description: 'نقل', quantity: '1', unitPrice: '250' }] })).body;
    expect((await get('/api/v1/project-cost/by-project')).p1.total).toBe(before);
    const sent = (await post(`${E}/${d.id}/submit`, { rev: d.rev })).body;
    const okd = await post(`${E}/${d.id}/approve`, { rev: sent.rev }, approver);
    expect([okd.status, okd.body.message]).toEqual([200, undefined]);
    expect(Number((await get('/api/v1/project-cost/by-project')).p1.total) - Number(before)).toBe(250);
    const after = await get('/api/v1/project-cost/boq?projectId=p1');
    expect(after.items[0]).toMatchObject({ budget: '700.000000', actual: '250.000000', remaining: '450.000000', over: false });
    const rep = await get('/api/v1/accounts-reports/summary');
    expect(Number(rep.rows.find((r: { projectId: string }) => r.projectId === 'p1')?.cost ?? NaN)).toBe(Number((await get('/api/v1/project-cost/by-project')).p1.total));
    const an = await get('/api/v1/project-cost/analysis');
    expect([an.pool, an.rows[0].id]).toEqual(['0.000000', 'p1']);
    // تعديل المقايسة بيحافظ على معرّف البند
    const head = (await get('/api/v1/client-boqs')).rows?.[0] ?? (await get('/api/v1/client-boqs'))[0];
    const edit = await t.http().patch(`/api/v1/client-boqs/${head.id}`).set(bearer(admin)).send({ rev: head.rev, items: [{ code: 'A1', name: 'خرسانة', unit: 'م3', qty: '12', price: '100' }] });
    expect(edit.status).toBe(200);
    expect((await get('/api/v1/project-cost/boq?projectId=p1')).items[0].id).toBe(item.id);
  });
});
