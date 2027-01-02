import { adminToken, bearer, createTestApp, newUser, sync, TestApp } from './app';

/**
 * 10.4 — قوالب الترحيل ودفعات المستندات المتخطّاة (DEC-0148 د-7): القوالب شغّالة من غير اعتماد (وعلامة المحاسب للتوثيق بس)، والتوليد بإجراء صريح (قيد لكل مستند، والمكرر مابيعملش أثر —
 * في القاعدة كمان)، والدفعة بتتعتمد كوحدة وبتترحّل كلها في معاملة واحدة من شخص غير اللي ولّدها، والإلغاء بيرجّع المستندات متاحة؛ والقيود متوازنة
 * وبمراكز التكلفة الصح، والخزنة من الدفعة (أو الرئيسية).
 */
describe('10.4 posting templates and shadow posting', () => {
  let t: TestApp;
  let admin: string;
  let acc: { id: string; token: string };
  let fm: { id: string; token: string };
  let k = 0;
  const G = '/api/v1/gl';
  const P = '/api/v1/gl/posting';
  const post = (path: string, body: Record<string, unknown> = {}, tok = admin) => t.http().post(path).set(bearer(tok)).set('Idempotency-Key', `pst-key-${++k}`).send(body);
  const get = async (path: string, tok = admin) => (await t.http().get(path).set(bearer(tok))).body;
  const code: Record<string, string> = {}; const cc: Record<string, string> = {};
  const gen = (docType: string, tok = acc.token, dateFrom = '2027-01-01', dateTo = '2027-01-31') => post(`${P}/batches`, { docType, dateFrom, dateTo }, tok);
  const lines = async (journalId: string) => (await get(`${G}/journals/${journalId}`)).lines.map((l: { accountCode: string; costCenterCode: string | null; debit: string; credit: string }) => [l.accountCode, l.costCenterCode, l.debit, l.credit]);
  const flow = async (batchId: string) => {
    let b = await get(`${P}/batches/${batchId}`);
    b = (await post(`${P}/batches/${batchId}/submit`, { rev: b.rev }, acc.token)).body;
    expect((await post(`/api/v1/approvals/requests/${b.approvalRequestId}/approve`, {}, fm.token)).status).toBe(200);
    b = await get(`${P}/batches/${batchId}`);
    return (await post(`${P}/batches/${batchId}/post`, { rev: b.rev }, fm.token)).body;
  };

  beforeAll(async () => {
    t = await createTestApp();
    admin = await adminToken(t);
    const up = (collection: string, id: string, set: Record<string, unknown>) => ({ collection, id, op: 'upsert', baseRev: 0, set: { id, ...set } });
    expect((await sync(t, admin, { changes: [
      up('projects', 'p1', { name: 'مشروع الشروق', code: 'PRJ-001' }),
      up('ledger.suppliers', 's1', { name: 'مورد الحديد', openingBalance: 0, extraFields: [], attachments: [] }),
      up('ledger.invoices', 'i1', { supplierId: 's1', invoiceNo: 'INV-1', date: '2027-01-05', project: 'مشروع الشروق', baseValue: 1000, vat: 140, stampDuty: 0, withheld: 10, totalInvoice: 1140, netInvoice: 1130, isReturn: false, attachments: [] }),
      up('ledger.invoices', 'i2', { supplierId: 's1', invoiceNo: 'INV-2', date: '2027-01-06', project: '', baseValue: 500, vat: 0, stampDuty: 0, withheld: 0, totalInvoice: 500, netInvoice: 500, isReturn: false, cancelled: true, attachments: [] }),
      up('ledger.invoices', 'r1', { supplierId: 's1', invoiceNo: 'RET-1', date: '2027-01-07', project: 'مشروع الشروق', baseValue: 100, vat: 14, stampDuty: 0, withheld: 1, totalInvoice: 114, netInvoice: 113, isReturn: true, linkedInvoiceId: 'i1', attachments: [] }),
      up('ledger.payments', 'pay1', { supplierId: 's1', date: '2027-01-08', direction: 'pay', method: 'تحويل', amount: 500, invoiceId: 'i1', paymentNo: 1, internalNo: 'PV-2027-00001' }),
      up('ledger.payments', 'pay2', { supplierId: 's1', date: '2027-01-09', direction: 'collect', method: 'نقدي', amount: 40, invoiceId: '', paymentNo: 2 }),
      up('ledger.payments', 'pay3', { supplierId: 's1', date: '2027-01-09', method: 'نقدي', amount: 70, invoiceId: '', paymentNo: 3 }),
      up('workers', 'w1', { name: 'عامل', code: 'WRK-001', dailyWage: 200, department: 'company' }),
      up('workerPayments', 'wp1', { personType: 'worker', personId: 'w1', workerId: 'w1', type: 'pay', date: '2027-01-10', amount: 300, payKind: 'daily', payCategory: 'دفع يوميات' }),
      up('workerPayments', 'wp2', { personType: 'worker', personId: 'w1', workerId: 'w1', type: 'pay', date: '2027-01-11', amount: 100, payKind: 'daily', payCategory: 'سلفة', isAdvance: true }),
      up('workerPayments', 'wp3', { personType: 'worker', personId: 'w1', workerId: 'w1', type: 'penalty', date: '2027-01-11', amount: 20, payKind: 'penalty' }),
      up('costs', 'c1', { personKind: 'worker', personId: 'w1', date: '2027-01-12', projectId: 'p1', project: 'مشروع الشروق', amount: 0, lines: [{ item: 'وقود', amount: 200 }, { item: 'نقل', amount: 50 }] }),
      up('costs', 'c2', { date: '2027-02-03', projectId: 'p1', amount: 75, item: 'نثريات' }),
    ] })).status).toBe(200);
    acc = await newUser(t, admin, 'pst_acc', 'glAccountant');
    fm = await newUser(t, admin, 'pst_fm', 'financeManager');
    await post(`${G}/accounts/load-template`);
    for (const r of (await get(`${G}/accounts`)).rows) code[r.code] = r.id;
    await post(`${G}/cost-centers/sync-projects`);
    for (const r of (await get(`${G}/cost-centers`)).rows) cc[r.code] = r.id;
    await post(`${G}/fiscal-years`, { year: 2027 });
    const bank = (await post(`${G}/treasuries`, { code: 'BANK-1', name: 'بنك', kind: 'bank', accountId: code['1213'] })).body;
    // دفعة قديمة على البنك (المسار العام بقى بيفحص الرصيد، فالخزنة بتتحط على البيانات مباشرة)
    await t.ds.query(`UPDATE records SET data = data || jsonb_build_object('treasuryId', $1::text) WHERE collection = 'ledger.payments' AND id = 'pay1'`, [bank.id]);
    for (const [c, n] of [['gl-posting-batch', 'دفعة ترحيل'], ['gl-journal', 'قيد يومية']]) {
      expect((await post('/api/v1/approvals/config/document-types', { code: c, name: n, module: 'gl.journals' })).status).toBe(201);
      expect((await post('/api/v1/approvals/config/workflows', { documentType: c, levels: [{ mode: 'ANY', approvers: [{ type: 'USER', ref: fm.id }] }] })).status).toBe(201);
    }
  });
  afterAll(async () => t?.close());

  it('templates: listed with their accounts by key and their last change; the accountant mark is a record only and belongs to one version', async () => {
    const row = async (d: string) => (await get(`${P}/templates`, acc.token)).rows.find((r: { docType: string }) => r.docType === d);
    const inv = await row('supplier-invoice');
    expect([inv.missing, inv.accounts.map((a: { code: string }) => a.code)]).toEqual([[], ['5112', '1247', '2211', '2232']]);
    expect([(await row('supplier-payment')).changes[0], inv.review]).toEqual([{ version: 4, date: '2026-12-31', change: expect.stringContaining('6124') }, null]);
    const mark = (d: string, body: Record<string, unknown>, tok = acc.token) => post(`${P}/templates/${d}/review`, body, tok);
    const viewer = await newUser(t, admin, 'pst_view', 'viewer');
    for (const [d, body] of [['supplier-invoice', { version: 2, reviewed: true }], ['nope', { version: 2, reviewed: true }], ['supplier-invoice', {}]] as const) expect((await mark(d, body, viewer.token)).status).toBe(403);
    expect([(await mark('nope', { version: 2, reviewed: true })).status, (await mark('supplier-invoice', { reviewed: true })).status]).toEqual([404, 400]);
    // القالب اتعدّل بعد ما الصفحة اتفتحت: العلامة ماتتحطش على نسخة ماتراجعتش
    expect([(await mark('supplier-invoice', { version: 1, reviewed: true })).status, (await row('supplier-invoice')).review]).toEqual([409, null]);
    expect((await mark('supplier-invoice', { version: 2, reviewed: true, note: 'راجعت السطور على فاتورة فعلية' })).status).toBe(200);
    expect((await row('supplier-invoice')).review).toEqual({ by: 'pst_acc', at: expect.any(String), note: 'راجعت السطور على فاتورة فعلية' });
    expect([(await mark('supplier-invoice', { version: 2, reviewed: false })).status, (await row('supplier-invoice')).review]).toEqual([200, null]);
    expect((await t.ds.query(`SELECT doc_type, version, reviewed FROM gl_posting_template_reviews ORDER BY id`))).toEqual([{ doc_type: 'supplier-invoice', version: 2, reviewed: true }, { doc_type: 'supplier-invoice', version: 2, reviewed: false }]);
  });

  it('a template whose account is stopped says which account is missing', async () => {
    await t.ds.query(`UPDATE gl_accounts SET active = false WHERE code = '2232'`);
    const inv = (await get(`${P}/templates`, acc.token)).rows.find((r: { docType: string }) => r.docType === 'supplier-invoice');
    await t.ds.query(`UPDATE gl_accounts SET active = true WHERE code = '2232'`);
    expect(inv.missing).toEqual([expect.stringMatching(/2232.*موقوف/)]);
  });

  it('documents without an entry: every one is listed with its dates, and the one that cannot be posted says why', async () => {
    const { pending } = await get(`${P}/batches`, acc.token);
    expect(pending.types.map((x: { docType: string; count: number; from: string; to: string }) => [x.docType, x.count, x.from, x.to])).toEqual([
      ['supplier-invoice', 1, '2027-01-05', '2027-01-05'], ['supplier-return', 1, '2027-01-07', '2027-01-07'], ['supplier-payment', 3, '2027-01-08', '2027-01-09'],
      ['worker-payment', 2, '2027-01-10', '2027-01-11'], ['cost', 1, '2027-02-03', '2027-02-03'],
    ]);
    expect([pending.count, pending.types[2].blocked]).toEqual([8, [{ id: 'pay3', ref: '', reason: expect.stringContaining('سداد للمورد ولا تحصيل منه') }]]);
  });

  it('the tool takes every document type of the templates, assets and guarantees included', async () => {
    const types: string[] = (await get(`${P}/templates`, acc.token)).rows.map((r: { docType: string }) => r.docType);
    expect(types).toEqual(expect.arrayContaining(['asset-acquisition', 'asset-depreciation', 'asset-disposal', 'asset-payment', 'guarantee-event']));
    // أول يوم في مايو مالوش مستندات: كل نوع بيوصل للمحرك ويرد «مفيش»، مش «النوع مش معروف»
    for (const d of types) expect([d, (await gen(d, acc.token, '2027-05-01', '2027-05-31')).body.code]).toEqual([d, 'NOTHING_TO_POST']);
    expect((await gen('nope')).body).toMatchObject({ statusCode: 400, message: [expect.stringContaining('مالوش قالب')] });
  });

  it('supplier invoices: one journal per document, cancelled skipped, returns separate; idempotent; balanced lines with the project cost center', async () => {
    const g = await gen('supplier-invoice');
    expect([g.status, g.body.journalCount, g.body.skippedCount, g.body.total, g.body.status]).toEqual([201, 1, 1, '1140.00', 'draft']);
    expect(g.body.skipped).toEqual([{ id: 'i2', reason: 'فاتورة ملغاة — مالهاش أثر' }]);
    expect(await lines(g.body.journals[0].id)).toEqual([['5112', 'PRJ-001', '1000.00', '0.00'], ['1247', null, '140.00', '0.00'], ['2211', null, '0.00', '1130.00'], ['2232', null, '0.00', '10.00']]);
    // نفس الفترة تاني: مفيش حاجة جديدة (قيد واحد لكل مستند)
    expect((await gen('supplier-invoice')).body.code).toBe('NOTHING_TO_POST');
    // والقاعدة نفسها بتمنع قيد شغّال تاني لنفس المستند
    await expect(t.ds.query(`INSERT INTO gl_journals (id, date, created_by, source_type, source_id) VALUES ('dup', '2027-01-05', $1, 'supplier-invoice', 'i1')`, [acc.id])).rejects.toThrow(/uq_gl_journals_source/);
    // قيود الدفعة ماتتعاملش لوحدها
    const j = await get(`${G}/journals/${g.body.journals[0].id}`);
    expect((await post(`${G}/journals/${j.id}/submit`, { rev: j.rev }, acc.token)).body.code).toBe('IN_BATCH');
    const r = await gen('supplier-return');
    expect([r.body.journalCount, await lines(r.body.journals[0].id)]).toEqual([1, [['5112', 'PRJ-001', '0.00', '100.00'], ['1247', null, '0.00', '14.00'], ['2211', null, '113.00', '0.00'], ['2232', null, '1.00', '0.00']]]);
  });

  it('batch: approval as a unit, posting by another person in one transaction, JV numbers; cancel frees the documents', async () => {
    const b = (await get(`${P}/batches`, acc.token)).rows.find((x: { docType: string }) => x.docType === 'supplier-invoice');
    let cur = (await post(`${P}/batches/${b.id}/submit`, { rev: b.rev }, acc.token)).body;
    expect([cur.status, cur.journals[0].status]).toEqual(['submitted', 'submitted']);
    expect((await post(`${P}/batches/${b.id}/post`, { rev: cur.rev }, fm.token)).body.code).toBe('NOT_APPROVED');
    expect((await post(`/api/v1/approvals/requests/${cur.approvalRequestId}/approve`, {}, fm.token)).status).toBe(200);
    cur = await get(`${P}/batches/${b.id}`);
    expect(cur.status).toBe('approved');
    expect((await post(`${P}/batches/${b.id}/post`, { rev: cur.rev }, acc.token)).status).toBe(403);
    const p = await post(`${P}/batches/${b.id}/post`, { rev: cur.rev }, fm.token);
    expect([p.status, p.body.status, p.body.journals.map((j: { number: string; status: string }) => [j.number, j.status])]).toEqual([201, 'posted', [['JV-2027-00001', 'posted']]]);
    // الإلغاء: دفعة المرتجع مسودة ← تتلغي ← المرتجع يتولّد تاني
    const rb = (await get(`${P}/batches`, acc.token)).rows.find((x: { docType: string; status: string }) => x.docType === 'supplier-return' && x.status === 'draft');
    expect((await post(`${P}/batches/${rb.id}/cancel`, { rev: rb.rev }, acc.token)).body.message).toBe('اكتب سبب الإلغاء');
    expect((await post(`${P}/batches/${rb.id}/cancel`, { rev: rb.rev, reason: 'مراجعة' }, acc.token)).body.status).toBe('cancelled');
    const again = await gen('supplier-return');
    expect(again.body.journalCount).toBe(1);
    expect((await flow(again.body.id)).status).toBe('posted');
  });

  it('payments: treasury account from the payment (main cash when missing), direction, unclassified skipped; worker payments and advances; costs to the site custody', async () => {
    const pay = await gen('supplier-payment');
    expect([pay.body.journalCount, pay.body.skipped.map((x: { id: string }) => x.id)]).toEqual([2, ['pay3']]);
    const pj = Object.fromEntries(await Promise.all(pay.body.journals.map(async (j: { id: string; sourceId: string }) => [j.sourceId, await lines(j.id)])));
    expect(pj.pay1).toEqual([['2211', null, '500.00', '0.00'], ['1213', null, '0.00', '500.00']]);
    expect(pj.pay2).toEqual([['2211', null, '0.00', '40.00'], ['1211', null, '40.00', '0.00']]);
    const wp = await gen('worker-payment');
    const wj = Object.fromEntries(await Promise.all(wp.body.journals.map(async (j: { id: string; sourceId: string }) => [j.sourceId, await lines(j.id)])));
    expect([wp.body.journalCount, wj.wp1, wj.wp2]).toEqual([2, [['2221', null, '300.00', '0.00'], ['1211', null, '0.00', '300.00']], [['1241', null, '100.00', '0.00'], ['1211', null, '0.00', '100.00']]]);
    const c = await gen('cost');
    // c1 تكلفة على عامل: بتتسجّل ضمن استحقاقه الشهري، مش قيد لوحدها
    expect([c.status, c.body.code]).toEqual([400, 'NOTHING_TO_POST']);
    for (const b of [pay.body, wp.body]) expect((await flow(b.id)).status).toBe('posted');
    // الميزان متوازن بعد كل الدفعات
    const tb = await get(`${G}/reports/trial-balance`, acc.token);
    expect(tb.balanced).toBe(true);
    const row = (cd: string) => tb.rows.find((r: { code: string }) => r.code === cd);
    // الموردين: 1130 (فاتورة) − 113 (مرتجع) − 500 (سداد) + 40 (تحصيل) = 557 دائن
    expect(row('2211').closeCredit).toBe('557.00');
  });

  it('closed period: posting the batch fails as a whole', async () => {
    const b = (await gen('cost', acc.token, '2027-02-01', '2027-02-28')).body;
    let cur = (await post(`${P}/batches/${b.id}/submit`, { rev: b.rev }, acc.token)).body;
    await post(`/api/v1/approvals/requests/${cur.approvalRequestId}/approve`, {}, fm.token);
    const yr = (await get(`${G}/fiscal-years`)).years[0];
    // يناير: المطابقة فيها فرق (خصم على العامل من غير استحقاق) ← القفل محتاج قبول الفروق بسبب
    expect((await post(`${G}/periods/${yr.periods[0].id}/close`, { rev: yr.periods[0].rev }, fm.token)).body.code).toBe('RECON');
    expect((await post(`${G}/periods/${yr.periods[0].id}/close`, { rev: yr.periods[0].rev, acceptDifferences: true, reason: 'خصم تأخير من غير استحقاق — هيتسوّى' }, fm.token)).status).toBe(201);
    const feb = (await get(`${G}/fiscal-years`)).years[0].periods[1];
    // 10.7: مايتقفلش وفيه دفعة معتمدة مستنية ترحيل
    expect((await post(`${G}/periods/${feb.id}/close`, { rev: feb.rev, acceptDifferences: true, reason: 'اختبار' }, fm.token)).body.code).toBe('PENDING');
    await t.ds.query(`UPDATE fiscal_periods SET status = 'closed', closed_by = $2, closed_at = now(), row_version = row_version + 1 WHERE id = $1`, [feb.id, fm.id]);
    cur = await get(`${P}/batches/${b.id}`);
    const p = await post(`${P}/batches/${b.id}/post`, { rev: cur.rev }, fm.token);
    expect([p.body.code, (await get(`${P}/batches/${b.id}`)).status]).toEqual(['PERIOD', 'approved']);
  });
});
