import { adminToken, bearer, createTestApp, TestApp } from './app';

/** نافذة التعديل ما بتغيّرش القسم ولا النوع ولا الأجر (قرار 2026-12-13) — طلب التغيير الوظيفي بس. بيانات صناعية */
describe('edit window cannot change department or wage', () => {
  let t: TestApp;
  let admin: string;
  const post = (url: string, body: object) => t.http().post(url).set(bearer(admin)).set('Idempotency-Key', `key-${Math.random()}`).send(body);
  const patch = (url: string, body: object) => t.http().patch(url).set(bearer(admin)).send(body);

  beforeAll(async () => {
    t = await createTestApp();
    admin = await adminToken(t);
  });
  afterAll(async () => t?.close());

  it('worker: wage and type are locked, other fields and resignation still save', async () => {
    const w = (await post('/api/v1/workers', { name: 'عامل قفل', workerType: 'temporary', dailyWage: '200' })).body;
    const url = `/api/v1/workers/${w.id}`;
    const base = { name: 'عامل قفل', workerType: 'temporary', dailyWage: '200' };
    const bad = await patch(url, { ...base, dailyWage: '300', rev: w.rev });
    expect(bad.status).toBe(403);
    expect(bad.body.code).toBe('USE_CHANGE_REQUEST');
    expect((await patch(url, { ...base, workerType: 'company', salary: '5000', rev: w.rev })).body.code).toBe('USE_CHANGE_REQUEST');
    const ok = await patch(url, { ...base, phone: '0100', rev: w.rev });
    expect(ok.status).toBe(200);
    expect((await patch(url, { ...base, status: 'resigned', rev: ok.body.rev })).status).toBe(200);
  });

  it('employee and supervisor: salary, wage and department are locked', async () => {
    const d = (await post('/api/v1/employee-departments', { name: 'الحسابات' })).body;
    const e = (await post('/api/v1/employees', { name: 'موظف قفل', salary: '6000' })).body;
    const url = `/api/v1/employees/${e.id}`;
    expect((await patch(url, { name: 'موظف قفل', salary: '7000', rev: e.rev })).body.code).toBe('USE_CHANGE_REQUEST');
    expect((await patch(url, { name: 'موظف قفل', salary: '6000', departmentId: d.id, rev: e.rev })).body.code).toBe('USE_CHANGE_REQUEST');
    const ok = await patch(url, { name: 'موظف قفل', salary: '6000', departmentId: '__core_employees__', phone: '0100', rev: e.rev });
    expect(ok.status).toBe(200);

    const s = (await post('/api/v1/supervisors', { name: 'مشرف قفل', dailyWage: '400' })).body;
    expect((await patch(`/api/v1/supervisors/${s.id}`, { name: 'مشرف قفل', dailyWage: '500', rev: s.rev })).body.code).toBe('USE_CHANGE_REQUEST');
    expect((await patch(`/api/v1/supervisors/${s.id}`, { name: 'مشرف قفل', dailyWage: '400', rev: s.rev })).status).toBe(200);
  });
});
