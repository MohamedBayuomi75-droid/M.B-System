import { png } from '../src/files/file-fixtures.spec-helper';
import { adminToken, bearer, createTestApp, newUser, sync, TestApp } from './app';

/** 13م.6ح — مرفقات مستندات العملاء + أرشيف العملاء (قراءة بس؛ بيانات اختبار وهمية). */
describe('13م.6ح client archive + document attachments', () => {
  let t: TestApp;
  let admin: string;
  const u: Record<string, { id: string; token: string }> = {};
  let k = 0;
  const idem = () => ({ 'idempotency-key': `arc-test-${Date.now()}-${++k}` });
  const api = (tok: string) => ({
    post: (p: string, b: object = {}) => t.http().post(p).set(bearer(tok)).set(idem()).send(b),
    get: (p: string) => t.http().get(p).set(bearer(tok)),
  });
  const upload = (tok: string, collection: string, id: string, name = 'مستند.png') => t.http().post(`/api/attachments?collection=${collection}&recordId=${id}`).set(bearer(tok)).attach('file', png(), name);
  const view = (...pages: string[]) => ({ pages: pages.map((page) => ({ page, view: true, add: false, edit: false, delete: false })) });
  let contract1: string; let contract2: string; let guarantee: string;

  beforeAll(async () => {
    t = await createTestApp();
    admin = await adminToken(t);
    u.editor = await newUser(t, admin, 'arc_editor', 'custom', { pages: [{ page: 'clients.contracts', view: true, add: true, edit: true, delete: false }, { page: 'clients.guarantees', view: true, add: true, edit: true, delete: false }, { page: 'clients.archive', view: true, add: false, edit: false, delete: false }] });
    u.viewer = await newUser(t, admin, 'arc_viewer', 'custom', view('clients.archive'));
    u.scoped = await newUser(t, admin, 'arc_scoped', 'custom', { ...view('clients.archive'), projectScope: ['p2'] });
    u.none = await newUser(t, admin, 'arc_none', 'custom', { pages: [] });
    expect((await sync(t, admin, { changes: [
      { collection: 'clients.customers', id: 'cu1', op: 'upsert', baseRev: 0, set: { id: 'cu1', name: 'عميل 1' } },
      { collection: 'clients.customers', id: 'cu2', op: 'upsert', baseRev: 0, set: { id: 'cu2', name: 'عميل 2' } },
      { collection: 'projects', id: 'p1', op: 'upsert', baseRev: 0, set: { id: 'p1', name: 'مشروع 1' } },
      { collection: 'projects', id: 'p2', op: 'upsert', baseRev: 0, set: { id: 'p2', name: 'مشروع 2' } },
    ] })).status).toBe(200);
    contract1 = (await api(admin).post('/api/v1/client-contracts', { customerId: 'cu1', projectId: 'p1', title: 'عقد 1', originalValue: '1000', retentionPct: '5' })).body.id;
    contract2 = (await api(admin).post('/api/v1/client-contracts', { customerId: 'cu2', projectId: 'p2', title: 'عقد 2', originalValue: '500', retentionPct: '5' })).body.id;
    guarantee = (await api(admin).post('/api/v1/client-guarantees', { customerId: 'cu1', contractId: contract1, type: 'ضمان حسن تنفيذ', amount: '100', issueDate: '2026-01-01' })).body.id;
  });
  afterAll(async () => t?.close());

  it('uploads on client documents with the document page edit permission; read via archive permission', async () => {
    expect((await upload(u.editor.token, 'client-contracts', contract1)).status).toBe(201);
    expect((await upload(u.editor.token, 'client-guarantees', guarantee, 'ضمان.png')).status).toBe(201);
    expect((await upload(admin, 'client-contracts', contract2, 'عقد2.png')).status).toBe(201);
    // مفيش صلاحية تعديل على المستند ← 403 (والمشاهد بصلاحية الأرشيف بس ما يرفعش)
    expect((await upload(u.viewer.token, 'client-contracts', contract1)).status).toBe(403);
    expect((await upload(u.none.token, 'client-contracts', contract1)).status).toBe(404);
    // مستند غير موجود / معرّف مش UUID ← 404 (من غير SQL error)
    expect((await upload(admin, 'client-contracts', '00000000-0000-0000-0000-000000000000')).status).toBe(404);
    expect((await upload(admin, 'client-contracts', 'not-a-uuid')).status).toBe(404);
    expect((await upload(admin, 'client-widgets', contract1)).status).toBe(400);
    const a = (await t.http().get(`/api/attachments?collection=client-contracts&recordId=${contract1}`).set(bearer(u.viewer.token))).body;
    expect(a).toHaveLength(1);
    expect((await t.http().get(`/api/attachments/${a[0].id}/content`).set(bearer(u.viewer.token))).status).toBe(200);
    expect((await t.http().get(`/api/attachments/${a[0].id}/content`).set(bearer(u.none.token))).status).toBe(404);
  });

  it('cancelled document refuses new attachments', async () => {
    const g2 = (await api(admin).post('/api/v1/client-guarantees', { customerId: 'cu1', type: 'أخرى', amount: '10', issueDate: '2026-01-01', projectId: 'p1' })).body;
    expect((await api(admin).post(`/api/v1/client-guarantees/${g2.id}/cancel`, { rev: g2.rev, reason: 'غلط' })).status).toBe(200);
    expect((await upload(admin, 'client-guarantees', g2.id)).status).toBe(400);
  });

  it('archive: aggregates latest versions with counts, filters, project scope; options lists uploadable docs', async () => {
    const all = (await api(u.viewer.token).get('/api/v1/client-archive')).body;
    expect(all.total).toBe(3);
    expect(all.counts).toEqual({ 'عقد': 2, 'ضمان': 1 });
    expect(all.items.map((i: { entity: string }) => i.entity).sort()).toEqual(['ضمان', 'عقد', 'عقد']);
    expect((await api(u.viewer.token).get('/api/v1/client-archive?type=ضمان')).body.items).toHaveLength(1);
    expect((await api(u.viewer.token).get('/api/v1/client-archive?customerId=cu2')).body.items).toHaveLength(1);
    expect((await api(u.viewer.token).get('/api/v1/client-archive?q=عقد2')).body.items).toHaveLength(1);
    // إصدار جديد بيحل محل القديم في الأرشيف (آخر إصدار بس)
    const first = (await t.http().get(`/api/attachments?collection=client-contracts&recordId=${contract2}`).set(bearer(admin))).body[0];
    expect((await t.http().post(`/api/attachments?collection=client-contracts&recordId=${contract2}&replaces=${first.id}`).set(bearer(admin)).attach('file', png(), 'عقد2-v2.png')).status).toBe(201);
    expect((await api(u.viewer.token).get('/api/v1/client-archive')).body.total).toBe(3);
    // نطاق المشروع: p2 بس
    const sc = (await api(u.scoped.token).get('/api/v1/client-archive')).body;
    expect(sc.total).toBe(1); expect(sc.items[0].customerId).toBe('cu2');
    // الخيارات: الرافع بيشوف مستنداته (عقود + ضمانات) فقط
    const o = (await api(u.editor.token).get('/api/v1/client-archive/options')).body;
    expect(o.docs.length).toBeGreaterThan(0); expect(o.docs.every((d: { collection: string }) => ['client-contracts', 'client-guarantees'].includes(d.collection))).toBe(true);
  });

  it('archive permissions: 403 without clients.archive view', async () => {
    expect((await api(u.none.token).get('/api/v1/client-archive')).status).toBe(403);
    expect((await api(u.none.token).get('/api/v1/client-archive/options')).status).toBe(403);
  });
});
