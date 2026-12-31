import { bearer, bootstrap, adminToken, createTestApp, createUser, newUser, sync, TestApp } from './app';

/** مراجعة الإعدادات (المرحلة 1): قفل المزامنة، وفصل المهام في إدارة المستخدمين، وسجل التدقيق، وتاريخ السريان، وحد المرفق */
describe('settings hardening', () => {
  let t: TestApp, admin: string;
  let manager: { id: string; token: string }, hr: { id: string; token: string }, fm: { id: string; token: string };
  const S = '/api/v1/settings';
  const as = (tok: string) => ({
    get: (u: string) => t.http().get(u).set(bearer(tok)), put: (u: string, b: object) => t.http().put(u).set(bearer(tok)).send(b),
    post: (u: string, b: object = {}) => t.http().post(u).set(bearer(tok)).send(b), patch: (u: string, b: object) => t.http().patch(u).set(bearer(tok)).send(b),
  });

  beforeAll(async () => {
    t = await createTestApp();
    admin = await adminToken(t);
    manager = await newUser(t, admin, 'sh_manager', 'hr', { manageUsers: true });
    hr = await newUser(t, admin, 'sh_hr', 'hr');
    fm = await newUser(t, admin, 'sh_fm', 'financeManager');
  });
  afterAll(async () => t?.close());

  describe('settings documents over /api/sync', () => {
    const KEYS = ['settings', 'brandLogo', 'requiredDocsByKind', 'requiredDocsEmpty', 'clients.settings', 'warehouses.settings', 'customFieldDefs', 'formLayouts', 'expenseSettings'];
    it.each(KEYS)('%s: an ordinary editor gets 403 and nothing is written', async (key) => {
      const r = await sync(t, hr.token, { docs: [{ key, op: 'patch', baseRev: 0, set: { companyName: 'اختراق', workDaysPerMonth: 1, nextPaymentNo: 1 } }] });
      expect(r.status).toBe(403);
      expect(await t.ds.query(`SELECT 1 FROM docs WHERE key = $1`, [key])).toHaveLength(0);
    });
    it('403 comes before 400 (malformed settings change), and one settings key blocks the whole batch', async () => {
      expect((await sync(t, hr.token, { docs: [{ key: 'settings', op: 'nope' }] })).status).toBe(403);
      expect((await sync(t, admin, { docs: [{ key: 'settings', op: 'nope' }] })).status).toBe(400);
      const mixed = await sync(t, hr.token, { changes: [{ collection: 'employees', id: 'sh_e1', op: 'upsert', baseRev: 0, set: { name: 'س' } }], docs: [{ key: 'settings', op: 'patch', baseRev: 0, set: { companyName: 'x' } }] });
      expect(mixed.status).toBe(403);
      expect(await t.ds.query(`SELECT 1 FROM legacy_records WHERE id = 'sh_e1'`)).toHaveLength(0);
    });
    it('working lists stay open to editors; the holder of an explicit settings permission may write', async () => {
      expect((await sync(t, hr.token, { docs: [{ key: 'expenseTypes', op: 'set', baseRev: 0, value: ['نقل'] }] })).status).toBe(200);
      const holder = await newUser(t, admin, 'sh_holder', 'hr', { pages: [{ page: 'backup', view: true, add: false, edit: true, delete: false }] });
      expect((await sync(t, holder.token, { docs: [{ key: 'warehouses.settings', op: 'patch', baseRev: 0, set: { itemPrefix: 'ITM-' } }] })).status).toBe(200);
    });
    it('screens that own a setting keep working with their own permission (alert limits by the finance manager)', async () => {
      await as(fm.token).put('/api/v1/alerts/thresholds', { docSoonDays: 25 }).expect(200);
    });
  });

  describe('delegated user manager', () => {
    const page = (p: string, x: Partial<Record<'view' | 'add' | 'edit' | 'delete', boolean>>) => ({ page: p, view: false, add: false, edit: false, delete: false, ...x });
    it('cannot give anyone — or himself — approve / pay / post, or an action he does not hold', async () => {
      for (const a of ['approve', 'pay', 'post', 'print']) for (const id of [hr.id, manager.id]) expect([a, (await as(manager.token).put(`/api/users/${id}/doc-actions`, { [a]: true })).status]).toEqual([a, 403]);
      expect(await t.ds.query(`SELECT 1 FROM user_action_permissions WHERE user_id = ANY($1)`, [[hr.id, manager.id]])).toHaveLength(0);
    });
    it('may keep what the admin granted and may take actions away', async () => {
      await as(admin).put(`/api/users/${hr.id}/doc-actions`, { approve: true, print: true }).expect(200);
      await as(manager.token).put(`/api/users/${hr.id}/doc-actions`, { approve: true, print: null }).expect(200);
      expect((await as(admin).get(`/api/users/${hr.id}/doc-actions`)).body.effective).toMatchObject({ approve: true, print: false });
    });
    it('cannot widen pages, flags, roles or his own account beyond what he holds', async () => {
      expect((await as(manager.token).patch(`/api/users/${hr.id}`, { pages: [page('gl.journals', { view: true })] })).status).toBe(403);
      expect((await as(manager.token).patch(`/api/users/${manager.id}`, { pages: [page('ledger.payments', { view: true, add: true })] })).status).toBe(403);
      expect((await as(manager.token).patch(`/api/users/${hr.id}`, { role: 'financeManager' })).status).toBe(403);
      expect((await createUser(t, manager.token, { username: 'sh_x1', password: 'Data#User#2026', role: 'financeManager' })).status).toBe(403);
      expect((await as(manager.token).patch(`/api/users/${hr.id}`, { pages: [page('employees', { view: true })] })).status).toBe(200); // تضييق
      expect((await as(manager.token).patch(`/api/users/${hr.id}`, { pages: [] })).status).toBe(200); // رجوع لحاجة هو معاه
    });
    it('a manager limited to some projects cannot open the others', async () => {
      const pm = await newUser(t, admin, 'sh_scoped', 'custom', { manageUsers: true, projectScope: ['p1'], pages: [page('projects', { view: true })] });
      const mk = (username: string, projectScope?: string[] | null) => createUser(t, pm.token, { username, password: 'Data#User#2026', role: 'custom', ...(projectScope === undefined ? {} : { projectScope }) });
      expect((await mk('sh_s1')).status).toBe(403);
      expect((await mk('sh_s2', ['p1', 'p2'])).status).toBe(403);
      expect((await mk('sh_s3', ['p1'])).status).toBe(201);
    });
    it('cannot reset 2FA of anybody, nor the password of an admin or a higher user; 403 before 404/400', async () => {
      const adminId = (await as(admin).get('/api/me')).body.id;
      for (const id of [adminId, fm.id, hr.id, '00000000-0000-4000-8000-000000000000']) expect((await as(manager.token).post(`/api/users/${id}/2fa/reset`)).status).toBe(403);
      for (const id of [adminId, fm.id]) expect((await as(manager.token).post(`/api/users/${id}/reset-password`, { newPassword: 'x' })).status).toBe(403);
      const low = await newUser(t, admin, 'sh_low', 'custom', { pages: [page('employees', { view: true })] });
      await as(manager.token).post(`/api/users/${low.id}/reset-password`, { newPassword: 'Other#Pass#2026' }).expect(204);
    });
    it('the real admin still grants approval to any approver', async () => {
      const r = await as(admin).put(`/api/users/${fm.id}/doc-actions`, { approve: true, pay: true, post: true }).expect(200);
      expect(r.body.effective).toMatchObject({ approve: true, pay: true, post: true });
      expect(r.body.before).toBeUndefined();
    });
  });

  describe('audit trail', () => {
    it('the bootstrap carries audit rows for the system admin only', async () => {
      expect((await bootstrap(t, admin)).data.auditLog.length).toBeGreaterThan(0);
      for (const tok of [manager.token, hr.token, fm.token, (await newUser(t, admin, 'sh_viewer', 'viewer')).token]) expect((await bootstrap(t, tok)).data.auditLog).toEqual([]);
    });
    it('user edits keep the value before and after, and the report shows both', async () => {
      const u = await newUser(t, admin, 'sh_aud', 'custom');
      await as(admin).patch(`/api/users/${u.id}`, { name: 'اسم جديد', projectScope: ['p1'], pages: [{ page: 'payroll', view: true, add: false, edit: false, delete: false }] }).expect(200);
      await as(admin).put(`/api/users/${u.id}/doc-actions`, { approve: true }).expect(200);
      const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(new Date());
      const rows = (await as(admin).get(`/api/v1/reports/audit?source=security&q=${u.id}&from=${today}&to=${today}`)).body.rows;
      const val = (action: string, field: string) => rows.find((x: { action: string }) => x.action === action).values.find((v: { field: string }) => v.field === field);
      expect(val('users.update', 'name')).toMatchObject({ before: '—', after: 'اسم جديد' });
      expect(val('users.update', 'projectScope')).toMatchObject({ before: 'كل المشاريع', after: 'p1' });
      expect(val('users.update', 'page:payroll')).toMatchObject({ before: 'ممنوع', after: 'عرض' });
      expect(val('users.doc_actions', 'approve')).toMatchObject({ before: 'ممنوع', after: 'مسموح' });
    });
    it('settings edits show the old and the new value', async () => {
      const c = (await as(admin).get(`${S}/company`)).body;
      const c2 = (await as(admin).put(`${S}/company`, { rev: c.rev, companyName: 'شركة أ' }).expect(200)).body;
      await as(admin).put(`${S}/company`, { rev: c2.rev, companyName: 'شركة ب' }).expect(200);
      const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(new Date());
      const rows = (await as(admin).get(`/api/v1/reports/audit?source=data&entity=%24doc&q=settings&from=${today}&to=${today}`)).body.rows;
      expect(rows[0].values).toEqual([{ field: 'companyName', label: 'اسم الشركة', before: 'شركة أ', after: 'شركة ب' }]);
    });
  });

  describe('required papers: two people editing', () => {
    it('the second save of the same list gets 409 and changes nothing; another list still saves', async () => {
      const first = (await as(admin).get(`${S}/required-docs`)).body.rev;
      await as(admin).put(`${S}/required-docs/worker`, { rev: first, docs: [{ label: 'ورقة أولى' }] }).expect(200);
      const late = await as(manager.token).put(`${S}/required-docs/worker`, { rev: first, docs: [] });
      expect(late.status).toBe(409);
      expect(late.body.message).toContain('حدّث الصفحة');
      expect((await as(manager.token).post(`${S}/required-docs/worker/reset`, { rev: first })).status).toBe(409);
      const now = (await as(admin).get(`${S}/required-docs`)).body;
      expect(now.kinds.worker).toMatchObject({ source: 'custom', docs: [{ label: 'ورقة أولى' }] });
      await as(manager.token).put(`${S}/required-docs/driver`, { rev: first, docs: [{ label: 'رخصة' }] }).expect(200);
      expect((await as(admin).put(`${S}/required-docs/worker`, { docs: [] })).status).toBe(400); // rev إجباري
      expect((await as(hr.token).put(`${S}/required-docs/worker`, {})).status).toBe(403);
    });
  });

  describe('monthly work days start on their effective date', () => {
    const due = async (month: string) => { const r = await as(admin).get(`/api/v1/dues/table?tab=employees&from=${month}-01&to=${month}-28`).expect(200); return Number(r.body.rows.find((x: { id: string }) => x.id === 'sh_emp').due); };
    it('old months keep their value, the new month uses the new one; before/after is audited', async () => {
      const set = await t.ds.query(`SELECT rev FROM docs WHERE key = 'settings'`);
      const seed = await sync(t, admin, {
        changes: [{ collection: 'employees', id: 'sh_emp', op: 'upsert', baseRev: 0, set: { name: 'موظف تجريبي', salary: 7800, hireDate: '2020-01-01' } },
          ...['2026-03-10', '2026-06-10'].map((date, i) => ({ collection: 'attendance', id: `sh_att${i}`, op: 'upsert', baseRev: 0, set: { employeeId: 'sh_emp', date, status: 'absent' } }))],
        docs: [{ key: 'settings', op: 'patch', baseRev: set[0].rev, set: { employeeSalaryMode: 'deductAbsence' } }],
      });
      expect(seed.status).toBe(200);
      const was = { march: await due('2026-03'), june: await due('2026-06') };
      const r = (await as(admin).get(`${S}/work-rules`)).body;
      expect(r.workDaysPerMonth).toMatchObject({ current: 26, base: 26, history: [] });
      expect((await as(admin).put(`${S}/work-rules`, { rev: r.rev, from: '2026-06-15', workDaysPerMonth: 30 })).status).toBe(400); // أول الشهر بس
      const s = (await as(admin).put(`${S}/work-rules`, { rev: r.rev, from: '2026-06-01', workDaysPerMonth: 30 }).expect(200)).body;
      expect(s.workDaysPerMonth.history).toEqual([{ from: '2026-06-01', value: 30 }]);
      expect(await due('2026-03')).toBe(was.march);
      expect(Math.round((await due('2026-06')) - was.june)).toBe(40); // خصم اليوم: 300 ← 260
      const diff = (await t.ds.query(`SELECT diff FROM changes WHERE collection = '$doc' AND record_id = 'settings' ORDER BY seq DESC LIMIT 1`))[0].diff;
      expect(diff).toMatchObject({ set: { workDaysPerMonthHistory: [{ from: '2026-06-01', value: 30 }] }, before: { workDaysPerMonthHistory: null } });
    });
    it('refuses a date inside a closed period; ordinary users get 403 before any check', async () => {
      const uid = (await as(admin).get('/api/me')).body.id;
      await as(admin).post('/api/v1/gl/fiscal-years', { year: 2026 }).set('Idempotency-Key', 'sh-year-2026').expect(201);
      await t.ds.query(`UPDATE fiscal_periods SET status = 'closed', closed_by = $1, closed_at = now() WHERE year = 2026 AND period_no <= 9`, [uid]);
      const r = (await as(admin).get(`${S}/work-rules`)).body;
      expect(r).toMatchObject({ minFrom: '2026-10-01', minReason: 'فيه فترات محاسبية مقفولة' });
      const bad = await as(admin).put(`${S}/work-rules`, { rev: r.rev, from: '2026-09-01', workDaysPerMonth: 28 });
      expect([bad.status, bad.body.code]).toEqual([400, 'EFFECTIVE_DATE_LOCKED']);
      expect((await as(admin).put(`${S}/work-rules`, { rev: 0, from: '2026-10-01', workDaysPerMonth: 28 })).status).toBe(409);
      expect((await as(hr.token).put(`${S}/work-rules`, { nope: 1 })).status).toBe(403);
      expect((await as(hr.token).get(`${S}/work-rules`)).status).toBe(403);
    });
  });
});
