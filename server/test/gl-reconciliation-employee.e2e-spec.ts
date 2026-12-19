import { adminToken, bearer, createTestApp, sync, TestApp } from './app';

/** المطابقة: رصيد الموظف الشهري بيتحسب بنفس شهور محرك الاستحقاق (مش شهر واحد) — مفيش فرق مش مفسّر */
describe('reconciliation: employee salary months', () => {
  let t: TestApp;
  let admin: string;

  beforeAll(async () => {
    t = await createTestApp();
    admin = await adminToken(t);
    const up = (collection: string, id: string, set: Record<string, unknown>) => ({ collection, id, op: 'upsert', baseRev: 0, set: { id, ...set } });
    expect((await sync(t, admin, { changes: [
      up('employees', 'e1', { name: 'موظف شهري', code: 'EMP-001', salary: 10000, hireDate: '2020-01-01' }),
      up('attendance', 'at1', { employeeId: 'e1', date: '2027-01-05', status: 'present' }),
    ] })).status).toBe(200);
  });
  afterAll(async () => { await t.close(); });

  it('three months of salary on the subledger match the simulated accruals', async () => {
    const r = (await t.http().get('/api/v1/gl/posting/reconciliation?asOf=2027-03-31').set(bearer(admin))).body;
    const row = r.people.rows.find((x: { partyId: string }) => x.partyId === 'e1');
    expect(row).toBeTruthy();
    expect(row.subledger).toBe('30000.00');
    expect(row.unposted).toBe('30000.00');
    expect(row.unexplained).toBe('0.00');
    expect(row.ok).toBe(true);
  });

  it('accrual batch cannot start before the first month with dues data', async () => {
    const r = await t.http().post('/api/v1/gl/posting/batches').set(bearer(admin)).set('Idempotency-Key', 'early-accrual-key-1').send({ docType: 'labor-accrual', dateFrom: '2020-01-01', dateTo: '2027-03-31' });
    expect(r.status).toBe(400);
    expect(r.body.code).toBe('BEFORE_FIRST_DATA');
  });
});
