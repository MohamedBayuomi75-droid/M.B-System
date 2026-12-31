import { adminToken, bearer, createTestApp, newUser, sync, TestApp } from './app';
import { verifyAttachments } from '../src/files/attachments-verify';
import { pdf } from '../src/files/file-fixtures.spec-helper';

/** السجل المركزي (المرحلة 3): تنبيهات انتهاء الصلاحية بعزل الصلاحيات، وربط القيود والتسويات والدفعات بالمشروع، وأوراق الشركة. بيانات صناعية بس. */
describe('document expiry and project links (phase 3)', () => {
  let t: TestApp, admin: string, today = '';
  const u: Record<string, string> = {}, ids: Record<string, string> = {};
  let k = 0;
  const D = '/api/v1/documents';
  const up = (collection: string, id: string, set: Record<string, unknown>) => ({ collection, id, op: 'upsert', baseRev: 0, set });
  const plus = (n: number) => new Date(Date.parse(`${today}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
  const get = (tok: string, p: string) => t.http().get(p).set(bearer(tok));
  const ok = async (tok: string, p: string) => (await get(tok, p).expect(200)).body;
  const post = (path: string, body: Record<string, unknown>, tok = admin) => t.http().post(path).set(bearer(tok)).set('Idempotency-Key', `exp-key-${++k}`).send(body);
  const upload = (tok: string, c: string, id: string, name: string, replaces?: string) =>
    t.http().post(`/api/attachments?collection=${encodeURIComponent(c)}&recordId=${encodeURIComponent(id)}${replaces ? `&replaces=${replaces}` : ''}`).set(bearer(tok)).attach('file', pdf(), name);
  /** مستند باسم وتاريخ انتهاء بعد عدد أيام */
  const doc = async (c: string, id: string, title: string, days: number) => {
    const x = (await upload(admin, c, id, title + '.pdf').expect(201)).body;
    await t.http().patch(`${D}/${x.id}`).set(bearer(admin)).send({ title, expiryDate: plus(days) }).expect(200);
    ids[title] = x.id;
  };
  const titles = (r: { items: { title: string }[] }) => r.items.map((x) => x.title);
  const alertTitles = async (tok: string) => ((await ok(tok, '/api/v1/alerts?rule=document')).rows as { subject: string }[]).map((x) => x.subject.split(' — ')[0]).sort();
  let sub = '', contract = '';

  beforeAll(async () => {
    t = await createTestApp();
    admin = await adminToken(t);
    today = (await t.ds.query(`SELECT to_char(now() AT TIME ZONE 'Africa/Cairo', 'YYYY-MM-DD') AS d`))[0].d;
    expect((await sync(t, admin, { changes: [
      up('projects', 'p1', { name: 'برج النيل', code: 'P-1' }), up('projects', 'p2', { name: 'كوبري', code: 'P-2' }),
      up('equipment', 'e1', { name: 'لودر', code: 'EQ-1', projectId: 'p1' }), up('drivers', 'd1', { name: 'سائق أ', code: 'DR-1', projectId: 'p1', status: 'active' }),
      up('workers', 'w1', { name: 'عامل سابق', code: 'W-1', status: 'resigned' }), up('ledger.suppliers', 's1', { name: 'شركة الأسمنت', code: 'SUP-1' }),
      up('warehouses.locations', 'main', { name: 'المخزن الرئيسي' }), up('warehouses.items', 'i1', { name: 'أسمنت', code: 'I-1', unit: 'طن' }),
    ] })).status).toBe(200);
    sub = (await post('/api/v1/subcontractors/parties', { name: 'مقاول الفواصل', specialty: 'فواصل' }).expect(201)).body.id;
    contract = (await post('/api/v1/subcontractors/contracts', { subcontractorId: sub, projectId: 'p1', title: 'عقد', contractDate: '2027-01-01', retentionPct: '10', items: [{ description: 'فواصل', unit: 'م3', qty: '5', price: '20' }] }).expect(201)).body.id;
    const view = (page: string) => ({ page, view: true, add: false, edit: false, delete: false });
    u.safety = (await newUser(t, admin, 'exp_safety', 'safetyQuality', { projectScope: ['p1'] })).token;
    u.other = (await newUser(t, admin, 'exp_other', 'safetyQuality', { projectScope: ['p2'] })).token;
    u.finance = (await newUser(t, admin, 'exp_finance', 'financeManager')).token;
    u.viewer = (await newUser(t, admin, 'exp_viewer', 'viewer')).token;
    u.gl = (await newUser(t, admin, 'exp_gl', 'glAccountant')).token;
    u.equip = (await newUser(t, admin, 'exp_equip', 'custom', { pages: [view('equipment')] })).token;
    u.none = (await newUser(t, admin, 'exp_none', 'custom', { pages: [] })).token;
    u.subsOther = (await newUser(t, admin, 'exp_subs2', 'custom', { pages: [view('subcontractors.home')], projectScope: ['p2'] })).token;
    u.subs = (await newUser(t, admin, 'exp_subs1', 'custom', { pages: [view('subcontractors.home')], projectScope: ['p1'] })).token;

    await doc('company.docs', 'register', 'سجل تجاري', -1);
    await doc('equipment', 'e1', 'رخصة لودر', 0);
    await doc('drivers', 'd1', 'رخصة سائق', 30);
    await doc('safety.docs', 'p1:permits', 'شهادة سلامة', 31);
    await doc('subcontractor-contracts', contract, 'عقد مقاول', 60);
    await doc('ledger.suppliers', 's1', 'بطاقة ضريبية مورد', 61);
    await doc('workers', 'w1', 'بطاقة عامل سابق', -10);
  });
  afterAll(async () => t?.close());

  it('sorts documents into expired, within 30 and within 60 days, nearest first', async () => {
    expect(await ok(admin, `${D}/expiry`)).toMatchObject({ today, expired: 1, soon: 2, later: 4, sections: [
      { id: 'company', expired: 1, soon: 0, later: 0 }, { id: 'projects', expired: 0, soon: 2, later: 4 }, { id: 'equipment', soon: 2, later: 2 }, { id: 'subcontractors', expired: 0, soon: 0, later: 1 }, { id: 'safety', soon: 0, later: 1 }, { id: 'hr', soon: 1, later: 1 },
    ] });
    const all = await ok(admin, `${D}?expiry=all`);
    expect(titles(all)).toEqual(['سجل تجاري', 'رخصة لودر', 'رخصة سائق', 'شهادة سلامة', 'عقد مقاول']); // العامل المستقيل مالوش تنبيه
    expect(all.items.map((x: { expiry: string; daysLeft: number }) => [x.expiry, x.daysLeft])).toEqual([['expired', -1], ['soon', 0], ['soon', 30], ['later', 31], ['later', 60]]);
    expect(titles(await ok(admin, `${D}?expiry=expired`))).toEqual(['سجل تجاري']);
    expect(titles(await ok(admin, `${D}?expiry=soon`))).toEqual(['رخصة لودر', 'رخصة سائق']);
    expect((await ok(admin, `${D}?expiry=later`)).total).toBe(4);
    expect(titles(await ok(admin, `${D}?expiry=later&prefix=HSE`))).toEqual(['شهادة سلامة']);
    expect(titles(await ok(admin, `${D}?expiry=all&section=equipment`))).toEqual(['رخصة لودر', 'رخصة سائق']); // السائق تحت المعدات والحركة كمان
    expect(titles(await ok(admin, `${D}?expiry=all&q=لودر`))).toEqual(['رخصة لودر']);
    await get(admin, `${D}?expiry=90`).expect(400);
    expect((await ok(admin, `${D}?q=بطاقه ضريبيه`)).items[0]).toMatchObject({ expiry: null, daysLeft: 61 });
  });

  it('nobody is alerted about a document they may not open: tab, alert centre and bell agree for every role', async () => {
    const expected: Record<string, string[]> = {
      safety: ['رخصة لودر', 'شهادة سلامة'], other: [], finance: ['سجل تجاري'], equip: ['رخصة لودر'], subs: ['عقد مقاول'], subsOther: [],
    };
    for (const [who, want] of Object.entries(expected)) {
      const listed = titles(await ok(u[who], `${D}?expiry=all`)).sort();
      expect([who, listed.filter((x) => want.includes(x))]).toEqual([who, [...want].sort()]);
      expect([who, await alertTitles(u[who])]).toEqual([who, listed]);
      const s = await ok(u[who], `${D}/expiry`);
      expect([who, s.expired + s.later]).toEqual([who, listed.length]);
      if (who !== 'finance') expect(listed).toEqual([...want].sort());
    }
    expect(await alertTitles(admin)).toHaveLength(5);
    // كل تنبيه بيشاور على مستند المستخدم يقدر يفتحه فعلاً
    for (const x of (await ok(u.safety, `${D}?expiry=all`)).items) await get(u.safety, `/api/attachments/${x.id}/content`).expect(200);
    await get(u.none, `${D}/expiry`).expect(403);
  });

  it('a follow-up on a document stays with people who can open it', async () => {
    const key = ((await ok(admin, '/api/v1/alerts?rule=document')).rows as { key: string }[]).find((x) => x.key.startsWith('document:CO:'))!.key;
    const users: { id: string; username: string }[] = await t.ds.query(`SELECT id::text AS id, username FROM users`);
    const id = (n: string) => users.find((x) => x.username === n)!.id;
    const put = (body: Record<string, unknown>, tok = admin) => t.http().put('/api/v1/follow-ups').set(bearer(tok)).send({ key, rev: 0, ...body });
    expect((await put({ ownerUserId: id('exp_equip') }).expect(400)).body.code).toBe('OWNER_NO_ACCESS');
    expect((await put({ ownerUserId: id('exp_finance') }).expect(200)).body).toMatchObject({ dept: 'fin', owner: expect.any(String) });
    const keys = async (tok: string) => ((await ok(tok, '/api/v1/follow-ups')).items as { key: string }[]).map((x) => x.key);
    expect([await keys(u.finance), await keys(u.equip)]).toEqual([[key], []]);
  });

  it('a renewed document leaves the list once its date is updated, and a trashed one leaves at once', async () => {
    const v2 = (await upload(admin, 'equipment', 'e1', 'رخصة مجددة.pdf', ids['رخصة لودر']).expect(201)).body;
    expect(v2).toMatchObject({ version: 2, title: 'رخصة لودر', expiryDate: today }); // التاريخ القديم بيفضل لحد ما يتحدّث
    expect((await ok(admin, `${D}?expiry=soon`)).items[0].id).toBe(v2.id);
    await t.http().patch(`${D}/${v2.id}`).set(bearer(admin)).send({ expiryDate: plus(365) }).expect(200);
    expect(titles(await ok(admin, `${D}?expiry=soon`))).toEqual(['رخصة سائق']);
    await t.http().delete(`${D}/${ids['رخصة سائق']}`).set(bearer(admin)).expect(200);
    expect((await ok(admin, `${D}/expiry`)).soon).toBe(0);
  });

  it('the company archive is for the admin and the finance manager: the view-only account is out', async () => {
    for (const p of ['/folders?kind=company', '/folders/company:register']) await get(u.viewer, D + p).expect(403);
    expect((await ok(u.viewer, `${D}?prefix=CO`)).total).toBe(0);
    expect((await ok(u.viewer, `${D}/overview`)).sections.map((x: { id: string }) => x.id)).not.toContain('company');
    expect(await alertTitles(u.viewer)).not.toContain('سجل تجاري');
    await get(u.viewer, `/api/attachments/${ids['سجل تجاري']}/content`).expect(403);
    await get(u.finance, `${D}/folders?kind=company`).expect(200);
  });

  it('files of journals, adjustments and subcontractor payments show in their project folder, by the permission of their own record', async () => {
    const q = (sql: string, p: unknown[] = []) => t.ds.query(sql, p);
    await post('/api/v1/gl/accounts/load-template', {}).expect(201);
    const [acc] = await q(`SELECT id FROM gl_accounts LIMIT 1`);
    await q(`INSERT INTO cost_centers (id, code, name, kind, project_id) VALUES ('cc-p1', 'CC-P1', 'برج النيل', 'project', 'p1') ON CONFLICT DO NOTHING`);
    await q(`INSERT INTO gl_journals (id, date, status, source, total, created_by) VALUES ('exp-j', '2027-01-05', 'draft', 'manual', 0, gen_random_uuid()), ('exp-j0', '2027-01-05', 'draft', 'manual', 0, gen_random_uuid())`);
    await q(`INSERT INTO gl_journal_lines (journal_id, line_no, account_id, cost_center_id, debit) SELECT 'exp-j', 1, $1, id, 5 FROM cost_centers WHERE project_id = 'p1'`, [acc.id]);
    await upload(admin, 'gl-journals', 'exp-j', 'مستند القيد.pdf').expect(201);
    await upload(admin, 'gl-journals', 'exp-j0', 'قيد بدون مشروع.pdf').expect(201);

    const adj = { kind: 'increase', itemId: 'i1', locationId: 'main', qty: '2', reason: 'محضر جرد' };
    expect((await post('/api/v1/stock/adjustments', { ...adj, projectId: 'nope' }).expect(400)).body.code).toBe('UNKNOWN_PROJECT');
    const a = (await post('/api/v1/stock/adjustments', { ...adj, projectId: 'p1' }).expect(201)).body;
    expect(a.projectId).toBe('p1');
    await upload(admin, 'stock.adjustments', a.id, 'محضر.pdf').expect(201);

    const [pay] = await q(`INSERT INTO subcontractor_payments (code, subcontractor_id, kind, pay_date, amount, project_id, created_by) VALUES ('SCP-T-1', $1, 'pay', '2027-01-06', 10, 'p1', gen_random_uuid()) RETURNING id::text AS id`, [sub]);
    const f = (await upload(admin, 'subcontractor-payments', pay.id, 'إيصال.pdf').expect(201)).body;
    expect(f.docNo).toMatch(/^SUB-/);

    const names = async (tok: string) => ((await ok(tok, `${D}?folder=project:p1&pageSize=200`)).items as { filename: string }[]).map((x) => x.filename);
    expect(await names(admin)).toEqual(expect.arrayContaining(['مستند القيد.pdf', 'محضر.pdf', 'إيصال.pdf']));
    expect(await names(admin)).not.toContain('قيد بدون مشروع.pdf');
    expect(await names(u.gl)).toContain('مستند القيد.pdf');
    for (const x of ['مستند القيد.pdf', 'محضر.pdf', 'إيصال.pdf']) expect(await names(u.safety)).not.toContain(x);
    expect(await names(u.subs)).toContain('إيصال.pdf');
    expect((await ok(admin, `${D}?folder=subcontractor:${sub}&sub=payments`)).total).toBe(1);
    expect((await ok(u.subsOther, `${D}?prefix=SUB`)).total).toBe(0);

    // فحص سلامة المرفقات بيعرف كل أنواع السجلات دي
    expect((await verifyAttachments(t.ds)).problems).toMatchObject({ noOwner: 0, ownerMissing: 0, unknownOwnerType: 0 });

    // إيصال الدفعة محمي من السلة زي باقي الدفعات، والملغاة مابتقبلش ملفات
    expect((await t.http().delete(`${D}/${f.id}`).set(bearer(admin)).expect(409)).body.code).toBe('PROTECTED');
    await q(`UPDATE subcontractor_payments SET status = 'ملغاة' WHERE id::text = $1`, [pay.id]);
    await upload(admin, 'subcontractor-payments', pay.id, 'x.pdf').expect(400);
  });
});
