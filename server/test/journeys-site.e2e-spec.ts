import { adminToken, bearer, createTestApp, newUser, sync, TestApp } from './app';

/**
 * 12.2 — رحلات الموقع (DEC-0152 د-1): العمالة ← التكلفة، والمعدات ← التكلفة، كلها من الـ API زي ما المستخدم بيعمل:
 *  عامل جديد ← يومية ← المستحق (F-08) ← صرف ← تكلفة المشروع ← مؤشر العمالة والمستحق؛ ومعدة ← يومية تشغيل ← تكلفة المشروع ← مؤشر المعدات؛
 *  ومسارات الفشل: صلاحية، وصرف فوق المستحق، وتكرار بنفس المفتاح، ومشروع فاضي.
 */
describe('12.2 journeys: site labor and equipment to project cost', () => {
  let t: TestApp;
  let admin: string;
  let viewer: string;
  let k = 0;
  const post = (path: string, body: Record<string, unknown>, tok = admin, key = `site-key-${++k}`) => t.http().post(path).set(bearer(tok)).set('Idempotency-Key', key).send(body);
  const get = async (path: string, tok = admin) => { const r = await t.http().get(path).set(bearer(tok)); expect([path, r.status]).toEqual([path, 200]); return r.body; };
  const kpis = async (qs: string) => Object.fromEntries((await get(`/api/v1/kpis${qs}`)).kpis.map((x: { kpiId: string }) => [x.kpiId, x]));
  const PRJ = 'مشروع النخيل';
  const cost = async () => get(`/api/v1/project-cost/one?name=${encodeURIComponent(PRJ)}`);
  let wid = '', qid = '';

  beforeAll(async () => {
    t = await createTestApp();
    admin = await adminToken(t);
    viewer = (await newUser(t, admin, 'site_viewer', 'viewer')).token;
    expect((await sync(t, admin, { changes: [{ collection: 'projects', id: 'pN', op: 'upsert', baseRev: 0, set: { id: 'pN', name: PRJ, code: 'PRJ-009', status: 'active', budget: 100000 } }] })).status).toBe(200);
    expect((await cost()).new.total).toBe('0');
  });
  afterAll(async () => t?.close());

  it('labor: worker → daily → due → pay → project cost and KPIs', async () => {
    expect((await post('/api/v1/workers', { workerType: 'temporary', name: 'عامل الرحلة', dailyWage: '300' }, viewer)).status).toBe(403);
    const w = await post('/api/v1/workers', { workerType: 'temporary', name: 'عامل الرحلة', dailyWage: '300' });
    expect(w.status).toBe(201);
    wid = w.body.id;
    expect((await post('/api/v1/dailies', { personType: 'worker', personId: wid, date: '2027-02-01', days: '1', project: '' })).body.message).toBe('اختر المشروع');
    for (const [date, extra] of [['2027-02-01', {}], ['2027-02-02', { status: 'half' }], ['2027-02-03', { days: '1.5' }]] as const) {
      const r = await post('/api/v1/dailies', { personType: 'worker', personId: wid, date, days: '1', project: PRJ, ...extra });
      expect([date, r.status]).toEqual([date, 201]);
    }
    // F-08: 300 + 150 + 450 = 900
    const due = async () => (await get('/api/v1/dues/table?tab=workers')).rows.find((r: { id: string }) => r.id === wid);
    // D-0021: من غير خانة الأجر، الأجر = أجر العامل (300)
    expect((await due()).bal).toBe('900');
    expect((await post('/api/v1/dues/pay', { mode: 'pay', personType: 'worker', personId: wid, payKind: 'daily', date: '2027-02-04', lines: [{ item: 'دفع يوميات', amount: '5000' }] })).body.code).toBe('OVER_BALANCE');
    const key = 'site-pay-fixed-key-1';
    const pay = { mode: 'pay', personType: 'worker', personId: wid, payKind: 'daily', date: '2027-02-04', lines: [{ item: 'دفع يوميات', amount: '600' }] };
    expect((await post('/api/v1/dues/pay', pay, admin, key)).status).toBe(201);
    expect((await post('/api/v1/dues/pay', pay, admin, key)).headers['idempotent-replay']).toBe('true');
    expect((await due()).bal).toBe('300');
    const c = await cost();
    expect(c.new.labor).toBe('900');
    const K = await kpis('?from=2027-02-01&to=2027-02-28');
    expect([c.new.total, c.new.pendingDailies]).toEqual(['900', 0]);
    expect(K['K-13'].values).toMatchObject({ activeWorkers: 1, attendanceDays: 3 });
    expect(K['K-14'].values).toMatchObject({ workers: '300.00', total: '300.00' }); // المستحق = 900 − 600
    expect(K['K-05'].values).toMatchObject({ total: '900.00', projects: 1 });
  });

  it('equipment: equipment → daily run → project cost and KPI', async () => {
    const e = await post('/api/v1/equipment', { code: 'EQ-001', type: '__core_eq_trucks__', carType: 'لودر', status: 'working', ownership: 'owned' });
    expect(e.status).toBe(201);
    qid = e.body.id;
    expect((await post('/api/v1/equipment/daily', { equipmentId: qid, date: '2027-02-05', project: PRJ }, viewer)).status).toBe(403);
    const d = await post('/api/v1/equipment/daily', { equipmentId: qid, date: '2027-02-05', project: PRJ, days: '1', dailyCost: '1000', fuelLiters: '20', fuelPrice: '15', hours: '8' });
    expect(d.status).toBe(201);
    const c = await cost();
    const K = await kpis('?from=2027-02-01&to=2027-02-28');
    // يومية 1000 + وقود 20 × 15 = 1300، وبتدخل تكلفة المشروع والمؤشرات بنفس الرقم
    expect([d.body.cost, c.new.equip, c.new.labor, c.new.total]).toEqual(['1300', '1300', '900', '2200']);
    expect(K['K-15'].values).toMatchObject({ operated: 1, hours: 8, cost: '1300.00' });
    expect(K['K-05'].values.total).toBe('2200.00');
    expect((await get(`/api/v1/equipment/${qid}`)).totalHours).toBe(8);
  });
});
