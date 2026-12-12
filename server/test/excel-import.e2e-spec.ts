import { adminToken, bearer, createTestApp, newUser, sync, TestApp } from './app';

/** D4 — استيراد Excel: معاينة على السيرفر + كتابة عن طريق خدمات النظام. بيانات اختبار وهمية. */
describe('D4 excel import (customers, warehouse items, attendance, leaves)', () => {
  let t: TestApp;
  let admin: string;
  let viewer: string;
  let none: string;
  let k = 0;
  const I = '/api/v1/imports';
  const idem = () => ({ 'idempotency-key': `imp-test-${Date.now()}-${++k}` });
  const preview = (tok: string, type: string, rows: object[]) => t.http().post(`${I}/${type}/preview`).set(bearer(tok)).send({ rows });
  const commit = (tok: string, type: string, rows: object[]) => t.http().post(`${I}/${type}/commit`).set(bearer(tok)).set(idem()).send({ rows });

  beforeAll(async () => {
    t = await createTestApp();
    admin = await adminToken(t);
    viewer = (await newUser(t, admin, 'imp_viewer', 'viewer')).token;
    none = (await newUser(t, admin, 'imp_none', 'custom')).token;
    expect((await sync(t, admin, { changes: [
      { collection: 'employees', id: 'e1', op: 'upsert', baseRev: 0, set: { id: 'e1', code: 'EMP-001', name: 'أحمد علي', status: 'active' } },
      { collection: 'employees', id: 'e2', op: 'upsert', baseRev: 0, set: { id: 'e2', code: 'EMP-002', name: 'منى سعيد', status: 'active' } },
      { collection: 'employees', id: 'e3', op: 'upsert', baseRev: 0, set: { id: 'e3', code: 'EMP-003', name: 'منى سعيد', status: 'active' } },
      { collection: 'clients.customers', id: 'c0', op: 'upsert', baseRev: 0, set: { id: 'c0', code: 'CUS-0001', name: 'شركة موجودة', status: 'active' } },
      { collection: 'warehouses.items', id: 'i0', op: 'upsert', baseRev: 0, set: { id: 'i0', code: 'IT-0001', name: 'حديد تسليح' } },
    ] })).status).toBe(200);
  });
  afterAll(async () => t?.close());

  it('permissions: no page → 403 everywhere; viewer cannot import; unknown type → 404 (403 for those who cannot import anything)', async () => {
    expect((await t.http().get(`${I}/types`).set(bearer(none))).status).toBe(403);
    expect((await t.http().get(`${I}/types`).set(bearer(viewer))).status).toBe(403); // العرض بس مايكفيش للاستيراد
    expect((await preview(none, 'customers', [{ name: 'x' }])).status).toBe(403);
    expect((await preview(none, 'zzz', [{ name: 'x' }])).status).toBe(403);
    expect((await preview(viewer, 'customers', [{ name: 'x' }])).status).toBe(403);
    expect((await commit(viewer, 'customers', [{ name: 'x' }])).status).toBe(403);
    expect((await preview(admin, 'zzz', [{ name: 'x' }])).status).toBe(404);
    const ty = (await t.http().get(`${I}/types`).set(bearer(admin))).body;
    expect(ty.types.map((x: { id: string }) => x.id)).toEqual(['customers', 'whItems', 'attendance', 'leaves']);
    expect((await preview(admin, 'customers', [])).status).toBe(400); // لازم صف على الأقل
  });

  it('customers: preview classifies (good/dup/rejected) and writes nothing; commit writes through the service (auto code, service validation)', async () => {
    const rows = [
      { name: 'عميل جديد ١', phone: '0100', openingBalance: '١٬٢٥٠٫٥' },
      { name: 'عميل جديد ٢', code: 'CUS-0050', email: 'a@b.co' },
      { name: 'شركة موجودة' },                       // مكرر مع الموجود
      { name: 'عميل جديد ١' },                       // مكرر داخل الملف
      { name: '' , phone: '1' },                     // اسم فاضي
      { name: 'عميل رصيد غلط', openingBalance: 'abc' },
      { name: 'عميل بريد غلط', email: 'not-an-email' }, // بيعدّي المعاينة وخدمة النظام ترفضه وقت الكتابة
    ];
    const p = await preview(admin, 'customers', rows);
    expect([p.status, p.body.good, p.body.duplicates, p.body.rejected]).toEqual([201, 3, 2, 2]);
    expect(p.body.errors.map((e: { line: number }) => e.line)).toEqual([5, 6]);
    expect((await t.http().get('/api/v1/customers').set(bearer(admin))).body.items?.length ?? (await t.http().get('/api/v1/customers').set(bearer(admin))).body.length).toBe(1); // لسه الموجود بس

    const c = await commit(admin, 'customers', rows);
    expect([c.status, c.body.added, c.body.duplicates, c.body.rejected]).toEqual([201, 2, 2, 3]);
    expect(c.body.errors.find((e: { line: number }) => e.line === 7).error).toMatch(/بريد/);
    const list = (await t.http().get('/api/v1/customers').set(bearer(admin))).body;
    const items = (list.items ?? list) as { name: string; code: string; openingBalance?: unknown }[];
    expect(items.map((x) => x.name).sort()).toEqual(['شركة موجودة', 'عميل جديد ١', 'عميل جديد ٢'].sort());
    expect(items.find((x) => x.name === 'عميل جديد ٢')!.code).toBe('CUS-0050');
    expect(items.find((x) => x.name === 'عميل جديد ١')!.code).toMatch(/^CUS-/); // كود تلقائي من السيرفر
    // تكرار الاستيراد = كله مكرر (idempotent بالمحتوى)
    const again = await commit(admin, 'customers', rows);
    expect([again.body.added, again.body.duplicates]).toEqual([0, 4]);
  });

  it('warehouse items: units default, minQty validated, cost is NOT an importable field', async () => {
    const ty = (await t.http().get(`${I}/types`).set(bearer(admin))).body.types.find((x: { id: string }) => x.id === 'whItems');
    expect(ty.fields.map((f: { key: string }) => f.key)).not.toContain('cost');
    const rows = [{ name: 'أسمنت', unit: 'كيس', minQty: '50' }, { name: 'حديد تسليح' }, { name: 'رمل', minQty: '-3' }, { name: 'زلط', code: 'IT-0001' }];
    const c = await commit(admin, 'whItems', rows);
    expect([c.body.added, c.body.duplicates, c.body.rejected]).toEqual([1, 2, 1]);
    const items = (await t.http().get('/api/v1/warehouses').set(bearer(admin))).body.items as { name: string; unit: string }[];
    expect(items.find((i) => i.name === 'أسمنت')).toMatchObject({ unit: 'كيس' });
  });

  it('attendance: resolves employees by name/code, ambiguous names rejected, duplicates per employee+date skipped', async () => {
    const rows = [
      { personName: 'أحمد علي', date: '2026-03-01', status: 'حاضر', checkIn: '08:30', checkOut: '16:00' },
      { personName: 'EMP-001', date: '02/03/2026', status: 'غائب' },
      { personName: 'منى سعيد', date: '2026-03-01' },          // اسم مكرر ← مرفوض
      { personName: 'EMP-002', date: '2026-03-01', status: 'حاجة' }, // حالة غلط
      { personName: 'EMP-002', date: '2026-02-30' },           // تاريخ مش موجود
      { personName: 'غير موجود', date: '2026-03-01' },
      { personName: 'أحمد علي', date: '2026-03-01' },          // مكرر داخل الملف
    ];
    const p = await preview(admin, 'attendance', rows);
    expect([p.body.good, p.body.duplicates, p.body.rejected]).toEqual([2, 1, 4]);
    const c = await commit(admin, 'attendance', rows);
    expect(c.body.added).toBe(2);
    const att = (await t.http().get('/api/v1/attendance').set(bearer(admin))).body;
    const list = (att.items ?? att.rows ?? att) as { employeeId: string; date: string; status: string }[];
    expect(list.filter((a) => a.employeeId === 'e1').map((a) => `${a.date}:${a.status}`).sort()).toEqual(['2026-03-01:present', '2026-03-02:absent']);
    expect((await commit(admin, 'attendance', rows)).body.added).toBe(0);
  });

  it('leaves: dates + type + status validated; approved status goes through the real approval step', async () => {
    const rows = [
      { personName: 'EMP-002', type: 'سنوية', from: '2026-04-01', to: '2026-04-03', status: 'معتمدة', notes: 'سفر' },
      { personName: 'EMP-001', type: 'مرضية', from: '2026-04-10', to: '2026-04-10', status: 'قيد الانتظار' },
      { personName: 'EMP-001', from: '2026-05-05', to: '2026-05-01' },       // نهاية قبل البداية
      { personName: 'EMP-001', type: 'غريبة', from: '2026-05-01', to: '2026-05-02' },
      { personName: 'EMP-001', type: 'سنوية', from: '2026-04-10', to: '2026-04-10' }, // مكرر
    ];
    const c = await commit(admin, 'leaves', rows);
    expect([c.body.added, c.body.duplicates, c.body.rejected]).toEqual([2, 1, 2]);
    const lv = (await t.http().get('/api/v1/leaves').set(bearer(admin))).body;
    const list = (lv.items ?? lv.rows ?? lv) as { personId: string; from: string; status: string }[];
    expect(list.find((l) => l.personId === 'e2')).toMatchObject({ status: 'approved' });
    expect(list.find((l) => l.personId === 'e1' && l.from === '2026-04-10')).toMatchObject({ status: 'pending' });
  });
});
