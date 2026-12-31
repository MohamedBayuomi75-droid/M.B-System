import { adminToken, bearer, createTestApp, newUser, sync, TestApp } from './app';

/**
 * مراجعة الإعدادات م2: قواعد العمل ومدد التنبيهات بتتقري من الإعدادات فعلًا في الحسابات (المستحقات والمعدات والإجازات وسن المعاش والأرشيف)،
 * والتغيير المؤرّخ مابيلمسش الشهور اللي قبله، وبيانات الشركة بتوصل للطباعة. بيانات مصطنعة.
 */
describe('settings review: work rules, alert periods and company data really reach the calculations', () => {
  let t: TestApp;
  let admin: string;
  let n = 0;
  const S = '/api/v1/settings/work-rules', C = '/api/v1/settings/company', P = '/api/v1/brand/print';
  const up = (collection: string, id: string, set: Record<string, unknown>) => ({ collection, id, op: 'upsert', baseRev: 0, set: { id, ...set } });
  const get = async (p: string) => (await t.http().get(p).set(bearer(admin)).expect(200)).body;
  const post = (p: string, b: object) => t.http().post(p).set(bearer(admin)).set('Idempotency-Key', `wre-key-${++n}`).send(b);
  const rules = async (set: Record<string, unknown>) => (await t.http().put(S).set(bearer(admin)).send({ rev: (await get(S)).rev, ...set }).expect(200)).body;
  const absent = (id: string, date: string) => up('attendance', id, { employeeId: 'e1', date, status: 'absent', days: 1 });
  const due = async (from: string, to: string) => (await get(`/api/v1/dues/table?tab=employees&from=${from}&to=${to}`)).rows.find((r: { id: string }) => r.id === 'e1').baseDue;

  beforeAll(async () => {
    t = await createTestApp();
    admin = await adminToken(t);
    expect((await sync(t, admin, { changes: [
      up('employees', 'e1', { code: 'EMP-001', name: 'موظف تجريبي', status: 'active', salary: 6000, hireDate: '2025-01-01' }),
      up('workers', 'w1', { code: 'WRK-001', name: 'عامل تجريبي', status: 'active', workerType: 'company', birthDate: '1971-01-01' }),
      up('equipment', 'q1', { code: 'EQ-001', name: 'لودر', status: 'active', dailyCost: 1000 }),
      absent('a1', '2026-03-03'), absent('a2', '2026-04-05'),
      up('equipmentDaily', 'd1', { equipmentId: 'q1', date: '2026-03-02', kind: 'idle', days: 1 }), up('equipmentDaily', 'd2', { equipmentId: 'q1', date: '2026-04-02', kind: 'idle', days: 1 }),
    ] })).status).toBe(200);
  });
  afterAll(async () => t?.close());

  it('dated rules: absence deduction, work days and equipment idle cost change from their date only', async () => {
    const before = [await due('2026-03-01', '2026-03-31'), await due('2026-04-01', '2026-04-30')];
    expect(before[0]).toBe(before[1]);
    await rules({ from: '2026-04-01', employeeSalaryMode: 'deductAbsence', workDaysPerMonth: 30, equipmentIdlePercent: 20 });
    expect(await due('2026-03-01', '2026-03-31')).toBe(before[0]);
    expect(Number(before[1]) - Number(await due('2026-04-01', '2026-04-30'))).toBeCloseTo(6000 / 30, 6); // غياب يوم بمعدل 30 يوم
    const cost = async (id: string) => Number((await get(`/api/v1/equipment/daily/${id}`)).cost);
    expect([await cost('d1'), await cost('d2')]).toEqual([500, 200]);
  });

  it('instant rules: leave balance, Fridays, retirement age and the default fuel price', async () => {
    const bal = async () => JSON.stringify((await get('/api/v1/leaves/balances')).balances.e1);
    expect(await bal()).toContain('21');
    const ask = async () => (await post('/api/v1/leaves', { personKind: 'employee', personId: 'e1', type: 'annual', from: '2026-05-01', to: '2026-05-08', days: '', reason: '' }).expect(201)).body.days; // جمعتين
    expect(await ask()).toBe(8);
    const retire = async () => JSON.stringify(await get('/api/v1/workers')).includes('"retirement') && JSON.stringify((await get('/api/v1/workers')).retirement ?? '').includes('عامل تجريبي');
    expect(await retire()).toBe(false);
    await rules({ defaultLeaveDays: 30, leaveExcludeFridays: true, retirementAge: 50, defaultFuelPrice: '15.75' });
    expect(await bal()).toContain('30');
    expect(await ask()).toBe(6);
    expect(await retire()).toBe(true);
    expect((await get('/api/v1/equipment/form-options')).defaultFuelPrice).toBe(15.75);
    const d = await post('/api/v1/equipment/daily', { equipmentId: 'q1', date: '2026-05-02', kind: 'work', days: '1', project: 'مشروع', fuelLiters: '10' });
    expect([d.status, d.body.message]).toEqual([201, undefined]);
    expect(Number((await get(`/api/v1/equipment/daily/${d.body.id}`)).fuelPrice)).toBe(15.75);
  });

  it('rejects bad values and hides everything from users without the permission (403 before 400)', async () => {
    const rev = (await get(S)).rev;
    for (const bad of [{ equipmentIdlePercent: 101, from: '2030-01-01' }, { workDaysPerMonth: 20 }, { retirementAge: 20 }, { defaultLeaveDays: 0 }, { defaultFuelPrice: '-1' }]) expect((await t.http().put(S).set(bearer(admin)).send({ rev, ...bad })).status).toBe(400);
    const hr = await newUser(t, admin, 'wre_hr', 'hr');
    expect((await t.http().put(S).set(bearer(hr.token)).send({ nope: 1 })).status).toBe(403);
    expect((await t.http().put('/api/v1/alerts/thresholds').set(bearer(hr.token)).send({ nope: 1 })).status).toBe(403);
  });

  it('alert periods come from the settings, for every reader', async () => {
    const T = '/api/v1/alerts/thresholds';
    const day = (d: number) => new Date(Date.now() + d * 86400000).toISOString().slice(0, 10);
    expect(await get('/api/v1/alerts/periods')).toMatchObject({ archiveSoonDays: 30, archiveLaterDays: 60, guaranteeSoonDays: 30, chequeSoonDays: 7 });
    expect((await sync(t, admin, { changes: [up('workers', 'w2', { code: 'WRK-002', name: 'بطاقة قربت', status: 'active', idCardExpiry: day(40) })] })).status).toBe(200);
    const listed = async () => (await get('/api/v1/alerts')).rows.some((x: { key: string }) => x.key === 'person-doc:workers:w2:idCardExpiry');
    expect(await listed()).toBe(false);
    const cur = await get(T);
    await t.http().put(T).set(bearer(admin)).send({ rev: cur.rev, docSoonDays: 45, archiveSoonDays: 10 }).expect(200);
    expect(await listed()).toBe(true);
    const hr = await newUser(t, admin, 'wre_hr2', 'hr');
    expect((await t.http().get('/api/v1/alerts/periods').set(bearer(hr.token)).expect(200)).body.archiveSoonDays).toBe(10);
  });

  it('company data reaches the printed header for any signed-in user, and nothing private leaks to /brand', async () => {
    const { rev } = await get(C);
    await t.http().put(C).set(bearer(admin)).send({ rev, companyName: 'شركة تجريبية', companyNameEn: 'Demo Co', companyCommercialRegister: '1122', companyPrintFooter: 'تذييل' }).expect(200);
    const hr = await newUser(t, admin, 'wre_hr3', 'hr');
    const p = (await t.http().get(P).set(bearer(hr.token)).expect(200)).body;
    expect(p).toMatchObject({ companyName: 'شركة تجريبية', companyNameEn: 'Demo Co', companyCommercialRegister: '1122', companyPrintFooter: 'تذييل' });
    expect((await t.http().get(P)).status).toBe(401);
    expect(Object.keys((await t.http().get('/api/v1/brand').set(bearer(hr.token)).expect(200)).body)).toEqual(['companyName']);
    const papers = await get('/api/v1/settings/company-papers');
    expect([papers.allowed, papers.papers.length]).toEqual([true, 2]);
  });
});
