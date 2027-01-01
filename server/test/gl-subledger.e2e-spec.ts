import { adminToken, bearer, createTestApp, newUser, sync, TestApp } from './app';

/**
 * الدفعة 4: العملاء ومقاولي الباطن (والمخزون) في الافتتاحي والذمم والمطابقة:
 * النموذج فيه أرصدتهم من مستنداتهم، والافتتاحي المرحَّل بيظهر في الذمم وفي حساب المقاول (ويتدفع منه)، والمطابقة بتكشف أي فرق بعد الترحيل.
 */
describe('customers, subcontractors and stock: opening balances, open items and reconciliation', () => {
  let t: TestApp;
  let admin: string, approver: string;
  let acc: { id: string; token: string }, fm: { id: string; token: string };
  let k = 0, sub = '', main = '', setId = '', invoice = { id: '', rev: 0 };
  const G = '/api/v1/gl', P = `${G}/posting`, O = `${G}/opening`, R = '/api/v1/revenue-invoices', S = '/api/v1/subcontractors';
  const post = (path: string, body: Record<string, unknown> = {}, tok = admin) => t.http().post(path).set(bearer(tok)).set('Idempotency-Key', `sbl-key-${++k}`).send(body);
  const get = async (path: string, tok = admin) => (await t.http().get(path).set(bearer(tok))).body;
  type Row = Record<string, string> & { ok: boolean };
  const recon = (asOf = '2027-01-31') => get(`${P}/reconciliation?asOf=${asOf}`, acc.token);
  const pick = (rows: Row[], id: string) => { const r = rows.find((x) => x.partyId === id)!; return [r.subledger, r.ledger, r.opening, r.unposted, r.unexplained]; };
  const open = async (side: string, party: string) => (await get(`${G}/open-items?side=${side}`)).rows.filter((r: Row) => r.partyId === party).map((r: Row) => [r.kind, r.amount]);
  const revenue = async (customerId: string, date: string, amount: string) => {
    const c = (await post(R, { kind: 'supervision', customerId, projectId: 'p1', date, description: 'إشراف', amount, settlement: 'credit' })).body;
    return (await post(`${R}/${c.id}/approve`, { rev: c.rev }, approver)).body;
  };

  beforeAll(async () => {
    t = await createTestApp();
    admin = await adminToken(t);
    approver = (await newUser(t, admin, 'sbl_admin2', 'admin')).token;
    const up = (collection: string, id: string, set: Record<string, unknown>) => ({ collection, id, op: 'upsert', baseRev: 0, set: { id, ...set } });
    expect((await sync(t, admin, { changes: [
      up('projects', 'p1', { name: 'برج النيل', code: 'PRJ-001' }), up('clients.customers', 'cu1', { name: 'عميل قديم', openingBalance: 1000 }), up('clients.customers', 'cu2', { name: 'عميل جديد' }),
      up('warehouses.items', 'it1', { name: 'أسمنت' }), up('warehouses.locations', 'L1', { name: 'مخزن' }),
    ] })).status).toBe(200);
    acc = await newUser(t, admin, 'sbl_acc', 'glAccountant');
    fm = await newUser(t, admin, 'sbl_fm', 'financeManager');
    await post(`${G}/accounts/load-template`);
    await post(`${G}/cost-centers/sync-projects`);
    const now = new Date().getFullYear();
    for (const y of new Set([2027, now])) expect((await post(`${G}/fiscal-years`, { year: y })).status).toBe(201);
    const [cash] = await t.ds.query(`SELECT id FROM gl_accounts WHERE code = '1213'`);
    main = (await post(`${G}/treasuries`, { code: 'bank', name: 'بنك', kind: 'bank', accountId: cash.id })).body.id;
    for (const [c, n] of [['gl-opening', 'الأرصدة الافتتاحية'], ['gl-journal', 'قيد يومية']]) {
      await post('/api/v1/approvals/config/document-types', { code: c, name: n, module: 'gl.journals' });
      await post('/api/v1/approvals/config/workflows', { documentType: c, levels: [{ mode: 'ANY', approvers: [{ type: 'USER', ref: fm.id }] }] });
    }
    sub = (await post(`${S}/parties`, { name: 'مقاول النجارة' })).body.id;
    expect((await revenue('cu1', '2026-12-10', '700')).status).toBe('معتمد');
    expect((await post('/api/v1/client-collections', { customerId: 'cu1', collectionDate: '2026-12-20', amount: '200', method: 'تحويل بنكي', treasuryId: main })).status).toBe(201);
    expect((await post('/api/v1/inventory/receipts', { itemId: 'it1', locationId: 'L1', qty: '10', unitCost: '7.5', date: '2026-12-05' })).status).toBe(201);
  });
  afterAll(async () => t?.close());

  it('before the opening: the customer card balance is a receivable, and every difference is explained', async () => {
    // بطاقة العميل 1000 (التحصيل على الحساب بيقفل الأقدم) + فاتورة 700
    expect(await open('receivable', 'cu1')).toEqual([['opening', '800.000000'], ['revenue', '700.000000']]);
    const r = await recon('2026-12-31');
    expect(pick(r.customers.rows, 'cu1')).toEqual(['1500.00', '0.00', '1000.00', '500.00', '0.00']);
    expect([r.customers.rows.length, r.subcontractors.rows.length, r.unexplainedCount, r.reconciled]).toEqual([1, 0, 0, true]);
    // استلام من غير فاتورة مورد: قيده يدوي، فقيمته ظاهرة لوحدها ومش فرق مجهول
    expect(r.stock).toEqual({ valuation: '75.00', ledger: '0.00', unposted: '0.00', manual: '75.00', unexplained: '0.00', ok: true });
  });

  it('opening template and lines take customers and subcontractors on their own accounts', async () => {
    const c = (await post(O, {}, acc.token)).body;
    setId = c.id;
    const tp = await get(`${O}/${setId}/template`, acc.token);
    expect(tp.rows.filter((r: Row) => r.partyType).map((r: Row) => [r.accountCode, r.partyType, r.partyRef, r.debit, r.credit])).toEqual([['1221', 'customer', 'cu1', '1500.00', '']]);
    const L = (accountCode: string, debit: string, credit: string, partyType?: string, partyRef?: string) => ({ accountCode, debit, credit, partyType, partyRef });
    const set = (rev: number, lines: unknown[]) => t.http().put(`${O}/${setId}/lines`).set(bearer(acc.token)).send({ rev, lines });
    expect((await set(c.rev, [L('2212', '0', '5')])).body.message).toBe('الصف 2: الحساب 2212 حساب مراقبة — اكتب الطرف');
    expect((await set(c.rev, [L('2212', '0', '5', 'customer', 'cu1')])).body.message).toBe('الصف 2: الحساب 2212 مش حساب مراقبة لـ عميل');
    expect((await set(c.rev, [L('1221', '5', '0', 'customer', 'مش موجود')])).body.message).toBe('الصف 2: عميل «مش موجود» مش موجود');
    let cur = (await set(c.rev, [L('1221', '1500', '0', 'customer', 'عميل قديم'), L('1221', '300', '0', 'customer', 'cu2'), L('2212', '0', '400', 'subcontractor', 'مقاول النجارة'), L('2213', '0', '50', 'subcontractor', sub), L('1231', '75', '0'), L('3151', '0', '1425')])).body;
    // العميل بيتعرض موجب (لينا)، والمقاول بمجموع المستحق والمحتجز
    expect(cur.check.rows.map((r: Row) => [r.partyLabel, r.system, r.opening, r.difference, r.ok])).toEqual([
      ['عميل', '1500.00', '1500.00', '0.00', true], ['عميل', '0.00', '300.00', '300.00', false], ['مقاول باطن', '0.00', '450.00', '450.00', false]]);
    cur = (await post(`${O}/${setId}/submit`, { rev: cur.rev, acceptDifferences: true, reason: 'أرصدة من قبل البرنامج' }, acc.token)).body;
    expect((await post(`/api/v1/approvals/requests/${cur.approvalRequestId}/approve`, {}, fm.token)).status).toBe(200);
    cur = await get(`${O}/${setId}`, acc.token);
    expect((await post(`${O}/${setId}/post`, { rev: cur.rev }, fm.token)).body.status).toBe('posted');
  });

  it('after posting: the opening without documents shows in open items and in the subcontractor account, and can be paid', async () => {
    expect(await open('receivable', 'cu1')).toEqual([['opening', '800.000000'], ['revenue', '700.000000']]); // نفس الرصيد، مش مرتين
    expect(await open('receivable', 'cu2')).toEqual([['opening', '300.000000']]);
    expect(await open('payable', sub)).toEqual([['opening', '400.000000']]);
    expect((await get(`${G}/open-items?side=payable`)).held).toMatchObject([{ group: 'subs', kind: 'opening', partyId: sub, partyName: 'مقاول النجارة', projectId: null, amount: '50.000000' }]);
    const p = (await get(`${S}/parties`)).find((x: Row) => x.id === sub);
    expect([p.due, p.retentionDue]).toEqual(['400.000000', '50.000000']);
    const pay = (amount: string, kind = 'pay') => post(`${S}/payments`, { subcontractorId: sub, kind, date: '2027-01-15', amount, method: 'شيك', treasuryId: main, transferRef: `CH-${amount}`, chequeBank: 'بنك مصر', chequeDue: '2027-02-01' });
    expect((await pay('400.000001')).body.code).toBe('OVER_BALANCE');
    expect((await pay('50.000001', 'retention')).body.code).toBe('OVER_BALANCE');
    const ok = await pay('150');
    expect([ok.status, ok.body.message]).toEqual([201, undefined]);
    const st = await get(`${S}/parties/${sub}/statement`);
    expect(st.rows.map((r: Row) => [r.type, r.amount, r.due, r.retentionDue])).toEqual([['رصيد افتتاحي', '400.000000', '400.000000', '50.000000'], ['سداد', '150.000000', '250.000000', '50.000000']]);
    expect([st.due, st.retentionDue]).toEqual(['250.000000', '50.000000']);
    expect(await open('payable', sub)).toEqual([['opening', '250.000000']]);
  });

  it('reconciliation: ledger = subledger for customers and subcontractors; new documents post by themselves', async () => {
    const r = await recon();
    expect(pick(r.customers.rows, 'cu1')).toEqual(['1500.00', '1500.00', '0.00', '0.00', '0.00']);
    expect(pick(r.customers.rows, 'cu2')).toEqual(['300.00', '300.00', '0.00', '0.00', '0.00']);
    expect(pick(r.subcontractors.rows, sub)).toEqual(['300.00', '450.00', '0.00', '-150.00', '0.00']); // الدفعة لسه مش مترحّلة (قالبها مش معتمد)
    expect([r.stock.valuation, r.stock.ledger, r.stock.manual, r.stock.unexplained]).toEqual(['75.00', '75.00', '0.00', '0.00']);
    expect(r.reconciled).toBe(true);
    expect((await post(`${P}/templates/revenue-invoice/approve`, { note: 'مراجعة' }, fm.token)).status).toBe(201);
    invoice = await revenue('cu2', '2027-01-20', '250');
    expect(pick((await recon()).customers.rows, 'cu2')).toEqual(['550.00', '550.00', '0.00', '0.00', '0.00']);
    expect(await open('receivable', 'cu2')).toEqual([['opening', '300.000000'], ['revenue', '250.000000']]);
  });

  it('a document changed behind the ledger is an unexplained difference that names the party', async () => {
    await t.ds.query(`UPDATE revenue_invoices SET amount = 260 WHERE id = $1`, [invoice.id]);
    const r = await recon();
    expect(pick(r.customers.rows, 'cu2')).toEqual(['560.00', '550.00', '0.00', '0.00', '10.00']);
    expect([r.customers.summary.unexplainedCount, r.unexplainedCount, r.reconciled]).toEqual([1, 1, false]);
    const only = await get(`${P}/reconciliation?asOf=2027-01-31&onlyUnexplained=1`, acc.token);
    expect([only.customers.rows.map((x: Row) => x.partyId), only.subcontractors.rows]).toEqual([['cu2'], []]);
    await t.ds.query(`UPDATE revenue_invoices SET amount = 250 WHERE id = $1`, [invoice.id]);
    expect((await recon()).reconciled).toBe(true);
  });

  it('cancelling a posted document returns the party balance in both places', async () => {
    const cur = (await get(R)).rows.find((x: { id: string }) => x.id === invoice.id);
    const c = await post(`${R}/${invoice.id}/cancel`, { rev: cur.rev, reason: 'اتكررت' }, approver);
    expect([c.status, c.body.status]).toEqual([c.status, 'ملغي']);
    const today = new Date().toISOString().slice(0, 10), asOf = today > '2027-01-31' ? today : '2027-01-31';
    expect(pick((await recon(asOf)).customers.rows, 'cu2')).toEqual(['300.00', '300.00', '0.00', '0.00', '0.00']);
    expect(await open('receivable', 'cu2')).toEqual([['opening', '300.000000']]);
  });
});
