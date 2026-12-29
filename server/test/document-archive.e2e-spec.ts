import { adminToken, bearer, createTestApp, newUser, sync, TestApp } from './app';
import { pdf, png } from '../src/files/file-fixtures.spec-helper';

/** السجل المركزي (المرحلة 2): المجلدات، مستندات الشركة، البحث الموحّد، الإصدارات، والسلة بحماية المستندات المحاسبية. بيانات صناعية بس. */
describe('document archive (phase 2)', () => {
  let t: TestApp;
  let admin: string;
  const u: Record<string, string> = {};
  let k = 0;
  const up = (collection: string, id: string, set: Record<string, unknown>) => ({ collection, id, op: 'upsert', baseRev: 0, set });
  const upload = (tok: string, collection: string, recordId: string, name = 'مستند.pdf', replaces?: string) =>
    t.http().post(`/api/attachments?collection=${encodeURIComponent(collection)}&recordId=${encodeURIComponent(recordId)}${replaces ? `&replaces=${replaces}` : ''}`).set(bearer(tok)).attach('file', name.endsWith('.png') ? png() : pdf(), name);
  const D = '/api/v1/documents';
  const get = (tok: string, p: string) => t.http().get(D + p).set(bearer(tok));
  const ok = async (tok: string, p: string) => (await get(tok, p).expect(200)).body;
  const post = (path: string, body: Record<string, unknown>, tok = admin) => t.http().post(path).set(bearer(tok)).set('Idempotency-Key', `arc-key-${++k}`).send(body);
  const del = (tok: string, id: string) => t.http().delete(`${D}/${id}`).set(bearer(tok));
  const names = (r: { items: { filename: string }[] }) => r.items.map((d) => d.filename).sort();
  const year = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric' }).format(new Date());
  const all = (page: string) => ({ page, view: true, add: true, edit: true, delete: true });
  let sub = '', contract = '';

  beforeAll(async () => {
    t = await createTestApp();
    admin = await adminToken(t);
    const r = await sync(t, admin, { changes: [
      up('projects', 'p1', { name: 'برج النيل', code: 'P-1' }), up('projects', 'p2', { name: 'كوبري', code: 'P-2' }),
      up('ledger.suppliers', 's1', { name: 'شركة الأسمنت', code: 'SUP-1' }), up('ledger.suppliers', 's2', { name: 'شركة الحديد', code: 'SUP-2' }),
      up('ledger.invoices', 'inv1', { supplierId: 's1', invoiceNo: 'F-77', totalInvoice: 100, projectId: 'p1' }),
      up('warehouses.locations', 'main', { name: 'المخزن الرئيسي' }),
      up('equipment', 'e1', { name: 'لودر', code: 'EQ-1', projectId: 'p1' }), up('drivers', 'd1', { name: 'سائق أ', code: 'DR-1', projectId: 'p1' }),
      up('costs', 'c1', { projectId: 'p1', amount: 10 }), up('expenses', 'x1', { projectId: 'p1', amount: 10 }), up('ledger.payments', 'pay1', { supplierId: 's1', amount: 5 }),
    ] });
    expect(r.status).toBe(200);
    sub = (await post('/api/v1/subcontractors/parties', { name: 'مقاول الفواصل', specialty: 'فواصل' }).expect(201)).body.id;
    contract = (await post('/api/v1/subcontractors/contracts', { subcontractorId: sub, projectId: 'p1', title: 'عقد', contractDate: '2027-01-01', retentionPct: '10', items: [{ description: 'فواصل', unit: 'م3', qty: '5', price: '20' }] }).expect(201)).body.id;
    u.safety = (await newUser(t, admin, 'arc_safety', 'safetyQuality', { projectScope: ['p1'] })).token;
    u.other = (await newUser(t, admin, 'arc_other', 'safetyQuality', { projectScope: ['p2'] })).token;
    u.ledger = (await newUser(t, admin, 'arc_ledger', 'ledgerAccountant')).token;
    u.finance = (await newUser(t, admin, 'arc_finance', 'financeManager')).token;
    u.hr = (await newUser(t, admin, 'arc_hr', 'hr')).token;
    u.none = (await newUser(t, admin, 'arc_none', 'custom', { pages: [] })).token;
    u.subs = (await newUser(t, admin, 'arc_subs', 'custom', { pages: [all('subcontractors.home')], projectScope: ['p2'] })).token;
  });
  afterAll(async () => t?.close());

  let register = '';
  it('company documents live in fixed folders, numbered CO, for the admin and the finance manager only', async () => {
    const list = await ok(admin, '/folders?kind=company');
    expect(list.items.map((f: { name: string }) => f.name)).toEqual(['السجل التجاري', 'البطاقة الضريبية', 'اتحاد المقاولين', 'القيمة المضافة', 'عقود الإيجار', 'التراخيص', 'مستندات أخرى']);
    const a = await upload(u.finance, 'company.docs', 'register', 'سجل.pdf');
    expect([a.status, a.body.docNo]).toEqual([201, `CO-${year}-000001`]);
    register = a.body.id;
    await upload(admin, 'company.docs', 'nope').expect(404);
    for (const tok of [u.hr, u.ledger, u.safety]) {
      await get(tok, '/folders?kind=company').expect(403);
      await get(tok, '/folders/company:register').expect(403);
      await get(tok, '/folders/company:nope').expect(403); // 403 قبل 404
      await upload(tok, 'company.docs', 'register').expect(403);
      await t.http().get(`/api/attachments/${register}/content`).set(bearer(tok)).expect(403);
      expect((await ok(tok, '?prefix=CO')).total).toBe(0);
    }
    expect(await ok(u.finance, '/folders/company:register')).toMatchObject({ name: 'السجل التجاري', docs: 1, targets: [{ collection: 'company.docs', recordId: 'register' }] });
    await get(admin, '/folders/company:nope').expect(404);
    await get(admin, '/folders/bad').expect(400);
  });

  it('every entity gets its folder, and a document shows in each folder it belongs to', async () => {
    for (const [c, id, name] of [['ledger.suppliers', 's1', 'ورق المورد.pdf'], ['ledger.invoices', 'inv1', 'فاتورة.pdf'], ['projects', 'p1', 'رخصة بناء.pdf'], ['equipment', 'e1', 'رخصة لودر.png'], ['drivers', 'd1', 'رخصة سائق.png'],
      ['safety.docs', 'p1:permits', 'تصريح.pdf'], ['subcontractors', sub, 'بطاقة المقاول.pdf'], ['subcontractor-contracts', contract, 'عقد المقاول.pdf']] as const) await upload(admin, c, id, name).expect(201);
    expect(names(await ok(admin, '?folder=supplier:s1'))).toEqual(['فاتورة.pdf', 'ورق المورد.pdf']);
    expect(names(await ok(admin, '?folder=supplier:s1&sub=invoices'))).toEqual(['فاتورة.pdf']);
    expect(names(await ok(admin, '?folder=project:p1'))).toEqual(['تصريح.pdf', 'رخصة بناء.pdf', 'رخصة سائق.png', 'رخصة لودر.png', 'عقد المقاول.pdf', 'فاتورة.pdf'].sort());
    expect(names(await ok(admin, `?folder=subcontractor:${sub}&sub=p1`))).toEqual(['عقد المقاول.pdf']);
    expect((await ok(admin, `/folders/subcontractor:${sub}`)).subs).toEqual([{ id: 'papers', label: 'أوراق المقاول', docs: 1 }, { id: 'p1', label: 'برج النيل', docs: 1 }]);
    expect((await ok(admin, '/folders/safety:p1')).subs.map((x: { label: string; docs: number }) => [x.label, x.docs])).toEqual([['التصاريح', 1], ['التقارير', 0], ['المخالفات', 0]]);
    const sup = (await ok(admin, '/folders?kind=supplier')).items;
    expect(sup.map((f: { key: string; docs: number }) => [f.key, f.docs])).toEqual([['supplier:s1', 2], ['supplier:s2', 0]]);
    expect((await ok(admin, '/folders?kind=supplier&q=الحديد')).items).toHaveLength(1);
    // المخزن: مجلده بيتفعّل من أرشيف المخازن، ومستنداته بتظهر في المجلد المركزي
    expect((await ok(admin, '/folders/warehouse:main')).targets).toEqual([{ collection: 'warehouses.archiveFolders', recordId: null, label: 'أوراق المخزن', sub: 'papers', autoKey: 'loc:main' }]);
    const wf = (await post('/api/v1/archive-hub/warehouses/folders', { board: 'loc', autoKey: 'loc:main' }).expect(201)).body;
    await upload(admin, 'warehouses.archiveFolders', wf.id, 'عقد المخزن.pdf').expect(201);
    expect(names(await ok(admin, '?folder=warehouse:main'))).toEqual(['عقد المخزن.pdf']);
    expect((await ok(admin, '/folders/warehouse:main')).targets[0].recordId).toBe(wf.id);
    const prefixes = (await ok(admin, '?pageSize=200')).items.map((d: { prefix: string }) => d.prefix);
    expect([...new Set(prefixes)].sort()).toEqual(['CO', 'EQP', 'HR', 'HSE', 'PRJ', 'SUB', 'SUP']);
  });

  it('a project folder never widens access: each document follows its own source permission and scope', async () => {
    const mine = await ok(u.safety, '?folder=project:p1');
    expect(names(mine)).toEqual(['تصريح.pdf', 'رخصة بناء.pdf', 'رخصة لودر.png'].sort());
    expect((await ok(u.safety, '/folders/project:p1')).docs).toBe(3);
    expect((await ok(u.safety, '/folders?kind=project')).items.map((f: { key: string; docs: number }) => [f.key, f.docs])).toEqual([['project:p1', 3]]);
    expect((await ok(u.other, '?folder=project:p1')).total).toBe(0);
    await get(u.other, '/folders/project:p1').expect(404);
    await get(u.safety, '/folders?kind=supplier').expect(403);
    await get(u.safety, '/folders/supplier:s1').expect(403);
    expect(names(await ok(u.ledger, '?folder=project:p1'))).toEqual(['رخصة بناء.pdf', 'فاتورة.pdf']);
    // مقاول من غير أعمال في نطاق المستخدم: مش ظاهر لا كمجلد ولا كمستند
    expect((await ok(u.subs, '/folders?kind=subcontractor')).items).toEqual([]);
    expect((await ok(u.subs, '?prefix=SUB')).total).toBe(0);
    await upload(u.subs, 'subcontractors', sub).expect(404);
    await upload(u.subs, 'subcontractor-contracts', contract).expect(404);
  });

  it('the overview lists only the allowed sections, counting what the user can open', async () => {
    const o = await ok(admin, '/overview');
    expect(o.sections.map((x: { id: string }) => x.id)).toEqual(['company', 'projects', 'supply', 'equipment', 'subcontractors', 'safety', 'clients', 'hr', 'accounts']);
    const n = Object.fromEntries(o.sections.map((x: { id: string; docs: number }) => [x.id, x.docs]));
    expect(n).toMatchObject({ company: 1, projects: 6, supply: 3, equipment: 2, subcontractors: 2, safety: 1, hr: 1 });
    expect((await ok(u.safety, '/overview')).sections.map((x: { id: string; docs: number }) => [x.id, x.docs])).toEqual([['projects', 3], ['equipment', 1], ['safety', 1]]);
    await get(u.none, '/overview').expect(403);
  });

  it('one search by number, name, type, section, project and date', async () => {
    const doc = (await ok(admin, '?q=رخصه لودر')).items[0]; // همزات وتاء مربوطة مش فارقة
    expect(doc).toMatchObject({ filename: 'رخصة لودر.png', source: 'معدة', owner: 'لودر', prefix: 'EQP' });
    expect(doc.folders).toEqual(expect.arrayContaining(['equipment:e1', 'project:p1']));
    await t.http().patch(`${D}/${doc.id}`).set(bearer(admin)).send({ title: 'رخصة تسيير', docType: 'رخصة', issueDate: '2027-01-15', expiryDate: '2028-01-14' }).expect(200);
    expect(names(await ok(admin, `?q=${doc.docNo}`))).toEqual(['رخصة لودر.png']);
    expect(names(await ok(admin, '?q=F-77'))).toEqual(['فاتورة.pdf']); // رقم السجل الأصلي
    const typed = await ok(admin, '?docType=رخصة');
    expect([names(typed), typed.docTypes]).toEqual([['رخصة لودر.png'], ['رخصة']]);
    expect(names(await ok(admin, '?section=equipment'))).toEqual(['رخصة سائق.png', 'رخصة لودر.png']);
    expect(names(await ok(admin, '?section=equipment&projectId=p1&from=2027-01-15&to=2027-01-15'))).toEqual(['رخصة لودر.png']);
    expect((await ok(admin, '?section=equipment&from=2027-01-16&to=2027-02-01')).total).toBe(0);
    await get(admin, '?from=2027-02-30').expect(400);
    expect((await ok(u.safety, '?q=F-77')).total).toBe(0);
  });

  it('versions keep one number, newest first, and preview is logged apart from download', async () => {
    const v2 = (await upload(u.finance, 'company.docs', 'register', 'سجل مجدد.pdf', register).expect(201)).body;
    expect((await ok(u.finance, `/${v2.id}/versions`)).map((v: { version: number; filename: string; current: boolean }) => [v.version, v.filename, v.current])).toEqual([[2, 'سجل مجدد.pdf', true], [1, 'سجل.pdf', false]]);
    await get(u.hr, `/${v2.id}/versions`).expect(404);
    await t.http().get(`/api/attachments/${register}/content?preview=1`).set(bearer(u.finance)).expect(200);
    const [log] = await t.ds.query(`SELECT action FROM audit_log WHERE action LIKE 'attachment.%' ORDER BY id DESC LIMIT 1`);
    expect(log.action).toBe('attachment.preview');
    register = v2.id;
  });

  it('an ordinary document goes to the trash with all its versions and comes back with the same number', async () => {
    const before = (await ok(admin, '?prefix=CO')).items[0];
    expect(before).toMatchObject({ protected: false, can: { edit: true, trash: true } });
    expect((await ok(u.finance, '?prefix=CO')).items[0].can).toEqual({ edit: true, trash: false });
    await del(u.finance, register).expect(403); // محتاج صلاحية الحذف على صفحة المستندات
    await del(u.hr, register).expect(404);
    await del(u.none, register).expect(403);
    expect((await del(admin, register).expect(200)).body).toMatchObject({ docNo: before.docNo, trashed: true });
    expect((await ok(admin, '?prefix=CO')).total).toBe(0);
    await t.http().get(`/api/attachments/${register}/content`).set(bearer(admin)).expect(404);
    const trash = await ok(admin, '/trash');
    expect([trash.total, trash.items[0].docNo, trash.items[0].version, !!trash.items[0].deletedBy]).toEqual([1, before.docNo, 2, true]);
    expect((await ok(admin, '/overview')).trash).toBe(1);
    expect((await ok(u.finance, '/trash')).total).toBe(0);
    await upload(admin, 'company.docs', 'register', 'x.pdf', register).expect(400); // مفيش إصدار على مستند في السلة
    await t.http().post(`${D}/${register}/restore`).set(bearer(u.finance)).expect(403);
    await t.http().post(`${D}/${register}/restore`).set(bearer(admin)).expect(201);
    expect((await ok(admin, '?prefix=CO')).items[0]).toMatchObject({ docNo: before.docNo, version: 2 });
    expect(await ok(admin, `/${register}/versions`)).toHaveLength(2);
    // الرقم الجديد بيكمّل من غير فجوة
    expect((await upload(admin, 'company.docs', 'vat').expect(201)).body.docNo).toBe(`CO-${year}-000002`);
  });

  it('documents of accounting records never reach the trash: only a newer version', async () => {
    for (const [c, id] of [['ledger.invoices', 'inv1'], ['costs', 'c1'], ['expenses', 'x1'], ['ledger.payments', 'pay1']]) {
      const cur = (await ok(admin, `?collection=${c}&recordId=${id}`)).items[0] ?? (await upload(admin, c, id).expect(201)).body;
      expect((await ok(admin, `?collection=${c}&recordId=${id}`)).items[0]).toMatchObject({ protected: true, can: { edit: true, trash: false } });
      const r = await del(admin, cur.id);
      expect([c, r.status, r.body.code]).toEqual([c, 409, 'PROTECTED']);
      await expect(t.ds.query('UPDATE attachments SET deleted_at = now() WHERE id = $1', [cur.id])).rejects.toThrow(/cannot be trashed/);
      expect((await upload(admin, c, id, 'v2.pdf', cur.id).expect(201)).body.version).toBe(2);
    }
  });

  it('a draft journal may lose its file, a submitted, approved or posted one may not', async () => {
    const q = (sql: string, p: unknown[] = []) => t.ds.query(sql, p);
    const locked = async (c: string, id: string) => (await q(`SELECT attachment_locked($1, $2) AS x`, [c, id]))[0].x;
    await q(`INSERT INTO gl_journals (id, date, status, source, total, created_by) VALUES ('arc-j', '2027-01-05', 'draft', 'manual', 0, gen_random_uuid())`);
    const f = (await upload(admin, 'gl-journals', 'arc-j').expect(201)).body;
    expect(await locked('gl-journals', 'arc-j')).toBe(false);
    await del(admin, f.id).expect(200);
    await t.http().post(`${D}/${f.id}/restore`).set(bearer(admin)).expect(201);
    await q(`UPDATE gl_journals SET status = 'submitted' WHERE id = 'arc-j'`);
    expect((await del(admin, f.id)).body.code).toBe('PROTECTED');
    // السندات وخطابات الضمان مقفولة بأي حالة، والسجل اللي مش موجود بيتعامل كمقفول
    for (const c of ['client-collections', 'client-guarantees', 'received-guarantees', 'general-expenses', 'fixed-assets', 'client-certificates', 'gl-journals']) expect([c, await locked(c, 'none')]).toEqual([c, true]);
    for (const c of ['company.docs', 'projects', 'safety.docs', 'client-contracts']) expect([c, await locked(c, 'none')]).toEqual([c, false]);
  });

  it('an invoice or a cost saved from its screen (by project name) shows in the project folder, with the same access as before', async () => {
    const seeded = await sync(t, admin, { changes: [up('projects', 'p3', { name: 'محطة الأمل', code: 'P-3' }), up('projects', 'p4', { name: 'سور', code: 'P-4' }), up('projects', 'p5', { name: 'سور', code: 'P-5' })] });
    expect(seeded.status).toBe(200);
    const worker = (await post('/api/v1/workers', { name: 'عامل الأمل', workerType: 'temporary', dailyWage: '100' }).expect(201)).body.id;
    const cost = async (project: string, item: string) => (await post('/api/v1/costs', { personKind: 'worker', personId: worker, date: '2027-01-06', project, section: 'مواد', lines: [{ item, amount: '50' }] }).expect(201)).body.id;
    const invoice = (await post('/api/v1/supplier-invoices', { supplierId: 's1', invoiceNo: 'F-88', date: '2027-01-05', isReturn: false, baseValue: '1000', project: 'محطة الأمل' }).expect(201)).body.id;
    const sand = await cost('محطة الأمل', 'رمل');
    await upload(admin, 'ledger.invoices', invoice, 'فاتورة الأمل.pdf').expect(201);
    const receipt = (await upload(admin, 'costs', sand, 'إيصال رمل.pdf').expect(201)).body.id;
    await upload(admin, 'costs', await cost('محطه الامل', 'زلط'), 'إيصال زلط.pdf').expect(201); // نفس قاعدة ربط المشروعات: الهمزات والتاء المربوطة
    await upload(admin, 'costs', await cost('سور', 'سلك'), 'إيصال سلك.pdf').expect(201);
    await upload(admin, 'costs', await cost('مشروع مش مسجّل', 'خيش'), 'إيصال خيش.pdf').expect(201);
    expect(names(await ok(admin, '?folder=project:p3'))).toEqual(['إيصال رمل.pdf', 'إيصال زلط.pdf', 'فاتورة الأمل.pdf'].sort());
    expect(names(await ok(admin, '?projectId=p3'))).toEqual(['إيصال رمل.pdf', 'إيصال زلط.pdf', 'فاتورة الأمل.pdf'].sort());
    expect((await ok(admin, '/folders/project:p3')).docs).toBe(3);
    // اسم مكرر أو مش مسجّل: مابنخمّنش
    for (const p of ['p4', 'p5']) expect((await ok(admin, `?folder=project:${p}`)).total).toBe(0);
    // الربط للعرض بس: اللي نطاقه المشروع ومالوش صلاحية على السجل الأصلي مايشوفش حاجة زيادة
    const site = (await newUser(t, admin, 'arc_site', 'custom', { pages: [all('costs'), all('projects')], projectScope: ['p3'] })).token;
    expect((await ok(site, '?folder=project:p3')).total).toBe(0);
    await t.http().get(`/api/attachments/${receipt}/content`).set(bearer(site)).expect(403);
    await upload(site, 'costs', sand, 'زيادة.pdf').expect(403);
    expect(names(await ok(u.ledger, '?folder=project:p3'))).toEqual(['فاتورة الأمل.pdf']);
  });

  it('the bulk check gives the same answer as the single-record check for every role', async () => {
    const docs: { id: string }[] = await t.ds.query(`SELECT id FROM attachments WHERE deleted_at IS NULL AND superseded_at IS NULL`);
    for (const tok of [admin, u.safety, u.other, u.ledger, u.finance, u.hr, u.subs]) {
      const listed = new Set((await ok(tok, '?pageSize=200')).items.map((d: { id: string }) => d.id));
      for (const d of docs) expect([d.id, (await t.http().get(`/api/attachments/${d.id}/content`).set(bearer(tok))).status === 200]).toEqual([d.id, listed.has(d.id)]);
    }
  });
});
