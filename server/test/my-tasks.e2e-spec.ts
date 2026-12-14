import { adminToken, bearer, createTestApp, newUser, sync, TestApp } from './app';

/**
 * 13م.2 (DEC-0156 م-6): «مهامي» — المهام اليومية في نفس `dailyTasks` بتاعة الواجهة القديمة، و«بتاعتي» (ق-1)، والكل بيشوف الكل (ق-2)،
 * والمشاريع المعيّنة بصلاحيات شاشة المشاريع، والتعارض برقم النسخة، والصلاحيات، والتدقيق. كل البيانات مصطنعة.
 */
describe('13M.2 my tasks', () => {
  let t: TestApp;
  let admin: string;
  let adminId: string;
  let adminName: string;
  const P = '/api/v1/my-tasks';
  const D = '2027-03-10';
  const get = async (tok: string, q = '') => (await t.http().get(`${P}${q}`).set(bearer(tok)).expect(200)).body;

  beforeAll(async () => {
    t = await createTestApp();
    admin = await adminToken(t);
    const [u] = await t.ds.query(`SELECT id, name, username FROM users WHERE username = 'admin'`);
    adminId = u.id; adminName = u.name || u.username;
  });
  afterAll(async () => t?.close());

  it('daily tasks: mine vs all, same records as the legacy UI', async () => {
    const e = await get(admin, `?date=${D}`);
    expect(e).toMatchObject({ date: D, scope: 'mine', daily: [], counts: { daily: 0, open: 0 } });
    expect(e.users.some((x: { id: string }) => x.id === adminId)).toBe(true);

    const a = await t.http().post(P).set(bearer(admin)).send({ whoUserId: adminId, text: ' متابعة توريد الحديد ', date: D }).expect(201);
    expect(a.body).toMatchObject({ who: adminName, whoUserId: adminId, text: 'متابعة توريد الحديد', date: D, done: false, rev: 1 });
    expect(a.body.id).toMatch(/^dt_/);
    await t.http().post(P).set(bearer(admin)).send({ who: 'مهندس الموقع', text: 'استلام الخرسانة', date: D }).expect(201);
    // مهمة كتبتها الواجهة القديمة (sync) باسمي بالظبط ← بتاعتي برضه
    expect((await sync(t, admin, { changes: [{ collection: 'dailyTasks', id: 'dt_legacy1', op: 'upsert', baseRev: 0, set: { id: 'dt_legacy1', who: adminName, text: 'من القديمة', date: D, done: false, by: 'قديم', at: '2027-03-10T08:00:00.000Z' } }] })).status).toBe(200);

    const mine = await get(admin, `?date=${D}`);
    expect(mine.daily.map((x: { text: string }) => x.text).sort()).toEqual(['متابعة توريد الحديد', 'من القديمة']);
    expect(mine.counts).toMatchObject({ daily: 3, open: 3 });
    const all = await get(admin, `?date=${D}&scope=all`);
    expect(all.daily).toHaveLength(3);
    expect(all.people).toEqual(expect.arrayContaining([adminName, 'مهندس الموقع']));
    expect((await get(admin, `?date=${D}&scope=all&who=${encodeURIComponent('مهندس الموقع')}`)).daily.map((x: { text: string }) => x.text)).toEqual(['استلام الخرسانة']);
    expect((await get(admin, '?date=2027-03-11&scope=all')).daily).toEqual([]); // يوم تاني

    // نفس شكل السجل اللي الواجهة القديمة بتقراه (follow-center.js)
    const [row] = await t.ds.query(`SELECT data FROM records WHERE collection = 'dailyTasks' AND id = $1`, [a.body.id]);
    expect(Object.keys(row.data).sort()).toEqual(['at', 'by', 'byUserId', 'date', 'done', 'id', 'text', 'who', 'whoUserId']);
  });

  it('done / text edit with rev, conflict on stale rev, delete; validation', async () => {
    const c = (await t.http().post(P).set(bearer(admin)).send({ who: 'مراجع', text: 'مراجعة', date: D }).expect(201)).body;
    const d = await t.http().patch(`${P}/${c.id}`).set(bearer(admin)).send({ rev: c.rev, done: true }).expect(200);
    expect(d.body).toMatchObject({ done: true, rev: 2 });
    expect((await t.http().patch(`${P}/${c.id}`).set(bearer(admin)).send({ rev: c.rev, text: 'قديم' })).status).toBe(409);
    expect((await t.http().patch(`${P}/${c.id}`).set(bearer(admin)).send({ rev: 2, done: true }).expect(200)).body.rev).toBe(2); // مفيش تغيير
    const all = await get(admin, `?date=${D}&scope=all`);
    expect(all.daily[all.daily.length - 1].id).toBe(c.id); // اللي خلصت في الآخر
    await t.http().delete(`${P}/${c.id}?rev=2`).set(bearer(admin)).expect(200);
    expect((await t.http().patch(`${P}/${c.id}`).set(bearer(admin)).send({ rev: 3, done: false })).status).toBe(404);
    for (const bad of [{ who: 'x', text: '', date: D }, { who: 'x', text: 'y', date: '10/03/2027' }, { who: '  ', text: 'y', date: D }, { whoUserId: 'not-a-uuid', text: 'y', date: D }]) {
      expect((await t.http().post(P).set(bearer(admin)).send(bad)).status).toBe(400);
    }
    expect((await t.http().post(P).set(bearer(admin)).send({ whoUserId: '00000000-0000-4000-8000-000000000000', text: 'y', date: D })).status).toBe(404);
  });

  it('assigned projects follow the projects screen permissions', async () => {
    const up = (id: string, set: Record<string, unknown>) => ({ collection: 'projects', id, op: 'upsert', baseRev: 0, set: { id, ...set } });
    expect((await sync(t, admin, { changes: [up('mt-p1', { code: 'PRJ-901', name: 'مشروع تجريبي', status: 'active', assignedTo: adminName }), up('mt-p2', { code: 'PRJ-902', name: 'مشروع تاني', status: 'active', assignedTo: 'حد تاني' }), up('mt-p3', { code: 'PRJ-903', name: 'من غير مسؤول', status: 'active' })] })).status).toBe(200);
    const mine = await get(admin);
    expect(mine.assigned.map((x: { id: string }) => x.id)).toEqual(['mt-p1']);
    expect(mine.assigned[0]).toMatchObject({ kind: 'مشروع', code: 'PRJ-901', assignedTo: adminName, mine: true, path: '/projects' });
    expect((await get(admin, '?scope=all')).assigned.map((x: { id: string }) => x.id).sort()).toEqual(['mt-p1', 'mt-p2']);
    const wh = await newUser(t, admin, 'mt_cu', 'custom'); // «مخصّص» من غير صفحات: مالوش شاشة المشاريع
    const w = await get(wh.token, `?date=${D}&scope=all`);
    expect(w.assigned).toEqual([]);
    expect(w.daily.length).toBeGreaterThan(0); // المهام اليومية للكل زي القديمة
  });

  it('read for everyone, write needs edit rights; audit trail', async () => {
    const v = await newUser(t, admin, 'mt_v', 'viewer');
    expect((await t.http().get(P).set(bearer(v.token))).status).toBe(200);
    expect((await t.http().post(P).set(bearer(v.token)).send({ who: 'x', text: 'y', date: D })).status).toBe(403);
    expect((await t.http().get(P)).status).toBe(401);
    const hr = await newUser(t, admin, 'mt_hr', 'hr');
    const mine = (await t.http().post(P).set(bearer(hr.token)).send({ whoUserId: hr.id, text: 'مهمة الموارد', date: D }).expect(201)).body;
    expect((await get(hr.token, `?date=${D}`)).daily.map((x: { id: string }) => x.id)).toEqual([mine.id]);
    const [{ c }] = await t.ds.query(`SELECT count(*)::int c FROM "changes" WHERE "collection" = 'dailyTasks'`);
    expect(c).toBeGreaterThanOrEqual(6);
  });
});
