import { adminToken, bearer, createTestApp, newUser, sync, TestApp } from './app';

/**
 * 13م.4د (DEC-0156 م-2): صرف الوقود (fuelLogs) وأرشيف الموارد البشرية وسلته (archiveTrash) على نفس السجلات (ق-2).
 * الوقود: التكلفة بـ Money (لترات × سعر، 6 خانات HALF_UP)، والمعرّف، والنطاق. الأرشيف: اللوحات والأقسام والمجلدات والمرفقات القديمة،
 * والسلة (استرجاع بصلاحية التعديل، وحذف نهائي لمدير النظام بس ومسجّل). كل البيانات مصطنعة.
 */
describe('13M.4d fuel + HR archive', () => {
  let t: TestApp;
  let admin: string;
  const up = (collection: string, id: string, set: Record<string, unknown>) => ({ collection, id, op: 'upsert', baseRev: 0, set: { id, ...set } });
  const rec = async (c: string, id: string) => (await t.ds.query(`SELECT data, rev, deleted_at FROM legacy_records WHERE collection = $1 AND id = $2`, [c, id]))[0];

  beforeAll(async () => {
    t = await createTestApp();
    admin = await adminToken(t);
    expect((await sync(t, admin, { changes: [
      up('projects', 'pA', { name: 'مشروع ألف' }), up('projects', 'pB', { name: 'مشروع باء' }),
      up('departments', 'dw1', { name: 'عمالة عامة', kind: 'workers', system: true }),
      up('workers', 'w1', { code: 'WRK-001', name: 'عامل أول', status: 'active', departmentId: 'dw1', projectId: 'pA', project: 'مشروع ألف',
        attachments: [{ id: 'a1', name: 'بطاقة.pdf', path: '/x/a1.pdf', addedAt: '2026-01-02' }] }),
      up('workers', 'w2', { code: 'WRK-002', name: 'عامل تاني', status: 'active', projectId: 'pB', project: 'مشروع باء' }),
      up('drivers', 'd1', { code: 'DRV-001', name: 'سواق أول', status: 'active' }),
      up('equipment', 'q1', { code: 'EQ-001', name: 'لودر كبير', status: 'active', fuelPrice: 12.5, projectId: 'pA', project: 'مشروع ألف' }),
      up('equipment', 'q2', { code: 'EQ-002', name: 'حفار', status: 'active', projectId: 'pB', project: 'مشروع باء' }),
      up('personDocuments', 'doc1', { personId: 'w1', kind: 'worker', title: 'عقد', attachments: [{ id: 'a2', name: 'عقد.pdf', path: '/x/a2.pdf' }, { id: 'a1b', name: 'نسخة.pdf', path: '/x/a1.pdf' }] }),
      up('archiveTrash', 'tr1', { kind: 'worker', personId: 'gone', name: 'عامل محذوف', code: 'WRK-099', sectionName: 'عمالة عامة', deletedAt: '2026-02-01T10:00:00Z',
        attachments: [{ id: 'a9', name: 'قديم.pdf', path: '/x/a9.pdf' }], personDocuments: [{ id: 'doc9', personId: 'gone', kind: 'worker', title: 'شهادة', attachments: [] }],
        entity: { id: 'gone', code: 'WRK-099', name: 'عامل محذوف', status: 'inactive' } }),
      up('archiveTrash', 'tr2', { kind: 'worker', personId: 'w1', name: 'عامل أول', code: 'WRK-001', sectionName: 'عمالة عامة', deletedAt: '2026-03-01T10:00:00Z', attachments: [{ id: 'a3', name: 'جديد.pdf', path: '/x/a3.pdf' }, { id: 'a1', name: 'بطاقة.pdf', path: '/x/a1.pdf' }] }),
    ] })).status).toBe(200);
  });
  afterAll(async () => t?.close());

  it('fuel: cost = liters × price with Money, project id, audit, filters, totals', async () => {
    const o = (await t.http().get('/api/v1/fuel/options').set(bearer(admin)).expect(200)).body;
    expect(o.equipment.map((x: { id: string }) => x.id)).toEqual(['q2', 'q1']); // حفار قبل لودر كبير بالترتيب العربي
    expect(o.equipment.find((x: { id: string }) => x.id === 'q1')).toMatchObject({ fuelPrice: '12.5', project: 'مشروع ألف' });
    const a = (await t.http().post('/api/v1/fuel').set(bearer(admin)).send({ equipmentId: 'q1', date: '2026-05-01', project: ' مشروع ألف ', driverId: 'd1', liters: '40.25', hours: '6', pricePerLiter: '12.5' }).expect(201)).body;
    expect(a).toMatchObject({ equipmentId: 'q1', projectId: 'pA', project: 'مشروع ألف', liters: 40.25, pricePerLiter: 12.5, cost: 503.125 });
    // التكلفة المكتوبة بتتقدّم على الحسبة، والحسبة بتتقرّب HALF_UP بست خانات (0.5 × 0.000003 = 0.0000015 ← 0.000002)، ومن غير سعر ولا تكلفة = صفر
    const b = (await t.http().post('/api/v1/fuel').set(bearer(admin)).send({ equipmentId: 'q2', date: '2026-05-03', liters: '0.5', pricePerLiter: '0.000003' }).expect(201)).body;
    expect(b.cost).toBe(0.000002);
    expect((await t.http().post('/api/v1/fuel').set(bearer(admin)).send({ equipmentId: 'q2', date: '2026-05-04', liters: '10', pricePerLiter: '5', cost: '70' }).expect(201)).body.cost).toBe(70);
    const c = (await t.http().post('/api/v1/fuel').set(bearer(admin)).send({ equipmentId: 'q2', date: '2026-05-02', liters: '3' }).expect(201)).body;
    expect(c).toMatchObject({ cost: 0, projectId: '' });
    const [au] = await t.ds.query(`SELECT details FROM audit_log WHERE action = 'ui' ORDER BY at DESC LIMIT 1`);
    expect(au.details).toMatchObject({ action: 'صرف وقود' });

    const l = (await t.http().get('/api/v1/fuel').set(bearer(admin)).expect(200)).body;
    expect(l.list.map((x: { id: string }) => x.id).slice(1)).toEqual([b.id, c.id, a.id]); // الأحدث أولًا (الأول سجل 05-04)
    expect(l.list[3]).toMatchObject({ equipmentName: 'لودر كبير', driverName: 'سواق أول', cost: 503.125 });
    expect(l.totals).toEqual({ liters: '53.750000', cost: '573.125002', count: 4 });
    expect((await t.http().get('/api/v1/fuel?equipmentId=q1').set(bearer(admin))).body.totals.count).toBe(1);
    expect((await t.http().get('/api/v1/fuel?from=2026-05-02&to=2026-05-02').set(bearer(admin))).body.list.map((x: { id: string }) => x.id)).toEqual([c.id]);
    expect((await t.http().get('/api/v1/fuel?q=حفار').set(bearer(admin))).body.totals.count).toBe(3);
  });

  it('fuel validation, delete, scope and permissions', async () => {
    const base = { equipmentId: 'q1', liters: '5' };
    expect((await t.http().post('/api/v1/fuel').set(bearer(admin)).send({ ...base, liters: '0' })).status).toBe(400);
    expect((await t.http().post('/api/v1/fuel').set(bearer(admin)).send({ ...base, liters: '-3' })).status).toBe(400);
    expect((await t.http().post('/api/v1/fuel').set(bearer(admin)).send({ ...base, liters: 5 })).status).toBe(400); // رقم JS مرفوض (نص بس)
    expect((await t.http().post('/api/v1/fuel').set(bearer(admin)).send({ ...base, pricePerLiter: '1.1234567' })).status).toBe(400); // أكتر من 6 خانات
    expect((await t.http().post('/api/v1/fuel').set(bearer(admin)).send({ ...base, equipmentId: 'nope' })).status).toBe(404);
    expect((await t.http().post('/api/v1/fuel').set(bearer(admin)).send({ ...base, driverId: 'nope' })).status).toBe(400);
    expect((await t.http().post('/api/v1/fuel').set(bearer(admin)).send({ ...base, date: '2026/05/01' })).status).toBe(400);

    const pmv = await newUser(t, admin, 'fu_pm', 'projectManager', { projectScope: ['pA'] }); // مدير مشروع: بيشوف المعدات بس (من غير إضافة)
    const l = (await t.http().get('/api/v1/fuel').set(bearer(pmv.token)).expect(200)).body;
    expect(l.list.map((x: { equipmentId: string }) => x.equipmentId)).toEqual(['q1']);
    expect(l.can).toEqual({ add: false, delete: false });
    expect((await t.http().post('/api/v1/fuel').set(bearer(pmv.token)).send(base)).status).toBe(403);
    const clerk = await newUser(t, admin, 'fu_clerk', 'custom', { editData: true, projectScope: ['pA'], pages: [{ page: 'equipment', view: true, add: true, edit: true, delete: false }] });
    expect((await t.http().get('/api/v1/fuel/options').set(bearer(clerk.token)).expect(200)).body.equipment.map((x: { id: string }) => x.id)).toEqual(['q1']);
    expect((await t.http().post('/api/v1/fuel').set(bearer(clerk.token)).send({ equipmentId: 'q2', liters: '4' })).status).toBe(404); // معدة برّه نطاقه
    expect((await t.http().post('/api/v1/fuel').set(bearer(clerk.token)).send({ equipmentId: 'q1', liters: '4', project: 'مشروع باء' })).status).toBe(403); // مشروع برّه نطاقه
    expect((await t.http().post('/api/v1/fuel').set(bearer(clerk.token)).send({ equipmentId: 'q1', liters: '4', project: 'مشروع ألف' })).status).toBe(201);
    const none = await newUser(t, admin, 'fu_none', 'custom');
    expect((await t.http().get('/api/v1/fuel').set(bearer(none.token))).status).toBe(403);
    expect((await t.http().post('/api/v1/fuel').set(bearer(none.token)).send(base)).status).toBe(403);
    const v = await newUser(t, admin, 'fu_viewer', 'viewer');
    expect((await t.http().get('/api/v1/fuel').set(bearer(v.token)).expect(200)).body.can).toEqual({ add: false, delete: false });
    expect((await t.http().post('/api/v1/fuel').set(bearer(v.token)).send(base)).status).toBe(403);

    const id = l.list[0].id;
    expect((await t.http().delete(`/api/v1/fuel/${id}`).set(bearer(v.token))).status).toBe(403);
    expect((await t.http().delete(`/api/v1/fuel/${id}`).set(bearer(clerk.token))).status).toBe(403); // من غير صلاحية الحذف
    await t.http().delete(`/api/v1/fuel/${id}`).set(bearer(admin)).expect(200);
    expect((await rec('fuelLogs', id)).deleted_at).not.toBeNull(); // حذف ناعم
    expect((await t.http().delete(`/api/v1/fuel/${id}`).set(bearer(admin))).status).toBe(404);
  });

  it('archive: kinds, sections, folders (legacy files, no duplicate path), search', async () => {
    const k = (await t.http().get('/api/v1/hr-archive').set(bearer(admin)).expect(200)).body;
    const wk = k.kinds.find((x: { id: string }) => x.id === 'worker');
    expect(wk).toMatchObject({ people: 2, files: 2 }); // بطاقة + عقد (النسخة بنفس المسار ما بتتعدّش)
    expect(k.kinds.map((x: { id: string }) => x.id)).toEqual(['employee', 'supervisor', 'worker', 'driver', 'equipment', 'project']);
    expect(k.trash).toBe(2);
    expect(k.can).toEqual({ edit: true, purge: true });

    const s = (await t.http().get('/api/v1/hr-archive/sections?kind=worker').set(bearer(admin)).expect(200)).body;
    expect(s.all).toEqual({ count: 2, files: 2 });
    expect(s.none).toEqual({ count: 1, files: 0 });
    expect(s.sections).toEqual([{ id: 'dw1', name: 'عمالة عامة', count: 1, files: 2 }]);
    expect((await t.http().get('/api/v1/hr-archive/sections?kind=project').set(bearer(admin))).body.noSections).toBe(true);

    const p = (await t.http().get('/api/v1/hr-archive/people?kind=worker&section=dw1').set(bearer(admin)).expect(200)).body;
    expect(p.folders).toEqual([{ id: 'w1', name: 'عامل أول', code: 'WRK-001', dept: 'عمالة عامة', files: 2 }]);
    expect((await t.http().get('/api/v1/hr-archive/people?kind=worker&section=__none__').set(bearer(admin))).body.folders.map((x: { id: string }) => x.id)).toEqual(['w2']);
    expect((await t.http().get('/api/v1/hr-archive/people?kind=worker&q=WRK-002').set(bearer(admin))).body.folders.map((x: { id: string }) => x.id)).toEqual(['w2']);
    expect((await t.http().get('/api/v1/hr-archive/people?kind=project').set(bearer(admin))).body.folders.map((x: { name: string }) => x.name)).toEqual(['مشروع ألف', 'مشروع باء']);

    const f = (await t.http().get('/api/v1/hr-archive/folder/worker/w1').set(bearer(admin)).expect(200)).body;
    expect(f).toMatchObject({ name: 'عامل أول', collection: 'workers', code: 'WRK-001' });
    expect(f.legacy).toEqual([{ name: 'بطاقة.pdf', source: 'مرفق مباشر', date: '2026-01-02' }, { name: 'عقد.pdf', source: 'عقد', date: '' }]);
    expect((await t.http().get('/api/v1/hr-archive/folder/worker/nope').set(bearer(admin))).status).toBe(404);
    expect((await t.http().get('/api/v1/hr-archive/folder/robot/w1').set(bearer(admin))).status).toBe(404);
  });

  it('archive trash: list, restore (entity exists / entity recreated), purge admin-only + audit, scope & permissions', async () => {
    const tr = (await t.http().get('/api/v1/hr-archive/trash').set(bearer(admin)).expect(200)).body;
    expect(tr.list.map((x: { id: string }) => x.id)).toEqual(['tr2', 'tr1']); // الأحدث أولًا
    expect(tr.list[1]).toMatchObject({ name: 'عامل محذوف', files: 1, sectionName: 'عمالة عامة' });

    // الكيان موجود: المرفقات بتتدمج من غير تكرار المسار، والعنصر بيروح من السلة
    await t.http().post('/api/v1/hr-archive/trash/tr2/restore').set(bearer(admin)).expect(201);
    expect((await rec('workers', 'w1')).data.attachments.map((a: { path: string }) => a.path)).toEqual(['/x/a1.pdf', '/x/a3.pdf']);
    expect((await rec('archiveTrash', 'tr2')).deleted_at).not.toBeNull();
    // الكيان محذوف: بيتعمل من النسخة المحفوظة ومعاه مستنداته ومرفقاته
    await t.http().post('/api/v1/hr-archive/trash/tr1/restore').set(bearer(admin)).expect(201);
    expect((await rec('workers', 'gone')).data).toMatchObject({ name: 'عامل محذوف', status: 'inactive', attachments: [{ id: 'a9' }] });
    expect((await rec('personDocuments', 'doc9')).data.title).toBe('شهادة');
    expect((await t.http().post('/api/v1/hr-archive/trash/tr1/restore').set(bearer(admin))).status).toBe(404);
    const [au] = await t.ds.query(`SELECT details FROM audit_log WHERE action = 'ui' ORDER BY at DESC LIMIT 1`);
    expect(au.details).toMatchObject({ action: 'استرجاع من سلة الأرشيف', details: 'عامل محذوف' });

    // عنصر جديد في السلة للحذف النهائي والصلاحيات
    expect((await sync(t, admin, { changes: [up('archiveTrash', 'tr3', { kind: 'driver', personId: 'd1', name: 'سواق أول', code: 'DRV-001', deletedAt: '2026-04-01T00:00:00Z', attachments: [] })] })).status).toBe(200);
    const v = await newUser(t, admin, 'ar_viewer', 'viewer');
    const vt = (await t.http().get('/api/v1/hr-archive/trash').set(bearer(v.token)).expect(200)).body;
    expect(vt.can).toEqual({ edit: false, purge: false });
    expect((await t.http().post('/api/v1/hr-archive/trash/tr3/restore').set(bearer(v.token))).status).toBe(403);
    expect((await t.http().delete('/api/v1/hr-archive/trash/tr3').set(bearer(v.token))).status).toBe(403);
    const hr = await newUser(t, admin, 'ar_hr', 'hr'); // يقدر يعدّل الأرشيف بس مش مدير نظام
    expect((await t.http().delete('/api/v1/hr-archive/trash/tr3').set(bearer(hr.token))).status).toBe(403);
    expect((await rec('archiveTrash', 'tr3')).deleted_at).toBeNull();
    await t.http().delete('/api/v1/hr-archive/trash/tr3').set(bearer(admin)).expect(200);
    expect((await rec('archiveTrash', 'tr3')).deleted_at).not.toBeNull(); // حذف ناعم
    const [au2] = await t.ds.query(`SELECT details FROM audit_log WHERE action = 'ui' ORDER BY at DESC LIMIT 1`);
    expect(au2.details).toMatchObject({ action: 'حذف نهائي من سلة الأرشيف' });
    expect((await t.http().delete('/api/v1/hr-archive/trash/tr3').set(bearer(admin))).status).toBe(404);

    const none = await newUser(t, admin, 'ar_none', 'custom');
    for (const u of ['/api/v1/hr-archive', '/api/v1/hr-archive/trash', '/api/v1/hr-archive/people?kind=worker']) expect((await t.http().get(u).set(bearer(none.token))).status).toBe(403);
    // نطاق المشاريع: مدير المشروع ما بيشوفش كيانات المشروع التاني ولا عناصر السلة اللي من غير كيان في نطاقه
    const pm = await newUser(t, admin, 'ar_pm', 'projectManager', { projectScope: ['pA'] });
    const pk = (await t.http().get('/api/v1/hr-archive').set(bearer(pm.token))).status;
    if (pk === 200) {
      const people = (await t.http().get('/api/v1/hr-archive/people?kind=worker').set(bearer(pm.token)).expect(200)).body.folders.map((x: { id: string }) => x.id);
      expect(people).toEqual(['w1']);
      expect((await t.http().get('/api/v1/hr-archive/folder/worker/w2').set(bearer(pm.token))).status).toBe(404);
    } else expect(pk).toBe(403);
  });
});
