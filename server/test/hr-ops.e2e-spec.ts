import { adminToken, bearer, createTestApp, newUser, sync, TestApp } from './app';

/**
 * 13م.4ب (DEC-0156 م-2): «حركة ونقل الموارد» و«تقييم الأداء» على نفس السجلات (ق-2). أمر النقل بيغيّر مشروع المورد في نفس المعاملة
 * (زي btnSaveTr)، والتقييم بمجموعه (score)، والصلاحيات ونطاق المشاريع. كل البيانات مصطنعة.
 */
describe('13M.4b transfers + performance', () => {
  let t: TestApp;
  let admin: string;
  const up = (collection: string, id: string, set: Record<string, unknown>) => ({ collection, id, op: 'upsert', baseRev: 0, set: { id, ...set } });
  const rec = async (c: string, id: string) => (await t.ds.query(`SELECT data, rev, deleted_at FROM legacy_records WHERE collection = $1 AND id = $2`, [c, id]))[0];

  beforeAll(async () => {
    t = await createTestApp();
    admin = await adminToken(t);
    expect((await sync(t, admin, { changes: [
      up('projects', 'pA', { name: 'مشروع ألف' }), up('projects', 'pB', { name: 'مشروع باء' }),
      up('workers', 'w1', { code: 'WRK-001', name: 'عامل أول', status: 'active', project: 'مشروع ألف', projectId: 'pA', projectSince: '2026-01-01' }),
      up('workers', 'w2', { code: 'WRK-002', name: 'عامل تاني', status: 'active', project: 'مشروع باء', projectId: 'pB' }),
      up('employees', 'e1', { code: 'EMP-001', name: 'موظف أول', status: 'active', project: 'مشروع ألف', projectId: 'pA' }),
      up('drivers', 'd1', { code: 'DRV-001', name: 'سواق أول', status: 'active' }),
      up('supervisors', 's1', { code: 'SUP-001', name: 'مشرف أول', status: 'active' }),
      up('equipment', 'q1', { code: 'EQ-001', typeLabel: 'لودر', status: 'active', project: 'مشروع باء', projectId: 'pB' }),
      up('resourceTransfers', 'old1', { kind: 'equipment', refId: 'q1', date: '2026-02-01', fromProject: 'مشروع ألف', toProject: 'مشروع باء', fromProjectId: 'pA', toProjectId: 'pB', reason: 'صيانة' }),
      up('performanceReviews', 'r1', { kind: 'worker', personId: 'w1', date: '2026-03-01', commitment: 8, attendanceScore: 9, productivity: 7, quality: 6, managerScore: 7, violations: 2 }),
      up('performanceReviews', 'r2', { personId: 'w2', date: '2026-04-01', commitment: 5, attendanceScore: 5, productivity: 5, quality: 5, managerScore: 5, violations: 0 }), // من غير نوع = عمال
      up('performanceReviews', 'r3', { kind: 'employee', personId: 'e1', date: '2026-03-15', commitment: '10', attendanceScore: 10, productivity: 10, quality: 10, managerScore: 10, violations: 0 }),
    ] })).status).toBe(200);
  });
  afterAll(async () => t?.close());

  it('transfer: record + resource project in one transaction, names, audit, filters', async () => {
    const r = await t.http().post('/api/v1/transfers').set(bearer(admin)).send({ kind: 'worker', refId: 'w1', date: '2026-05-01', toProject: ' مشروع باء ', driverId: 'd1', statusBefore: 'تعمل', reason: 'مشروع جديد' }).expect(201);
    expect(r.body).toMatchObject({ kind: 'worker', refId: 'w1', fromProject: 'مشروع ألف', toProject: 'مشروع باء', fromProjectId: 'pA', toProjectId: 'pB', driverId: 'd1', statusBefore: 'تعمل', statusAfter: '' });
    const w = await rec('workers', 'w1');
    expect([w.data.project, w.data.projectId, w.data.projectSince, w.rev]).toEqual(['مشروع باء', 'pB', '2026-05-01', 2]);
    const [a] = await t.ds.query(`SELECT details FROM audit_log WHERE action = 'ui' ORDER BY at DESC LIMIT 1`);
    expect(a.details).toMatchObject({ action: 'نقل مورد', details: 'عامل → مشروع باء' });

    // الموظف: project بس (من غير projectSince)، ومشروع مش موجود = الاسم بس ومن غير معرّف
    await t.http().post('/api/v1/transfers').set(bearer(admin)).send({ kind: 'employee', refId: 'e1', date: '2026-05-02', toProject: 'مشروع جديد' }).expect(201);
    const e = await rec('employees', 'e1');
    expect([e.data.project, e.data.projectId, e.data.projectSince]).toEqual(['مشروع جديد', '', undefined]);

    const l = (await t.http().get('/api/v1/transfers').set(bearer(admin)).expect(200)).body;
    expect(l.list.map((x: { refId: string }) => x.refId)).toEqual(['e1', 'w1', 'q1']); // الأحدث أولًا
    expect(l.list[1]).toMatchObject({ name: 'عامل أول', kindLabel: 'عامل', driverName: 'سواق أول' });
    expect(l.list[2]).toMatchObject({ name: 'لودر', kindLabel: 'معدة / مركبة' });
    expect(l.can).toEqual({ add: true, delete: true });
    expect((await t.http().get('/api/v1/transfers?kind=equipment').set(bearer(admin))).body.list.map((x: { id: string }) => x.id)).toEqual(['old1']);
    expect((await t.http().get('/api/v1/transfers?q=صيانه').set(bearer(admin))).body.total).toBe(1); // smartMatch
    expect((await t.http().get(`/api/v1/transfers?q=${encodeURIComponent('عامل أول')}`).set(bearer(admin))).body.total).toBe(1);

    const o = (await t.http().get('/api/v1/transfers/options').set(bearer(admin)).expect(200)).body;
    expect(o.refs.equipment).toEqual([{ id: 'q1', name: 'لودر', code: 'EQ-001', project: 'مشروع باء' }]);
    expect(o.projects).toEqual(['مشروع ألف', 'مشروع باء']);
  });

  it('transfer validation, delete keeps the resource project', async () => {
    expect((await t.http().post('/api/v1/transfers').set(bearer(admin)).send({ kind: 'worker', refId: 'w2', toProject: '   ' })).status).toBe(400);
    expect((await t.http().post('/api/v1/transfers').set(bearer(admin)).send({ kind: 'worker', refId: 'nope', toProject: 'مشروع ألف' })).status).toBe(404);
    expect((await t.http().post('/api/v1/transfers').set(bearer(admin)).send({ kind: 'robot', refId: 'w2', toProject: 'مشروع ألف' })).status).toBe(400);
    expect((await t.http().post('/api/v1/transfers').set(bearer(admin)).send({ kind: 'worker', refId: 'w2', toProject: 'مشروع ألف', driverId: 'nope' })).status).toBe(400);
    expect((await rec('workers', 'w2')).rev).toBe(1); // مفيش حاجة اتكتبت
    await t.http().delete('/api/v1/transfers/old1').set(bearer(admin)).expect(200);
    expect((await rec('resourceTransfers', 'old1')).deleted_at).not.toBeNull();
    expect((await rec('equipment', 'q1')).data.project).toBe('مشروع باء');
    expect((await t.http().delete('/api/v1/transfers/old1').set(bearer(admin))).status).toBe(404);
  });

  it('transfer scope: project manager sees and moves only his projects, cannot delete', async () => {
    const pm = await newUser(t, admin, 'tr_pm', 'projectManager', { projectScope: ['pB'] });
    const l = (await t.http().get('/api/v1/transfers').set(bearer(pm.token)).expect(200)).body;
    expect(l.list.map((x: { refId: string }) => x.refId)).toEqual(['w1']); // pA → pB؛ الموظف راح لمشروع من غير معرّف
    expect(l.can).toEqual({ add: true, delete: false });
    const o = (await t.http().get('/api/v1/transfers/options').set(bearer(pm.token)).expect(200)).body;
    expect(o.refs.worker.map((x: { id: string }) => x.id).sort()).toEqual(['w1', 'w2']);
    expect(o.refs.employee).toEqual([]);
    expect((await t.http().post('/api/v1/transfers').set(bearer(pm.token)).send({ kind: 'employee', refId: 'e1', toProject: 'مشروع باء' })).status).toBe(404); // برّه نطاقه
    await t.http().post('/api/v1/transfers').set(bearer(pm.token)).send({ kind: 'worker', refId: 'w2', date: '2026-05-03', toProject: 'مشروع ألف' }).expect(201); // من مشروعه لمشروع تاني
    expect((await rec('workers', 'w2')).data.projectId).toBe('pA');
    expect((await t.http().delete(`/api/v1/transfers/${l.list[0].id}`).set(bearer(pm.token))).status).toBe(403);
    const none = await newUser(t, admin, 'tr_none', 'custom');
    expect((await t.http().get('/api/v1/transfers').set(bearer(none.token))).status).toBe(403);
    expect((await t.http().get('/api/v1/performance').set(bearer(none.token))).status).toBe(403);
  });

  it('performance: four sections in the legacy order, score, create, validate, delete', async () => {
    const p = (await t.http().get('/api/v1/performance').set(bearer(admin)).expect(200)).body;
    expect(p.sections.map((s: { kind: string; count: number }) => [s.kind, s.count])).toEqual([['employee', 1], ['worker', 2], ['supervisor', 0], ['driver', 0]]);
    const ws = p.sections[1].rows;
    expect(ws.map((r: { id: string }) => r.id)).toEqual(['r2', 'r1']);
    expect(ws[1]).toMatchObject({ name: 'عامل أول', score: 35 }); // 8+9+7+6+7−2
    expect(p.sections[0].rows[0]).toMatchObject({ name: 'موظف أول', commitment: 10, score: 50 });

    const o = (await t.http().get('/api/v1/performance/options').set(bearer(admin)).expect(200)).body;
    expect(o.people.supervisor).toEqual([{ id: 's1', name: 'مشرف أول', code: 'SUP-001' }]);
    const body = { kind: 'supervisor', personId: 's1', date: '2026-06-01', commitment: 8, attendanceScore: 8, productivity: 7, quality: 7, managerScore: 7, violations: 1, notes: ' كويس ' };
    const c = (await t.http().post('/api/v1/performance').set(bearer(admin)).send(body).expect(201)).body;
    expect(c).toMatchObject({ kind: 'supervisor', personId: 's1', notes: 'كويس', score: 36 });
    expect((await rec('performanceReviews', c.id)).data).toMatchObject({ commitment: 8, violations: 1, managerScore: 7 });
    expect((await t.http().post('/api/v1/performance').set(bearer(admin)).send({ ...body, personId: 'w1' })).status).toBe(400); // مش مشرف
    expect((await t.http().post('/api/v1/performance').set(bearer(admin)).send({ ...body, quality: 11 })).status).toBe(400);
    await t.http().delete(`/api/v1/performance/${c.id}`).set(bearer(admin)).expect(200);
    expect((await t.http().get('/api/v1/performance').set(bearer(admin))).body.sections[2].count).toBe(0);
    const v = await newUser(t, admin, 'pf_viewer', 'viewer');
    const pv = (await t.http().get('/api/v1/performance').set(bearer(v.token)).expect(200)).body;
    expect(pv.can).toEqual({ add: false, delete: false });
    expect((await t.http().post('/api/v1/performance').set(bearer(v.token)).send(body)).status).toBe(403);
    expect((await t.http().delete('/api/v1/performance/r1').set(bearer(v.token))).status).toBe(403);
  });
});
