import { adminToken, bearer, createTestApp, newUser, sync, TestApp } from './app';

/**
 * 13م.4ج (DEC-0156 م-2): «المصاريف» على نفس السجلات (ق-2): expenses ومعاها supervisorExpenses/licenseExpenses زي القديمة، والقديمة اللي
 * لسه مااتنقلتش بتظهر (ensureExpensesUnified)، والأقسام والبنود في نفس المستندات، والصلاحيات والنطاق. كل البيانات مصطنعة.
 */
describe('13M.4c expenses', () => {
  let t: TestApp;
  let admin: string;
  const E = '/api/v1/expenses';
  const up = (collection: string, id: string, set: Record<string, unknown>) => ({ collection, id, op: 'upsert', baseRev: 0, set: { id, ...set } });
  const rec = async (c: string, id: string) => (await t.ds.query(`SELECT data, rev, deleted_at FROM legacy_records WHERE collection = $1 AND id = $2`, [c, id]))[0];
  const doc = async (k: string) => (await t.ds.query(`SELECT data FROM docs WHERE key = $1`, [k]))[0]?.data;
  const get = async (q: string, tok = admin) => (await t.http().get(`${E}${q}`).set(bearer(tok)).expect(200)).body;

  beforeAll(async () => {
    t = await createTestApp();
    admin = await adminToken(t);
    expect((await sync(t, admin, {
      changes: [
        up('projects', 'pA', { name: 'مشروع ألف' }), up('projects', 'pB', { name: 'مشروع باء' }),
        up('supervisors', 's1', { code: 'SUP-001', name: 'سامي المشرف', status: 'active' }),
        up('workers', 'w1', { code: 'WRK-001', name: 'عامل أول', status: 'active', projectId: 'pA' }),
        up('equipment', 'q1', { code: 'EQ-001', name: 'لودر كبير', status: 'active' }),
        up('expenses', 'x1', { personKind: 'worker', personId: 'w1', date: '2026-03-01', type: 'وجبات', amount: 120, section: 'أكل', project: 'مشروع ألف', projectId: 'pA', notes: 'غدا', lines: [{ item: 'وجبات', amount: 120 }] }),
        up('expenses', 'x2', { personKind: 'worker', personId: 'w1', date: '2026-04-01', type: 'food', amount: 80, section: '', project: '', notes: '' }),
        up('supervisorExpenses', 'so1', { supervisorId: 's1', date: '2026-02-01', type: 'transport', amount: 50, project: '', notes: 'قديم' }), // لسه مااتنقلش
        up('licenseExpenses', 'lo1', { equipmentId: 'q1', date: '2026-01-15', amounts: { renewal: 300, annualTax: 200 }, customFields: [{ label: 'دمغة', value: 25 }], section: 'تراخيص وتجديد', notes: '' }),
      ],
      docs: [{ key: 'expenseSections', baseRev: 0, op: 'set', value: { workers: ['أكل', 'سكن'], equipment: ['تراخيص وتجديد'] } }],
    })).status).toBe(200);
  });
  afterAll(async () => t?.close());

  it('boards, section boards, table with filters, legacy records unified', async () => {
    const b = await get('');
    expect(b.boards.map((x: { id: string; count: number; total: number }) => [x.id, x.count, x.total])).toEqual([['employees', 0, 0], ['supervisors', 1, 50], ['workers', 2, 200], ['drivers', 0, 0], ['equipment', 1, 525]]);
    const w = await get('?tab=workers');
    expect(w.sectionBoards).toEqual([{ name: 'أكل', icon: '📁', count: 1, total: 120 }, { name: 'سكن', icon: '📁', count: 0, total: 0 }]);
    expect(w.all).toEqual({ count: 2, total: 200 });
    expect(w.rows.map((r: { id: string; type: string; name: string }) => [r.id, r.type, r.name])).toEqual([['x2', 'أكل / إعاشة', 'عامل أول'], ['x1', 'وجبات', 'عامل أول']]); // الأحدث، وexpenseTypeLabel
    expect((await get('?tab=workers&section=أكل')).rows.map((r: { id: string }) => r.id)).toEqual(['x1']);
    expect((await get('?tab=workers&from=2026-03-15')).total).toBe(80);
    expect((await get(`?tab=workers&qType=${encodeURIComponent('غدا')}`)).count).toBe(1); // البيان
    expect((await get(`?tab=workers&qName=WRK`)).count).toBe(0); // الاسم أو المعرّف بس
    const s = await get('?tab=supervisors');
    expect(s.rows[0]).toMatchObject({ id: 'so1', type: 'انتقالات', amount: 50, virtual: true });
    const d = await get('/lo1');
    expect(d).toMatchObject({ kindLabel: 'معدة / مركبة', name: 'لودر كبير', amount: 525, section: 'تراخيص وتجديد' });
    expect(d.lines).toEqual([{ item: 'رسوم تجديد الترخيص', amount: 300 }, { item: 'الضريبة السنوية', amount: 200 }, { item: 'دمغة', amount: 25 }]);
  });

  it('save person expense: lines, type, supervisor mirror, items pool, audit; edit and delete', async () => {
    const body = { personKind: 'supervisor', personId: 's1', date: '2026-05-01', section: '', project: 'مشروع باء', notes: ' انتقال ', lines: [{ item: 'مواصلات', amount: '100' }, { item: 'بند جديد', amount: 50.5 }, { item: 'فاضي', amount: 0 }, { item: '', amount: 30 }] };
    const r = (await t.http().post(E).set(bearer(admin)).send(body).expect(201)).body;
    expect(r).toMatchObject({ personKind: 'supervisor', type: '2 بنود', amount: 150.5, project: 'مشروع باء', projectId: 'pB', notes: 'انتقال', lines: [{ item: 'مواصلات', amount: 100 }, { item: 'بند جديد', amount: 50.5 }] });
    expect((await rec('supervisorExpenses', r.id)).data).toMatchObject({ supervisorId: 's1', type: '2 بنود', amount: 150.5, date: '2026-05-01' });
    expect((await doc('expenseItemPools')).supervisor).toEqual(['مواصلات', 'بند جديد']);
    const [a] = await t.ds.query(`SELECT details FROM audit_log WHERE action = 'ui' ORDER BY at DESC LIMIT 1`);
    expect(a.details).toMatchObject({ action: 'مصروف', details: 'سامي المشرف 150.5' });
    const o = await get('/options?kind=supervisor');
    expect(o.items).toEqual(expect.arrayContaining(['بند جديد', 'انتقالات', 'سلفة'])); // الافتراضي + المحفوظ + الأنواع
    expect(o.people).toEqual([{ id: 's1', name: 'سامي المشرف', code: 'SUP-001' }]);

    await t.http().patch(`${E}/${r.id}`).set(bearer(admin)).send({ ...body, lines: [{ item: 'مواصلات', amount: 70 }] }).expect(200);
    expect((await rec('expenses', r.id)).data).toMatchObject({ type: 'مواصلات', amount: 70, lines: [{ item: 'مواصلات', amount: 70 }] });
    expect((await rec('supervisorExpenses', r.id)).data.amount).toBe(70);
    // تعديل مصروف قديم لسه في supervisorExpenses بس = بيتكتب في expenses بنفس المعرّف
    await t.http().patch(`${E}/so1`).set(bearer(admin)).send({ personKind: 'supervisor', personId: 's1', date: '2026-02-01', lines: [{ item: 'انتقالات', amount: 55 }] }).expect(200);
    expect((await rec('expenses', 'so1')).data).toMatchObject({ amount: 55, personKind: 'supervisor' });
    expect((await rec('expenses', 'so1')).data.virtual).toBeUndefined();

    expect((await t.http().post(E).set(bearer(admin)).send({ ...body, lines: [{ item: 'x', amount: 0 }] })).status).toBe(400);
    expect((await t.http().post(E).set(bearer(admin)).send({ ...body, personId: 'nope' })).status).toBe(400);
    await t.http().delete(`${E}/${r.id}`).set(bearer(admin)).expect(200);
    expect([(await rec('expenses', r.id)).deleted_at, (await rec('supervisorExpenses', r.id)).deleted_at].every(Boolean)).toBe(true);
    expect((await t.http().delete(`${E}/${r.id}`).set(bearer(admin))).status).toBe(404);
  });

  it('equipment (vehicle) expense: section type label, license mirror, department', async () => {
    const r = (await t.http().post(E).set(bearer(admin)).send({ personKind: 'equipment', personId: 'q1', date: '2026-05-02', section: 'تراخيص وتجديد', departmentId: 'dX', lines: [{ item: 'الضريبة السنوية', amount: 400 }, { item: 'رسوم الفحص الفني', amount: 100 }] }).expect(201)).body;
    expect(r).toMatchObject({ type: 'تراخيص وتجديد (2 بنود)', amount: 500, isVehicleExpense: true, isLicense: true, departmentId: 'dX', categoryId: 'dX' });
    expect((await rec('licenseExpenses', r.id)).data).toMatchObject({ equipmentId: 'q1', total: 500, customFields: [{ label: 'الضريبة السنوية', value: 400 }, { label: 'رسوم الفحص الفني', value: 100 }] });
    const o = await get('/options?kind=equipment');
    expect(o.items).toEqual(expect.arrayContaining(['رسوم تجديد الترخيص', 'مياه']));
    await t.http().delete(`${E}/lo1`).set(bearer(admin)).expect(200); // القديم: من licenseExpenses
    expect((await rec('licenseExpenses', 'lo1')).deleted_at).not.toBeNull();
  });

  it('sections and items management', async () => {
    await t.http().post(`${E}/sections`).set(bearer(admin)).send({ tab: 'workers', op: 'add', name: 'علاج' }).expect(201);
    expect((await t.http().post(`${E}/sections`).set(bearer(admin)).send({ tab: 'workers', op: 'add', name: 'علاج' })).status).toBe(400);
    await t.http().post(`${E}/sections`).set(bearer(admin)).send({ tab: 'workers', op: 'rename', name: 'أكل', to: 'إعاشة' }).expect(201);
    expect((await doc('expenseSections')).workers).toEqual(['إعاشة', 'سكن', 'علاج']);
    expect((await rec('expenses', 'x1')).data.section).toBe('إعاشة');
    await t.http().post(`${E}/sections`).set(bearer(admin)).send({ tab: 'workers', op: 'delete', name: 'إعاشة' }).expect(201);
    expect((await rec('expenses', 'x1')).data.section).toBe('');

    let r = (await t.http().post(`${E}/items`).set(bearer(admin)).send({ kind: 'worker', op: 'remove', label: 'سلفة' }).expect(201)).body;
    expect(r.items).not.toContain('سلفة');
    expect((await doc('expenseItemHidden')).worker).toEqual(['سلفة']);
    r = (await t.http().post(`${E}/items`).set(bearer(admin)).send({ kind: 'worker', op: 'add', label: 'سلفة' }).expect(201)).body;
    expect(r.items).toContain('سلفة');
    await t.http().post(`${E}/items`).set(bearer(admin)).send({ kind: 'worker', op: 'rename', label: 'وجبات', to: 'وجبات ساخنة' }).expect(201);
    expect((await rec('expenses', 'x1')).data).toMatchObject({ type: 'وجبات ساخنة', lines: [{ item: 'وجبات ساخنة', label: 'وجبات ساخنة', amount: 120 }] });
  });

  it('permissions and project scope', async () => {
    const pm = await newUser(t, admin, 'ex_pm', 'projectManager', { projectScope: ['pA'] });
    const w = await get('?tab=workers', pm.token);
    expect(w.rows.map((r: { id: string }) => r.id)).toEqual(['x1']); // x2 من غير مشروع
    expect(w.can).toEqual({ add: true, edit: true, delete: false });
    expect((await t.http().post(E).set(bearer(pm.token)).send({ personKind: 'worker', personId: 'w1', project: 'مشروع باء', lines: [{ item: 'x', amount: 5 }] })).status).toBe(403); // برّه نطاقه
    await t.http().post(E).set(bearer(pm.token)).send({ personKind: 'worker', personId: 'w1', project: 'مشروع ألف', lines: [{ item: 'x', amount: 5 }] }).expect(201);
    expect((await t.http().delete(`${E}/x1`).set(bearer(pm.token))).status).toBe(403);
    expect((await t.http().get(`${E}/x2`).set(bearer(pm.token))).status).toBe(404);
    const v = await newUser(t, admin, 'ex_viewer', 'viewer');
    expect((await get('', v.token)).can).toEqual({ add: false, edit: false, delete: false });
    expect((await t.http().post(`${E}/sections`).set(bearer(v.token)).send({ tab: 'workers', op: 'add', name: 'y' })).status).toBe(403);
    expect((await t.http().get(`${E}/options?kind=worker`).set(bearer(v.token))).status).toBe(403);
    const none = await newUser(t, admin, 'ex_none', 'custom');
    expect((await t.http().get(E).set(bearer(none.token))).status).toBe(403);
  });
  it('center: one table for all kinds, filters, totals by kind and month, attachments and posting markers, 403 first', async () => {
    expect((await sync(t, admin, { changes: [
      up('expenses', 'c1', { personKind: 'worker', personId: 'w1', date: '2026-05-10', type: 'سكن', amount: 300, section: 'مركز', project: 'مشروع ألف', notes: '' }),
      up('expenses', 'c2', { personKind: 'supervisor', personId: 's1', date: '2026-06-02', type: 'انتقالات', amount: 200, section: 'مركز', project: 'مشروع ألف', notes: '' }),
      up('expenses', 'c3', { personKind: 'equipment', personId: 'q1', date: '2026-06-20', type: 'صيانة', amount: 500, section: 'مركز', project: 'مشروع ألف', notes: '' }),
    ] })).status).toBe(200);
    const all = await get('/center?section=' + encodeURIComponent('مركز'));
    expect([all.count, all.total, all.unposted, all.noFiles]).toEqual([3, 1000, 3, 3]);
    expect(all.rows.map((r: { id: string }) => r.id)).toEqual(['c3', 'c2', 'c1']); // الأحدث أولًا
    expect(all.byKind.filter((k: { count: number }) => k.count).map((k: { kind: string; total: number }) => [k.kind, k.total]).sort()).toEqual([['equipment', 500], ['supervisor', 200], ['worker', 300]]);
    expect((await get('/center?kind=general')).rows.every((r: { personId: string }) => !r.personId)).toBe(true); // مصروفات عامة من غير شخص
    expect(all.byKind.map((k: { kind: string }) => k.kind)).toContain('general');
    expect(all.byMonth).toEqual([{ month: '2026-05', total: 300 }, { month: '2026-06', total: 700 }]);
    const eq = await get('/center?section=' + encodeURIComponent('مركز') + '&kind=equipment');
    expect([eq.count, eq.total, eq.byKind.reduce((n: number, k: { count: number }) => n + k.count, 0)]).toEqual([1, 500, 3]); // الفئة ما بتغيّرش عدّادات الفئات
    expect((await get('/center?section=' + encodeURIComponent('مركز') + '&from=2026-06-01')).total).toBe(700);
    expect((await get('/center?section=' + encodeURIComponent('مركز') + '&limit=1&offset=1')).rows.map((r: { id: string }) => r.id)).toEqual(['c2']);
    // مرفق وقيد مرحّل
    await t.ds.query(`INSERT INTO attachments (owner_collection, owner_id, filename, mime, size_bytes, content, sha256, kind) VALUES ('expenses', 'c1', 'f.pdf', 'application/pdf', 3, '\\x25504446', repeat('a', 64), 'pdf')`);
    expect((await get('/center?section=' + encodeURIComponent('مركز') + '&attached=yes')).rows.map((r: { id: string; attachments: number }) => [r.id, r.attachments])).toEqual([['c1', 1]]);
    expect((await get('/center?section=' + encodeURIComponent('مركز') + '&attached=no')).count).toBe(2);
    expect((await get('/center?section=' + encodeURIComponent('مركز') + '&posted=yes')).count).toBe(0);
    // حدّ المرفق الإجباري: فوق 250 من غير مرفق = ناقص
    expect((await get('/center')).threshold).toBe('0');
    await t.http().post(`${E}/settings`).set(bearer(admin)).send({ attachThreshold: '250' }).expect(201);
    const mi = await get('/center?section=' + encodeURIComponent('مركز') + '&missing=yes');
    expect(mi.rows.map((r: { id: string }) => r.id)).toEqual(['c3']); // c1 (300) ليه مرفق، c2 (200) تحت الحد
    expect(mi.rows[0].missingAttachment).toBe(true);
    expect((await get('/center')).missing).toBeGreaterThanOrEqual(1);
    // إلغاء بسبب إجباري (سلة) + سجل مراجعة
    expect((await t.http().post(`${E}/c2/cancel`).set(bearer(admin)).send({ reason: 'x' })).status).toBe(400);
    await t.http().post(`${E}/c2/cancel`).set(bearer(admin)).send({ reason: 'تسجيل مكرر' }).expect(201);
    expect((await get('/center?section=' + encodeURIComponent('مركز'))).rows.map((r: { id: string }) => r.id)).toEqual(['c3', 'c1']);
    const [au] = await t.ds.query(`SELECT details FROM audit_log WHERE action = 'ui' AND details->>'action' = 'إلغاء مصروف' ORDER BY at DESC LIMIT 1`);
    expect(au.details.details).toContain('تسجيل مكرر');
    const none = await newUser(t, admin, 'ex_center_none', 'custom');
    expect((await t.http().get(`${E}/center?kind=bogus`).set(bearer(none.token))).status).toBe(403); // 403 قبل 400
    expect((await t.http().get(`${E}/center?kind=bogus`).set(bearer(admin))).status).toBe(400);
  });
});
