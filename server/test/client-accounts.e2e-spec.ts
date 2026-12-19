import { adminToken, bearer, createTestApp, newUser, sync, TestApp } from './app';

/** 13م.6و — حسابات العملاء وتقاريرهم (قراءة بس؛ بيانات اختبار وهمية بالكامل). */
describe('13م.6و client accounts + reports', () => {
  let t: TestApp;
  let admin: string;
  const u: Record<string, { id: string; token: string }> = {};
  let k = 0;
  const idem = () => ({ 'idempotency-key': `acc-test-${Date.now()}-${++k}` });
  const api = (tok: string) => ({
    post: (p: string, b: object = {}) => t.http().post(p).set(bearer(tok)).set(idem()).send(b),
    get: (p: string) => t.http().get(p).set(bearer(tok)),
  });
  const A = '/api/v1/client-accounts';
  const full = [{ page: 'clients.invoices', view: true, add: true, edit: true, delete: false }, { page: 'clients.collections', view: true, add: true, edit: true, delete: false }];
  const view = (...pages: string[]) => ({ pages: pages.map((page) => ({ page, view: true, add: false, edit: false, delete: false })) });
  let contract1: string; let contract2: string;

  const approvedCert = async (contractId: string, works: string, extra: Record<string, unknown> = {}) => {
    const c = (await api(u.acct.token).post('/api/v1/client-certificates', { contractId, certDate: '2026-03-01', currentWorks: works, ...extra })).body;
    const s = (await api(u.acct.token).post(`/api/v1/client-certificates/${c.id}/submit`)).body;
    await api(u.approver.token).post(`/api/v1/approvals/requests/${s.approvalRequestId}/approve`).expect(200);
    return (await api(admin).get(`/api/v1/client-certificates/${c.id}`)).body;
  };

  beforeAll(async () => {
    t = await createTestApp();
    admin = await adminToken(t);
    u.acct = await newUser(t, admin, 'ac_acct', 'custom', { pages: full });
    u.approver = await newUser(t, admin, 'ac_approver', 'custom', { pages: [] });
    u.acc = await newUser(t, admin, 'ac_viewer', 'custom', view('clients.accounts', 'clients.reports'));
    u.accOnly = await newUser(t, admin, 'ac_only', 'custom', view('clients.accounts'));
    u.scoped = await newUser(t, admin, 'ac_scoped', 'custom', { ...view('clients.accounts', 'clients.reports'), projectScope: ['p2'] });
    u.none = await newUser(t, admin, 'ac_none', 'custom', { pages: [] });
    expect((await sync(t, admin, { changes: [
      { collection: 'clients.customers', id: 'cu1', op: 'upsert', baseRev: 0, set: { id: 'cu1', name: 'عميل 1', openingBalance: '1000.5' } },
      { collection: 'clients.customers', id: 'cu2', op: 'upsert', baseRev: 0, set: { id: 'cu2', name: 'عميل 2' } },
      { collection: 'projects', id: 'p1', op: 'upsert', baseRev: 0, set: { id: 'p1', name: 'مشروع 1' } },
      { collection: 'projects', id: 'p2', op: 'upsert', baseRev: 0, set: { id: 'p2', name: 'مشروع 2' } },
    ] })).status).toBe(200);
    await api(admin).post('/api/v1/approvals/config/document-types', { code: 'client-certificate', name: 'مستخلص', module: 'clients.invoices' }).expect(201);
    await api(admin).post('/api/v1/approvals/config/workflows', { documentType: 'client-certificate', levels: [{ mode: 'ANY', approvers: [{ type: 'USER', ref: u.approver.id }] }] }).expect(201);
    contract1 = (await api(admin).post('/api/v1/client-contracts', { customerId: 'cu1', projectId: 'p1', title: 'عقد 1', originalValue: '1000000', retentionPct: '10' })).body.id;
    contract2 = (await api(admin).post('/api/v1/client-contracts', { customerId: 'cu2', projectId: 'p2', title: 'عقد 2', originalValue: '500000', retentionPct: '5' })).body.id;
  });
  afterAll(async () => t?.close());

  it('statement: opening from card + approved certificates (debit) − collections (credit), retention separate, Money exact', async () => {
    // cu1: مستخلص 1 = 100000 → صافي 90000 (محتجز 10000)، مستخلص 2 تراكمي 150000 → صافي 135000، مستحق 45000 ، المحتجز التراكمي 15000
    const c1 = await approvedCert(contract1, '100000');
    await approvedCert(contract1, '50000');
    expect((await api(u.acct.token).post('/api/v1/client-collections', { customerId: 'cu1', certificateId: c1.id, collectionDate: '2026-03-05', amount: '30000.25', method: 'نقدي' })).status).toBe(201);
    const s = (await api(u.acc.token).get(`${A}/cu1/statement`)).body;
    expect(s.openingFromCard).toBe('1000.500000');
    expect(s.rows.map((r: { type: string }) => r.type)).toEqual(['مستخلص', 'مستخلص', 'تحصيل']);
    expect(s).toMatchObject({ opening: '1000.500000', periodDebit: '135000.000000', periodCredit: '30000.250000', closing: '106000.250000', retained: '15000.000000', openingApproved: false });
    expect(s.rows.map((r: { balance: string }) => r.balance)).toEqual(['91000.500000', '136000.500000', '106000.250000']);
    // فلتر التاريخ: اللي قبل from بيدخل في الافتتاحي
    const f = (await api(u.acc.token).get(`${A}/cu1/statement?from=2026-03-02`)).body;
    expect(f.opening).toBe('136000.500000'); // 1000.5 + 45000 + 90000
    expect(f.rows.length).toBe(1);
    expect(f.closing).toBe('106000.250000');
    // التحصيل الملغي مايتحسبش
    const col = (await api(u.acc.token).get('/api/v1/client-collections')).status; // مفيش صلاحية للشاشة دي
    expect(col).toBe(403);
    const list = (await api(admin).get('/api/v1/client-collections?customerId=cu1')).body.items[0];
    await api(u.acct.token).post(`/api/v1/client-collections/${list.id}/cancel`, { reason: 'اختبار' }).expect(200);
    expect((await api(u.acc.token).get(`${A}/cu1/statement`)).body.closing).toBe('136000.500000');
    expect((await api(u.acc.token).get(`${A}/nope/statement`)).status).toBe(404);
  });

  it('summary + reports totals; cancelled/draft certificates excluded', async () => {
    await approvedCert(contract2, '20000');
    await api(u.acct.token).post('/api/v1/client-certificates', { contractId: contract2, certDate: '2026-03-02', currentWorks: '999' }); // مسودة: ما تظهرش
    const sm = (await api(u.acc.token).get(A)).body;
    const r1 = sm.rows.find((r: { customerId: string }) => r.customerId === 'cu1'); const r2 = sm.rows.find((r: { customerId: string }) => r.customerId === 'cu2');
    expect(r1).toMatchObject({ opening: '1000.500000', billed: '135000.000000', collected: '0.000000', balance: '136000.500000', retained: '15000.000000' });
    expect(r2).toMatchObject({ billed: '19000.000000', balance: '19000.000000', retained: '1000.000000' });
    expect(sm.totals).toMatchObject({ billed: '154000.000000', retained: '16000.000000' });
    const rp = (await api(u.acc.token).get('/api/v1/client-reports/summary')).body;
    expect(rp.counts).toMatchObject({ contracts: 2, certificates: 3 });
    expect(rp.totals).toMatchObject({ contractValue: '1500000.000000', billed: '154000.000000', collected: '0.000000', outstanding: '154000.000000', retained: '16000.000000' });
    // أرصدة العملاء حسب المشروع (زي H@rdsoft): مستخلصات − تحصيلات لكل مشروع
    const bp = (await api(u.acc.token).get('/api/v1/client-reports/by-project')).body;
    expect(bp.rows.map((r: { customerId: string; projectId: string; billed: string; balance: string; retained: string }) => [r.customerId, r.projectId, r.billed, r.balance, r.retained])).toEqual([
      ['cu1', 'p1', '135000.000000', '135000.000000', '15000.000000'], ['cu2', 'p2', '19000.000000', '19000.000000', '1000.000000']]);
    expect(bp.totals).toMatchObject({ billed: '154000.000000', balance: '154000.000000', retained: '16000.000000' });
    expect((await api(u.acc.token).get('/api/v1/client-reports/by-project?projectId=p2')).body.rows.length).toBe(1);
    expect((await api(u.none.token).get('/api/v1/client-reports/by-project')).status).toBe(403);
  });

  it('403 before anything for no permission; accounts-only cannot read reports; project scope hides other projects and the card opening', async () => {
    expect((await api(u.none.token).get(A)).status).toBe(403);
    expect((await api(u.none.token).get(`${A}/cu1/statement`)).status).toBe(403);
    expect((await api(u.none.token).get('/api/v1/client-reports/summary')).status).toBe(403);
    expect((await api(u.accOnly.token).get('/api/v1/client-reports/summary')).status).toBe(403);
    expect((await api(u.accOnly.token).get(A)).status).toBe(200);
    // نطاق p2: عميل 2 بس، من غير الافتتاحي
    const sm = (await api(u.scoped.token).get(A)).body;
    expect(sm.rows.map((r: { customerId: string }) => r.customerId)).toEqual(['cu2']);
    expect((await api(u.scoped.token).get(`${A}/cu1/statement`)).status).toBe(404);
    const st = (await api(u.scoped.token).get(`${A}/cu2/statement`)).body;
    expect(st.opening).toBe('0.000000');
    const rp = (await api(u.scoped.token).get('/api/v1/client-reports/summary')).body;
    expect(rp.counts.contracts).toBe(1);
    expect(rp.totals.billed).toBe('19000.000000');
    // قراءة بس: مفيش POST
    expect((await t.http().post(A).set(bearer(admin)).send({})).status).toBe(404);
  });
});
