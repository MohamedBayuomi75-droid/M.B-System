import request from 'supertest';
import { adminToken, bearer, createTestApp, newUser, TestApp } from './app';

/** التفويض: المفوَّض يقرر مكان المعتمِد من تاريخ لتاريخ، من غير ما يتخطّى فصل المهام */
describe('delegations', () => {
  let t: TestApp;
  let admin: string;
  let boss: { token: string; id: string }, deputy: { token: string; id: string }, maker: { token: string; id: string }, outsider: { token: string; id: string };
  const day = (d: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(Date.now() + d * 86400000);
  const http = () => request(t.app.getHttpServer());
  const post = (tok: string, url: string, body: object = {}) => http().post(url).set(bearer(tok)).set('Idempotency-Key', `k${Math.random()}`).send(body);
  const delegate = (tok: string, body: object) => http().put('/api/v1/delegations').set(bearer(tok)).send(body);
  const inbox = async (tok: string) => (await http().get('/api/v1/approvals/inbox').set(bearer(tok))).body as { id: string }[];
  const submit = async (tok: string, doc: string) => {
    const r = await post(tok, '/api/v1/approvals/requests', { documentType: 'dg-doc', documentId: doc });
    expect(r.status).toBe(201);
    return r.body.id as string;
  };

  beforeAll(async () => {
    t = await createTestApp();
    admin = await adminToken(t);
    for (const [k, name] of [['boss', 'dg_boss'], ['deputy', 'dg_deputy'], ['maker', 'dg_maker']]) {
      const u = (await newUser(t, admin, name, k === 'boss' ? 'viewer' : 'admin')) as unknown as { token: string; id: string };
      if (k === 'boss') boss = u; else if (k === 'deputy') deputy = u; else maker = u;
    }
    outsider = (await newUser(t, admin, 'dg_out', 'viewer')) as unknown as { token: string; id: string };
    await post(admin, '/api/v1/approvals/config/document-types', { code: 'dg-doc', name: 'مستند تجريبي', module: 'expenses' }).expect(201);
    await post(admin, '/api/v1/approvals/config/workflows', { documentType: 'dg-doc', levels: [{ mode: 'ANY', approvers: [{ type: 'USER', ref: boss.id }] }] }).expect(201);
  }, 120_000);
  afterAll(async () => { await t?.close(); });

  it('only the owner or the admin sets it; bad dates are refused', async () => {
    expect((await delegate(outsider.token, { fromUserId: boss.id, toUserId: deputy.id, until: day(3) })).status).toBe(403);
    // deputy مدير: يفوّض غيره، لكن مش لنفسه
    expect((await delegate(deputy.token, { fromUserId: boss.id, toUserId: deputy.id, until: day(3) })).body.code).toBe('SELF_DELEGATION');
    // عرض فقط ومش معتمِد: مالوش حاجة يفوّضها
    expect((await delegate(outsider.token, { toUserId: deputy.id, until: day(3) })).status).toBe(403);
    expect((await delegate(boss.token, { toUserId: deputy.id, until: day(-1) })).status).toBe(400);
    expect((await delegate(boss.token, { toUserId: boss.id, until: day(3) })).status).toBe(400);
  });

  it('delegate sees and decides while active, and the decision says on whose behalf', async () => {
    const id = await submit(maker.token, 'D1');
    expect(await inbox(deputy.token)).toHaveLength(0);
    expect((await post(deputy.token, `/api/v1/approvals/requests/${id}/approve`)).status).toBe(403);
    expect((await delegate(boss.token, { toUserId: deputy.id, until: day(3) })).status).toBe(200);
    expect((await inbox(deputy.token)).map((x) => x.id)).toEqual([id]);
    const r = await post(deputy.token, `/api/v1/approvals/requests/${id}/approve`, { comment: 'تمام [delegator:fake]' });
    expect(r.status).toBe(200);
    expect(r.body.status).toBe('Approved');
    expect(r.body.steps[0].decisions[0]).toMatchObject({ by: deputy.id });
    expect(r.body.steps[0].decisions[0].comment).toMatch(/^بالتفويض عن .+ — تمام$/);
  });

  it('the submitter cannot approve their own document through a delegation; cancel ends it', async () => {
    const id = await submit(deputy.token, 'D2');
    expect(await inbox(deputy.token)).toHaveLength(0);
    expect((await post(deputy.token, `/api/v1/approvals/requests/${id}/approve`)).status).toBe(403);
    expect((await delegate(admin, { fromUserId: boss.id, toUserId: '' })).status).toBe(200);
    const other = await submit(maker.token, 'D4');
    expect((await post(deputy.token, `/api/v1/approvals/requests/${other}/approve`)).status).toBe(403);
  });
});
