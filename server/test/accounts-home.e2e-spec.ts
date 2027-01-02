import { adminToken, bearer, createTestApp, dropEntry, newUser, sync, TestApp } from './app';

/** أرقام صفحة قسم المحاسبة: 403 الأول، والأرصدة من القيود المرحّلة بس، وعدد المستندات المعتمدة اللي لسه مش مرحّلة */
describe('accounts home', () => {
  let t: TestApp;
  let admin: string;
  let outsider: string;
  let k = 0;
  const G = '/api/v1/gl';
  const get = (path: string, tok = admin) => t.http().get(path).set(bearer(tok));
  const post = (path: string, body: Record<string, unknown> = {}, tok = admin) => t.http().post(path).set(bearer(tok)).set('Idempotency-Key', `ah-key-${++k}`).send(body);
  let acc: Record<string, string> = {};
  let cc = '';
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(new Date());

  const journal = async (id: string, date: string, lines: [string, string, string][], status: 'posted' | 'draft' = 'posted', sourceType: string | null = null) => {
    await t.ds.query(`INSERT INTO gl_journals (id, date, description, status, source, source_id, source_type, total, created_by) VALUES ($1, $2, 'قيد اختبار', 'draft', 'manual', $1, $3, 0, gen_random_uuid())`, [id, date, sourceType]);
    let n = 0;
    for (const [a, d, c] of lines) await t.ds.query(`INSERT INTO gl_journal_lines (journal_id, line_no, account_id, cost_center_id, debit, credit) VALUES ($1, $2, $3, $4, $5, $6)`, [id, ++n, acc[a], /^[456]/.test(a) ? cc : null, d, c]);
    if (status === 'posted') await t.ds.query(`UPDATE gl_journals SET status = 'posted', number = $2, posted_by = gen_random_uuid(), posted_at = now(), total = (SELECT sum(debit) FROM gl_journal_lines WHERE journal_id = $1) WHERE id = $1`, [id, `JV-T-${id}`]);
  };

  beforeAll(async () => {
    t = await createTestApp();
    admin = await adminToken(t);
    outsider = (await newUser(t, admin, 'ah_out', 'warehouse')).token;
    const approver = await newUser(t, admin, 'ah_appr', 'custom', { pages: [] });
    expect((await sync(t, admin, { changes: [
      { collection: 'clients.customers', id: 'cu1', op: 'upsert', baseRev: 0, set: { id: 'cu1', name: 'عميل اختبار' } },
      { collection: 'projects', id: 'p1', op: 'upsert', baseRev: 0, set: { id: 'p1', name: 'برج النيل', code: 'PRJ-001' } },
    ] })).status).toBe(200);
    expect((await post(`${G}/accounts/load-template`)).status).toBe(201);
    expect((await post(`${G}/cost-centers/sync-projects`)).status).toBe(201);
    for (const year of [2020, Number(today.slice(0, 4))]) expect((await post(`${G}/fiscal-years`, { year })).status).toBe(201);
    acc = Object.fromEntries((await t.ds.query(`SELECT code, id FROM gl_accounts`)).map((r: { code: string; id: string }) => [r.code, r.id]));
    cc = (await t.ds.query(`SELECT id FROM cost_centers WHERE project_id = 'p1'`))[0].id;

    // مستخلص معتمد من غير قيد = «معتمد ولسه مش مرحَّل»
    await post('/api/v1/approvals/config/document-types', { code: 'client-certificate', name: 'مستخلص', module: 'clients.invoices' }).expect(201);
    await post('/api/v1/approvals/config/workflows', { documentType: 'client-certificate', levels: [{ mode: 'ANY', approvers: [{ type: 'USER', ref: approver.id }] }] }).expect(201);
    const contract = (await post('/api/v1/client-contracts', { customerId: 'cu1', projectId: 'p1', title: 'عقد', originalValue: '1000000', retentionPct: '10' })).body.id;
    const cert = (await post('/api/v1/client-certificates', { contractId: contract, certDate: today, currentWorks: '100000' })).body;
    const sub = (await post(`/api/v1/client-certificates/${cert.id}/submit`)).body;
    await post(`/api/v1/approvals/requests/${sub.approvalRequestId}/approve`, {}, approver.token).expect(200);
    await dropEntry(t, 'client-certificate', cert.id);

    await journal('capital', today, [['1211', '5000.000001', '0'], ['3111', '0', '5000.000001']]);
    await journal('income', today, [['1211', '1000', '0'], ['4131', '0', '1000']]);
    await journal('cost', today, [['5121', '300', '0'], ['1211', '0', '300']]);
    await journal('admin', today, [['6121', '50', '0'], ['1211', '0', '50']]);
    await journal('old', '2020-01-15', [['1211', '10', '0'], ['4131', '0', '10']]);
    await journal('waiting', today, [['5121', '999', '0'], ['1211', '0', '999']], 'draft', 'supplier-invoice');
  });
  afterAll(async () => t?.close());

  it('403 without the accounting reports permission', async () => {
    expect((await get(`${G}/accounts-home`, outsider)).status).toBe(403);
  });

  it('four numbers from posted journals only, in six decimals', async () => {
    const r = (await get(`${G}/accounts-home`)).body;
    expect(r.cash).toBe('5660.000001');
    expect(r.receivable).toBe('0.000000');
    expect(r.payable).toBe('0.000000');
    expect(r.month).toMatchObject({ revenue: '1000.000000', cost: '300.000000', expense: '50.000000', net: '650.000000' });
  });

  it('counts approved documents that are not posted: no journal yet, or journal still waiting', async () => {
    const r = (await get(`${G}/accounts-home`)).body;
    expect(r.unposted.count).toBe(2);
    expect(r.unposted.types.map((x: { docType: string; count: number }) => [x.docType, x.count])).toEqual(
      expect.arrayContaining([['client-certificate', 1], ['supplier-invoice', 1]]));
  });
});
