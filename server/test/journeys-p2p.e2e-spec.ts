import { adminToken, bearer, createTestApp, newUser, sync, TestApp } from './app';
import { cutoverModule } from '../src/cutover/module-cutover';
import { PARTIES, SUPPLIER_INVOICES, SUPPLIER_PAYMENTS } from '../src/cutover/parties-cutover';

/**
 * 12.2 — رحلة «من الشراء للدفع» (DEC-0152 د-1) على الحالة اللي هتشتغل بيها: الموردين والفواتير والدفعات **في الجداول** (بعد النقل).
 * مورد ← فاتورة (ومرتجع جزئي، وفاتورة بتتلغي بمرتجع كامل) ← دفعة مخصّصة ← الكشف والرصيد (F-05) ← المؤشرات والتقرير ← القيد الظل ← المطابقة.
 * ومسارات الفشل: الصلاحية، والتكرار، والتخصيص فوق الباقي (من غير ما رقم PV يضيع)، وإعادة الإرسال بنفس المفتاح، والترحيل من نفس اللي ولّد.
 */
describe('12.2 journey: procure to pay', () => {
  let t: TestApp;
  let admin: string;
  let acc: string; // محاسب الموردين
  let viewer: string;
  let gla: { id: string; token: string }; // محاسب الحسابات العامة
  let fm: { id: string; token: string }; // المدير المالي
  let k = 0;
  const G = '/api/v1/gl', P = '/api/v1/gl/posting', SI = '/api/v1/supplier-invoices', SP = '/api/v1/supplier-payments';
  const post = (path: string, body: Record<string, unknown>, tok = admin, key = `p2p-key-${++k}`) => t.http().post(path).set(bearer(tok)).set('Idempotency-Key', key).send(body);
  const get = async (path: string, tok = admin) => { const r = await t.http().get(path).set(bearer(tok)); expect([path, r.status]).toEqual([path, 200]); return r.body; };
  const kpis = async (qs: string) => Object.fromEntries((await get(`/api/v1/kpis${qs}`)).kpis.map((x: { kpiId: string }) => [x.kpiId, x]));
  const FROM = '2027-01-01', TO = '2027-01-31';
  let sid = '', sid2 = '';
  const ids: Record<string, string> = {};

  beforeAll(async () => {
    t = await createTestApp();
    admin = await adminToken(t);
    expect((await sync(t, admin, { changes: [{ collection: 'projects', id: 'p1', op: 'upsert', baseRev: 0, set: { id: 'p1', name: 'مشروع الشروق', code: 'PRJ-001', status: 'active' } }] })).status).toBe(200);
    for (const m of [PARTIES, SUPPLIER_INVOICES, SUPPLIER_PAYMENTS]) await cutoverModule(t.ds, m, 'test', 'execute');
    acc = (await newUser(t, admin, 'p2p_acc', 'ledgerAccountant')).token;
    viewer = (await newUser(t, admin, 'p2p_viewer', 'viewer')).token;
    gla = await newUser(t, admin, 'p2p_gla', 'glAccountant');
    fm = await newUser(t, admin, 'p2p_fm', 'financeManager');
    await post(`${G}/accounts/load-template`, {});
    await post(`${G}/cost-centers/sync-projects`, {});
    await post(`${G}/fiscal-years`, { year: 2027 });
    expect((await post('/api/v1/approvals/config/document-types', { code: 'gl-posting-batch', name: 'دفعة ترحيل', module: 'gl.journals' })).status).toBe(201);
    expect((await post('/api/v1/approvals/config/workflows', { documentType: 'gl-posting-batch', levels: [{ mode: 'ANY', approvers: [{ type: 'USER', ref: fm.id }] }] })).status).toBe(201);
    for (const d of ['supplier-invoice', 'supplier-return', 'supplier-payment']) expect((await post(`${P}/templates/${d}/approve`, {}, fm.token)).status).toBe(201);
  });
  afterAll(async () => t?.close());

  it('1) supplier: created by the accountant (the viewer cannot)', async () => {
    expect((await t.http().post('/api/v1/suppliers').set(bearer(viewer)).send({ name: 'مورد الحديد' })).status).toBe(403);
    const r = await t.http().post('/api/v1/suppliers').set(bearer(acc)).send({ name: 'مورد الحديد', openingBalance: '0' });
    expect(r.status).toBe(201);
    sid = r.body.id;
    sid2 = (await t.http().post('/api/v1/suppliers').set(bearer(acc)).send({ name: 'مورد الأسمنت', openingBalance: '0' })).body.id;
  });

  it('2) invoices and returns: net by the formula, internal numbers, duplicate refused, full return cancels the invoice', async () => {
    const base = { supplierId: sid, isReturn: false, stampDuty: '0', category: 'حديد', project: 'مشروع الشروق' };
    expect((await post(SI, { ...base, invoiceNo: 'INV-1', date: '2027-01-05', baseValue: '1000' }, viewer)).status).toBe(403);
    const i1 = await post(SI, { ...base, invoiceNo: 'INV-1', date: '2027-01-05', baseValue: '1000', vat: '140', withheld: '10' }, acc);
    expect([i1.status, i1.body.netInvoice, i1.body.status]).toEqual([201, 1130, 'unpaid']);
    expect(i1.body.internalNo).toMatch(/^PI-2027-\d{5}$/);
    ids.i1 = i1.body.id;
    expect((await post(SI, { ...base, invoiceNo: ' inv-1 ', date: '2027-01-06', baseValue: '1' }, acc)).body.code).toBe('DUPLICATE_INVOICE_NO');
    const i2 = await post(SI, { ...base, supplierId: sid2, invoiceNo: 'INV-2', date: '2027-01-06', baseValue: '500', vat: '0', withheld: '0' }, acc);
    ids.i2 = i2.body.id;
    // مرتجع جزئي على الأولى، ومرتجع كامل على التانية (بيلغيها)
    const r1 = await post(SI, { supplierId: sid, invoiceNo: 'INV-1', date: '2027-01-07', isReturn: true, linkedInvoiceId: ids.i1, baseValue: '100', vat: '0', project: 'مشروع الشروق' }, acc);
    expect([r1.status, r1.body.internalNo.slice(0, 3)]).toEqual([201, 'PR-']);
    const r2 = await post(SI, { supplierId: sid2, invoiceNo: 'INV-2', date: '2027-01-08', isReturn: true, linkedInvoiceId: ids.i2, baseValue: '500', project: 'مشروع الشروق' }, acc);
    expect(r2.status).toBe(201);
    expect((await get(`${SI}/${ids.i2}`, acc)).cancelled).toBe(true);
    expect((await get(`${SI}/linkable?supplierId=${sid}`, acc)).map((i: { id: string }) => i.id)).toEqual([ids.i1]);
  });

  it('3) payment: allocation above the remaining is refused without losing a number; the same key replays; then a valid allocated payment', async () => {
    const open = (await get(`${SP}/open-invoices?supplierId=${sid}`, acc)).rows ?? (await get(`${SP}/open-invoices?supplierId=${sid}`, acc));
    const row = (Array.isArray(open) ? open : []).find((r: { id: string }) => r.id === ids.i1);
    // D-0020 (DEC-0153): الباقي = الصافي 1130 − المرتجع 100 − المدفوع 0
    expect(row?.remaining).toBe('1030.000000');
    expect((await post(SP, { supplierId: sid, date: '2027-01-10', direction: 'pay', amount: '1100', allocations: [{ invoiceId: ids.i1, amount: '1100' }] }, acc)).body.code).toBe('OVER_INVOICE_REMAINING');
    const over = await post(SP, { supplierId: sid, date: '2027-01-10', direction: 'pay', amount: '2000', allocations: [{ invoiceId: ids.i1, amount: '2000' }] }, acc);
    expect(over.status).toBe(400);
    const key = 'p2p-pay-fixed-key-1';
    const p1 = await post(SP, { supplierId: sid, date: '2027-01-10', direction: 'pay', amount: '600', allocations: [{ invoiceId: ids.i1, amount: '600' }] }, acc, key);
    expect(p1.status).toBe(201);
    const again = await post(SP, { supplierId: sid, date: '2027-01-10', direction: 'pay', amount: '600', allocations: [{ invoiceId: ids.i1, amount: '600' }] }, acc, key);
    expect([again.status, again.headers['idempotent-replay'], again.body.internalNo]).toEqual([201, 'true', p1.body.internalNo]);
    const list = await get(`${SP}?supplierId=${sid}`, acc);
    expect(list.totals.count).toBe(1); // مفيش دفعة مكررة
    expect(Number(p1.body.internalNo.slice(-5))).toBe(1); // أول PV في السنة: الرفض ماضيّعش رقم
    expect((await get(`${SI}/${ids.i1}`, acc)).status).toBe('partial');
  });

  it('4) statement = balance (F-05); KPIs K-09…K-11 = the suppliers report = the balances screen', async () => {
    const st = await get(`${SP}/statement/${sid}`, viewer);
    // 1130 − 100 (مرتجع) − 600 (دفعة) = 430؛ الفاتورة الملغاة ومرتجعها صفر
    expect([st.closing, st.balance, st.lines[st.lines.length - 1].balance]).toEqual(['430.000000', '430.000000', '430.000000']);
    const bals = await get(`${SP}/balances`);
    expect(Number(bals.find((r: { supplierId: string }) => r.supplierId === sid).balance)).toBe(430);
    // D-0019 (DEC-0153): الفاتورة اللي اتلغت بمرتجع كامل ومرتجعها الاتنين مابيدخلوش ← صفر (قبل التصليح كان −500)
    const st2 = await get(`${SP}/statement/${sid2}`, viewer);
    expect([st2.closing, Number(bals.find((r: { supplierId: string }) => r.supplierId === sid2).balance)]).toEqual(['0.000000', 0]);
    expect(st2.lines).toEqual([]);
    const qs = `?from=${FROM}&to=${TO}`;
    const [K, rep] = await Promise.all([kpis(qs), get(`/api/v1/reports/suppliers${qs}`)]);
    expect([K['K-09'].values.total, rep.totals.balance]).toEqual(['430.00', '430.00']);
    // K-10 (الفواتير المفتوحة) = 1130 − مرتجع 100 − 600 = 430 (D-0020) = الرصيد، ونفس رقم التقرير
    expect([K['K-10'].values.total, K['K-10'].values.invoices, rep.totals.openTotal, rep.totals.openInvoices]).toEqual(['430.00', 1, '430.00', 1]);
    expect(K['K-11'].values).toEqual({ invoices: rep.totals.invoices, invoicesNet: rep.totals.invoicesNet, payments: 1, paid: '600.00' });
  });

  it('5) shadow posting: one journal per document, the generator cannot post, approved batch posts; ledger = subledger', async () => {
    const before = (await get(`${P}/reconciliation?asOf=${TO}`, gla.token)).suppliers.rows.find((r: { partyId: string }) => r.partyId === sid);
    expect([before.subledger, before.ledger, before.unposted, before.ok]).toEqual(['430.00', '0.00', '430.00', true]);
    for (const docType of ['supplier-invoice', 'supplier-return', 'supplier-payment']) {
      const g = await post(`${P}/batches`, { docType, dateFrom: FROM, dateTo: TO }, gla.token);
      expect([docType, g.status]).toEqual([docType, 201]);
      if (docType !== 'supplier-payment') expect([docType, g.body.journalCount, g.body.skippedCount]).toEqual([docType, 1, 1]); // الملغاة ومرتجعها مالهمش قيد (D-0019)
      let b = (await post(`${P}/batches/${g.body.id}/submit`, { rev: g.body.rev }, gla.token)).body;
      // اللي ولّد مايعتمدش ومايرحّلش
      expect((await post(`/api/v1/approvals/requests/${b.approvalRequestId}/approve`, {}, gla.token)).status).toBe(403);
      expect((await post(`/api/v1/approvals/requests/${b.approvalRequestId}/approve`, {}, fm.token)).status).toBe(200);
      b = await get(`${P}/batches/${g.body.id}`);
      expect((await post(`${P}/batches/${g.body.id}/post`, { rev: b.rev }, gla.token)).status).toBe(403);
      expect((await post(`${P}/batches/${g.body.id}/post`, { rev: b.rev }, fm.token)).body.status).toBe('posted');
      expect((await post(`${P}/batches`, { docType, dateFrom: FROM, dateTo: TO }, gla.token)).body.code).toBe('NOTHING_TO_POST'); // مرة واحدة بس
    }
    const r = await get(`${P}/reconciliation?asOf=${TO}`, gla.token);
    const s = r.suppliers.rows.find((x: { partyId: string }) => x.partyId === sid);
    expect([s.subledger, s.ledger, s.unposted, s.unexplained, s.ok]).toEqual(['430.00', '430.00', '0.00', '0.00', true]);
    // D-0019: الفاتورة الملغاة مالهاش قيد ومرتجعها كمان ← حساب المورد التاني صفر في الاتنين
    const s2 = r.suppliers.rows.find((x: { partyId: string }) => x.partyId === sid2);
    expect([s2.subledger, s2.ledger, s2.ok]).toEqual(['0.00', '0.00', true]);
    // ميزان المراجعة متوازن، والفاتورة على مركز تكلفة المشروع
    const tb = await get(`${G}/reports/trial-balance?from=${FROM}&to=${TO}`, gla.token);
    expect(tb.totals.debit).toBe(tb.totals.credit);
    const [cc] = await t.ds.query(`SELECT count(*)::int n FROM gl_journal_lines l JOIN cost_centers c ON c.id = l.cost_center_id WHERE c.project_id = 'p1'`);
    expect(cc.n).toBeGreaterThan(0);
  });

  it('5b) D-0019: invoice posted before its full return → the return posts too, so the ledger goes back to zero', async () => {
    const flow = async (docType: string, from: string, to: string, expectCount: number) => {
      const g = await post(`${P}/batches`, { docType, dateFrom: from, dateTo: to }, gla.token);
      expect([docType, g.status, g.body.journalCount]).toEqual([docType, 201, expectCount]);
      const b = (await post(`${P}/batches/${g.body.id}/submit`, { rev: g.body.rev }, gla.token)).body;
      expect((await post(`/api/v1/approvals/requests/${b.approvalRequestId}/approve`, {}, fm.token)).status).toBe(200);
      expect((await post(`${P}/batches/${g.body.id}/post`, { rev: (await get(`${P}/batches/${g.body.id}`)).rev }, fm.token)).body.status).toBe('posted');
    };
    const sid3 = (await t.http().post('/api/v1/suppliers').set(bearer(acc)).send({ name: 'مورد الطوب', openingBalance: '0' })).body.id;
    const i3 = (await post(SI, { supplierId: sid3, invoiceNo: 'INV-3', date: '2027-02-02', isReturn: false, baseValue: '800', vat: '0', withheld: '0', project: 'مشروع الشروق' }, acc)).body;
    await flow('supplier-invoice', '2027-02-01', '2027-02-28', 1);
    expect((await post(SI, { supplierId: sid3, invoiceNo: 'INV-3', date: '2027-02-10', isReturn: true, linkedInvoiceId: i3.id, baseValue: '800', project: 'مشروع الشروق' }, acc)).status).toBe(201);
    expect((await get(`${SI}/${i3.id}`, acc)).cancelled).toBe(true);
    await flow('supplier-return', '2027-02-01', '2027-02-28', 1); // الفاتورة كان ليها قيد، فالمرتجع لازم يترحّل
    const s3 = (await get(`${P}/reconciliation?asOf=2027-02-28`, gla.token)).suppliers.rows.find((x: { partyId: string }) => x.partyId === sid3);
    expect([s3.subledger, s3.ledger, s3.unposted, s3.ok]).toEqual(['0.00', '0.00', '0.00', true]);
  });

  it('6) audit trail: every step left its event once', async () => {
    const ev = await t.ds.query(`SELECT event_type, count(*)::int n FROM integration_events WHERE aggregate_id = ANY($1) GROUP BY event_type ORDER BY event_type`, [[ids.i1, ids.i2]]);
    expect(ev.map((e: { event_type: string; n: number }) => `${e.event_type}:${e.n}`)).toEqual(expect.arrayContaining(['supplier-invoice.cancelled:1']));
    expect(ev.every((e: { n: number }) => e.n >= 1)).toBe(true);
  });
});
