import { adminToken, bearer, createTestApp, dropEntry, newUser, sync, TestApp } from './app';

/** صفحة الإيرادات: 403 الأول، والمستحق والمحصّل من المستندات، والقيود من غير مستند على مصدرها من غير ازدواج */
describe('revenue summary', () => {
  let t: TestApp;
  let admin: string;
  let outsider: string;
  let k = 0;
  const G = '/api/v1/gl';
  const get = (path: string, tok = admin) => t.http().get(path).set(bearer(tok));
  const post = (path: string, body: Record<string, unknown> = {}, tok = admin) => t.http().post(path).set(bearer(tok)).set('Idempotency-Key', `rv-key-${++k}`).send(body);
  let acc: Record<string, string> = {};
  let cc = '';
  let certCode = '', certId = '';

  const journal = async (id: string, date: string, lines: [string, string, string][]) => {
    await t.ds.query(`INSERT INTO gl_journals (id, date, description, status, source, source_id, total, created_by) VALUES ($1, $2, 'إيراد', 'draft', 'manual', $3, 0, gen_random_uuid())`, [id, date, id]);
    let n = 0;
    for (const [a, d, c] of lines) await t.ds.query(`INSERT INTO gl_journal_lines (journal_id, line_no, account_id, cost_center_id, debit, credit) VALUES ($1, $2, $3, $4, $5, $6)`, [id, ++n, acc[a], /^[456]/.test(a) ? cc : null, d, c]);
    await t.ds.query(`UPDATE gl_journals SET status = 'posted', number = $2, posted_by = gen_random_uuid(), posted_at = now(), total = (SELECT sum(debit) FROM gl_journal_lines WHERE journal_id = $1) WHERE id = $1`, [id, `JV-T-${id}`]);
  };

  beforeAll(async () => {
    t = await createTestApp();
    admin = await adminToken(t);
    outsider = (await newUser(t, admin, 'rv_out', 'warehouse')).token;
    const approver = await newUser(t, admin, 'rv_appr', 'custom', { pages: [] });
    expect((await sync(t, admin, { changes: [
      { collection: 'clients.customers', id: 'cu1', op: 'upsert', baseRev: 0, set: { id: 'cu1', name: 'عميل اختبار' } },
      { collection: 'projects', id: 'p1', op: 'upsert', baseRev: 0, set: { id: 'p1', name: 'برج النيل', code: 'PRJ-001' } },
    ] })).status).toBe(200);
    expect((await post(`${G}/accounts/load-template`)).status).toBe(201);
    expect((await post(`${G}/cost-centers/sync-projects`)).status).toBe(201);
    expect((await post(`${G}/fiscal-years`, { year: 2029 })).status).toBe(201);
    acc = Object.fromEntries((await t.ds.query(`SELECT code, id FROM gl_accounts`)).map((r: { code: string; id: string }) => [r.code, r.id]));
    cc = (await t.ds.query(`SELECT id FROM cost_centers WHERE project_id = 'p1'`))[0].id;

    // مستخلص معتمد صافيه 90000 (100000 − 10% احتجاز) وتحصيل 30000 عليه، وتحصيل حر 500
    await post('/api/v1/approvals/config/document-types', { code: 'client-certificate', name: 'مستخلص', module: 'clients.invoices' }).expect(201);
    await post('/api/v1/approvals/config/workflows', { documentType: 'client-certificate', levels: [{ mode: 'ANY', approvers: [{ type: 'USER', ref: approver.id }] }] }).expect(201);
    const contract = (await post('/api/v1/client-contracts', { customerId: 'cu1', projectId: 'p1', title: 'عقد', originalValue: '1000000', retentionPct: '10' })).body.id;
    const cert = (await post('/api/v1/client-certificates', { contractId: contract, certDate: '2029-04-05', currentWorks: '100000' })).body;
    const sub = (await post(`/api/v1/client-certificates/${cert.id}/submit`)).body;
    await post(`/api/v1/approvals/requests/${sub.approvalRequestId}/approve`, {}, approver.token).expect(200);
    certCode = cert.code; certId = cert.id;
    const col = { customerId: 'cu1', collectionDate: '2029-04-20', method: 'تحويل بنكي' };
    expect((await post('/api/v1/client-collections', { ...col, amount: '30000', certificateId: cert.id })).status).toBe(201);
    expect((await post('/api/v1/client-collections', { ...col, amount: '500', projectId: 'p1' })).status).toBe(201);

    await journal('rv1', '2029-04-10', [['1211', '1000.5', '0'], ['4131', '0', '1000.5']]);
    await journal('rv2', '2029-04-11', [['1211', '200', '0'], ['4214', '0', '200']]);
    await journal('rv3', '2029-05-01', [['1211', '50', '0'], ['4111', '0', '50']]);
  });
  afterAll(async () => t?.close());

  it('403 first, then validation', async () => {
    expect((await get(`${G}/revenue/summary?from=bad`, outsider)).status).toBe(403);
    expect((await get(`${G}/revenue/summary?from=bad`)).status).toBe(400);
  });

  it('due and collected per source, in the period only', async () => {
    const summary = async () => (await get(`${G}/revenue/summary?from=2029-04-01&to=2029-04-30`)).body, r = await summary();
    const card = (c: string) => r.cards.find((x: { code: string }) => x.code === c);
    expect([card('411').due, card('413').due, card('421').due]).toEqual(['90000.000000', '1000.500000', '200.000000']);
    expect(r.totals).toEqual({ due: '91200.500000', collected: '30500.000000', outstanding: '59500.000000', unposted: '0.000000' });
    const cert = (x: typeof r) => x.rows.find((y: { code: string }) => y.code === certCode);
    expect(cert(r)).toMatchObject({ family: '411', project: 'برج النيل', customer: 'عميل اختبار', collected: '30000.000000', posted: true });
    expect(r.rows).toHaveLength(4);
    expect(r.projects).toEqual([{ id: 'p1', name: 'برج النيل' }]);
    // مستخلص قديم معتمد من غير قيد: محسوب في المستحق، ومكتوب إنه مش مرحّل
    await dropEntry(t, 'client-certificate', certId);
    const old = await summary();
    expect([old.totals, cert(old).posted]).toEqual([{ ...r.totals, unposted: '90000.000000' }, false]);
  });

  it('project filter', async () => {
    const r = (await get(`${G}/revenue/summary?projectId=nope`)).body;
    expect([r.rows.length, r.totals.due]).toEqual([0, '0.000000']);
  });

  it('spend pages: group 5 and group 6 stay apart', async () => {
    await journal('sp1', '2029-04-12', [['5121', '700', '0'], ['1211', '0', '700']]);
    await journal('sp2', '2029-04-13', [['6121', '80', '0'], ['1211', '0', '80']]);
    const q = 'from=2029-04-01&to=2029-04-30';
    expect((await get(`${G}/spend/summary?side=x`, outsider)).status).toBe(403);
    expect((await get(`${G}/spend/summary?side=x`)).status).toBe(400);
    const cost = (await get(`${G}/spend/summary?side=cost&${q}`)).body;
    const exp = (await get(`${G}/spend/summary?side=expense&${q}`)).body;
    expect([cost.totals.due, exp.totals.due]).toEqual(['700.000000', '80.000000']);
    expect(cost.cards.find((c: { code: string }) => c.code === '512').due).toBe('700.000000');
    expect(exp.cards.find((c: { code: string }) => c.code === '61').due).toBe('80.000000');
  });

  it('financial position balances: cash + receivables + assets − payables = equity and profit', async () => {
    await journal('fp1', '2029-04-02', [['1211', '5000', '0'], ['3111', '0', '5000']]);
    await journal('fp2', '2029-04-03', [['1112', '900', '0'], ['1211', '0', '900']]);
    expect((await get(`${G}/position/summary?asOf=x`, outsider)).status).toBe(403);
    expect((await get(`${G}/position/summary?asOf=x`)).status).toBe(400);
    const r = (await get(`${G}/position/summary?asOf=2029-04-30`)).body;
    const card = (k: string) => r.groups.flatMap((x: { cards: { key: string }[] }) => x.cards).find((c: { key: string }) => c.key === k);
    expect([card('fixed').amount, card('capital').amount]).toEqual(['900.000000', '5000.000000']);
    // السلف ومستحقات الأشخاص بيتفتحوا على فئتهم في الذمم والمدفوعات
    expect(['advances', 'staff', 'customers'].map((k) => [card(k).path, card(k).query])).toEqual([['/receivables', { tab: 'receivable', type: 'advances' }], ['/receivables', { tab: 'payable', type: 'people' }], ['/client-accounts', undefined]]);
    expect(r.balanced).toBe(true);
    expect(r.net).toBe(r.groups.find((x: { side: string }) => x.side === 'equity').total);
  });
});
