import { adminToken, bearer, createTestApp, newUser, sync, TestApp } from './app';

/**
 * 13م.4أ (DEC-0156 م-2): صفحة الشخص ولوحات الموارد البشرية. الحساب المالي = نفس صفوف المستحقات (بيانات phase83 المصطنعة في dues.e2e-spec:
 * w1 = 684.99 بالحساب الجديد، وd1 = 200، وe1 = 3350)، والملاحظات والتنبيهات المخفاة في سجل الشخص نفسه (ق-2) بالـ rev والصلاحية،
 * والأجور المحمية (B-48)، والنطاق، واللوحات بأقسامها. كل البيانات مصطنعة.
 */
describe('13M.4a person page + HR home', () => {
  let t: TestApp;
  let admin: string;
  const P = '/api/v1/person-page';
  const up = (collection: string, id: string, set: Record<string, unknown>) => ({ collection, id, op: 'upsert', baseRev: 0, set: { id, ...set } });
  const W = (id: string, pid: string, set: Record<string, unknown>) => up('workerAttendance', id, { personType: 'worker', personKind: 'worker', personId: pid, workerId: pid, status: 'present', days: 1, deduction: 0, notes: '', ...set });
  const PAY = (id: string, set: Record<string, unknown>) => up('workerPayments', id, { type: 'pay', scope: 'self', notes: '', ...set });
  const page = async (kind: string, id: string, q = '', tok = admin) => (await t.http().get(`${P}/${kind}/${id}${q}`).set(bearer(tok)).expect(200)).body;

  beforeAll(async () => {
    t = await createTestApp();
    admin = await adminToken(t);
    expect((await sync(t, admin, { changes: [
      up('departments', '__core_workers_temp__', { name: 'عمالة مؤقتة', system: true, kind: 'workers' }), up('departments', '__core_workers_perm__', { name: 'عمال الشركة', system: true, kind: 'workers' }),
      up('departments', 'dep-job', { name: 'قسم وظيفة', jobDept: true, system: true, kind: 'workers' }),
      up('supervisors', 's1', { code: 'SUP-001', name: 'سامي المشرف', status: 'active', dailyWage: 400, departmentId: '__core_supervisors__' }),
      up('workers', 'w1', { code: 'WRK-001', name: 'عامل أول', status: 'active', dailyWage: 333.33, supervisorId: 's1', departmentId: '__core_workers_temp__', notes: 'ملاحظة قديمة' }),
      up('workers', 'w2', { code: 'WRK-002', name: 'بدر الشركة', status: 'active', dailyWage: 250, supervisorId: 's1', departmentId: '__core_workers_perm__', projectId: 'pA', phone: '0100', nationalId: '29001010101011', idCardExpiry: '2030-01-01' }),
      up('workers', 'w3', { code: 'WRK-003', name: 'من غير قسم', status: 'inactive' }),
      up('drivers', 'd1', { code: 'DRV-001', name: 'أحمد السواق', status: 'active', dailyWage: 280 }),
      up('employees', 'e1', { code: 'EMP-001', name: 'أحمد المحاسب', status: 'active', salary: 6000, hireDate: '2025-01-01' }),
      W('a1', 'w1', { date: '2026-03-01', dayWage: 333.33, days: 1.5 }), W('a2', 'w1', { date: '2026-03-02', status: 'half', dayWage: 333.33 }),
      W('a3', 'w1', { date: '2026-03-03', status: 'late', dayWage: 333.33, deduction: 50 }), W('a4', 'w1', { date: '2026-03-04', status: 'absent', dayWage: 333.33 }),
      W('a5', 'w2', { date: '2026-03-01', dayWage: 250, days: 2 }), W('a6', 'w2', { date: '2026-04-02', dayWage: 250 }),
      up('workerAttendance', 'b1', { personType: 'supervisor', personId: 's1', supervisorId: 's1', workerId: '', date: '2026-03-01', status: 'present', days: 1, dayWage: 400 }),
      up('workerAttendance', 'c1', { personType: 'driver', personId: 'd1', driverId: 'd1', workerId: '', date: '2026-03-02', status: 'present', days: 1, dayWage: 280 }),
      PAY('p1', { personType: 'worker', personId: 'w1', workerId: 'w1', date: '2026-03-05', amount: 300, payCategory: 'دفع يوميات', payKind: 'daily' }),
      PAY('p2', { personType: 'worker', personId: 'w1', workerId: 'w1', type: 'penalty', date: '2026-03-06', amount: 40, payCategory: 'تأخير', payKind: 'penalty' }),
      PAY('p3', { personType: 'worker', personId: 'w2', workerId: 'w2', type: 'bonus', date: '2026-03-06', amount: 100, payCategory: 'مكافأة', payKind: 'bonus', status: 'accrued' }),
      PAY('p4', { personType: 'supervisor', personId: 's1', workerId: '', date: '2026-03-07', amount: 200, payKind: 'daily' }),
      PAY('p5', { personType: 'employee', personId: 'e1', workerId: '', date: '2026-03-10', amount: 2500, payKind: 'salary', salaryAmount: 2500 }),
      PAY('p6', { personType: 'driver', personId: 'd1', workerId: '', date: '2026-04-01', amount: 50, payKind: 'daily' }),
      up('employeePenalties', 'k1', { employeeId: 'e1', date: '2026-03-11', amount: 150, reason: 'غياب', type: 'penalty' }),
      up('costs', 'cs1', { personKind: 'worker', personId: 'w1', date: '2026-03-03', amount: 75, item: 'مواصلات', project: 'مشروع أ' }),
      up('expenses', 'ex1', { personKind: 'driver', personId: 'd1', date: '2026-03-02', amount: 30, item: 'سولار' }),
      up('personDocuments', 'pd1', { personId: 'w1', title: 'صورة البطاقة', date: '2026-02-01', expiryDate: '2020-01-01', attachments: [{ name: 'id.pdf', addedAt: '2026-02-01' }] }),
      up('leaves', 'l1', { personKind: 'employee', employeeId: 'e1', personId: 'e1', type: 'annual', from: '2026-12-01', to: '2026-12-03', days: 3, status: 'approved' }),
    ] })).status).toBe(200);
  });
  afterAll(async () => t?.close());

  it('worker page: info, issues, legacy note, documents, and the finance = dues row (all time)', async () => {
    const r = await page('worker', 'w1', '?period=all');
    expect(r).toMatchObject({ kind: 'worker', kindLabel: 'عامل', person: { id: 'w1', code: 'WRK-001', dailyWage: 333.33 }, view: { supervisorName: 'سامي المشرف', departmentName: 'عمالة مؤقتة', statusLabel: 'نشط' } });
    expect(r.issues).toEqual(expect.arrayContaining(['الرقم القومي ناقص']));
    expect(r.notesLog).toEqual([{ id: 'legacy', text: 'ملاحظة قديمة', at: '' }]);
    expect(r.documents).toEqual([{ name: 'id.pdf', src: 'صورة البطاقة', date: '2026-02-01', expiry: '2020-01-01' }]);
    expect(r.range).toMatchObject({ period: 'all', from: '', to: '' });
    const f = r.finance;
    expect([f.due, f.extras, f.costs, f.bonus, f.penalty, f.expenses, f.paid, f.remaining]).toEqual(['949.99', 75, 75, 0, 40, 0, 300, '684.99']);
    expect([f.status.ico, f.pct]).toEqual(['◐', 30]);
    expect(f.costsList).toEqual([{ id: 'cs1', date: '2026-03-03', item: 'مواصلات', project: 'مشروع أ', amount: 75 }]);
    expect(f.payments.map((x: { id: string }) => x.id)).toEqual(['p1']); // الخصم مش صرف
    expect(f.lastPayment).toEqual({ date: '2026-03-05', amount: 300 });
    expect(r.can).toEqual({ edit: true, pay: true });
  });

  it('periods: custom range, previous month / month by Cairo date, bad ranges', async () => {
    const m = await page('worker', 'w2', '?period=custom&from=2026-03-01&to=2026-03-31');
    expect([m.finance.remaining, m.finance.extras, m.finance.payments.length]).toEqual(['600', 100, 0]); // 2 يوم × 250 + مكافأة 100
    expect(m.finance.status.ico).toBe('⏳');
    const all = await page('worker', 'w2', '?period=all');
    expect(all.finance.remaining).toBe('850');
    const cur = await page('worker', 'w2');
    expect(cur.range.period).toBe('month');
    expect(cur.range.from).toMatch(/^\d{4}-\d{2}-01$/);
    expect(cur.finance).toMatchObject({ due: '0', paid: 0, status: { ico: '—' } });
    expect((await t.http().get(`${P}/worker/w2?period=custom&from=2026-03-31&to=2026-03-01`).set(bearer(admin))).status).toBe(400);
    expect((await t.http().get(`${P}/worker/w2?period=week`).set(bearer(admin))).status).toBe(400);
  });

  it('supervisor (own numbers), driver (expenses), employee (salary + leave balance)', async () => {
    const s = await page('supervisor', 's1', '?period=all');
    expect([s.finance.due, s.finance.paid]).toEqual(['400', 200]);
    const d = await page('driver', 'd1', '?period=all');
    expect([d.finance.expenses, d.finance.remaining]).toEqual([30, '200']);
    expect(d.finance.expensesList).toEqual([{ id: 'ex1', date: '2026-03-02', item: 'سولار', project: '', amount: 30 }]);
    const e = await page('employee', 'e1', '?period=all');
    expect([e.finance.due, e.finance.penalty, e.finance.paid, e.finance.remaining]).toEqual(['6000', 150, 2500, '3350']);
    expect(typeof e.leaveBalance).toBe('number');
    expect((await t.http().get(`${P}/employee/nope`).set(bearer(admin))).status).toBe(404);
    expect((await t.http().get(`${P}/robot/w1`).set(bearer(admin))).status).toBe(404);
  });

  it('notes and dismissed alerts: same record, rev, legacy note kept, audit', async () => {
    const a = await t.http().post(`${P}/worker/w1/notes`).set(bearer(admin)).send({ text: '  اتأخر يومين  ' }).expect(201);
    expect(a.body).toEqual({ ok: true, changed: true });
    let r = await page('worker', 'w1');
    expect(r.notesLog.map((n: { text: string }) => n.text)).toEqual(['ملاحظة قديمة', 'اتأخر يومين']);
    const [row] = await t.ds.query(`SELECT data FROM legacy_records WHERE collection = 'workers' AND id = 'w1'`);
    expect(row.data.notes).toBe('ملاحظة قديمة\nاتأخر يومين'); // القديمة بتقرا notes
    const nid = r.notesLog[1].id;
    await t.http().delete(`${P}/worker/w1/notes/${nid}`).set(bearer(admin)).expect(200);
    expect((await t.http().delete(`${P}/worker/w1/notes/${nid}`).set(bearer(admin))).status).toBe(404);
    expect((await t.http().post(`${P}/worker/w1/notes`).set(bearer(admin)).send({ text: '   ' })).status).toBe(400);

    await t.http().post(`${P}/worker/w1/dismiss`).set(bearer(admin)).send({ text: 'الرقم القومي ناقص' }).expect(201);
    r = await page('worker', 'w1');
    expect(r.issues).not.toContain('الرقم القومي ناقص');
    expect(r.dismissed).toEqual(['الرقم القومي ناقص']);
    expect((await t.http().post(`${P}/worker/w1/dismiss`).set(bearer(admin)).send({ text: 'مش تنبيه' })).status).toBe(400);
    await t.http().post(`${P}/worker/w1/restore`).set(bearer(admin)).send({ text: 'الرقم القومي ناقص' }).expect(201);
    r = await page('worker', 'w1');
    expect([r.dismissed, r.issues.includes('الرقم القومي ناقص')]).toEqual([[], true]);
    const [{ n }] = await t.ds.query(`SELECT count(*)::int AS n FROM "changes" WHERE "collection" = 'workers' AND record_id = 'w1'`);
    expect(n).toBe(5); // الإنشاء + 4 كتابات (الملاحظة، والحذف، والإخفاء، والإظهار) — المحاولات الغلط مااتكتبتش
  });

  it('permissions: viewer reads without wages/finance, cannot write; no rights = 403', async () => {
    const pm = await newUser(t, admin, 'pp_pm', 'projectManager', { projectScope: ['pA'] });
    const r = await page('worker', 'w2', '', pm.token);
    expect(r.person.dailyWage).toBeUndefined(); // B-48
    expect(r.finance).toBeNull(); // مالوش المستحقات
    expect((await t.http().get(`${P}/worker/w1`).set(bearer(pm.token))).status).toBe(404); // برّه نطاقه
    const v = await newUser(t, admin, 'pp_viewer', 'viewer');
    expect((await page('worker', 'w1', '', v.token)).can.edit).toBe(false);
    expect((await t.http().post(`${P}/worker/w1/notes`).set(bearer(v.token)).send({ text: 'x' })).status).toBe(403);
    const none = await newUser(t, admin, 'pp_none', 'custom');
    expect((await t.http().get(`${P}/worker/w1`).set(bearer(none.token))).status).toBe(403);
    expect((await t.http().get('/api/v1/hr-home').set(bearer(none.token))).status).toBe(403);
  });

  it('HR home: cards in the legacy order, departments by count, none', async () => {
    const h = (await t.http().get('/api/v1/hr-home').set(bearer(admin)).expect(200)).body;
    expect(h.cards.map((c: { page: string }) => c.page)).toEqual(['employees', 'supervisors', 'workers', 'drivers', 'equipment', 'attendance', 'workerAttendance', 'leaves', 'performance']);
    const w = h.cards.find((c: { page: string }) => c.page === 'workers');
    expect(w).toMatchObject({ count: 3, sub: '2 نشط' });
    expect(w.depts.none).toBe(1);
    expect(w.depts.top.map((d: { id: string; count: number }) => [d.id, d.count])).toEqual([['__core_workers_perm__', 1], ['__core_workers_temp__', 1]]); // بترتيب الأقسام الثابتة لما العدد يتساوى
    expect(w.depts.more).toBe(0);
    expect(h.cards.find((c: { page: string }) => c.page === 'workerAttendance')).toMatchObject({ count: 8, sub: 'سجل', depts: null });
  });
});
