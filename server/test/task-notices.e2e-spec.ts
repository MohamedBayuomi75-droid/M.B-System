import request from 'supertest';
import { adminToken, bearer, createTestApp, newUser, TestApp } from './app';

/** المهام: المتأخرة بتفضل ظاهرة، «خلصت» محتاجة تأكيد وإثبات، والصلاحيات على السيرفر */
describe('task notices and confirmation', () => {
  let t: TestApp;
  let admin: string;
  let worker: { token: string; id: string }, other: { token: string; id: string };
  const http = () => request(t.app.getHttpServer());
  const day = (d: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(Date.now() + d * 86400000);
  const get = async (tok: string, url: string) => (await http().get(url).set(bearer(tok))).body;
  const patch = (tok: string, id: string, body: object) => http().patch(`/api/v1/my-tasks/${id}`).set(bearer(tok)).send(body);
  const mineNotes = async (tok: string) => (await get(tok, '/api/v1/notifications')).items.filter((n: { kind: string }) => n.kind === 'task').length;

  beforeAll(async () => {
    t = await createTestApp();
    admin = await adminToken(t);
    worker = (await newUser(t, admin, 'tn_worker', 'viewer')) as unknown as { token: string; id: string };
    other = (await newUser(t, admin, 'tn_other', 'viewer')) as unknown as { token: string; id: string };
  }, 120_000);
  afterAll(async () => { await t?.close(); });

  it('claim needs a note and proof; only the assigner confirms or returns', async () => {
    const made = await http().post('/api/v1/my-tasks').set(bearer(admin)).send({ whoUserId: worker.id, text: 'توريد الحديد', date: day(-2), needProof: true });
    expect(made.status).toBe(201);
    const id = made.body.id as string;
    expect(await mineNotes(worker.token)).toBe(1);
    expect((await get(worker.token, '/api/v1/my-tasks')).daily).toEqual([expect.objectContaining({ lateDays: 2, canClaim: true, canManage: false })]);

    // المكلَّف مايقفلش ولا يعدّل ولا يمسح، والغريب مالوش دعوة
    expect((await patch(worker.token, id, { rev: 1, done: true })).status).toBe(403);
    expect((await patch(worker.token, id, { rev: 1, text: 'غيرت' })).status).toBe(403);
    expect((await http().delete(`/api/v1/my-tasks/${id}?rev=1`).set(bearer(worker.token))).status).toBe(403);
    expect((await patch(other.token, id, { rev: 1, claim: true, note: 'x' })).status).toBe(403);
    expect((await patch(worker.token, id, { rev: 1, claim: true })).body.code).toBe('NOTE_REQUIRED');
    expect((await patch(worker.token, id, { rev: 1, claim: true, note: 'وصل' })).body.code).toBe('PROOF_REQUIRED');
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
    expect((await http().post(`/api/attachments?collection=dailyTasks&recordId=${id}`).set(bearer(other.token)).attach('file', png, 'p.png')).status).toBe(403);
    expect((await http().post(`/api/attachments?collection=dailyTasks&recordId=${id}`).set(bearer(worker.token)).attach('file', png, 'p.png')).status).toBe(201);
    const claimed = await patch(worker.token, id, { rev: 1, claim: true, note: 'وصل' });
    expect(claimed.body).toMatchObject({ done: false, claim: { note: 'وصل' } });
    expect(await mineNotes(admin)).toBe(1);

    const back = await patch(admin, id, { rev: claimed.body.rev, done: false, note: 'ناقص إذن الاستلام' });
    expect(back.body).toMatchObject({ done: false, returned: 'ناقص إذن الاستلام' });
    expect(back.body.claim).toBeUndefined();
    const again = await patch(worker.token, id, { rev: back.body.rev, claim: true, note: 'اترفق' });
    expect((await patch(admin, id, { rev: again.body.rev, done: true })).body).toMatchObject({ done: true });
    expect((await get(admin, '/api/v1/my-tasks')).given).toEqual([expect.objectContaining({ id, done: true })]);
    expect((await get(worker.token, '/api/v1/my-tasks')).daily).toHaveLength(0);
  });
});
