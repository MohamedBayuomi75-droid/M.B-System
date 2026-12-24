import { adminToken, bearer, bootstrap, createTestApp, newUser, sync, TestApp } from './app';

/**
 * الدفعة 3.7 — المستند اللي له قيد مرحَّل ثابت: دفعة المورد والتكلفة وصرف المستحقات مايتعدّلوش ومايتمسحوش من أي مسار
 * (شاشاتهم أو المزامنة القديمة). التصحيح بالإلغاء بسبب، والقالب العكسي بيعكس نفس سطور القيد الأصلي.
 */
describe('posted documents are immutable; correction is cancel + reversal', () => {
  let t: TestApp;
  let admin: string;
  let acc: { id: string; token: string };
  let fm: { id: string; token: string };
  let k = 0;
  const G = '/api/v1/gl', P = `${G}/posting`;
  const code: Record<string, string> = {};
  const ids: Record<string, string> = {};
  let cash = '';
  const post = (path: string, body: Record<string, unknown> = {}, tok = admin) => t.http().post(path).set(bearer(tok)).set('Idempotency-Key', `pim-key-${++k}`).send(body);
  const get = async (path: string, tok = admin) => (await t.http().get(path).set(bearer(tok))).body;
  const rec = async (collection: string, id: string) => (await t.ds.query(`SELECT data, rev, deleted_at FROM legacy_records WHERE collection = $1 AND id = $2`, [collection, id]))[0];
  const gen = (docType: string, from = '2027-01-01', to = '2027-01-31') => post(`${P}/batches`, { docType, dateFrom: from, dateTo: to }, acc.token);
  const flow = async (batchId: string) => {
    let b = await get(`${P}/batches/${batchId}`);
    b = (await post(`${P}/batches/${batchId}/submit`, { rev: b.rev }, acc.token)).body;
    expect((await post(`/api/v1/approvals/requests/${b.approvalRequestId}/approve`, {}, fm.token)).status).toBe(200);
    b = await get(`${P}/batches/${batchId}`);
    return (await post(`${P}/batches/${batchId}/post`, { rev: b.rev }, fm.token)).body;
  };
  const linesOf = (type: string, id: string) => t.ds.query(`SELECT a.code, l.debit::numeric(20,2)::text AS debit, l.credit::numeric(20,2)::text AS credit, l.party_type, l.party_id, l.cost_center_id AS cc
    FROM gl_journal_lines l JOIN gl_journals j ON j.id = l.journal_id JOIN gl_accounts a ON a.id = l.account_id WHERE j.source_type = $1 AND j.source_id = $2 AND j.status <> 'cancelled' ORDER BY l.line_no`, [type, id]);
  const DOCS = () => [['ledger.payments', ids.pay, 'supplier-payment'], ['costs', ids.cost, 'cost'], ['workerPayments', ids.due, 'worker-payment']] as const;

  beforeAll(async () => {
    t = await createTestApp();
    admin = await adminToken(t);
    const up = (collection: string, id: string, set: Record<string, unknown>) => ({ collection, id, op: 'upsert', baseRev: 0, set: { id, ...set } });
    expect((await sync(t, admin, { changes: [
      up('projects', 'p1', { name: 'مشروع الثبات', code: 'PRJ-001' }),
      up('ledger.suppliers', 's1', { name: 'مورد الثبات', openingBalance: 0, extraFields: [], attachments: [] }),
      up('workers', 'w1', { name: 'عامل', code: 'WRK-001', dailyWage: 200, department: 'company' }),
      up('costs', 'c1', { date: '2027-01-12', projectId: 'p1', project: 'مشروع الثبات', section: 'نقل', amount: 250, lines: [{ item: 'وقود', amount: 200 }, { item: 'نقل', amount: 50 }] }),
    ] })).status).toBe(200);
    acc = await newUser(t, admin, 'pim_acc', 'glAccountant');
    fm = await newUser(t, admin, 'pim_fm', 'financeManager');
    await post(`${G}/accounts/load-template`);
    for (const r of (await get(`${G}/accounts`)).rows) code[r.code] = r.id;
    await post(`${G}/cost-centers/sync-projects`);
    await post(`${G}/fiscal-years`, { year: 2027 });
    cash = (await post(`${G}/treasuries`, { code: 'CASH-1', name: 'الخزنة', kind: 'cash', accountId: code['1211'] })).body.id;
    await t.ds.query(`INSERT INTO gl_journals (id, date, status, source, total, created_by) VALUES ('fund', '2027-01-01', 'draft', 'manual', 5000, gen_random_uuid())`);
    await t.ds.query(`INSERT INTO gl_journal_lines (journal_id, line_no, account_id, debit, credit) VALUES ('fund', 1, $1, 5000, 0), ('fund', 2, $2, 0, 5000)`, [code['1211'], code['3111']]);
    await t.ds.query(`UPDATE gl_journals SET status = 'posted', number = 'FUND', posted_by = gen_random_uuid(), posted_at = now() WHERE id = 'fund'`);
    for (const [c, n] of [['gl-posting-batch', 'دفعة ترحيل'], ['gl-journal', 'قيد يومية']]) {
      expect((await post('/api/v1/approvals/config/document-types', { code: c, name: n, module: 'gl.journals' })).status).toBe(201);
      expect((await post('/api/v1/approvals/config/workflows', { documentType: c, levels: [{ mode: 'ANY', approvers: [{ type: 'USER', ref: fm.id }] }] })).status).toBe(201);
    }
    for (const d of ['supplier-payment', 'worker-payment', 'cost']) expect((await post(`${P}/templates/${d}/approve`, { note: 'مراجعة' }, fm.token)).status).toBe(201);
    const pay = await post('/api/v1/supplier-payments', { supplierId: 's1', date: '2027-01-08', direction: 'pay', method: 'نقدي', amount: '300.5', general: true, treasuryId: cash });
    expect(pay.status).toBe(201); ids.pay = pay.body.id;
    const due = await post('/api/v1/dues/pay', { mode: 'pay', personType: 'worker', personId: 'w1', date: '2027-01-10', payKind: 'daily', lines: [{ item: 'دفع يوميات', amount: '100' }], advance: true, treasuryId: cash });
    expect(due.status).toBe(201); ids.due = due.body.ids[0];
    ids.cost = 'c1';
  });
  afterAll(async () => t?.close());

  it('a journal still waiting in a batch blocks edits until the batch is cancelled', async () => {
    const g = (await gen('supplier-payment')).body;
    const { rev } = await rec('ledger.payments', ids.pay);
    const edit = (r: number) => t.http().patch(`/api/v1/supplier-payments/${ids.pay}`).set(bearer(admin)).send({ rev: r, supplierId: 's1', date: '2027-01-08', direction: 'pay', method: 'نقدي', amount: '300.5', notes: 'بيان' });
    const blocked = await edit(rev);
    expect([blocked.status, blocked.body.code]).toEqual([409, 'HAS_JOURNAL']);
    expect((await post(`${P}/batches/${g.id}/cancel`, { rev: g.rev, reason: 'تعديل المستند' }, acc.token)).body.status).toBe('cancelled');
    expect((await edit(rev)).status).toBe(200);
  });

  it('posted: edit and delete are refused from the screens and from the old sync path', async () => {
    for (const d of ['supplier-payment', 'cost', 'worker-payment']) {
      const g = await gen(d);
      expect([d, g.body.journalCount]).toEqual([d, 1]);
      expect((await flow(g.body.id)).status).toBe('posted');
    }
    const posted = (r: { status: number; body: { code?: string } }) => [r.status, r.body.code];
    const rev = async (c: string, id: string) => (await rec(c, id)).rev as number;
    const before = await Promise.all(DOCS().map(async ([c, id]) => (await rec(c, id)).data));
    expect(posted(await t.http().patch(`/api/v1/supplier-payments/${ids.pay}`).set(bearer(admin)).send({ rev: await rev('ledger.payments', ids.pay), supplierId: 's1', date: '2027-01-08', direction: 'pay', method: 'نقدي', amount: '1' }))).toEqual([409, 'POSTED']);
    expect(posted(await t.http().patch(`/api/v1/costs/${ids.cost}`).set(bearer(admin)).send({ rev: await rev('costs', ids.cost), personKind: 'worker', personId: 'w1', date: '2027-01-12', project: 'مشروع الثبات', lines: [{ item: 'وقود', amount: '9' }] }))).toEqual([409, 'POSTED']);
    expect(posted(await t.http().delete(`/api/v1/costs/${ids.cost}?rev=${await rev('costs', ids.cost)}`).set(bearer(admin)))).toEqual([409, 'POSTED']);
    expect(posted(await t.http().delete(`/api/v1/dues/pay/${ids.due}?rev=${await rev('workerPayments', ids.due)}`).set(bearer(admin)))).toEqual([409, 'POSTED']);
    for (const [collection, id] of DOCS()) {
      const baseRev = await rev(collection, id);
      expect([collection, ...posted(await sync(t, admin, { changes: [{ collection, id, op: 'upsert', baseRev, set: { amount: 1 } }] }))]).toEqual([collection, 409, 'POSTED']);
      expect([collection, ...posted(await sync(t, admin, { changes: [{ collection, id, op: 'upsert', baseRev, set: { notes: 'بيان تاني' } }] }))]).toEqual([collection, 409, 'POSTED']);
      expect([collection, ...posted(await sync(t, admin, { changes: [{ collection, id, op: 'delete', baseRev }] }))]).toEqual([collection, 409, 'POSTED']);
    }
    expect(await Promise.all(DOCS().map(async ([c, id]) => (await rec(c, id)).data))).toEqual(before);
  });

  it('posted: attachments and the cost section name can still change (no accounting effect)', async () => {
    const r = await rec('ledger.payments', ids.pay);
    expect((await sync(t, admin, { changes: [{ collection: 'ledger.payments', id: ids.pay, op: 'upsert', baseRev: r.rev, set: { attachments: [{ name: 'إيصال' }] } }] })).status).toBe(200);
    expect((await post('/api/v1/costs/sections', { tab: 'workers', op: 'rename', name: 'نقل', to: 'نقل ومواصلات' })).status).toBe(201);
    expect((await rec('costs', ids.cost)).data.section).toBe('نقل ومواصلات');
  });

  it('cancel: permission first, reason required, then the document leaves the lists', async () => {
    const viewer = await newUser(t, admin, 'pim_view', 'custom', { pages: ['ledger.payments', 'costs', 'workerDues'].map((page) => ({ page, view: true, add: false, edit: false, delete: false })) });
    const urls = { pay: `/api/v1/supplier-payments/${ids.pay}/cancel`, cost: `/api/v1/costs/${ids.cost}/cancel`, due: `/api/v1/dues/pay/${ids.due}/cancel` };
    for (const url of Object.values(urls)) expect([url, (await post(url, {}, viewer.token)).status]).toEqual([url, 403]);
    for (const [[collection, id], url] of DOCS().map((d, i) => [d, Object.values(urls)[i]] as const)) {
      const { rev } = await rec(collection, id);
      expect([collection, (await post(url, { rev })).body.code]).toEqual([collection, 'REASON_REQUIRED']);
      expect([collection, (await post(url, { rev: rev + 5, reason: 'غلط' })).status]).toEqual([collection, 409]);
      expect([collection, (await post(url, { rev, reason: 'مبلغ غلط' })).status]).toEqual([collection, 200]);
      expect((await rec(collection, id)).deleted_at).not.toBeNull();
    }
    const boot = (await bootstrap(t, admin)).data;
    expect([boot.ledger.payments.length, boot.costs.length, boot.workerPayments.length]).toEqual([0, 0, 0]);
    const ev = await t.ds.query(`SELECT payload->>'reason' AS reason FROM integration_events WHERE event_type = 'supplier-payment.cancelled'`);
    expect(ev).toEqual([{ reason: 'مبلغ غلط' }]);
    // المطابقة: القيد الأصلي لسه في الدفتر وعكسه لسه ماترحّلش ← فرق مفسَّر، مش غامض
    const recon = (await t.http().get(`${P}/reconciliation?asOf=2027-12-31`).set(bearer(admin))).body;
    expect(recon.suppliers.rows.find((r: { partyId: string }) => r.partyId === 's1')).toMatchObject({ unexplained: '0.00', ok: true });
  });

  it('the cancelled document cannot come back, and its reversal mirrors the original journal exactly once', async () => {
    for (const [collection, id, type] of DOCS()) {
      const back = await sync(t, admin, { changes: [{ collection, id, op: 'upsert', baseRev: 0, set: { id, amount: 5 } }] });
      expect([collection, back.status, back.body.code]).toEqual([collection, 409, 'POSTED']);
      expect((await post(`${P}/templates/${type}-reversal/approve`, { note: 'مراجعة' }, fm.token)).status).toBe(201);
      const g = await gen(`${type}-reversal`, '2020-01-01', '2099-12-31');
      expect([type, g.status, g.body.journalCount]).toEqual([type, 201, 1]);
      const orig = await linesOf(type, id), rev = await linesOf(`${type}-reversal`, id);
      expect(rev).toEqual(orig.map((l: { debit: string; credit: string }) => ({ ...l, debit: l.credit, credit: l.debit })));
      expect((await gen(`${type}-reversal`, '2020-01-01', '2099-12-31')).body.code).toBe('NOTHING_TO_POST');
    }
  });

  it('a document that never reached the ledger is cancelled without any journal', async () => {
    const p = await post('/api/v1/supplier-payments', { supplierId: 's1', date: '2027-01-20', direction: 'pay', method: 'نقدي', amount: '40', general: true, treasuryId: cash });
    expect((await post(`/api/v1/supplier-payments/${p.body.id}/cancel`, { rev: p.body.rev, reason: 'مكرر' })).status).toBe(200);
    expect((await gen('supplier-payment-reversal', '2020-01-01', '2099-12-31')).body.code).toBe('NOTHING_TO_POST');
  });
});
