import { png } from '../src/files/file-fixtures.spec-helper';
import { adminToken, bearer, createTestApp, newUser, sync, TestApp } from './app';

/** D3 — أرشيف المخازن والحسابات: مجلدات (يدوية/تلقائية) + ملفات + سلة باسترجاع بس. بيانات اختبار وهمية. */
describe('D3 archive hub (warehouses + accounts)', () => {
  let t: TestApp;
  let admin: string;
  let wh: string;
  let viewer: string;
  let none: string;
  let k = 0;
  const idem = () => ({ 'idempotency-key': `ahub-test-${Date.now()}-${++k}` });
  const H = '/api/v1/archive-hub';
  const get = (tok: string, p: string) => t.http().get(`${H}${p}`).set(bearer(tok));
  const post = (tok: string, p: string, b: object = {}) => t.http().post(`${H}${p}`).set(bearer(tok)).set(idem()).send(b);
  const patch = (tok: string, p: string, b: object) => t.http().patch(`${H}${p}`).set(bearer(tok)).set(idem()).send(b);
  const del = (tok: string, p: string) => t.http().delete(`${H}${p}`).set(bearer(tok)).set(idem());
  const upload = (tok: string, collection: string, id: string) => t.http().post(`/api/attachments?collection=${collection}&recordId=${id}`).set(bearer(tok)).attach('file', png(), 'مستند.png');

  beforeAll(async () => {
    t = await createTestApp();
    admin = await adminToken(t);
    wh = (await newUser(t, admin, 'ah_wh', 'warehouse')).token;
    viewer = (await newUser(t, admin, 'ah_viewer', 'viewer')).token;
    none = (await newUser(t, admin, 'ah_none', 'custom')).token;
    expect((await sync(t, admin, { changes: [
      { collection: 'warehouses.locations', id: 'LOC-01', op: 'upsert', baseRev: 0, set: { id: 'LOC-01', name: 'المخزن الرئيسي' } },
      { collection: 'warehouses.items', id: 'itm1', op: 'upsert', baseRev: 0, set: { id: 'itm1', code: 'IT-0001', name: 'أسمنت' } },
    ] })).status).toBe(200);
  });
  afterAll(async () => t?.close());

  it('permissions: no page → 403; viewer reads but cannot write; unknown hub/board → 404', async () => {
    expect((await get(none, '/warehouses')).status).toBe(403);
    expect((await get(none, '/accounts')).status).toBe(403);
    expect((await get(viewer, '/warehouses')).status).toBe(200);
    expect((await post(viewer, '/warehouses/folders', { board: 'docs', name: 'x' })).status).toBe(403);
    expect((await get(admin, '/nope')).status).toBe(404);
    expect((await get(viewer, '/nope')).status).toBe(403); // مايتكشفش لمستخدم مايقدرش يعدّل أي أرشيف
    expect((await get(admin, '/warehouses/boards/zzz')).status).toBe(404);
    // أمين المخازن بيشوف ويكتب في المخازن بس، مش الحسابات
    expect((await post(wh, '/warehouses/folders', { board: 'docs', name: 'عقود التوريد' })).status).toBe(201);
    expect((await get(wh, '/accounts')).status).toBe(403);
  });

  it('auto folders come from system data and are activated once (idempotent), manual folders validate name + duplicates', async () => {
    const locs = (await get(admin, '/warehouses/boards/loc')).body;
    expect(locs.folders.map((f: { name: string; auto: boolean; id: string }) => [f.name, f.auto, f.id])).toEqual([['المخزن الرئيسي', true, '']]);
    const a = await post(admin, '/warehouses/folders', { board: 'item', autoKey: 'item:itm1' });
    expect([a.status, a.body.name, a.body.code, a.body.auto]).toEqual([201, 'أسمنت', 'IT-0001', true]);
    const again = await post(admin, '/warehouses/folders', { board: 'item', autoKey: 'item:itm1' });
    expect(again.body.id).toBe(a.body.id);
    expect((await post(admin, '/warehouses/folders', { board: 'item', autoKey: 'item:ghost' })).status).toBe(404);
    expect((await post(admin, '/warehouses/folders', { board: 'moves', autoKey: 'item:itm1' })).body.code).toBe('NOT_AUTO_BOARD');
    expect((await post(admin, '/accounts/folders', { board: 'exp', name: '  ' })).body.code).toBe('NAME_REQUIRED');
    expect((await post(admin, '/accounts/folders', { board: 'exp', name: 'مصروفات يناير' })).status).toBe(201);
    expect((await post(admin, '/accounts/folders', { board: 'exp', name: 'مصروفات يناير' })).body.code).toBe('DUPLICATE_NAME');
    const r = await patch(admin, `/warehouses/folders/${a.body.id}`, { name: 'x' });
    expect([r.status, r.body.code]).toEqual([400, 'AUTO_FOLDER']);
  });

  it('files: upload counts on the folder; viewer cannot upload; trash keeps the file and restore brings the same folder back', async () => {
    const f = (await post(admin, '/accounts/folders', { board: 'tax', name: 'إقرار ق.م' })).body;
    expect(f.collection).toBe('accounts.archiveFolders');
    expect((await upload(viewer, f.collection, f.id)).status).toBe(403);
    expect((await upload(admin, f.collection, f.id)).status).toBe(201);
    const ov = (await get(admin, '/accounts')).body;
    expect(ov.boards.find((b: { id: string }) => b.id === 'tax')).toMatchObject({ folders: 1, files: 1 });
    expect((await get(admin, `/accounts/folders/${f.id}`)).body.files).toBe(1);

    expect((await del(viewer, `/accounts/folders/${f.id}`)).status).toBe(403);
    const tr = await del(admin, `/accounts/folders/${f.id}`);
    expect([tr.status, tr.body.trashed, tr.body.files]).toEqual([200, true, 1]);
    expect((await get(admin, `/accounts/folders/${f.id}`)).status).toBe(404);
    const bin = (await get(viewer, '/accounts/trash')).body;
    expect(bin.total).toBe(1);
    expect(bin.list[0]).toMatchObject({ name: 'إقرار ق.م', board: 'tax', files: 1 });
    expect((await post(viewer, `/accounts/trash/${bin.list[0].id}/restore`)).status).toBe(403);
    expect((await get(wh, '/accounts/trash')).status).toBe(403);

    const rs = await post(admin, `/accounts/trash/${bin.list[0].id}/restore`);
    expect([rs.status, rs.body.restored, rs.body.id]).toEqual([201, true, f.id]);
    expect((await get(admin, '/accounts/trash')).body.total).toBe(0);
    const back = (await get(admin, `/accounts/folders/${f.id}`)).body;
    expect([back.name, back.files]).toEqual(['إقرار ق.م', 1]); // الملف رجع مع المجلد
    expect((await post(admin, `/accounts/trash/${bin.list[0].id}/restore`)).status).toBe(404); // مفيش استرجاع مرتين
  });

  it('there is no permanent delete endpoint (red line)', async () => {
    expect((await del(admin, '/accounts/trash/anything')).status).toBe(404);
  });
});
