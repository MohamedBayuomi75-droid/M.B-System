import { adminToken, bearer, createTestApp, newUser, sync, TestApp } from './app';

/** 13م.6ز — CRM العملاء (فرص + أنشطة): أرقام NO_GAPS، Money، إلغاء بسبب، صلاحيات؛ بيانات اختبار وهمية. */
describe('13م.6ز client crm', () => {
  let t: TestApp;
  let admin: string;
  const u: Record<string, { id: string; token: string }> = {};
  let k = 0;
  const idem = () => ({ 'idempotency-key': `crm-test-${Date.now()}-${++k}` });
  const api = (tok: string) => ({
    post: (p: string, b: object = {}) => t.http().post(p).set(bearer(tok)).set(idem()).send(b),
    patch: (p: string, b: object = {}) => t.http().patch(p).set(bearer(tok)).send(b),
    get: (p: string) => t.http().get(p).set(bearer(tok)),
  });
  const C = '/api/v1/client-crm';
  const pg = (add: boolean, edit: boolean, view = true) => ({ pages: [{ page: 'clients.crm', view, add, edit, delete: false }] });

  beforeAll(async () => {
    t = await createTestApp();
    admin = await adminToken(t);
    u.editor = await newUser(t, admin, 'crm_editor', 'custom', pg(true, true));
    u.viewer = await newUser(t, admin, 'crm_viewer', 'custom', pg(false, false));
    u.none = await newUser(t, admin, 'crm_none', 'custom', { pages: [] });
    expect((await sync(t, admin, { changes: [
      { collection: 'clients.customers', id: 'cu1', op: 'upsert', baseRev: 0, set: { id: 'cu1', name: 'عميل 1' } },
      { collection: 'clients.customers', id: 'cu2', op: 'upsert', baseRev: 0, set: { id: 'cu2', name: 'عميل 2' } },
    ] })).status).toBe(200);
  });
  afterAll(async () => t?.close());

  it('opportunities: NO_GAPS code, Money pipeline, stage move, cancel with reason (no delete)', async () => {
    const a = (await api(u.editor.token).post(`${C}/opportunities`, { customerId: 'cu1', title: 'مبنى إداري', expectedValue: '100000.123456' })).body;
    expect(a.code).toMatch(/^OP-\d{4}-00001$/); expect(a.expectedValue).toBe('100000.123456');
    const b = (await api(u.editor.token).post(`${C}/opportunities`, { customerId: 'cu1', title: 'فيلا', stage: 'عرض سعر', expectedValue: '50000.2' })).body;
    const c = (await api(u.editor.token).post(`${C}/opportunities`, { customerId: 'cu2', title: 'مخزن', stage: 'فوز', expectedValue: '30000' })).body;
    expect(b.code).toMatch(/00002$/);
    let l = (await api(u.viewer.token).get(`${C}/opportunities`)).body;
    expect(l.items).toHaveLength(3);
    // المسار المفتوح = غير خسارة/فوز: 100000.123456 + 50000.2
    expect(l.summary.pipelineValue).toBe('150000.323456'); expect(l.summary.wins).toBe(1);
    expect(l.summary.byStage.find((s: { stage: string }) => s.stage === 'فوز')).toMatchObject({ count: 1, value: '30000.000000' });
    // نقل مرحلة بـ rev
    const m = (await api(u.editor.token).patch(`${C}/opportunities/${a.id}`, { rev: a.rev, stage: 'خسارة' })).body;
    expect(m.stage).toBe('خسارة'); expect(m.rev).toBe(a.rev + 1);
    expect((await api(u.editor.token).patch(`${C}/opportunities/${a.id}`, { rev: a.rev, stage: 'تفاوض' })).status).toBe(409);
    l = (await api(u.viewer.token).get(`${C}/opportunities?stage=عرض سعر&q=فيلا`)).body;
    expect(l.items).toHaveLength(1);
    // إلغاء بسبب إلزامي، والملغي يختفي من القايمة والرقم ما بيتعادش
    expect((await api(u.editor.token).post(`${C}/opportunities/${c.id}/cancel`, { rev: c.rev })).status).toBe(400);
    expect((await api(u.editor.token).post(`${C}/opportunities/${c.id}/cancel`, { rev: c.rev, reason: 'مكرر' })).status).toBe(200);
    expect((await api(u.viewer.token).get(`${C}/opportunities`)).body.items).toHaveLength(2);
    const d = (await api(u.editor.token).post(`${C}/opportunities`, { customerId: 'cu1', title: 'تالتة' })).body;
    expect(d.code).toMatch(/00004$/);
    expect((await api(u.editor.token).post(`${C}/opportunities`, { customerId: 'ghost', title: 'x' })).status).toBe(400);
    expect((await api(u.editor.token).post(`${C}/opportunities`, { customerId: 'cu1', title: 'x', expectedValue: '-5' })).status).toBe(400);
  });

  it('activities: link to customer/opportunity, due follow-ups, complete, cancel with reason', async () => {
    const opp = (await api(admin).get(`${C}/opportunities?q=فيلا`)).body.items[0];
    const a1 = (await api(u.editor.token).post(`${C}/activities`, { customerId: 'cu1', opportunityId: opp.id, channel: 'اتصال', activityDate: '2026-01-10', note: 'اتصلت بيه', nextDate: '2026-01-20' })).body;
    expect(a1.code).toMatch(/^AC-\d{4}-00001$/); expect(a1.due).toBe(true);
    const a2 = (await api(u.editor.token).post(`${C}/activities`, { customerId: 'cu1', channel: 'زيارة', activityDate: '2026-01-11', note: 'زيارة موقع', nextDate: '2099-01-01' })).body;
    expect(a2.due).toBe(false);
    expect((await api(u.editor.token).post(`${C}/activities`, { customerId: 'cu2', opportunityId: opp.id, channel: 'بريد', activityDate: '2026-01-11', note: 'x' })).status).toBe(400); // فرصة عميل تاني
    expect((await api(u.editor.token).post(`${C}/activities`, { customerId: 'cu1', channel: 'بريد', activityDate: '2026-02-01', note: 'x', nextDate: '2026-01-01' })).status).toBe(400);
    let l = (await api(u.viewer.token).get(`${C}/activities`)).body;
    expect(l).toMatchObject({ total: 2, dueCount: 1 });
    expect((await api(u.viewer.token).get(`${C}/activities?due=1`)).body.items).toHaveLength(1);
    const done = (await api(u.editor.token).post(`${C}/activities/${a1.id}/complete`, { rev: a1.rev })).body;
    expect(done).toMatchObject({ done: true, due: false });
    expect((await api(u.editor.token).post(`${C}/activities/${a1.id}/complete`, { rev: done.rev })).status).toBe(409);
    expect((await api(u.editor.token).post(`${C}/activities/${a2.id}/cancel`, { rev: a2.rev })).status).toBe(400);
    expect((await api(u.editor.token).post(`${C}/activities/${a2.id}/cancel`, { rev: a2.rev, reason: 'غلط' })).status).toBe(200);
    l = (await api(u.viewer.token).get(`${C}/activities`)).body;
    expect(l.total).toBe(1);
    const aud = await t.ds.query(`SELECT action FROM audit_log WHERE action LIKE 'client-opportunity.%' OR action LIKE 'client-activity.%'`);
    expect(aud.length).toBeGreaterThanOrEqual(8);
  });

  it('permissions: 403 before 400, view-only reads but cannot write', async () => {
    expect((await api(u.none.token).get(`${C}/opportunities`)).status).toBe(403);
    expect((await api(u.none.token).get(`${C}/activities`)).status).toBe(403);
    expect((await api(u.none.token).get(`${C}/options`)).status).toBe(403);
    expect((await api(u.none.token).post(`${C}/opportunities`, {})).status).toBe(403);
    expect((await api(u.viewer.token).post(`${C}/opportunities`, { customerId: 'cu1', title: 'x' })).status).toBe(403);
    expect((await api(u.viewer.token).post(`${C}/activities`, {})).status).toBe(403);
    expect((await api(u.viewer.token).get(`${C}/options`)).body.can).toEqual({ add: false, edit: false });
  });
});
