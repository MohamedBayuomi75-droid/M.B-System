import { makePng } from '../src/settings/brand-logo.spec';
import { adminToken, bearer, createTestApp, newUser, sync, TestApp } from './app';

/**
 * 13م.1 (DEC-0156): الإعدادات العامة — بيانات الشركة وأيام العمل، والأوراق المطلوبة لكل نوع.
 * بتكتب في نفس مستندات الواجهة القديمة، فالحسابات (ملاحظات «ناقص: …» في شاشة العمال) بتقرا القيم الجديدة. كل البيانات مصطنعة.
 */
describe('13M.1 general settings', () => {
  let t: TestApp;
  let admin: string;
  const C = '/api/v1/settings/company';
  const D = '/api/v1/settings/required-docs';
  const up = (collection: string, id: string, set: Record<string, unknown>) => ({ collection, id, op: 'upsert', baseRev: 0, set: { id, ...set } });
  /** نسخة القايمة اللي الشاشة قرتها */
  const rev = async () => (await t.http().get(D).set(bearer(admin)).expect(200)).body.rev;
  /** ملاحظات العامل في جدول العمال (notesIssues) */
  const docsOfWorker = async () => JSON.stringify((await t.http().get('/api/v1/workers').set(bearer(admin)).expect(200)).body.rows.find((r: { id: string }) => r.id === 'st-w1').issues);

  beforeAll(async () => {
    t = await createTestApp();
    admin = await adminToken(t);
    expect((await sync(t, admin, { changes: [up('workers', 'st-w1', { code: 'WRK-901', name: 'عامل تجريبي', workerType: 'company', type: 'company', status: 'active', salary: 5000, basicSalary: 5000, position: 'نجار', departmentId: '__core_workers_perm__' })] })).status).toBe(200);
  });
  afterAll(async () => t?.close());

  it('company data: defaults, save, conflict on stale rev, validation', async () => {
    const a = await t.http().get(C).set(bearer(admin)).expect(200);
    expect(a.body).toMatchObject({ companyName: '', workDaysPerMonth: 26 });
    const b = await t.http().put(C).set(bearer(admin)).send({ rev: a.body.rev, companyName: ' شركة تجريبية ', companyEmail: 'info@example.test' }).expect(200);
    expect(b.body).toMatchObject({ companyName: 'شركة تجريبية', companyEmail: 'info@example.test', workDaysPerMonth: 26 });
    expect(b.body.rev).toBeGreaterThan(a.body.rev);
    // نفس المستند اللي الواجهة القديمة والحسابات بيقروه
    const [row] = await t.ds.query(`SELECT data FROM docs WHERE key = 'settings'`);
    expect(row.data).toMatchObject({ companyName: 'شركة تجريبية' });
    expect((await t.http().put(C).set(bearer(admin)).send({ rev: a.body.rev, companyName: 'قديم' })).status).toBe(409);
    for (const bad of [{ workDaysPerMonth: 30 }, { companyEmail: 'not-an-email' }]) { // أيام العمل بقت بتاريخ سريان (work-rules)
      expect((await t.http().put(C).set(bearer(admin)).send({ rev: b.body.rev, ...bad })).status).toBe(400);
    }
    for (const n of [0, 32, 2.5]) expect((await t.http().put('/api/v1/settings/work-rules').set(bearer(admin)).send({ rev: b.body.rev, from: '2030-01-01', workDaysPerMonth: n })).status).toBe(400);
    // حقل مش من بيانات الشركة مايتكتبش من هنا
    expect((await t.http().put(C).set(bearer(admin)).send({ rev: b.body.rev, nextPaymentNo: 999 })).status).toBe(400);
    // الحفظ من غير تغيير مابيعملش نسخة جديدة
    const same = await t.http().put(C).set(bearer(admin)).send({ rev: b.body.rev, companyName: 'شركة تجريبية' }).expect(200);
    expect(same.body.rev).toBe(b.body.rev);
  });

  it('required docs: defaults, custom list drives the workers screen, empty list means none, reset restores defaults', async () => {
    const a = await t.http().get(D).set(bearer(admin)).expect(200);
    expect(Object.keys(a.body.kinds)).toEqual(['employee', 'worker', 'supervisor', 'driver', 'equipment', 'resigned']);
    expect(a.body.kinds.worker.source).toBe('default');
    expect(a.body.kinds.worker.docs.map((d: { code: string }) => d.code)).toEqual(['qualification', 'military', 'birth', 'contract', 'criminal', 'id_card', 'photo', 'work_stub', 'insurance']);
    expect(a.body.kinds.driver.docs.map((d: { code: string }) => d.code)).toContain('driver_license_img');
    expect(a.body.kinds.equipment.docs[0].code).toBe('purchase_contract');
    expect(a.body.kinds.resigned.docs[0].code).toBe('res_id_card');
    expect(await docsOfWorker()).toContain('ناقص: أصل شهادة المؤهل');

    const b = await t.http().put(`${D}/worker`).set(bearer(admin)).send({ rev: await rev(), docs: [{ code: 'id_card', label: 'صورة البطاقة الشخصية' }, { label: ' ورقة تجريبية ' }, { label: 'ورقة تجريبية' }] }).expect(200);
    expect(b.body.kinds.worker.source).toBe('custom');
    expect(b.body.kinds.worker.docs.map((d: { label: string }) => d.label)).toEqual(['صورة البطاقة الشخصية', 'ورقة تجريبية']); // المكرر اتشال
    expect(b.body.kinds.worker.docs[1].code).toMatch(/^c_/);
    expect(b.body.kinds.employee.source).toBe('default'); // نوع تاني ماتأثرش
    const w = await docsOfWorker();
    expect(w).toContain('ناقص: ورقة تجريبية');
    expect(w).not.toContain('ناقص: أصل شهادة المؤهل');

    const e = await t.http().put(`${D}/worker`).set(bearer(admin)).send({ rev: await rev(), docs: [] }).expect(200);
    expect(e.body.kinds.worker).toEqual({ docs: [], source: 'empty' });
    expect(await docsOfWorker()).not.toContain('ناقص: ');

    const r = await t.http().post(`${D}/worker/reset`).set(bearer(admin)).send({ rev: await rev() }).expect(200);
    expect(r.body.kinds.worker.docs).toHaveLength(9);
    const [emp] = await t.ds.query(`SELECT data FROM docs WHERE key = 'requiredDocsEmpty'`);
    expect(emp.data.worker).toBeUndefined();
    expect(await docsOfWorker()).toContain('ناقص: أصل شهادة المؤهل');

    expect((await t.http().put(`${D}/martians`).set(bearer(admin)).send({ rev: await rev(), docs: [] })).status).toBe(404);
    expect((await t.http().put(`${D}/worker`).set(bearer(admin)).send({ rev: await rev(), docs: [{ label: '' }] })).status).toBe(400);
  });

  it('brand: any signed-in user reads only the company name (for the app header); no token = 401', async () => {
    const BR = '/api/v1/brand';
    const fm = await newUser(t, admin, 'st_brand', 'financeManager');
    const cur = await t.http().get(C).set(bearer(admin)).expect(200);
    await t.http().put(C).set(bearer(admin)).send({ rev: cur.body.rev, companyName: ' شركة الاختبار ', companyEmail: 'secret@example.test' }).expect(200);
    const r = await t.http().get(BR).set(bearer(fm.token)).expect(200);
    expect(r.body).toEqual({ companyName: 'شركة الاختبار' });
    expect((await t.http().get(BR)).status).toBe(401);
  });

  it('company logo: admin uploads, everyone (even signed out) can fetch it, icon is built from it, reset goes back to the default', async () => {
    const L = '/api/v1/settings/logo', BL = '/api/v1/brand/logo', BI = '/api/v1/brand/icon.ico';
    expect((await t.http().get(BL)).status).toBe(302);
    expect((await t.http().get(BL)).headers.location).toBe('/app/logo.png');
    expect((await t.http().get(BI)).headers.location).toBe('/app/mb-system.ico');
    const png = makePng(256, 256);
    const fm = await newUser(t, admin, 'st_logo', 'financeManager');
    expect((await t.http().put(L).set(bearer(fm.token)).send({ png: png.toString('base64') })).status).toBe(403);
    expect((await t.http().delete(L).set(bearer(fm.token))).status).toBe(403);
    for (const bad of [{ png: 'nope!' }, { png: makePng(100, 100).toString('base64') }, {}]) expect((await t.http().put(L).set(bearer(admin)).send(bad)).status).toBe(400);
    await t.http().put(L).set(bearer(admin)).send({ png: png.toString('base64') }).expect(200);
    const got = await t.http().get(BL).buffer(true).parse((res, cb) => { const c: Buffer[] = []; res.on('data', (d: Buffer) => c.push(d)); res.on('end', () => cb(null, Buffer.concat(c))); }).expect(200);
    expect(got.headers['content-type']).toContain('image/png');
    expect((got.body as Buffer).equals(png)).toBe(true);
    const ico = await t.http().get(BI).buffer(true).parse((res, cb) => { const c: Buffer[] = []; res.on('data', (d: Buffer) => c.push(d)); res.on('end', () => cb(null, Buffer.concat(c))); }).expect(200);
    expect(ico.headers['content-type']).toContain('image/x-icon');
    expect((ico.body as Buffer).subarray(22).equals(png)).toBe(true);
    await t.http().put(L).set(bearer(admin)).send({ png: makePng(256, 256).toString('base64') }).expect(200); // استبدال
    await t.http().delete(L).set(bearer(admin)).expect(200);
    expect((await t.http().get(BL)).status).toBe(302);
    const [{ c }] = await t.ds.query(`SELECT count(*)::int c FROM "changes" WHERE "collection" = '$doc' AND "record_id" = 'brandLogo'`);
    expect(c).toBe(2); // رفع + رجوع (استبدال بنفس الصورة مش تغيير)
  });

  it('admins only (manageUsers); every change is in the audit trail', async () => {
    const fm = await newUser(t, admin, 'st_fm', 'financeManager');
    const hr = await newUser(t, admin, 'st_hr', 'hr');
    for (const tok of [fm.token, hr.token]) {
      expect((await t.http().get(C).set(bearer(tok))).status).toBe(403);
      expect((await t.http().put(`${D}/worker`).set(bearer(tok)).send({ docs: [] })).status).toBe(403);
    }
    expect((await t.http().get(C)).status).toBe(401);
    const [{ c }] = await t.ds.query(`SELECT count(*)::int c FROM "changes" WHERE "collection" = '$doc' AND "record_id" IN ('settings', 'requiredDocsByKind')`);
    expect(c).toBeGreaterThanOrEqual(4);
  });
});
