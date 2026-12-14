import request from 'supertest';
import { adminToken, bearer, createTestApp, sync, TestApp } from './app';

/** رخصة المعدة المنتهية أو القريبة بتطلع في مركز التنبيهات */
describe('alerts: equipment licences', () => {
  let t: TestApp;
  let admin: string;
  const day = (d: number) => new Date(Date.now() + d * 86400000).toISOString().slice(0, 10);
  const eq = (id: string, expiry: string) => ({ collection: 'equipment', id, op: 'upsert', baseRev: 0, set: { code: id, name: `معدة ${id}`, status: 'working', vehicleLicenseExpiry: expiry } });

  beforeAll(async () => {
    t = await createTestApp();
    admin = await adminToken(t);
    expect((await sync(t, admin, { changes: [eq('q-old', day(-3)), eq('q-soon', day(10)), eq('q-ok', day(400))] })).status).toBe(200);
  }, 120_000);
  afterAll(async () => { await t?.close(); });

  it('expired = danger, soon = warn, valid = nothing', async () => {
    const r = await request(t.app.getHttpServer()).get('/api/v1/alerts?rule=equip-doc').set(bearer(admin));
    expect(r.status).toBe(200);
    expect(r.body.rows.map((x: { key: string; level: string }) => [x.key, x.level])).toEqual([['equip-doc:q-old', 'danger'], ['equip-doc:q-soon', 'warn']]);
    expect(r.body.rows[0].link).toEqual({ path: '/equipment', query: { open: 'q-old' } });
  });
});
