import { adminToken, bearer, createTestApp, newUser, sync, TestApp } from './app';

/** 13م.6ح — تقارير الحسابات (قراءة بس؛ بيانات اختبار وهمية): ربحية المشاريع من جهة العملاء + التكلفة بصلاحيتها. */
describe('13م.6ح accounts reports', () => {
  let t: TestApp;
  let admin: string;
  const u: Record<string, { id: string; token: string }> = {};
  let k = 0;
  const idem = () => ({ 'idempotency-key': `rep-test-${Date.now()}-${++k}` });
  const api = (tok: string) => ({
    post: (p: string, b: object = {}) => t.http().post(p).set(bearer(tok)).set(idem()).send(b),
    get: (p: string) => t.http().get(p).set(bearer(tok)),
  });
  const R = '/api/v1/accounts-reports/summary';
  const view = (...pages: string[]) => ({ pages: pages.map((page) => ({ page, view: true, add: false, edit: false, delete: false })) });

  beforeAll(async () => {
    t = await createTestApp();
    admin = await adminToken(t);
    u.acct = await newUser(t, admin, 'rep_acct', 'custom', { pages: [{ page: 'clients.invoices', view: true, add: true, edit: true, delete: false }, { page: 'clients.collections', view: true, add: true, edit: true, delete: false }] });
    u.approver = await newUser(t, admin, 'rep_approver', 'custom', { pages: [] });
    u.rep = await newUser(t, admin, 'rep_viewer', 'custom', view('accounts.reports'));
    u.repCost = await newUser(t, admin, 'rep_cost', 'custom', view('accounts.reports', 'costs'));
    u.scoped = await newUser(t, admin, 'rep_scoped', 'custom', { ...view('accounts.reports'), projectScope: ['p2'] });
    u.none = await newUser(t, admin, 'rep_none', 'custom', { pages: [] });
    expect((await sync(t, admin, { changes: [
      { collection: 'clients.customers', id: 'cu1', op: 'upsert', baseRev: 0, set: { id: 'cu1', name: 'عميل 1' } },
      { collection: 'projects', id: 'p1', op: 'upsert', baseRev: 0, set: { id: 'p1', name: 'مشروع أ' } },
      { collection: 'projects', id: 'p2', op: 'upsert', baseRev: 0, set: { id: 'p2', name: 'مشروع ب' } },
    ] })).status).toBe(200);
    await api(admin).post('/api/v1/approvals/config/document-types', { code: 'client-certificate', name: 'مستخلص', module: 'clients.invoices' }).expect(201);
    await api(admin).post('/api/v1/approvals/config/workflows', { documentType: 'client-certificate', levels: [{ mode: 'ANY', approvers: [{ type: 'USER', ref: u.approver.id }] }] }).expect(201);
  });
  afterAll(async () => t?.close());

  it('per-project revenue/collected/outstanding/retained with Money; cost and margin only with the costs permission', async () => {
    const c1 = (await api(admin).post('/api/v1/client-contracts', { customerId: 'cu1', projectId: 'p1', title: 'عقد أ', originalValue: '1000000', retentionPct: '10' })).body.id;
    await api(admin).post('/api/v1/client-contracts', { customerId: 'cu1', projectId: 'p2', title: 'عقد ب', originalValue: '500000.5', retentionPct: '5' });
    const cert = (await api(u.acct.token).post('/api/v1/client-certificates', { contractId: c1, certDate: '2026-03-01', currentWorks: '100000' })).body;
    const sub = (await api(u.acct.token).post(`/api/v1/client-certificates/${cert.id}/submit`)).body;
    await api(u.approver.token).post(`/api/v1/approvals/requests/${sub.approvalRequestId}/approve`).expect(200);
    expect((await api(u.acct.token).post('/api/v1/client-collections', { customerId: 'cu1', certificateId: cert.id, collectionDate: '2026-03-05', amount: '30000.25', method: 'نقدي' })).status).toBe(201);

    const r = (await api(u.rep.token).get(R)).body;
    expect(r.costAvailable).toBe(false);
    const a = r.rows.find((x: { name: string }) => x.name === 'مشروع أ');
    expect(a).toEqual({ projectId: 'p1', name: 'مشروع أ', contractValue: '1000000.000000', certified: '90000.000000', collected: '30000.250000', outstanding: '59999.750000', retained: '10000.000000', cost: null, margin: null });
    expect(r.rows.find((x: { name: string }) => x.name === 'مشروع ب')).toMatchObject({ contractValue: '500000.500000', certified: '0.000000', collected: '0.000000' });
    expect(r.totals).toMatchObject({ contractValue: '1500000.500000', certified: '90000.000000', collected: '30000.250000', outstanding: '59999.750000', retained: '10000.000000', cost: null, margin: null });

    const rc = (await api(u.repCost.token).get(R)).body;
    expect(rc.costAvailable).toBe(true);
    expect(rc.rows.find((x: { name: string }) => x.name === 'مشروع أ')).toMatchObject({ cost: '0.000000', margin: '90000.000000' });
    expect(rc.totals.margin).toBe('90000.000000');
  });

  it('project scope isolation and permission', async () => {
    const s = (await api(u.scoped.token).get(R)).body;
    expect(s.rows.map((x: { projectId: string }) => x.projectId)).toEqual(['p2']);
    expect(s.totals.certified).toBe('0.000000');
    expect((await api(u.none.token).get(R)).status).toBe(403);
  });
});
