import { adminToken, bearer, createTestApp, newUser, sync, TestApp } from './app';

/** قايمة الوظايف لكل فئة (قرار 2026-12-13) — بيانات صناعية بس */
describe('job titles', () => {
  let t: TestApp;
  let admin: string;
  const api = '/api/v1/job-titles';
  const get = (tok = admin) => t.http().get(api).set(bearer(tok));
  const post = (body: object, tok = admin) => t.http().post(api).set(bearer(tok)).set('Idempotency-Key', `k${Math.random()}`).send(body);
  const patch = (body: object, tok = admin) => t.http().patch(api).set(bearer(tok)).send(body);

  beforeAll(async () => {
    t = await createTestApp();
    admin = await adminToken(t);
    const up = (collection: string, id: string, set: object) => ({ collection, id, op: 'upsert', baseRev: 0, set });
    const r = await sync(t, admin, { changes: [up('workers', 'jt_w', { name: 'ع', position: 'نجار' }), up('supervisors', 'jt_s', { name: 'م', skill: 'ملاحظ' })] });
    expect(r.status).toBeLessThan(300);
  });
  afterAll(async () => t?.close());

  it('403 before 400 without the departments permission', async () => {
    const viewer = (await newUser(t, admin, 'jt_view', 'viewer')).token;
    expect((await post({}, viewer)).status).toBe(403);
    expect((await patch({}, viewer)).status).toBe(403);
    expect((await get((await newUser(t, admin, 'jt_none', 'custom')).token)).status).toBe(403);
  });

  it('lists jobs already written on people, adds new ones per category and deactivates them', async () => {
    const first = await get();
    expect(first.status).toBe(200);
    expect(first.body.items).toEqual(expect.arrayContaining([
      { kind: 'worker', name: 'نجار', active: true, used: 1 }, { kind: 'supervisor', name: 'ملاحظ', active: true, used: 1 }]));
    expect((await post({ kind: 'worker', name: ' حداد ' })).status).toBe(201);
    expect((await post({ kind: 'worker', name: 'حداد' })).status).toBe(400);
    expect((await post({ kind: 'worker', name: 'نجار' })).status).toBe(400);
    expect((await post({ kind: 'x', name: 'س' })).status).toBe(400);
    expect((await post({ kind: 'employee', name: 'نجار' })).status).toBe(201);
    expect((await patch({ kind: 'worker', name: 'نجار', active: false })).status).toBe(200);
    expect((await patch({ kind: 'worker', name: 'مش موجودة', active: false })).status).toBe(404);
    const after = (await get()).body.items;
    expect(after).toEqual(expect.arrayContaining([{ kind: 'worker', name: 'نجار', active: false, used: 1 }, { kind: 'worker', name: 'حداد', active: true, used: 0 }]));
  });
});
