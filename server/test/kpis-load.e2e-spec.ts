import { adminToken, bearer, createTestApp, newUser, sync, TestApp } from './app';

/**
 * 11.8: مشاركة الحساب جوه تحميل اللوحة الواحد (x-load-id) — أمان المشاركة:
 *  - أي كتابة بعد أول طلب بتظهر في الطلب اللي بعده حتى بنفس المعرّف (جيل الكتابة في المفتاح).
 *  - مستخدم تاني بنفس المعرّف مابياخدش نتايج المستخدم الأول (المفتاح فيه المستخدم ونطاقه).
 *  - معرّف مش صالح بيتجاهل (الطلب بيتحسب عادي).
 */
describe('11.8 dashboard load sharing (x-load-id)', () => {
  let t: TestApp;
  let admin: string;
  const up = (id: string, set: Record<string, unknown>) => ({ collection: 'projects', id, op: 'upsert', baseRev: 0, set: { id, ...set } });
  beforeAll(async () => {
    t = await createTestApp();
    admin = await adminToken(t);
    const r = await sync(t, admin, { changes: [up('pA', { code: 'PRJ-A', name: 'مشروع أ', status: 'active' }), up('pB', { code: 'PRJ-B', name: 'مشروع ب', status: 'active' })] });
    if (r.status !== 200) throw new Error(`seed ${r.status}`);
  }, 60_000);
  afterAll(async () => t?.close());

  const k01 = async (tok: string, load: string) => {
    const r = await t.http().get('/api/v1/kpis?ids=K-01').set({ ...bearer(tok), 'x-load-id': load });
    expect(r.status).toBe(200);
    return (r.body.kpis.find((k: { kpiId: string }) => k.kpiId === 'K-01')?.values ?? null) as { total: number } | null;
  };

  it('a write inside the same load is visible right away', async () => {
    const L = 'load-write-0001';
    expect((await k01(admin, L))?.total).toBe(2);
    const r = await sync(t, admin, { changes: [up('pC', { code: 'PRJ-C', name: 'مشروع ج', status: 'active' })] });
    expect(r.status).toBe(200);
    expect((await k01(admin, L))?.total).toBe(3);
  });

  it('another user with the same load id gets their own (scoped) numbers', async () => {
    const L = 'load-users-0001';
    expect((await k01(admin, L))?.total).toBe(3);
    const pm = (await newUser(t, admin, 'ld_pm', 'projectManager', { projectScope: ['pA'] })).token;
    expect((await k01(pm, L))?.total).toBe(1);
  });

  it('an invalid load id is ignored', async () => {
    expect((await k01(admin, 'bad id with spaces!'))?.total).toBe(3);
  });
});
