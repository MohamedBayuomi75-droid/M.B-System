import request from 'supertest';
import { adminToken, bearer, createTestApp, sync, TestApp } from './app';

/** متابعة المواعيد: مين يوزّع، ومين يغيّر الحالة، ومين يشوف */
describe('follow-ups', () => {
  let t: TestApp;
  let admin: string;
  const tok: Record<string, string> = {};
  const ids: Record<string, string> = {};
  const PW = 'Follow#Up#2026';
  const day = (d: number) => new Date(Date.now() + d * 86400000).toISOString().slice(0, 10);
  const KEY = 'equip-doc:fq1';
  const http = () => request(t.app.getHttpServer());
  const put = (who: string, body: object) => http().put('/api/v1/follow-ups').set(bearer(who)).send(body);
  const get = (who: string) => http().get('/api/v1/follow-ups').set(bearer(who));

  beforeAll(async () => {
    t = await createTestApp();
    admin = await adminToken(t);
    expect((await sync(t, admin, { changes: [{ collection: 'equipment', id: 'fq1', op: 'upsert', baseRev: 0, set: { code: 'fq1', name: 'لودر', status: 'working', vehicleLicenseExpiry: day(-3) } }] })).status).toBe(200);
    for (const u of ['worker', 'other']) {
      const r = await http().post('/api/users').set(bearer(admin)).send({ username: `fu_${u}`, password: PW, name: `مستخدم ${u}`, role: 'viewer' });
      expect(r.status).toBe(201);
      ids[u] = r.body.id;
      tok[u] = (await http().post('/api/auth/login').send({ username: `fu_${u}`, password: PW })).body.accessToken;
    }
  }, 120_000);
  afterAll(async () => { await t?.close(); });

  it('view-only user cannot assign (403 before 404)', async () => {
    expect((await put(tok.worker, { key: KEY, rev: 0, ownerUserId: ids.worker })).status).toBe(403);
    expect((await put(tok.worker, { key: 'equip-doc:nope', rev: 0, status: 'done' })).status).toBe(403);
    expect((await get(tok.worker)).body).toMatchObject({ assignable: [], users: [], items: [] });
  });

  it('admin assigns; unknown date is 404; stale rev is 409', async () => {
    expect((await put(admin, { key: 'equip-doc:nope', rev: 0, priority: 'high' })).status).toBe(404);
    const r = await put(admin, { key: KEY, rev: 0, ownerUserId: ids.worker, priority: 'urgent', due: day(2), extra: 'خد معاك الأوراق' });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ ownerUserId: ids.worker, owner: 'مستخدم worker', priority: 'urgent', status: 'todo', rev: 1 });
    expect((await put(admin, { key: KEY, rev: 0, status: 'doing' })).status).toBe(409);
  });

  it('the assigned user sees it in my tasks and changes status only', async () => {
    expect((await get(tok.worker)).body.items.map((x: { key: string }) => x.key)).toEqual([KEY]);
    expect((await get(tok.other)).body.items.every((x: { key: string }) => x.key === KEY)).toBe(true);
    const mine = await http().get('/api/v1/my-tasks').set(bearer(tok.worker));
    expect(mine.body.assigned.filter((x: { kind: string }) => x.kind === 'متابعة')).toHaveLength(1);
    expect((await put(tok.worker, { key: KEY, rev: 1, ownerUserId: ids.other })).status).toBe(403);
    expect((await put(tok.other, { key: KEY, rev: 1, status: 'done' })).status).toBe(403);
    const done = await put(tok.worker, { key: KEY, rev: 1, status: 'done', note: 'اتجددت' });
    expect(done.status).toBe(200);
    // «خلصت» من المكلَّف طلب تأكيد، واللي كلّفه هو اللي يقفلها
    expect(done.body.status).toBe('review');
    expect((await put(admin, { key: KEY, rev: done.body.rev, status: 'done' })).body.status).toBe('done');
    expect(done.body.log).toHaveLength(2);
    expect((await http().get('/api/v1/my-tasks').set(bearer(tok.worker))).body.assigned.filter((x: { kind: string }) => x.kind === 'متابعة')).toHaveLength(0);
  });

  it('departments: admin sets them, head assigns inside the department only', async () => {
    const member = (who: string, body: object) => http().put('/api/v1/follow-ups/members').set(bearer(who)).send(body);
    expect((await member(tok.other, { userId: ids.other, dept: 'nope', head: true })).status).toBe(403);
    expect((await member(admin, { userId: ids.other, dept: 'fleet', head: true })).status).toBe(200);
    expect((await member(admin, { userId: ids.worker, dept: 'fleet', head: false })).status).toBe(200);
    const list = (await get(tok.other)).body;
    expect(list.headOf).toEqual(['fleet']);
    const r = await put(tok.other, { key: KEY, rev: 3, ownerUserId: ids.worker, status: 'todo' });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ dept: 'fleet', ownerUserId: ids.worker });
    expect((await put(tok.other, { key: KEY, rev: 4, dept: 'hr' })).status).toBe(403);
    const me = (await http().get('/api/v1/my-tasks').set(bearer(admin))).body.me;
    expect((await put(tok.other, { key: KEY, rev: 4, ownerUserId: me.id })).status).toBe(400);
  });

  it('cannot be written or read through the generic sync', async () => {
    const r = await sync(t, tok.worker, { changes: [{ collection: 'followUps', id: 'x', op: 'upsert', baseRev: 0, set: { id: 'x' } }] });
    expect(r.status).toBe(403);
    expect((await http().get('/api/bootstrap').set(bearer(tok.worker))).body.collections?.followUps ?? []).toHaveLength(0);
  });
});
