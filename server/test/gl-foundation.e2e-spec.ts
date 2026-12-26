import { adminToken, bearer, createTestApp, newUser, sync, TestApp } from './app';
import { COA_TEMPLATE } from '../src/gl/coa-template';

/**
 * 10.1 — أساس المحاسبة العامة (DEC-0148): الدليل المقترح وقواعد الشجرة، ومراكز التكلفة (المشروع = مركز)،
 * والسنة المالية بـ 12 فترة والقفل بالترتيب والفتح تاني بسبب (والسجل إلحاق بس)، والصلاحيات (المحاسب مايقفلش الفترات).
 */
describe('10.1 gl foundation', () => {
  let t: TestApp;
  let admin: string;
  let accountant: string;
  let manager: string;
  let k = 0;
  const G = '/api/v1/gl';
  const post = (path: string, body: Record<string, unknown> = {}, tok = admin) => t.http().post(path).set(bearer(tok)).set('Idempotency-Key', `gl-key-${++k}`).send(body);
  const patch = (path: string, body: Record<string, unknown>, tok = admin) => t.http().patch(path).set(bearer(tok)).send(body);
  const get = async (path: string, tok = admin) => (await t.http().get(path).set(bearer(tok))).body;
  const byCode = async (code: string) => (await get(`${G}/accounts`)).rows.find((r: { code: string }) => r.code === code);

  beforeAll(async () => {
    t = await createTestApp();
    admin = await adminToken(t);
    expect((await sync(t, admin, { changes: [
      { collection: 'projects', id: 'p1', op: 'upsert', baseRev: 0, set: { name: 'مشروع الشروق', code: 'PRJ-001' } },
      { collection: 'projects', id: 'p2', op: 'upsert', baseRev: 0, set: { name: 'برج النيل', code: 'PRJ-002' } },
    ] })).status).toBe(200);
    accountant = (await newUser(t, admin, 'gl_acc', 'glAccountant')).token;
    manager = (await newUser(t, admin, 'gl_fm', 'financeManager')).token;
  });
  afterAll(async () => t?.close());

  it('chart: proposed template loads once, tree rules, types and normal sides', async () => {
    expect((await get(`${G}/accounts`)).empty).toBe(true);
    const l = await post(`${G}/accounts/load-template`, {}, accountant);
    expect([l.status, l.body.loaded]).toEqual([201, COA_TEMPLATE.length]);
    expect((await post(`${G}/accounts/load-template`)).body.code).toBe('NOT_EMPTY');
    const c = await get(`${G}/accounts`);
    expect(c.rows.map((r: { code: string }) => r.code).slice(0, 4)).toEqual(['1', '11', '111', '1111']);
    const cash = c.rows.find((r: { code: string }) => r.code === '1211');
    expect([cash.name, cash.level, cash.type, cash.normalSide, cash.postable, cash.systemKey, cash.requiresCostCenter]).toEqual(['الخزينة الرئيسية', 4, 'asset', 'debit', true, 'cash.main', false]);
    const rev = c.rows.find((r: { code: string }) => r.code === '4111');
    expect([rev.type, rev.normalSide, rev.requiresCostCenter, rev.systemKey]).toEqual(['revenue', 'credit', true, 'revenue.certificates']);
    expect(c.rows.find((r: { code: string }) => r.code === '121').postable).toBe(false);
    // كل حساب تحليلي (من غير فروع) في المستوى 4، وكل المفاتيح فريدة
    expect(c.rows.filter((r: { postable: boolean }) => r.postable).every((r: { level: number }) => r.level === 4)).toBe(true);
    expect(c.cards.total).toBe(COA_TEMPLATE.length);
  });

  it('chart: add, code rules, inherit type, edit, deactivate, delete', async () => {
    const p121 = await byCode('121');
    const add = (b: Record<string, unknown>, tok = accountant) => post(`${G}/accounts`, b, tok);
    expect((await add({ code: '1311', name: 'ن', parentId: p121.id })).body.message).toBe('كود الحساب لازم يبدأ بكود الحساب الأب (121) ويبقى أطول منه');
    expect((await add({ code: '12a5', name: 'ن', parentId: p121.id })).body.message).toBe('كود الحساب أرقام بس (لحد 12 رقم)');
    expect((await add({ code: '1211', name: 'ن', parentId: p121.id })).body.message).toBe('الكود 1211 مستخدم');
    expect((await add({ code: '12151', name: 'ن', parentId: (await byCode('1211')).id })).body.message).toBe('أقصى عمق للدليل 4 مستويات');
    expect((await add({ code: '61', name: 'ن', type: 'expense' })).body.message).toBe('الحساب الرئيسي (المستوى الأول) كوده رقم واحد');
    const a = await add({ code: '1215', name: 'خزينة موقع الشروق', parentId: p121.id, type: 'expense' });
    expect([a.status, a.body.level, a.body.type, a.body.normalSide, a.body.postable, a.body.requiresCostCenter]).toEqual([201, 4, 'asset', 'debit', true, false]);
    const e = await add({ code: '6128', name: 'ضيافة', parentId: (await byCode('612')).id });
    expect(e.body.requiresCostCenter).toBe(true);
    // تعديل الاسم والكود (مالوش فروع)، والتعارض
    const u = await patch(`${G}/accounts/${a.body.id}`, { rev: a.body.rev, name: 'عهدة موقع الشروق', code: '1216' }, accountant);
    expect([u.status, u.body.name, u.body.code]).toEqual([200, 'عهدة موقع الشروق', '1216']);
    expect((await patch(`${G}/accounts/${a.body.id}`, { rev: a.body.rev, name: 'ن' }, accountant)).status).toBe(409);
    expect((await patch(`${G}/accounts/${p121.id}`, { rev: p121.rev, code: '129' }, accountant)).body.message).toBe('مينفعش تغيّر كود حساب ليه فروع');
    // الإيقاف: الأب مايتوقفش وفروعه شغالة
    expect((await patch(`${G}/accounts/${p121.id}`, { rev: p121.rev, active: false }, accountant)).body.message).toBe('أوقف الفروع الأول');
    // المسح: المحاسب ماعندوش صلاحية، والمدير المالي بيمسح حساب مالوش فروع ومش مربوط بقالب
    expect((await t.http().delete(`${G}/accounts/${a.body.id}`).set(bearer(accountant))).status).toBe(403);
    expect((await t.http().delete(`${G}/accounts/${(await byCode('1211')).id}`).set(bearer(manager))).body.message).toBe('الحساب ده مربوط بقوالب الترحيل — أوقفه بدل ما تمسحه');
    expect((await t.http().delete(`${G}/accounts/${a.body.id}`).set(bearer(manager))).body).toEqual({ ok: true });
    expect((await t.ds.query(`SELECT count(*)::int AS n FROM integration_events WHERE aggregate_type = 'gl-account' AND aggregate_id = $1`, [a.body.id]))[0].n).toBe(3);
  });

  it('cost centers: sync projects + admin and equipment once, manual, project rules', async () => {
    const s = await post(`${G}/cost-centers/sync-projects`, {}, accountant);
    expect([s.status, s.body.created]).toEqual([201, 6]);
    expect((await post(`${G}/cost-centers/sync-projects`, {}, accountant)).body.created).toBe(0);
    const cc = await get(`${G}/cost-centers`, accountant);
    expect(cc.rows.map((r: { code: string; kind: string }) => [r.code, r.kind])).toEqual([['ADM', 'admin'], ['EQP', 'equipment'], ['OPS', 'shared'], ['TRD', 'supply'], ['PRJ-001', 'project'], ['PRJ-002', 'project']]);
    expect(cc.projectsWithout).toEqual([]);
    expect((await post(`${G}/cost-centers`, { code: 'X1', name: 'ن', kind: 'project', projectId: 'p1' }, accountant)).body.message).toBe('المشروع ده ليه مركز تكلفة بالفعل');
    expect((await post(`${G}/cost-centers`, { code: 'X1', name: 'ن', kind: 'other', projectId: 'p1' }, accountant)).body.message).toBe('المشروع لمراكز التكلفة من نوع «مشروع» بس');
    expect((await post(`${G}/cost-centers`, { code: 'ADM', name: 'ن', kind: 'other' }, accountant)).body.message).toBe('الكود ADM مستخدم');
    const o = await post(`${G}/cost-centers`, { code: 'WS', name: 'الورشة', kind: 'other' }, accountant);
    expect([o.status, o.body.kindLabel]).toEqual([201, 'أخرى']);
    const u = await patch(`${G}/cost-centers/${o.body.id}`, { rev: o.body.rev, active: false }, accountant);
    expect(u.body.active).toBe(false);
    await expect(t.ds.query(`INSERT INTO cost_centers (id, code, name, kind) VALUES ('z', 'Z', 'ز', 'project')`)).rejects.toThrow(/ck_cost_centers_project/);
  });

  it('fiscal year: 12 periods, close in order, reopen latest with a reason, history append-only, permissions', async () => {
    expect((await post(`${G}/fiscal-years`, { year: 2027 }, accountant)).status).toBe(403);
    const y = await post(`${G}/fiscal-years`, { year: 2027 }, manager);
    expect(y.status).toBe(201);
    const yr = y.body.years[0];
    expect([yr.year, yr.startDate, yr.endDate, yr.periods.length, yr.periods[1].endDate, yr.periods[1].label]).toEqual([2027, '2027-01-01', '2027-12-31', 12, '2027-02-28', 'فبراير 2027']);
    expect((await post(`${G}/fiscal-years`, { year: 2027 }, manager)).body.message).toBe('السنة 2027 موجودة بالفعل');
    const p = (no: number) => yr.periods[no - 1];
    expect((await post(`${G}/periods/${p(2).id}/close`, { rev: p(2).rev }, manager)).body.message).toBe('اقفل الفترات اللي قبلها الأول (يناير)');
    expect((await post(`${G}/periods/${p(1).id}/close`, { rev: p(1).rev }, accountant)).status).toBe(403);
    let r = await post(`${G}/periods/${p(1).id}/close`, { rev: p(1).rev }, manager);
    expect([r.status, r.body.years[0].periods[0].status, r.body.years[0].periods[0].closedBy]).toEqual([201, 'closed', 'gl_fm']);
    const p1 = r.body.years[0].periods[0];
    r = await post(`${G}/periods/${p(2).id}/close`, { rev: p(2).rev }, manager);
    expect(r.body.years[0].periods[1].status).toBe('closed');
    expect((await post(`${G}/periods/${p1.id}/reopen`, { rev: p1.rev, reason: 'تصحيح' }, manager)).body.message).toBe('افتح الفترات اللي بعدها الأول (الفتح تاني للأحدث المقفول بس)');
    const p2 = r.body.years[0].periods[1];
    expect((await post(`${G}/periods/${p2.id}/reopen`, { rev: p2.rev }, manager)).body.message).toBe('اكتب سبب فتح الفترة تاني');
    r = await post(`${G}/periods/${p2.id}/reopen`, { rev: p2.rev, reason: 'فاتورة اتسجلت متأخر' }, manager);
    expect([r.body.years[0].periods[1].status, r.body.years[0].history.map((h: { action: string; period: string }) => [h.action, h.period])]).toEqual(['open', [['closed', 'يناير 2027'], ['closed', 'فبراير 2027'], ['reopened', 'فبراير 2027']]]);
    expect(r.body.years[0].history[2].reason).toBe('فاتورة اتسجلت متأخر');
    await expect(t.ds.query(`DELETE FROM fiscal_period_history`)).rejects.toThrow(/append-only/);
    await expect(t.ds.query(`UPDATE fiscal_periods SET closed_by = NULL WHERE id = $1`, [p1.id])).rejects.toThrow(/ck_fiscal_periods_closed/);
    // المحاسب بيشوف الفترات
    expect((await get(`${G}/fiscal-years`, accountant)).years.length).toBe(1);
  });

  it('roles: viewer reads, other roles without gl pages are refused', async () => {
    const viewer = (await newUser(t, admin, 'gl_viewer', 'viewer')).token;
    expect((await t.http().get(`${G}/accounts`).set(bearer(viewer))).status).toBe(200);
    expect((await post(`${G}/cost-centers`, { code: 'V', name: 'ن', kind: 'other' }, viewer)).status).toBe(403);
    const hr = (await newUser(t, admin, 'gl_wh', 'warehouse')).token;
    expect((await t.http().get(`${G}/accounts`).set(bearer(hr))).status).toBe(403);
  });
});
