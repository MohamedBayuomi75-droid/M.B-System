import { adminToken, bearer, createTestApp, newUser, sync, TestApp } from './app';

/** 13م.6ز — مقارنة الحصر بالمقايسة وسلسلة العقد (قراءة بس؛ بيانات اختبار وهمية). */
describe('13م.6ز client comparison', () => {
  let t: TestApp;
  let admin: string;
  const u: Record<string, { id: string; token: string }> = {};
  let k = 0;
  const idem = () => ({ 'idempotency-key': `cmp-test-${Date.now()}-${++k}` });
  const api = (tok: string) => ({
    post: (p: string, b: object = {}) => t.http().post(p).set(bearer(tok)).set(idem()).send(b),
    get: (p: string) => t.http().get(p).set(bearer(tok)),
  });
  const C = '/api/v1/client-comparison';
  let contractId: string; let surveyId: string; let boqId: string; let otherSurvey: string;

  beforeAll(async () => {
    t = await createTestApp();
    admin = await adminToken(t);
    u.viewer = await newUser(t, admin, 'cmp_viewer', 'custom', { pages: [{ page: 'clients.comparison', view: true, add: false, edit: false, delete: false }] });
    u.scoped = await newUser(t, admin, 'cmp_scoped', 'custom', { pages: [{ page: 'clients.comparison', view: true, add: false, edit: false, delete: false }], projectScope: ['p2'] });
    u.acct = await newUser(t, admin, 'cmp_acct', 'custom', { pages: [{ page: 'clients.invoices', view: true, add: true, edit: true, delete: false }, { page: 'clients.collections', view: true, add: true, edit: true, delete: false }] });
    u.approver = await newUser(t, admin, 'cmp_approver', 'custom', { pages: [] });
    u.none = await newUser(t, admin, 'cmp_none', 'custom', { pages: [] });
    expect((await sync(t, admin, { changes: [
      { collection: 'clients.customers', id: 'cu1', op: 'upsert', baseRev: 0, set: { id: 'cu1', name: 'عميل 1' } },
      { collection: 'clients.customers', id: 'cu2', op: 'upsert', baseRev: 0, set: { id: 'cu2', name: 'عميل 2' } },
      { collection: 'projects', id: 'p1', op: 'upsert', baseRev: 0, set: { id: 'p1', name: 'مشروع 1' } },
      { collection: 'projects', id: 'p2', op: 'upsert', baseRev: 0, set: { id: 'p2', name: 'مشروع 2' } },
    ] })).status).toBe(200);
    boqId = (await api(admin).post('/api/v1/client-boqs', { customerId: 'cu1', projectId: 'p1', title: 'مقايسة', items: [
      { code: 'A1', name: 'خرسانة', unit: 'م3', qty: '100', price: '10.5' }, { code: 'B2', name: 'حديد', unit: 'طن', qty: '5', price: '30000' }, { name: 'نقل', qty: '1', price: '200' }] })).body.id;
    surveyId = (await api(admin).post('/api/v1/client-surveys', { customerId: 'cu1', projectId: 'p1', items: [
      { isHeader: true, name: 'عنوان' }, { code: 'a1', name: 'خرسانة', unit: 'م3', qty: '110', price: '10.5' }, { code: 'C3', name: 'دهان', unit: 'م2', qty: '40', price: '15' }, { name: 'نقل', qty: '1', price: '200' }] })).body.id;
    otherSurvey = (await api(admin).post('/api/v1/client-surveys', { customerId: 'cu2', projectId: 'p2', items: [{ code: 'Z', name: 'ز', qty: '1', price: '1' }] })).body.id;
    await api(admin).post('/api/v1/approvals/config/document-types', { code: 'client-certificate', name: 'مستخلص', module: 'clients.invoices' }).expect(201);
    await api(admin).post('/api/v1/approvals/config/workflows', { documentType: 'client-certificate', levels: [{ mode: 'ANY', approvers: [{ type: 'USER', ref: u.approver.id }] }] }).expect(201);
    contractId = (await api(admin).post('/api/v1/client-contracts', { customerId: 'cu1', projectId: 'p1', title: 'عقد', originalValue: '1000000', retentionPct: '10' })).body.id;
  });
  afterAll(async () => t?.close());

  it('compares item by item (code else name) with exact Money and states', async () => {
    const r = (await api(u.viewer.token).get(`${C}?surveyId=${surveyId}&boqId=${boqId}`)).body;
    const by = (key: string) => r.rows.find((x: { key: string }) => x.key === key);
    expect(by('c:a1')).toMatchObject({ sQty: '110.000000', bQty: '100.000000', dQty: '10.000000', sVal: '1155.000000', bVal: '1050.000000', dVal: '105.000000', state: 'حصر أكبر' });
    expect(by('c:b2').state).toBe('مقايسة بدون حصر');
    expect(by('c:c3').state).toBe('حصر بدون مقايسة');
    expect(by('n:نقل').state).toBe('مطابق'); // بدون كود ← بالاسم
    expect(r.rows.some((x: { label: string }) => x.label === 'عنوان')).toBe(false); // العناوين مستبعدة
    // الإجمالي: حصر = 1155+600+200 = 1955 ، مقايسة = 1050+150000+200 = 151250
    expect(r.sum).toEqual({ sVal: '1955.000000', bVal: '151250.000000', dVal: '-149295.000000' });
  });

  it('chain: certificates and collections for the contract; customer mismatch and scope', async () => {
    const empty = (await api(u.viewer.token).get(`${C}?contractId=${contractId}&surveyId=${surveyId}`)).body;
    expect(empty.nodes).toMatchObject({ survey: expect.stringMatching(/^WS-/), contract: expect.stringMatching(/^CT-/), certs: 0, collections: 0 });
    expect(empty.chain).toEqual({ payable: '0.000000', retained: '0.000000', collected: '0.000000', outstanding: '0.000000' });
    expect((await api(u.viewer.token).get(`${C}?surveyId=${otherSurvey}&contractId=${contractId}`)).status).toBe(400);
    expect((await api(u.scoped.token).get(`${C}?surveyId=${surveyId}`)).status).toBe(404); // خارج النطاق
    expect((await api(u.scoped.token).get(`${C}?surveyId=${otherSurvey}`)).status).toBe(200);
    const o = (await api(u.scoped.token).get(`${C}/options?customerId=cu1`)).body;
    expect(o.surveys).toEqual([]); expect(o.contracts).toEqual([]);
    expect((await api(u.viewer.token).get(`${C}/options?customerId=cu1`)).body.surveys).toHaveLength(1);
  });

  it('chain with an approved certificate and a collection', async () => {
    const cert = (await api(u.acct.token).post('/api/v1/client-certificates', { contractId, certDate: '2026-03-01', currentWorks: '100000' })).body;
    const sub = (await api(u.acct.token).post(`/api/v1/client-certificates/${cert.id}/submit`)).body;
    await api(u.approver.token).post(`/api/v1/approvals/requests/${sub.approvalRequestId}/approve`).expect(200);
    expect((await api(u.acct.token).post('/api/v1/client-collections', { customerId: 'cu1', certificateId: cert.id, collectionDate: '2026-03-05', amount: '30000.25', method: 'نقدي' })).status).toBe(201);
    const r = (await api(u.viewer.token).get(`${C}?contractId=${contractId}`)).body;
    expect(r.nodes).toMatchObject({ certs: 1, collections: 1 });
    expect(r.chain).toEqual({ payable: '90000.000000', retained: '10000.000000', collected: '30000.250000', outstanding: '59999.750000' });
    expect(r.contract.currentValue).toBe('1000000.000000');
  });

  it('permissions: 403 without view', async () => {
    expect((await api(u.none.token).get(`${C}`)).status).toBe(403);
    expect((await api(u.none.token).get(`${C}/options`)).status).toBe(403);
  });
});
