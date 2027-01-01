import { adminToken, bearer, createTestApp, newUser, sync, TestApp } from './app';

/**
 * 10.5 — الحسابات الفرعية والمطابقة (DEC-0148 د-9) + استحقاق العمالة والمعدات:
 * الاستحقاق من نفس محرك المستحقات (شخص × شهر كامل، بمراكز تكلفة المشاريع، والطرف على حساب المستحقات)، ومطابقة كل مورد وكل شخص بالأستاذ —
 * الفرق المفسّر (افتتاحي / مش مترحّل / الشهر الجاري) والمش مفسّر، اللي بيظهر لو مستند اتعدّل بعد ترحيله.
 */
describe('10.5 subledgers, accruals and reconciliation', () => {
  let t: TestApp;
  let admin: string;
  let acc: { id: string; token: string };
  let fm: { id: string; token: string };
  let k = 0;
  const G = '/api/v1/gl';
  const P = '/api/v1/gl/posting';
  const post = (path: string, body: Record<string, unknown> = {}, tok = admin) => t.http().post(path).set(bearer(tok)).set('Idempotency-Key', `rec-key-${++k}`).send(body);
  const get = async (path: string, tok = admin) => (await t.http().get(path).set(bearer(tok))).body;
  const gen = (docType: string, dateFrom = '2027-01-01', dateTo = '2027-01-31') => post(`${P}/batches`, { docType, dateFrom, dateTo }, acc.token);
  const flow = async (batchId: string) => {
    let b = await get(`${P}/batches/${batchId}`);
    b = (await post(`${P}/batches/${batchId}/submit`, { rev: b.rev }, acc.token)).body;
    expect((await post(`/api/v1/approvals/requests/${b.approvalRequestId}/approve`, {}, fm.token)).status).toBe(200);
    b = await get(`${P}/batches/${batchId}`);
    return (await post(`${P}/batches/${batchId}/post`, { rev: b.rev }, fm.token)).body;
  };
  const recon = (asOf = '2027-01-31') => get(`${P}/reconciliation?asOf=${asOf}`, acc.token);
  const pick = (rows: { partyId: string }[], id: string) => rows.find((r) => r.partyId === id) as Record<string, string | boolean>;

  beforeAll(async () => {
    t = await createTestApp();
    admin = await adminToken(t);
    const up = (collection: string, id: string, set: Record<string, unknown>) => ({ collection, id, op: 'upsert', baseRev: 0, set: { id, ...set } });
    expect((await sync(t, admin, { changes: [
      up('projects', 'p1', { name: 'مشروع الشروق', code: 'PRJ-001' }),
      up('ledger.suppliers', 's1', { name: 'مورد الحديد', openingBalance: 250, extraFields: [], attachments: [] }),
      up('ledger.invoices', 'i1', { supplierId: 's1', invoiceNo: 'INV-1', date: '2027-01-05', project: 'مشروع الشروق', baseValue: 1000, vat: 140, stampDuty: 0, withheld: 10, totalInvoice: 1140, netInvoice: 1130, isReturn: false, attachments: [] }),
      up('ledger.payments', 'pay1', { supplierId: 's1', date: '2027-01-08', direction: 'pay', method: 'نقدي', amount: 500, invoiceId: 'i1', paymentNo: 1 }),
      up('workers', 'w1', { name: 'عامل أول', code: 'WRK-001', dailyWage: 200, department: 'company' }),
      up('workerAttendance', 'a1', { workerId: 'w1', personId: 'w1', date: '2027-01-10', status: 'present', project: 'مشروع الشروق' }),
      up('workerAttendance', 'a2', { workerId: 'w1', personId: 'w1', date: '2027-01-11', status: 'present', project: '' }),
      up('workerAttendance', 'a3', { workerId: 'w1', personId: 'w1', date: '2027-02-02', status: 'present', project: 'مشروع الشروق' }),
      up('workerPayments', 'wp1', { personType: 'worker', personId: 'w1', workerId: 'w1', type: 'pay', date: '2027-01-20', amount: 300, payKind: 'daily', payCategory: 'دفع يوميات' }),
    ] })).status).toBe(200);
    acc = await newUser(t, admin, 'rec_acc', 'glAccountant');
    fm = await newUser(t, admin, 'rec_fm', 'financeManager');
    await post(`${G}/accounts/load-template`);
    await post(`${G}/cost-centers/sync-projects`);
    await post(`${G}/fiscal-years`, { year: 2027 });
    for (const [c, n] of [['gl-posting-batch', 'دفعة ترحيل'], ['gl-journal', 'قيد يومية']]) {
      await post('/api/v1/approvals/config/document-types', { code: c, name: n, module: 'gl.journals' });
      await post('/api/v1/approvals/config/workflows', { documentType: c, levels: [{ mode: 'ANY', approvers: [{ type: 'USER', ref: fm.id }] }] });
    }
    for (const r of (await get(`${P}/templates`)).rows) expect((await post(`${P}/templates/${r.docType}/approve`, {}, fm.token)).status).toBe(201);
  });
  afterAll(async () => t?.close());

  it('templates carry versions (party on control lines = v2) and the two accrual templates', async () => {
    const rows = (await get(`${P}/templates`, acc.token)).rows;
    expect(rows.map((r: { docType: string; version: number; approved: boolean }) => [r.docType, r.version, r.approved])).toEqual([
      ['supplier-invoice', 2, true], ['supplier-return', 3, true], ['supplier-payment', 4, true], ['supplier-payment-reversal', 1, true], ['worker-payment', 3, true], ['worker-payment-reversal', 1, true], ['worker-refund', 1, true], ['worker-refund-reversal', 1, true], ['cost', 3, true], ['cost-reversal', 1, true], ['expense-general', 1, true], ['expense-advance', 1, true], ['client-collection', 3, true], ['client-collection-reversal', 3, true], ['labor-accrual', 4, true], ['equipment-accrual', 1, true], ['client-certificate', 2, true], ['client-certificate-reversal', 2, true], ['subcontractor-certificate', 2, true], ['subcontractor-certificate-reversal', 2, true], ['subcontractor-payment', 5, true], ['subcontractor-payment-reversal', 5, true], ['cheque-settlement', 3, true], ['supply-extract', 1, true], ['revenue-invoice', 1, true], ['stock-receipt', 1, true], ['stock-issue', 6, true], ['stock-adjustment', 1, true], ['expense-item', 1, true], ['expense-prepaid', 1, true], ['expense-payment', 2, true],
      ['asset-acquisition', 1, true], ['asset-depreciation', 1, true], ['asset-disposal', 1, true], ['asset-payment', 2, true], ['guarantee-event', 1, true]]);
  });

  it('before posting: every difference is explained (opening + unposted + current month)', async () => {
    const r = await recon();
    const s1 = pick(r.suppliers.rows, 's1');
    // F-05: 250 + 1130 − 500 = 880 — كله مفسّر: افتتاحي 250 + مش مترحّل 630
    expect([s1.subledger, s1.ledger, s1.opening, s1.unposted, s1.unexplained, s1.ok]).toEqual(['880.00', '0.00', '250.00', '630.00', '0.00', true]);
    const w1 = pick(r.people.rows, 'w1');
    // المستحقات: يومين × 200 − 300 = 100
    expect([w1.subledger, w1.ledger, w1.unposted, w1.unexplained]).toEqual(['100.00', '0.00', '100.00', '0.00']);
    expect([r.reconciled, r.shadow]).toEqual([true, false]);
  });

  it('labor accrual: full months only, one per person-month, cost by project share, party on the payable', async () => {
    expect((await gen('labor-accrual', '2027-01-05', '2027-01-31')).body.code).toBe('FULL_MONTHS');
    const g = await gen('labor-accrual');
    expect([g.status, g.body.journalCount, g.body.total]).toEqual([201, 1, '400.00']);
    const j = await get(`${G}/journals/${g.body.journals[0].id}`);
    expect(j.lines.map((l: { accountCode: string; costCenterCode: string | null; debit: string; credit: string }) => [l.accountCode, l.costCenterCode, l.debit, l.credit]))
      .toEqual([['5121', 'PRJ-001', '200.00', '0.00'], ['5121', 'ADM', '200.00', '0.00'], ['2221', null, '0.00', '400.00']]);
    const [line] = await t.ds.query(`SELECT party_type, party_id FROM gl_journal_lines WHERE journal_id = $1 AND credit > 0`, [j.id]);
    expect(line).toEqual({ party_type: 'worker', party_id: 'w1' });
    expect((await gen('labor-accrual')).body.code).toBe('NOTHING_TO_POST');
    expect((await flow(g.body.id)).status).toBe('posted');
  });

  it('after posting everything: ledger = subledger − opening; the opening stays explained until 10.6', async () => {
    for (const d of ['supplier-invoice', 'supplier-payment', 'worker-payment']) expect((await flow((await gen(d)).body.id)).status).toBe('posted');
    const r = await recon();
    const s1 = pick(r.suppliers.rows, 's1'), w1 = pick(r.people.rows, 'w1');
    expect([s1.ledger, s1.unposted, s1.unexplained]).toEqual(['630.00', '0.00', '0.00']);
    expect([w1.ledger, w1.unposted, w1.unexplained]).toEqual(['100.00', '0.00', '0.00']);
    expect([r.suppliers.summary.ledgerWithoutParty, r.people.summary.ledgerWithoutParty, r.reconciled]).toEqual(['0.00', '0.00', true]);
    // فبراير لسه ماخلصش (لحد 15 فبراير): يوم فبراير مفسّر كـ «مش مترحّل»
    const feb = pick((await recon('2027-02-15')).people.rows, 'w1');
    expect([feb.subledger, feb.ledger, feb.unposted, feb.unexplained]).toEqual(['300.00', '100.00', '200.00', '0.00']);
  });

  it('a document changed after posting shows as unexplained (the shadow ledger is out of sync)', async () => {
    const [cur] = await t.ds.query(`SELECT rev FROM legacy_records WHERE collection = 'ledger.invoices' AND id = 'i1'`);
    const change = { netInvoice: 1230, totalInvoice: 1240, vat: 240 };
    // المرحَّل مابقاش يتعدّل من المزامنة (الدفعة 3.7)؛ التعديل المباشر في القاعدة لازم المطابقة تكشفه
    const denied = await sync(t, admin, { changes: [{ collection: 'ledger.invoices', id: 'i1', op: 'upsert', baseRev: cur.rev, set: change }] });
    expect([denied.status, denied.body.code]).toEqual([409, 'POSTED']);
    await t.ds.query(`UPDATE records SET data = data || $1::jsonb WHERE collection = 'ledger.invoices' AND id = 'i1'`, [JSON.stringify(change)]);
    await t.ds.query(`INSERT INTO changes (collection, record_id, op, rev, fields, diff) VALUES ('ledger.invoices', 'i1', 'update', $1, '{netInvoice}', '{}')`, [cur.rev]); // الكاش بيتجدد مع سطر التغيير
    const r = await recon();
    const s1 = pick(r.suppliers.rows, 's1');
    expect([s1.subledger, s1.ledger, s1.unexplained, s1.ok, r.reconciled]).toEqual(['980.00', '630.00', '100.00', false, false]);
    expect((await get(`${P}/reconciliation?asOf=2027-01-31&onlyUnexplained=1`, acc.token)).suppliers.rows.map((x: { partyId: string }) => x.partyId)).toEqual(['s1']);
    const wh = (await newUser(t, admin, 'rec_wh', 'warehouse')).token;
    expect((await t.http().get(`${P}/reconciliation`).set(bearer(wh))).status).toBe(403);
  });
});
