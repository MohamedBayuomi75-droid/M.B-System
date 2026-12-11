import { adminToken, bearer, createTestApp, sync, TestApp } from './app';

/**
 * باك لوج #11 — فرض «الطرف الموقوف» على باقي المعاملات: تسجيل أو اعتماد معاملة جديدة على طرف موقوف = 409 PARTY_INACTIVE،
 * وإعادة التفعيل بترجّع الشغل؛ والتاريخ القديم ما بيتلمسش. بيانات اختبار وهمية بس.
 * الإيقاف بيتحط بـ SQL مباشرة هنا لأن إيقاف طرف عليه عقد ساري/رصيد مفتوح ممنوع أصلاً (وده مختبر في party-status).
 */
describe('backlog #11 inactive party enforcement', () => {
  let t: TestApp;
  let admin: string;
  let k = 0;
  const post = (p: string, b: Record<string, unknown> = {}) => t.http().post(p).set(bearer(admin)).set('Idempotency-Key', `pa-test-key-${Date.now()}-${++k}`).send(b);
  const up = (collection: string, id: string, set: object) => ({ collection, id, op: 'upsert', baseRev: 0, set: { id, ...set } });
  const stop = (kind: string, id: string) => t.ds.query(`INSERT INTO party_deactivations (kind, entity_id, reason, deactivated_by) VALUES ($1, $2, 'اختبار إيقاف', 'test')`, [kind, id]);
  const resume = (kind: string, id: string) => t.ds.query(`UPDATE party_deactivations SET reactivated_at = now(), reactivated_by = 'test', reactivate_reason = 'اختبار' WHERE kind = $1 AND entity_id = $2 AND reactivated_at IS NULL`, [kind, id]);
  const inactive = (r: { status: number; body: { code?: string } }) => [r.status, r.body.code];
  const BLOCKED = [409, 'PARTY_INACTIVE'];

  beforeAll(async () => {
    t = await createTestApp();
    admin = await adminToken(t);
    expect((await sync(t, admin, { changes: [
      up('clients.customers', 'cu1', { name: 'عميل نشط ثم موقوف' }),
      up('projects', 'p1', { name: 'مشروع الاختبار', code: 'PRJ-1' }),
      up('workers', 'w1', { code: 'WRK-1', name: 'عامل', status: 'active', dailyWage: 200 }),
      up('supervisors', 'sv1', { code: 'SUP-1', name: 'مشرف', status: 'active', dailyWage: 300 }),
      up('drivers', 'd1', { code: 'DRV-1', name: 'سواق', status: 'active', dailyWage: 250 }),
      up('employees', 'e1', { code: 'EMP-1', name: 'موظف', status: 'active', leaveBalance: 30 }),
    ] })).status).toBe(200);
  });
  afterAll(async () => t?.close());

  it('customer: collections, guarantees, CRM, BOQ/surveys and certificates are refused while stopped, work again after reactivation', async () => {
    // مستند سابق (قبل الإيقاف): عقد + مستخلص مسودة — لازم يفضلوا موجودين، والإرسال بعد الإيقاف يتمنع
    const contract = (await post('/api/v1/client-contracts', { customerId: 'cu1', projectId: 'p1', title: 'عقد', originalValue: '1000000', retentionPct: '10' })).body.id;
    const draft = (await post('/api/v1/client-certificates', { contractId: contract, certDate: '2027-03-01', currentWorks: '1000' })).body;
    expect(draft.status).toBe('مسودة');
    await stop('customer', 'cu1');
    const calls: [string, () => Promise<{ status: number; body: { code?: string } }>][] = [
      ['collection', () => post('/api/v1/client-collections', { customerId: 'cu1', collectionDate: '2027-03-02', amount: '10', method: 'نقدي' })],
      ['guarantee', () => post('/api/v1/client-guarantees', { customerId: 'cu1', type: 'أخرى', amount: '10', issueDate: '2027-03-01' })],
      ['opportunity', () => post('/api/v1/client-crm/opportunities', { customerId: 'cu1', title: 'فرصة' })],
      ['activity', () => post('/api/v1/client-crm/activities', { customerId: 'cu1', channel: 'اتصال', activityDate: '2027-03-01', note: 'متابعة' })],
      ['boq', () => post('/api/v1/client-boqs', { customerId: 'cu1', projectId: 'p1', title: 'مقايسة', items: [{ code: 'A', name: 'بند', qty: '1', price: '1' }] })],
      ['survey', () => post('/api/v1/client-surveys', { customerId: 'cu1', projectId: 'p1', items: [{ code: 'A', name: 'بند', qty: '1', price: '1' }] })],
      ['certificate', () => post('/api/v1/client-certificates', { contractId: contract, certDate: '2027-04-01', currentWorks: '500' })],
      ['submit certificate', () => post(`/api/v1/client-certificates/${draft.id}/submit`)],
      ['contract', () => post('/api/v1/client-contracts', { customerId: 'cu1', projectId: 'p1', title: 'عقد تاني', originalValue: '1', retentionPct: '0' })],
    ];
    for (const [name, call] of calls) expect([name, ...inactive(await call())]).toEqual([name, ...BLOCKED]);
    // التاريخ القديم لسه موجود
    expect((await t.http().get(`/api/v1/client-certificates/${draft.id}`).set(bearer(admin))).body.status).toBe('مسودة');
    await resume('customer', 'cu1');
    expect((await calls[0][1]()).status).toBe(201);
    expect((await calls[1][1]()).status).toBe(201);
    expect((await calls[2][1]()).status).toBe(201);
  });

  it.each([
    ['worker', 'w1', () => post('/api/v1/dailies', { personType: 'worker', personId: 'w1', date: '2027-03-03', days: '1', project: 'مشروع الاختبار' })],
    ['supervisor', 'sv1', () => post('/api/v1/dailies', { personType: 'supervisor', personId: 'sv1', date: '2027-03-03', days: '1', project: 'مشروع الاختبار' })],
    ['driver', 'd1', () => post('/api/v1/dailies', { personType: 'driver', personId: 'd1', date: '2027-03-03', days: '1', project: 'مشروع الاختبار' })],
    ['employee', 'e1', () => post('/api/v1/attendance', { employeeId: 'e1', date: '2027-03-03', status: 'present' })],
    ['employee', 'e1', () => post('/api/v1/leaves', { personKind: 'employee', personId: 'e1', type: 'annual', from: '2027-05-01', to: '2027-05-02' })],
    ['worker', 'w1', () => post('/api/v1/leaves', { personKind: 'worker', personId: 'w1', type: 'annual', from: '2027-05-01', to: '2027-05-02' })],
    ['worker', 'w1', () => post('/api/v1/costs', { personKind: 'worker', personId: 'w1', date: '2027-03-03', project: 'مشروع الاختبار', section: 'مواقع', lines: [{ item: 'مواصلات', amount: '75' }] })],
    ['driver', 'd1', () => post('/api/v1/costs', { personKind: 'driver', personId: 'd1', date: '2027-03-03', project: 'مشروع الاختبار', section: 'مواقع', lines: [{ item: 'وقود', amount: '75' }] })],
  ])('person (%s %s): record refused while stopped, accepted after reactivation', async (kind, id, call) => {
    await stop(kind, id);
    expect(inactive(await call())).toEqual(BLOCKED);
    await resume(kind, id);
    expect((await call()).status).toBe(201);
  });

  it('leave approval for a person stopped after the request is refused; rejecting still works; history intact', async () => {
    const lv = (await post('/api/v1/leaves', { personKind: 'employee', personId: 'e1', type: 'annual', from: '2027-06-01', to: '2027-06-02' })).body;
    await stop('employee', 'e1');
    expect(inactive(await post(`/api/v1/leaves/${lv.id}/approve`, { rev: lv.rev }))).toEqual(BLOCKED);
    expect((await post(`/api/v1/leaves/${lv.id}/reject`, { rev: lv.rev })).status).toBe(200);
    const [{ n }] = await t.ds.query(`SELECT count(*)::int AS n FROM party_deactivations WHERE kind = 'employee' AND entity_id = 'e1'`);
    expect(n).toBeGreaterThanOrEqual(1);
    await resume('employee', 'e1');
  });

  it('a stopped party of another kind does not block unrelated people (customer id equal to a worker id)', async () => {
    await stop('customer', 'w1');
    expect((await post('/api/v1/dailies', { personType: 'worker', personId: 'w1', date: '2027-03-09', days: '1', project: 'مشروع الاختبار' })).status).toBe(201);
    await resume('customer', 'w1');
  });
});
