import { adminToken, bearer, createTestApp, sync, TestApp } from './app';

/**
 * 11.8 (DEC-0150 د-12): اختبار الحجم — بيانات تجريبية **10 أضعاف حجم الإنتاج** (حوالي 1,800 عامل، و9,000 يومية، و300 مشروع، ومعاهم الموردين
 * والمخازن والمعدات والمصروفات)، واللوحة كاملة (المؤشرات + المالية + الاعتمادات + التنبيهات بالتوازي، زي ما الشاشة بتطلبها) **في أقل من ثانيتين**.
 * الأسماء والأرقام مولّدة (مفيش بيانات حقيقية). الأزمنة بتتطبع في اللوج (median من 3 مرات بعد تسخين).
 */
describe('11.8 dashboard volume (x10 production)', () => {
  let t: TestApp;
  let admin: string;
  const LIMIT_MS = 2000;
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const shift = (d: number) => new Date(Date.parse(`${today}T12:00:00Z`) + d * 86400000).toISOString().slice(0, 10);
  const up = (collection: string, id: string, set: Record<string, unknown>) => ({ collection, id, op: 'upsert', baseRev: 0, set: { id, ...set } });
  const pad = (n: number, w = 4) => String(n).padStart(w, '0');
  const N = { projects: 300, workers: 1800, supervisors: 60, drivers: 40, employees: 150, attendance: 9000, suppliers: 200, invoices: 3000, payments: 1500, items: 400, movements: 4000, equipment: 80, equipmentDaily: 2400, expenses: 3000, leaves: 400 };
  const timings: Record<string, number> = {};

  beforeAll(async () => {
    t = await createTestApp();
    admin = await adminToken(t);
    const pName = (i: number) => `مشروع تجريبي ${pad(i)}`;
    const rows: unknown[] = [];
    for (let i = 0; i < N.projects; i++) rows.push(up('projects', `p${i}`, { code: `PRJ-${pad(i)}`, name: pName(i), status: i % 7 ? 'active' : 'completed', value: 100000 + i * 1000, budget: 50000 + (i % 13) * 4000, progress: i % 100, end: shift((i % 60) - 30) }));
    for (let i = 0; i < N.supervisors; i++) rows.push(up('supervisors', `s${i}`, { code: `SUP-${pad(i)}`, name: `مشرف تجريبي ${i}`, status: 'active', dailyWage: 400 }));
    for (let i = 0; i < N.workers; i++) rows.push(up('workers', `w${i}`, { code: `WRK-${pad(i)}`, name: `عامل تجريبي ${i}`, status: 'active', workerType: 'temporary', dailyWage: 200 + (i % 10) * 10, supervisorId: `s${i % N.supervisors}`, project: pName(i % N.projects), idCardExpiry: shift((i % 400) - 20) }));
    for (let i = 0; i < N.drivers; i++) rows.push(up('drivers', `d${i}`, { code: `DRV-${pad(i)}`, name: `سواق تجريبي ${i}`, status: 'active', dailyWage: 300, licenseExpiry: shift((i % 200) - 10) }));
    for (let i = 0; i < N.employees; i++) rows.push(up('employees', `m${i}`, { code: `EMP-${pad(i)}`, name: `موظف تجريبي ${i}`, status: 'active', salary: 6000 }));
    for (let i = 0; i < N.attendance; i++) { const w = i % N.workers; rows.push(up('workerAttendance', `a${i}`, { personType: 'worker', personId: `w${w}`, workerId: `w${w}`, date: shift(-(i % 60)), status: i % 11 ? 'present' : 'absent', days: i % 11 ? 1 : 0, dayWage: 250, project: pName(w % N.projects), deduction: 0 })); }
    for (let i = 0; i < N.suppliers; i++) rows.push(up('ledger.suppliers', `sp${i}`, { name: `مورد تجريبي ${i}` }));
    for (let i = 0; i < N.invoices; i++) rows.push(up('ledger.invoices', `i${i}`, { supplierId: `sp${i % N.suppliers}`, invoiceNo: `F-${pad(i, 5)}`, date: shift(-(i % 300)), project: pName(i % N.projects), totalInvoice: 1000 + (i % 50) * 100, netInvoice: 1000 + (i % 50) * 100, isReturn: false }));
    for (let i = 0; i < N.payments; i++) rows.push(up('ledger.payments', `y${i}`, { supplierId: `sp${i % N.suppliers}`, date: shift(-(i % 200)), amount: 500, direction: 'pay', invoiceId: `i${i * 2}` }));
    for (let i = 0; i < N.items; i++) rows.push(up('warehouses.items', `it${i}`, { code: `ITM-${pad(i)}`, name: `صنف تجريبي ${i}`, unit: 'قطعة', minQty: i % 3 ? 0 : 50 }));
    rows.push(up('warehouses.locations', 'l1', { name: 'المخزن الرئيسي' }), up('warehouses.locations', 'l2', { name: 'مخزن الموقع' }));
    for (let i = 0; i < N.movements; i++) rows.push(up('warehouses.movements', `MV-${pad(i, 5)}`, { type: Math.floor(i / N.items) % 4 === 3 ? 'out' : 'in', itemId: `it${i % N.items}`, locationId: 'l1', qty: 5, date: shift(-(i % 120)) }));
    for (let i = 0; i < N.equipment; i++) rows.push(up('equipment', `e${i}`, { code: `EQ-${pad(i)}`, name: `معدة تجريبية ${i}`, status: i % 9 ? 'working' : 'maintenance', dailyCost: 1000 }));
    for (let i = 0; i < N.equipmentDaily; i++) rows.push(up('equipmentDaily', `ed${i}`, { equipmentId: `e${i % N.equipment}`, date: shift(-(i % 60)), project: pName(i % N.projects), kind: i % 5 ? 'work' : 'idle', hours: i % 5 ? 8 : 0, days: 1 }));
    for (let i = 0; i < N.expenses; i++) rows.push(up('expenses', `x${i}`, { date: shift(-(i % 90)), project: pName(i % N.projects), amount: 300 + (i % 20) * 50, type: 'نثريات', notes: '' }));
    for (let i = 0; i < N.leaves; i++) rows.push(up('leaves', `lv${i}`, { personKind: 'worker', personId: `w${i}`, type: 'annual', status: i % 4 ? 'approved' : 'pending', from: shift((i % 40) - 20), to: shift((i % 40) - 18) }));
    const t0 = Date.now();
    for (let k = 0; k < rows.length; k += 2500) {
      const r = await sync(t, admin, { changes: rows.slice(k, k + 2500) });
      if (r.status !== 200) throw new Error(`seed ${k}: ${r.status} ${JSON.stringify(r.body).slice(0, 300)}`);
    }
    timings.seed = Date.now() - t0;
    timings.records = rows.length;
  }, 600_000);
  afterAll(async () => {
    // eslint-disable-next-line no-console
    console.log('11.8 volume timings (ms):', JSON.stringify(timings));
    await t?.close();
  });

  const get = async (p: string, h: Record<string, string> = {}) => { const r = await t.http().get(p).set({ ...bearer(admin), ...h }); expect([p, r.status]).toEqual([p, 200]); return r.body; };
  /** تسخين مرة، وبعدين median من 3 */
  const median = async (label: string, f: () => Promise<unknown>) => {
    await f();
    const xs: number[] = [];
    for (let i = 0; i < 3; i++) { const t0 = Date.now(); await f(); xs.push(Date.now() - t0); }
    xs.sort((a, b) => a - b);
    timings[label] = xs[1];
    return xs[1];
  };

  it('the data is really x10 (counts from the source screens)', async () => {
    const K = Object.fromEntries((await get('/api/v1/kpis')).kpis.map((k: { kpiId: string; values: unknown }) => [k.kpiId, k.values]));
    expect((K['K-01'] as { total: number }).total).toBe(N.projects);
    expect((K['K-12'] as { items: number }).items).toBe(N.items);
    expect((K['K-15'] as { total: number }).total).toBe(N.equipment);
    expect(((await get('/api/v1/workers')).rows as unknown[]).length).toBeGreaterThanOrEqual(N.workers * 0.9);
    expect(((await get(`/api/v1/dailies/list?from=${shift(-59)}&to=${today}`)).rows as unknown[]).length).toBe(N.attendance);
  }, 120_000);

  it(`the full dashboard (KPIs + finance + approvals + alerts, in parallel) answers in under ${LIMIT_MS} ms`, async () => {
    // زي الشاشة: كل تحميل بمعرّف جديد (x-load-id) مع الطلبات الأربعة — المشاركة جوه التحميل بس، فمفيش تحميل بيستفيد من اللي قبله
    let n = 0;
    const load = () => { const h = { 'x-load-id': `perf-load-${Date.now()}-${++n}` }; return Promise.all([get('/api/v1/kpis', h), get('/api/v1/reports/finance', h), get('/api/v1/reports/approvals', h), get('/api/v1/alerts', h)]); };
    const ms = await median('dashboard', load);
    expect(ms).toBeLessThan(LIMIT_MS);
  }, 120_000);

  it(`every management report answers in under ${LIMIT_MS} ms`, async () => {
    for (const p of ['/api/v1/kpis', '/api/v1/reports/projects', '/api/v1/reports/suppliers', '/api/v1/reports/warehouses', '/api/v1/reports/labor', '/api/v1/reports/equipment', '/api/v1/reports/audit', '/api/v1/alerts']) {
      const ms = await median(p.replace('/api/v1/', ''), () => get(p));
      expect([p, ms < LIMIT_MS]).toEqual([p, true]);
    }
  }, 300_000);
});
