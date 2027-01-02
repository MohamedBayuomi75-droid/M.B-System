import { adminToken, bearer, createTestApp, newUser, onOneConnection, sync, TestApp } from './app';

/** 13م.6أ — عقود العملاء وأوامر التغيير (بيانات اختبار وهمية بالكامل). */
describe('13م.6أ client contracts + change orders', () => {
  let t: TestApp;
  let admin: string;
  const u: Record<string, { id: string; token: string }> = {};
  let k = 0;
  const idem = () => ({ 'idempotency-key': `cc-test-${Date.now()}-${++k}` });
  const api = (tok: string) => ({
    post: (p: string, b: object = {}) => t.http().post(p).set(bearer(tok)).set(idem()).send(b),
    patch: (p: string, b: object) => t.http().patch(p).set(bearer(tok)).send(b),
    get: (p: string) => t.http().get(p).set(bearer(tok)),
  });
  const C = '/api/v1/client-contracts';
  const perm = (add: boolean, edit: boolean) => ({ pages: [{ page: 'clients.contracts', view: true, add, edit, delete: false }] });
  const mk = (tok: string, o: Record<string, unknown> = {}) => api(tok).post(C, { customerId: 'cu1', projectId: 'p1', title: 'عقد اختبار', originalValue: '100000.10', retentionPct: '5', ...o });

  beforeAll(async () => {
    t = await createTestApp();
    admin = await adminToken(t);
    u.sales = await newUser(t, admin, 'cc_sales', 'custom', perm(true, true));
    u.approver = await newUser(t, admin, 'cc_approver', 'custom', perm(false, false));
    u.reader = await newUser(t, admin, 'cc_reader', 'custom', { pages: [{ page: 'clients.contracts', view: true, add: false, edit: false, delete: false }] });
    u.scoped = await newUser(t, admin, 'cc_scoped', 'custom', { ...perm(true, true), projectScope: ['p2'] });
    u.none = await newUser(t, admin, 'cc_none', 'custom', { pages: [] });
    expect((await sync(t, admin, { changes: [
      { collection: 'clients.customers', id: 'cu1', op: 'upsert', baseRev: 0, set: { id: 'cu1', name: 'عميل اختبار' } },
      { collection: 'projects', id: 'p1', op: 'upsert', baseRev: 0, set: { id: 'p1', name: 'مشروع 1' } },
      { collection: 'projects', id: 'p2', op: 'upsert', baseRev: 0, set: { id: 'p2', name: 'مشروع 2' } },
    ] })).status).toBe(200);
    await api(admin).post('/api/v1/approvals/config/document-types', { code: 'client-change-order', name: 'أمر تغيير عقد عميل', module: 'clients.contracts' }).expect(201);
  });
  afterAll(async () => t?.close());

  it('creates contracts with gap-free numbers even under concurrency; money kept at 6 decimals', async () => {
    const rs = await Promise.all([1, 2, 3, 4, 5].map(() => mk(u.sales.token)));
    rs.forEach((r) => expect(r.status).toBe(201));
    const nums = rs.map((r) => Number(r.body.code.split('-')[2])).sort((a, b) => a - b);
    expect(nums).toEqual([1, 2, 3, 4, 5]);
    expect(rs[0].body).toMatchObject({ originalValue: '100000.100000', currentValue: '100000.100000', status: 'ساري' });
    expect(rs[0].body.code).toMatch(/^CT-\d{4}-0000\d$/);
    const a = await t.ds.query(`SELECT 1 FROM document_numbers WHERE document_type = 'client-contract'`);
    expect(a.length).toBe(5);
  });

  it('validation: unknown customer/project, float-ish money, bad dates, idempotency key replay', async () => {
    expect((await mk(u.sales.token, { customerId: 'nope' })).body.code).toBe('UNKNOWN_CUSTOMER');
    expect((await mk(u.sales.token, { projectId: 'nope' })).body.code).toBe('UNKNOWN_PROJECT');
    expect((await mk(u.sales.token, { originalValue: 1000.5 })).status).toBe(400);
    expect((await mk(u.sales.token, { originalValue: '10.1234567' })).status).toBe(400);
    expect((await mk(u.sales.token, { startDate: '2026-05-01', endDate: '2026-04-01' })).body.code).toBe('BAD_DATES');
    const h = { 'idempotency-key': 'cc-replay-12345678' };
    const body = { customerId: 'cu1', projectId: 'p1', title: 'تكرار', originalValue: '5' };
    const r1 = await t.http().post(C).set(bearer(u.sales.token)).set(h).send(body);
    const r2 = await t.http().post(C).set(bearer(u.sales.token)).set(h).send(body);
    expect([r1.status, r2.status]).toEqual([201, 201]);
    expect(r2.body.id).toBe(r1.body.id);
    expect((await t.http().post(C).set(bearer(u.sales.token)).send(body)).status).toBe(400);
  });

  it('change orders: approval engine, SoD, current value via Money, approved is immutable', async () => {
    const c = (await mk(u.sales.token, { title: 'عقد الأوامر' })).body;
    const vo1 = await api(u.sales.token).post(`${C}/${c.id}/change-orders`, { title: 'زيادة', orderDate: '2026-03-01', amount: '0.20', reason: 'أعمال إضافية' });
    expect(vo1.status).toBe(201);
    expect(vo1.body).toMatchObject({ status: 'مسودة', amount: '0.200000' });
    expect(vo1.body.code).toMatch(/^VO-\d{4}-\d{5}$/);
    expect((await api(u.sales.token).post(`${C}/change-orders/${vo1.body.id}/submit`)).body.code).toBe('NO_WORKFLOW');
    // مسار اختباري: المنشئ نفسه + المعتمد في نفس المستوى (عشان نتأكد إنه مايقدرش يعتمد)
    expect((await api(admin).post('/api/v1/approvals/config/workflows', { documentType: 'client-change-order', allowSelfApproval: true, levels: [{ mode: 'ANY', approvers: [{ type: 'USER', ref: u.approver.id }] }] })).body.code).toBe('SOD_MANDATORY');
    expect((await api(admin).post('/api/v1/approvals/config/workflows', { documentType: 'client-change-order', levels: [{ mode: 'ANY', approvers: [{ type: 'USER', ref: u.sales.id }, { type: 'USER', ref: u.approver.id }] }] })).status).toBe(201);
    const s = await api(u.sales.token).post(`${C}/change-orders/${vo1.body.id}/submit`);
    expect(s.body.status).toBe('قيد الاعتماد');
    // تعديل بعد الإرسال مرفوض
    expect((await api(u.sales.token).patch(`${C}/change-orders/${vo1.body.id}`, { rev: s.body.rev, amount: '9' })).body.code).toBe('IMMUTABLE');
    expect((await api(u.sales.token).post(`/api/v1/approvals/requests/${s.body.approvalRequestId}/approve`)).body.code).toBe('SELF_APPROVAL');
    await api(u.approver.token).post(`/api/v1/approvals/requests/${s.body.approvalRequestId}/approve`).expect(200);
    const a = (await api(u.reader.token).get(`${C}/${c.id}`)).body;
    expect(a.currentValue).toBe('100000.300000'); // 100000.10 + 0.20
    expect(a.changeOrders[0]).toMatchObject({ status: 'معتمد' });
    // تخفيض 0.05
    const vo2 = (await api(u.sales.token).post(`${C}/${c.id}/change-orders`, { title: 'تخفيض', orderDate: '2026-03-02', amount: '-0.05', reason: 'حذف بند' })).body;
    const s2 = (await api(u.sales.token).post(`${C}/change-orders/${vo2.id}/submit`)).body;
    await api(u.approver.token).post(`/api/v1/approvals/requests/${s2.approvalRequestId}/approve`).expect(200);
    expect((await api(u.reader.token).get(`${C}/${c.id}`)).body.currentValue).toBe('100000.250000'); // 100000.10 + 0.20 - 0.05
    // المعتمد مابيتعدّلش ومابيتلغيش
    expect((await api(u.sales.token).patch(`${C}/change-orders/${vo1.body.id}`, { rev: 99, amount: '9' })).body.code).toBe('IMMUTABLE');
    expect((await api(u.sales.token).post(`${C}/change-orders/${vo1.body.id}/cancel`, { reason: 'غلط' })).body.code).toBe('APPROVED');
    // أمر يخلّي القيمة سالبة مرفوض عند الإرسال
    const neg = (await api(u.sales.token).post(`${C}/${c.id}/change-orders`, { title: 'كبير', orderDate: '2026-03-03', amount: '-999999', reason: 'اختبار' })).body;
    expect((await api(u.sales.token).post(`${C}/change-orders/${neg.id}/submit`)).body.code).toBe('NEGATIVE_CONTRACT');
    expect((await api(u.sales.token).post(`${C}/${c.id}/change-orders`, { title: 'صفر', orderDate: '2026-03-03', amount: '0', reason: 'اختبار' })).body.code).toBe('ZERO_AMOUNT');
    // الإلغاء بسبب — الرقم بيفضل محجوز (ملغي)
    expect((await api(u.sales.token).post(`${C}/change-orders/${neg.id}/cancel`, {})).body.code).toBe('REASON_REQUIRED');
    expect((await api(u.sales.token).post(`${C}/change-orders/${neg.id}/cancel`, { reason: 'اتلغى' })).body.status).toBe('ملغي');
    const n = await t.ds.query(`SELECT status FROM document_numbers WHERE document_id = $1`, [neg.id]);
    expect(n[0].status).toBe('cancelled');
    // العقد اللي عليه أوامر معتمدة مايتلغيش
    const cur = (await api(u.reader.token).get(`${C}/${c.id}`)).body;
    expect((await api(u.sales.token).post(`${C}/${c.id}/status`, { rev: cur.rev, status: 'ملغي', reason: 'اختبار' })).body.code).toBe('HAS_CHANGE_ORDERS');
  });

  it('rev conflicts, status transitions, rejected order stays history', async () => {
    const c = (await mk(u.sales.token, { title: 'عقد rev' })).body;
    const ok = await api(u.sales.token).patch(`${C}/${c.id}`, { rev: c.rev, title: 'معدّل', originalValue: '200000' });
    expect(ok.body).toMatchObject({ title: 'معدّل', rev: c.rev + 1, currentValue: '200000.000000' });
    expect((await api(u.sales.token).patch(`${C}/${c.id}`, { rev: c.rev, title: 'قديم' })).body.code).toBe('CONFLICT');
    expect((await api(u.sales.token).post(`${C}/${c.id}/status`, { rev: ok.body.rev, status: 'ملغي' })).body.code).toBe('REASON_REQUIRED');
    const st = await api(u.sales.token).post(`${C}/${c.id}/status`, { rev: ok.body.rev, status: 'موقوف' });
    expect(st.body.status).toBe('موقوف');
    const x = await api(u.sales.token).post(`${C}/${c.id}/status`, { rev: st.body.rev, status: 'ملغي', reason: 'تم الاتفاق' });
    expect(x.body.status).toBe('ملغي');
    expect((await api(u.sales.token).post(`${C}/${c.id}/status`, { rev: x.body.rev, status: 'ساري' })).body.code).toBe('BAD_TRANSITION');
    expect((await api(u.sales.token).post(`${C}/${c.id}/change-orders`, { title: 'زيادة', orderDate: '2026-03-03', amount: '5', reason: 'اختبار' })).body.code).toBe('CONTRACT_CLOSED');
    // رفض
    const c2 = (await mk(u.sales.token, { title: 'عقد رفض' })).body;
    const vo = (await api(u.sales.token).post(`${C}/${c2.id}/change-orders`, { title: 'زيادة', orderDate: '2026-03-03', amount: '50', reason: 'اختبار رفض' })).body;
    const s = (await api(u.sales.token).post(`${C}/change-orders/${vo.id}/submit`)).body;
    await api(u.approver.token).post(`/api/v1/approvals/requests/${s.approvalRequestId}/reject`, { comment: 'مش مطابق' }).expect(200);
    expect((await api(u.reader.token).get(`${C}/change-orders/${vo.id}`)).body.status).toBe('مرفوض');
    expect((await api(u.reader.token).get(`${C}/${c2.id}`)).body.currentValue).toBe('100000.100000');
  });

  it('permissions: 403 before 400, project scope hides out-of-scope contracts', async () => {
    const body = { customerId: 'cu1', title: 'x', originalValue: '1' };
    expect((await api(u.none.token).get(C)).status).toBe(403);
    expect((await api(u.reader.token).post(C, { bad: true })).status).toBe(403);
    expect((await api(u.reader.token).patch(`${C}/00000000-0000-4000-8000-000000000001`, {})).status).toBe(403);
    expect((await api(u.approver.token).post(C, body)).status).toBe(403);
    const c = (await mk(u.sales.token)).body; // p1
    expect((await api(u.scoped.token).get(`${C}/${c.id}`)).status).toBe(404);
    expect((await api(u.scoped.token).get(C)).body.some((x: { id: string }) => x.id === c.id)).toBe(false);
    expect((await mk(u.scoped.token)).status).toBe(403); // p1 خارج نطاقه
    expect((await mk(u.scoped.token, { projectId: 'p2' })).status).toBe(201);
    expect((await api(admin).get(`${C}?customerId=cu1`)).status).toBe(200);
  });

  it('a contract and a change order, with their edits, approval and cancellation, are each saved on one connection', async () => {
    const sales = api(u.sales.token), VO = `${C}/change-orders`, order = { title: 'زيادة', orderDate: '2026-03-01', amount: '5', reason: 'اختبار' }; let id = '';
    await onOneConnection(t, async (_, ok) => {
      const c = await ok(mk(u.sales.token)); await ok(sales.patch(`${C}/${c.id}`, { rev: c.rev, title: 'معدّل' }));
      const vo = await ok(sales.post(`${C}/${c.id}/change-orders`, order)); id = vo.id;
      await ok(sales.patch(`${VO}/${id}`, { rev: vo.rev, amount: '6' }));
      const sent = await ok(sales.post(`${VO}/${id}/submit`));
      await ok(api(u.approver.token).post(`/api/v1/approvals/requests/${sent.approvalRequestId}/approve`));
      await ok(sales.post(`${VO}/${(await ok(sales.post(`${C}/${c.id}/change-orders`, order))).id}/cancel`, { reason: 'تجربة' }));
      const now = await ok(sales.get(`${C}/${c.id}`)); expect(now.currentValue).toBe('100006.100000');
      await ok(sales.post(`${C}/${c.id}/status`, { rev: now.rev, status: 'موقوف' }));
    });
    // سطر التدقيق بيتكتب مرة واحدة بعد ما الاعتماد يتحفظ
    expect(await t.ds.query(`SELECT username, details FROM audit_log WHERE action = 'client-contract.change-order.approved' AND entity_id = $1`, [id])).toEqual([{ username: 'cc_approver', details: { amount: '6.000000', newValue: '100006.100000' } }]);
  });
});
