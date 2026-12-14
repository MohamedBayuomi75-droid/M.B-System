import { adminToken, bearer, createTestApp, newUser, sync, TestApp } from './app';

/** أعداد لوحات الأقسام — بيانات صناعية بس */
describe('section boards counts', () => {
  let t: TestApp;
  let admin: string;
  const get = (tok: string) => t.http().get('/api/v1/section-boards').set(bearer(tok));
  const up = (collection: string, id: string, set: object) => ({ collection, id, op: 'upsert', baseRev: 0, set });

  beforeAll(async () => {
    t = await createTestApp();
    admin = await adminToken(t);
    const r = await sync(t, admin, { changes: [
      up('projects', 'sb_p1', { name: 'مشروع أ', code: 'SB-1' }),
      up('projects', 'sb_p2', { name: 'مشروع ب', code: 'SB-2' }),
      up('clients.customers', 'sb_c1', { name: 'عميل' }),
      up('equipment', 'sb_e1', { name: 'لودر', code: 'EQ-1' }),
    ] });
    expect(r.status).toBeLessThan(300);
  });
  afterAll(async () => t?.close());

  it('403 for a user with no page, 401 without a token', async () => {
    const none = (await newUser(t, admin, 'sb_none', 'custom')).token;
    expect((await get(none)).status).toBe(403);
    expect((await t.http().get('/api/v1/section-boards')).status).toBe(401);
  });

  it('returns a count per page the user can view', async () => {
    const r = await get(admin);
    expect(r.status).toBe(200);
    expect(r.body.counts.projects).toBe(2);
    expect(r.body.counts.equipment).toBe(1);
    expect(r.body.counts['clients.customers']).toBe(1);
    expect(r.body.counts['clients.contracts']).toBe(0);
  });
});
