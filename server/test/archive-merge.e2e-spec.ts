import { pdf } from '../src/files/file-fixtures.spec-helper';
import { adminToken, bearer, createTestApp, newUser, sync, TestApp } from './app';

/** دمج صفحات الأرشيف القديمة في الأرشيف المركزي: مجلدات الأفراد والعملاء والأصناف والمجلدات اليدوية. بيانات صناعية بس. */
describe('old archives merged in the central archive', () => {
  let t: TestApp;
  let admin: string;
  const u: Record<string, string> = {};
  let k = 0, contract = '', cancelled = '', scoped = '';
  const up = (collection: string, id: string, set: Record<string, unknown>) => ({ collection, id, op: 'upsert', baseRev: 0, set });
  const D = '/api/v1/documents';
  const get = (tok: string, p: string) => t.http().get(D + p).set(bearer(tok));
  const ok = async (tok: string, p: string) => (await get(tok, p).expect(200)).body;
  const post = (path: string, body: Record<string, unknown> = {}, tok = admin) => t.http().post(path).set(bearer(tok)).set('Idempotency-Key', `merge-key-${++k}`).send(body);
  const upload = (tok: string, collection: string, id: string, name: string) => t.http().post(`/api/attachments?collection=${collection}&recordId=${encodeURIComponent(id)}`).set(bearer(tok)).attach('file', pdf(), name);
  const names = (r: { items: { filename: string }[] }) => r.items.map((d) => d.filename).sort();
  const keys = (r: { items: { key: string }[] }) => r.items.map((f) => f.key);
  const pages = (action: 'view' | 'edit', ...list: string[]) => ({ editData: action === 'edit', pages: list.map((page) => ({ page, view: true, add: action === 'edit', edit: action === 'edit', delete: false })) });

  beforeAll(async () => {
    t = await createTestApp();
    admin = await adminToken(t);
    expect((await sync(t, admin, { changes: [
      up('projects', 'p1', { name: 'برج النيل', code: 'P-1' }), up('projects', 'p2', { name: 'كوبري', code: 'P-2' }),
      up('departments', 'dw1', { name: 'عمالة عامة', kind: 'workers', system: true }),
      up('workers', 'w1', { name: 'عامل أول', code: 'WRK-1', departmentId: 'dw1', projectId: 'p1', attachments: [{ name: 'بطاقة.pdf', path: '/x/1.pdf', addedAt: '2026-01-02' }] }),
      up('workers', 'w2', { name: 'عامل تاني', code: 'WRK-2', projectId: 'p2' }),
      up('employees', 'e1', { name: 'موظف أول', code: 'EMP-1' }), up('supervisors', 'v1', { name: 'مشرف أول', code: 'SPV-1', projectId: 'p1' }),
      up('personDocuments', 'pd1', { kind: 'worker', personId: 'w1', title: 'عقد', attachments: [{ name: 'عقد.pdf', path: '/x/2.pdf' }, { name: 'مكرر.pdf', path: '/x/1.pdf' }] }),
      up('ledger.suppliers', 's1', { name: 'شركة الأسمنت', attachments: [{ name: 'ضريبية.pdf', docType: 'tax_card', addedAt: '2026-02-01' }] }),
      up('clients.customers', 'cu1', { name: 'عميل أول', code: 'CUS-1' }), up('clients.customers', 'cu2', { name: 'عميل تاني' }),
      up('warehouses.locations', 'main', { name: 'المخزن الرئيسي' }), up('warehouses.items', 'it1', { name: 'أسمنت', code: 'ITM-1' }),
    ] })).status).toBe(200);
    contract = (await post('/api/v1/client-contracts', { customerId: 'cu1', projectId: 'p1', title: 'عقد البرج', originalValue: '1000', retentionPct: '5' })).body.id;
    scoped = (await post('/api/v1/client-contracts', { customerId: 'cu1', projectId: 'p2', title: 'عقد الكوبري', originalValue: '500', retentionPct: '5' })).body.id;
    const g = (await post('/api/v1/client-guarantees', { customerId: 'cu1', type: 'أخرى', amount: '10', issueDate: '2026-01-01', projectId: 'p1' })).body;
    expect((await post(`/api/v1/client-guarantees/${g.id}/cancel`, { rev: g.rev, reason: 'غلط' })).status).toBe(200);
    cancelled = g.id;
    u.hr = (await newUser(t, admin, 'mrg_hr', 'custom', pages('edit', 'archive', 'workers'))).token;
    u.pm = (await newUser(t, admin, 'mrg_pm', 'custom', { ...pages('view', 'archive', 'clients.archive'), projectScope: ['p1'] })).token;
    u.workers = (await newUser(t, admin, 'mrg_workers', 'custom', pages('view', 'workers', 'ledger.archive'))).token;
    u.clients = (await newUser(t, admin, 'mrg_clients', 'custom', pages('view', 'clients.archive'))).token;
    u.contracts = (await newUser(t, admin, 'mrg_contracts', 'custom', pages('edit', 'clients.archive', 'clients.contracts'))).token;
    u.stores = (await newUser(t, admin, 'mrg_stores', 'custom', pages('edit', 'warehouses.archive'))).token;
    u.accounts = (await newUser(t, admin, 'mrg_accounts', 'custom', pages('view', 'accounts.archive'))).token;
  });
  afterAll(async () => t?.close());

  it('a folder for every employee, supervisor and worker, with the department and the old desktop file names', async () => {
    await upload(admin, 'workers', 'w1', 'كعب عمل.pdf').expect(201);
    const list = await ok(u.hr, '/folders?kind=worker');
    expect(list.items).toEqual([
      { key: 'worker:w1', name: 'عامل أول', code: 'WRK-1', docs: 1, lastDate: expect.any(String), group: 'عمالة عامة', oldFiles: 2 },
      { key: 'worker:w2', name: 'عامل تاني', code: 'WRK-2', docs: 0, lastDate: null, group: '', oldFiles: 0 },
    ]);
    expect([keys(await ok(u.hr, '/folders?kind=employee')), keys(await ok(u.hr, '/folders?kind=supervisor'))]).toEqual([['employee:e1'], ['supervisor:v1']]);
    const f = await ok(u.hr, '/folders/worker:w1');
    expect(f.oldFiles).toEqual([{ name: 'بطاقة.pdf', source: 'مرفق مباشر', date: '2026-01-02' }, { name: 'عقد.pdf', source: 'عقد', date: '' }]); // نفس المسار مابيتكررش
    expect(f.targets).toEqual([{ collection: 'workers', recordId: 'w1', label: 'أوراق العامل', sub: 'papers', autoKey: null }]);
    expect(names(await ok(u.hr, '?folder=worker:w1'))).toEqual(['كعب عمل.pdf']);
    expect((await ok(u.hr, '/overview')).sections.find((x: { id: string }) => x.id === 'hr').docs).toBe(1);
    // نطاق المشروعات، والعرض من غير رفع
    expect(keys(await ok(u.pm, '/folders?kind=worker'))).toEqual(['worker:w1']);
    await get(u.pm, '/folders/worker:w2').expect(404);
    expect((await ok(u.pm, '/folders/worker:w1')).targets).toEqual([]);
    // صفحة العمال لوحدها ماتفتحش أرشيف الأفراد: 403 قبل 404
    for (const p of ['/folders?kind=worker', '/folders/worker:w1', '/folders/worker:nope']) await get(u.workers, p).expect(403);
    await get(u.hr, '/folders/worker:nope').expect(404);
  });

  it('papers and records of a person show in their folder by the permission of the record itself', async () => {
    await upload(admin, 'personDocuments', 'pd1', 'نسخة العقد.pdf').expect(201);
    expect((await sync(t, admin, { changes: [up('leaves', 'lv1', { personKind: 'worker', personId: 'w1', from: '2027-01-02', to: '2027-01-03' })] })).status).toBe(200);
    await upload(admin, 'leaves', 'lv1', 'طلب إجازة.pdf').expect(201);
    const f = await ok(admin, '/folders/worker:w1');
    expect(f.subs.map((x: { id: string; docs: number }) => [x.id, x.docs])).toEqual([['papers', 2], ['moves', 1]]);
    expect(names(await ok(admin, '?folder=worker:w1&sub=moves'))).toEqual(['طلب إجازة.pdf']);
  });

  it('old desktop names of a supplier keep their paper type', async () => {
    expect((await ok(u.workers, '/folders/supplier:s1')).oldFiles).toEqual([{ name: 'ضريبية.pdf', source: 'بطاقة ضريبية', date: '2026-02-01' }]);
    expect((await ok(u.workers, '/folders?kind=supplier')).items[0].oldFiles).toBe(1);
  });

  it('a folder for every customer: papers and documents by type, uploading by the permission of each document', async () => {
    await upload(admin, 'client-contracts', contract, 'عقد موقّع.pdf').expect(201);
    await upload(admin, 'client-contracts', scoped, 'عقد الكوبري.pdf').expect(201);
    expect((await ok(u.clients, '/folders?kind=customer')).items.map((f: { key: string; docs: number }) => [f.key, f.docs])).toEqual([['customer:cu1', 2], ['customer:cu2', 0]]);
    const f = await ok(u.clients, '/folders/customer:cu1');
    expect([f.name, f.code, f.targets]).toEqual(['عميل أول', 'CUS-1', []]);
    expect(f.subs.map((x: { id: string; docs: number }) => [x.id, x.docs])).toEqual([['papers', 0], ['client-contracts', 2]]);
    expect(names(await ok(u.clients, '?folder=customer:cu1&sub=client-contracts'))).toEqual(['عقد الكوبري.pdf', 'عقد موقّع.pdf']);
    // النطاق: عقد المشروع التاني مش ظاهر ولا متعدّ
    expect(names(await ok(u.pm, '?folder=customer:cu1'))).toEqual(['عقد موقّع.pdf']);
    // الرفع: العقود بس لصاحب تعديل العقود، والملغي مش في القايمة
    const mine = (await ok(u.contracts, '/folders/customer:cu1')).targets;
    expect(mine.map((x: { recordId: string }) => x.recordId).sort()).toEqual([contract, scoped].sort());
    expect(mine[0]).toMatchObject({ collection: 'client-contracts', sub: 'client-contracts', label: expect.stringMatching(/^عقد .+ — عقد ال/) });
    const all = (await ok(admin, '/folders/customer:cu1')).targets.map((x: { recordId: string }) => x.recordId);
    expect([all.includes('cu1'), all.includes(contract), all.includes(cancelled)]).toEqual([true, true, false]);
    for (const p of ['/folders?kind=customer', '/folders/customer:nope']) await get(u.stores, p).expect(403);
  });

  it('item folders open from the item itself, like a warehouse', async () => {
    expect(await ok(u.stores, '/folders?kind=item')).toMatchObject({ create: null, items: [{ key: 'item:it1', name: 'أسمنت', code: 'ITM-1', docs: 0 }] });
    expect((await ok(u.stores, '/folders/item:it1')).targets).toEqual([{ collection: 'warehouses.archiveFolders', recordId: null, label: 'أوراق الصنف', sub: 'papers', autoKey: 'item:it1' }]);
    const wf = (await post('/api/v1/archive-hub/warehouses/folders', { board: 'item', autoKey: 'item:it1' }, u.stores).expect(201)).body;
    await upload(u.stores, 'warehouses.archiveFolders', wf.id, 'مواصفات.pdf').expect(201);
    expect(names(await ok(u.stores, '?folder=item:it1'))).toEqual(['مواصفات.pdf']);
    expect(await ok(u.stores, '/folders/item:it1')).toMatchObject({ docs: 1, manage: null });
  });

  it('manual folders of warehouses and accounts: create, rename, trash and restore keep their documents', async () => {
    expect((await ok(admin, '/folders?kind=acc-tax')).create).toEqual({ hub: 'accounts', board: 'tax' });
    expect((await ok(u.accounts, '/folders?kind=acc-tax')).create).toBeNull();
    const f = (await post('/api/v1/archive-hub/accounts/folders', { board: 'tax', name: 'إقرارات 2027', code: 'T-27' }).expect(201)).body;
    const key = `acc-tax:${f.id}`;
    await upload(admin, 'accounts.archiveFolders', f.id, 'إقرار يناير.pdf').expect(201);
    expect((await ok(u.accounts, '/folders?kind=acc-tax')).items).toMatchObject([{ key, name: 'إقرارات 2027', code: 'T-27', docs: 1 }]);
    expect((await ok(u.accounts, '/folders?kind=acc-exp')).items).toEqual([]);
    expect(await ok(admin, `/folders/${key}`)).toMatchObject({ docs: 1, subs: [], manage: { hub: 'accounts', id: f.id }, targets: [{ collection: 'accounts.archiveFolders', recordId: f.id }] });
    expect(await ok(u.accounts, `/folders/${key}`)).toMatchObject({ manage: null, targets: [] });
    expect((await ok(u.accounts, '/overview')).sections).toEqual([{ id: 'accounts', prefix: 'ACC', docs: 1 }]);
    await t.http().delete(`/api/v1/archive-hub/accounts/folders/${f.id}`).set(bearer(admin)).expect(200);
    await get(admin, `/folders/${key}`).expect(404);
    expect((await ok(admin, `?folder=${key}`)).total).toBe(0);
    const [bin] = (await t.http().get('/api/v1/archive-hub/accounts/trash').set(bearer(admin)).expect(200)).body.list;
    await post(`/api/v1/archive-hub/accounts/trash/${bin.id}/restore`).expect(201);
    expect(names(await ok(admin, `?folder=${key}`))).toEqual(['إقرار يناير.pdf']);
    await get(u.stores, `/folders/${key}`).expect(403);
    // مجلد لوحة مايظهرش من لوحة تانية
    await get(admin, `/folders/acc-exp:${f.id}`).expect(404);
  });
});
