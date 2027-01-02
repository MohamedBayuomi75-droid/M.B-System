import { adminToken, bearer, createTestApp, newUser, sync, TestApp } from './app';

/**
 * ترحيل مستخلص العميل (وعكس الملغي)، واستلام المخزن المربوط بفاتورة، وصرف المخزن وتسويته: القيد مع الاعتماد أو الحفظ. بيانات اختبار وهمية بس.
 */
describe('posting: client certificates and warehouse movements', () => {
  let t: TestApp;
  let admin: string;
  let acc: { id: string; token: string };
  let fm: { id: string; token: string };
  let approver: { id: string; token: string };
  let k = 0;
  const G = '/api/v1/gl';
  const P = '/api/v1/gl/posting';
  const C = '/api/v1/client-certificates';
  const I = '/api/v1/inventory';
  const post = (path: string, body: Record<string, unknown> = {}, tok = admin) => t.http().post(path).set(bearer(tok)).set('Idempotency-Key', `cs-key-${++k}`).send(body);
  const get = async (path: string, tok = admin) => (await t.http().get(path).set(bearer(tok))).body;
  const gen = (docType: string, from = '2027-01-01', to = '2027-12-31') => post(`${P}/batches`, { docType, dateFrom: from, dateTo: to }, acc.token);
  /** يوقف حساب في الدليل لحد ما `fn` تخلص */
  const without = async (accountCode: string, fn: () => Promise<void>) => {
    const set = (active: boolean) => t.ds.query(`UPDATE gl_accounts SET active = $2 WHERE code = $1`, [accountCode, active]);
    await set(false);
    try { await fn(); } finally { await set(true); }
  };
  /** سطور المصدر المخزّنة بـ 6 خانات: الحساب | مدين | دائن | هل على مركز المشروع | الطرف */
  const stored = async (type: string, sourceId: string) => (await t.ds.query(
    `SELECT a.code, l.debit::text AS d, l.credit::text AS c, coalesce(cc.project_id, '') AS pr, coalesce(l.party_id, '') AS party
       FROM gl_journal_lines l JOIN gl_accounts a ON a.id = l.account_id JOIN gl_journals j ON j.id = l.journal_id LEFT JOIN cost_centers cc ON cc.id = l.cost_center_id
      WHERE j.source_type = $1 AND j.source_id = $2 AND j.status <> 'cancelled' ORDER BY a.code, l.debit DESC`, [type, sourceId]))
    .map((r: { code: string; d: string; c: string; pr: string; party: string }) => `${r.code}|${r.d}|${r.c}|${r.pr}|${r.party}`);
  const ids: Record<string, string> = {};

  const certificate = async (body: Record<string, unknown>) => {
    const made = (await post(C, { contractId: ids.contract, ...body })).body;
    const sent = (await post(`${C}/${made.id}/submit`)).body;
    expect((await post(`/api/v1/approvals/requests/${sent.approvalRequestId}/approve`, {}, approver.token)).status).toBe(200);
    return made.id as string;
  };

  beforeAll(async () => {
    t = await createTestApp();
    admin = await adminToken(t);
    const up = (collection: string, id: string, set: Record<string, unknown>) => ({ collection, id, op: 'upsert', baseRev: 0, set: { id, ...set } });
    expect((await sync(t, admin, { changes: [
      up('projects', 'p1', { name: 'مشروع اختبار', code: 'PRJ-001' }),
      up('clients.customers', 'cu1', { name: 'عميل ترحيل' }),
      up('ledger.suppliers', 's1', { name: 'مورد', openingBalance: 0, extraFields: [], attachments: [] }),
      up('ledger.invoices', 'i1', { supplierId: 's1', invoiceNo: 'INV-1', date: '2027-02-01', project: 'مشروع اختبار', baseValue: 1000, vat: 0, stampDuty: 0, withheld: 0, totalInvoice: 1000, netInvoice: 1000, isReturn: false, attachments: [] }),
      up('warehouses.items', 'it1', { name: 'أسمنت' }),
      up('warehouses.locations', 'L1', { name: 'مخزن' }),
    ] })).status).toBe(200);
    acc = await newUser(t, admin, 'cs_acc', 'glAccountant');
    fm = await newUser(t, admin, 'cs_fm', 'financeManager');
    approver = await newUser(t, admin, 'cs_ap', 'custom', { pages: [{ page: 'clients.invoices', view: true, add: false, edit: false, delete: false }] });
    await post(`${G}/accounts/load-template`);
    await post(`${G}/cost-centers/sync-projects`);
    await post(`${G}/fiscal-years`, { year: 2027 });
    const thisYear = new Date().getFullYear();
    if (thisYear !== 2027) await post(`${G}/fiscal-years`, { year: thisYear });
    for (const [c, n, who, module] of [['client-certificate', 'مستخلص عميل', approver.id, 'clients.invoices'], ['stock-adjustment', 'تسوية مخزنية', approver.id, 'warehouses.home']]) {
      expect((await post('/api/v1/approvals/config/document-types', { code: c, name: n, module })).status).toBe(201);
      expect((await post('/api/v1/approvals/config/workflows', { documentType: c, levels: [{ mode: 'ANY', approvers: [{ type: 'USER', ref: who }] }] })).status).toBe(201);
    }
    ids.contract = (await post('/api/v1/client-contracts', { customerId: 'cu1', projectId: 'p1', title: 'عقد', originalValue: '1000000', retentionPct: '10' })).body.id;
    ids.c1 = await certificate({ certDate: '2027-02-10', currentWorks: '100000.10', extras: '0.20', excluded: '0.05', deductions: '1000', advanceDeduct: '2000', withholdingPct: '3', vatPct: '14' });
    ids.c2 = await certificate({ certDate: '2027-03-10', currentWorks: '50000', deductions: '1000', laborOfficeDeduction: '400', insuranceDeduction: '800', advanceDeduct: '2000', withholdingPct: '3', vatPct: '14' });
    ids.draft = (await post(C, { contractId: ids.contract, certDate: '2027-03-20', currentWorks: '7' })).body.id;

    const receive = async (body: Record<string, unknown>) => (await post(`${I}/receipts`, { itemId: 'it1', locationId: 'L1', ...body })).body.id as string;
    ids.in1 = await receive({ qty: '3', unitCost: '333.333333', date: '2027-02-02', supplierInvoiceId: 'i1' });
    ids.in2 = await receive({ qty: '1', unitCost: '100', date: '2027-02-03' });
    ids.out = (await post(`${I}/issues`, { itemId: 'it1', locationId: 'L1', qty: '2', date: '2027-02-04', projectId: 'p1', workItem: 'خرسانة الأساسات' })).body.id;
  });
  afterAll(async () => t?.close());

  it('certificate: posted with its approval — period amounts only, balanced, 6 decimals; drafts are not posted', async () => {
    expect((await gen('client-certificate')).body.code).toBe('NOTHING_TO_POST'); // اترحّلوا مع الاعتماد
    expect(await stored('client-certificate', ids.c1)).toEqual([
      '1221|98000.252500|0.000000||cu1',
      '1223|10000.025000|0.000000||cu1',
      '1248|3000.007500|0.000000||',
      '2231|0.000000|14000.035000||',
      '2241|2000.000000|0.000000||cu1',
      '4111|1000.000000|0.000000|p1|',
      '4111|0.000000|100000.250000|p1|',
    ]);
    // التاني: الفرق عن الأول بس (الاستقطاع ودفعة المقدم تراكميين وماتغيروش)
    expect(await stored('client-certificate', ids.c2)).toEqual([
      '1221|49300.000000|0.000000||cu1',
      '1223|5000.000000|0.000000||cu1',
      '1248|1500.000000|0.000000||',
      '2231|0.000000|7000.000000||',
      '4111|0.000000|50000.000000|p1|',
      '5154|400.000000|0.000000|p1|',
      '5155|800.000000|0.000000|p1|',
    ]);
    expect(await stored('client-certificate', ids.draft)).toEqual([]);
  });

  it('a posted certificate cancelled later is reversed by a new journal', async () => {
    expect((await gen('client-certificate-reversal', '2020-01-01', '2099-12-31')).body.code).toBe('NOTHING_TO_POST');
    // المسودة الأحدث بتتلغى الأول (الإلغاء لآخر مستخلص بس)
    const draft = await get(`${C}/${ids.draft}`);
    expect((await post(`${C}/${ids.draft}/cancel`, { rev: draft.rev, reason: 'مسودة زيادة' })).body.status).toBe('ملغي');
    const { rev } = await get(`${C}/${ids.c2}`);
    expect((await post(`${C}/${ids.c2}/cancel`, { rev, reason: 'تصحيح' })).body.status).toBe('ملغي');
    expect((await gen('client-certificate-reversal', '2020-01-01', '2099-12-31')).body.code).toBe('NOTHING_TO_POST'); // اترحّل مع الإلغاء
    expect(await stored('client-certificate-reversal', ids.c2)).toEqual([
      '1221|0.000000|49300.000000||cu1',
      '1223|0.000000|5000.000000||cu1',
      '1248|0.000000|1500.000000||',
      '2231|7000.000000|0.000000||',
      '4111|50000.000000|0.000000|p1|',
      '5154|0.000000|400.000000|p1|',
      '5155|0.000000|800.000000|p1|',
    ]);
    // حالة القيد لكل مستند (لعمود «القيد» في الشاشات)
    const S = `${P}/status?docType=client-certificate&ids=${ids.c1},${ids.c2},${ids.draft}`;
    const st = (await t.http().get(S).set(bearer(fm.token))).body;
    expect(st[ids.c1].journal).toMatchObject({ status: 'posted', id: expect.any(String) });
    expect(st[ids.c2].journal).not.toBeNull();
    expect(st[ids.c2].reversal).not.toBeNull();
    expect(st[ids.draft]).toEqual({ journal: null, reversal: null });
    expect((await t.http().get(S).set(bearer(approver.token))).status).toBe(403);
    expect((await t.http().get(`${P}/status?docType=nope&ids=x`).set(bearer(fm.token))).status).toBe(400);
  });

  it('receipt linked to a supplier invoice moves its value from direct purchases to inventory; unlinked is saved without an entry', async () => {
    const g = await gen('stock-receipt');
    expect([g.status, g.body.code, await stored('stock-receipt', ids.in2)]).toEqual([400, 'NOTHING_TO_POST', []]);
    expect(g.body.message).toContain('استلام من غير فاتورة مورد');
    expect(await stored('stock-receipt', ids.in1)).toEqual([
      '1231|999.999999|0.000000||',
      '5112|0.000000|999.999999|p1|',
    ]);
  });

  it('issue charges the project with the frozen cost and credits inventory', async () => {
    expect((await gen('stock-issue')).body.code).toBe('NOTHING_TO_POST'); // اترحّل مع الحفظ
    // بند الأعمال بيتحفظ على الحركة ويظهر في وصف القيد
    const [mv] = await t.ds.query(`SELECT data->>'workItem' AS w FROM legacy_records WHERE collection = 'warehouses.movements' AND id = $1`, [ids.out]);
    expect(mv.w).toBe('خرسانة الأساسات');
    const [j] = await t.ds.query(`SELECT description FROM gl_journals WHERE source_type = 'stock-issue' AND source_id = $1`, [ids.out]);
    expect(j.description).toContain('خرسانة الأساسات');
    // FIFO: الوحدتين من أقدم وارد (333.333333) مش من المتوسط
    expect(await stored('stock-issue', ids.out)).toEqual([
      '1231|0.000000|666.666666||',
      '5111|666.666666|0.000000|p1|',
    ]);
  });

  it('an approval whose entry would lack an account is refused inside the decision: the request stays open and the document unchanged', async () => {
    const decide = (requestId: string) => post(`/api/v1/approvals/requests/${requestId}/approve`, {}, approver.token);
    const made = (await post(C, { contractId: ids.contract, certDate: '2027-04-10', currentWorks: '900', deductions: '1000', advanceDeduct: '2000' })).body;
    const sent = (await post(`${C}/${made.id}/submit`)).body;
    await without('4111', async () => {
      const no = await decide(sent.approvalRequestId);
      expect([no.status, no.body.code, (await get(`${C}/${made.id}`)).status]).toEqual([400, 'ENTRY_INCOMPLETE', 'قيد الاعتماد']);
      expect(no.body.message).toMatch(/مستخلص عميل.*4111.*موقوف/);
    });
    expect([(await decide(sent.approvalRequestId)).status, (await get(`${C}/${made.id}`)).status]).toEqual([200, 'معتمد']);
    expect(await stored('client-certificate', made.id)).toContain('4111|0.000000|900.000000|p1|');

    const A = '/api/v1/stock/adjustments', onHand = async () => (await t.ds.query(`SELECT wh_balance('it1', 'L1')::numeric(20,2)::text AS b`))[0].b;
    const adj = (await post(A, { kind: 'deficit', itemId: 'it1', locationId: 'L1', qty: '1', reason: 'عجز جرد' })).body;
    const asked = (await post(`${A}/${adj.id}/submit`)).body;
    const had = await onHand();
    await without('5156', async () => {
      const no = await decide(asked.approvalRequestId);
      expect([no.status, no.body.code, (await get(`${A}/${adj.id}`)).status, await onHand()]).toEqual([400, 'ENTRY_INCOMPLETE', 'submitted', had]);
    });
    expect([(await decide(asked.approvalRequestId)).status, (await get(`${A}/${adj.id}`)).status]).toEqual([200, 'posted']);
    expect(await stored('stock-adjustment', `adj-${adj.id}`)).toEqual(['1231|0.000000|333.333333||', '5156|333.333333|0.000000||']);
  });
});
