import { randomUUID } from 'node:crypto';
import { adminToken, bearer, createTestApp, newUser, sync, TestApp } from './app';
import { TransactionRunner } from '../src/common/transaction';
import { PartyActiveService } from '../src/party-status/party-active.service';

/** المرحلة 4: الموديول التجريبي (Resource API بالطبقات)، صيغة الأخطاء الموحّدة، المعاملات */
describe('platform (phase 4)', () => {
  let t: TestApp;
  let admin: string;
  const up = (collection: string, id: string, set: Record<string, unknown>) => ({ collection, id, op: 'upsert', baseRev: 0, set });

  beforeAll(async () => {
    t = await createTestApp();
    admin = await adminToken(t);
    const r = await sync(t, admin, { changes: [
      up('projects', 'p1', { name: 'مشروع الشروق', code: 'PRJ-2', budget: 1250000.5, status: 'active', stageKey: 'exec' }),
      up('projects', 'p2', { name: 'مشروع النيل', code: 'PRJ-1', budget: '2,000.0000005', status: 'active' }),
      up('projects', 'p3', { name: 'أرشيف', code: 'PRJ-3', status: 'مكتمل' }),
    ] });
    expect(r.status).toBe(200);
  });
  afterAll(async () => t?.close());

  describe('GET /api/v1/projects (layered; 7.4.4 legacy-parity list)', () => {
    it('lists sorted by Arabic name with the legacy stage label, shown value (round2) and source marker', async () => {
      const r = await t.http().get('/api/v1/projects').set(bearer(admin)).expect(200);
      expect(r.body.source).toBe('legacy-records');
      expect(r.body.cards).toMatchObject({ count: 3, shown: 3, done: 1, active: 2 });
      expect(r.body.rows.map((p: { id: string }) => p.id)).toEqual(['p3', 'p1', 'p2']); // ترتيب أبجدي عربي
      expect(r.body.rows.map((p: { shownValue: number }) => p.shownValue)).toEqual([0, 1250000.5, 2000]);
      expect(r.body.rows.find((p: { id: string }) => p.id === 'p1')).toMatchObject({ code: 'PRJ-2', name: 'مشروع الشروق', status: 'active', stage: 'التنفيذ والمتابعة', badge: 'badge-ok', rev: 1 });
    });
    it('filters and searches like the legacy page; validates query', async () => {
      expect((await t.http().get('/api/v1/projects').query({ stageSel: 'مكتمل' }).set(bearer(admin))).body.rows.map((p: { code: string }) => p.code)).toEqual(['PRJ-3']);
      expect((await t.http().get('/api/v1/projects').query({ q: 'النيل' }).set(bearer(admin))).body.rows).toHaveLength(1);
      expect((await t.http().get('/api/v1/projects').query({ q: 'نيل' }).set(bearer(admin))).body.rows).toHaveLength(0); // بداية كلمة بس (smartMatch)
      const bad = await t.http().get('/api/v1/projects?hasRes=maybe').set(bearer(admin));
      expect([bad.status, bad.body.code, typeof bad.body.requestId]).toEqual([400, 'VALIDATION_FAILED', 'string']);
    });
    it('project scope: project manager sees only his project; others are 404', async () => {
      const pm = (await newUser(t, admin, 'pm_v1', 'projectManager', { projectScope: ['p1'] })).token;
      expect((await t.http().get('/api/v1/projects').set(bearer(pm))).body.rows.map((p: { id: string }) => p.id)).toEqual(['p1']);
      expect((await t.http().get('/api/v1/projects/p1').set(bearer(pm))).status).toBe(200);
      const hidden = await t.http().get('/api/v1/projects/p2').set(bearer(pm));
      expect([hidden.status, hidden.body.code]).toEqual([404, 'NOT_FOUND']);
    });
    it('unauthenticated → 401 in the unified shape', async () => {
      const r = await t.http().get('/api/v1/projects');
      expect(r.status).toBe(401);
      expect(r.body).toMatchObject({ statusCode: 401, code: 'UNAUTHENTICATED' });
      expect(r.body.requestId).toBeTruthy();
    });
    it('no delete/put routes (delete stays in the legacy UI, DEC-0117 d-3)', async () => {
      for (const m of ['put', 'delete'] as const) expect([404, 405]).toContain((await (t.http() as any)[m]('/api/v1/projects/p1').set(bearer(admin)).send({})).status);
    });
  });

  describe('unified error format', () => {
    it('unknown API route → 404 with code + requestId; echoes client x-request-id', async () => {
      const r = await t.http().get('/api/v1/nope').set(bearer(admin)).set('x-request-id', 'req-test-123');
      expect(r.status).toBe(404);
      expect(r.body).toMatchObject({ statusCode: 404, code: 'NOT_FOUND', requestId: 'req-test-123' });
      expect(r.body.error).toBeUndefined();
    });
  });

  describe('TransactionRunner', () => {
    it('rolls back everything when the work throws; advisory locks serialise concurrent work', async () => {
      const tx = t.app.get(TransactionRunner);
      await t.ds.query(`CREATE TABLE tx_probe (n int)`);
      await expect(tx.run(async (em) => { await em.query(`INSERT INTO tx_probe VALUES (1)`); throw new Error('boom'); })).rejects.toThrow('boom');
      expect((await t.ds.query(`SELECT count(*)::int AS c FROM tx_probe`))[0].c).toBe(0);
      const order: string[] = [];
      const slow = tx.run(async (em) => { order.push('a-start'); await em.query('SELECT pg_sleep(0.3)'); order.push('a-end'); }, { lockKeys: [99] });
      await new Promise((r) => setTimeout(r, 50));
      const fast = tx.run(async () => { order.push('b'); }, { lockKeys: [99] });
      await Promise.all([slow, fast]);
      expect(order).toEqual(['a-start', 'a-end', 'b']);
      await t.ds.query(`DROP TABLE tx_probe`);
    });
    it('work that asks for a second connection while its own is open is caught with its place, called directly or by a request', async () => {
      const tx = t.app.get(TransactionRunner), party = t.app.get(PartyActiveService), run = tx.run.bind(tx);
      const read = expect.stringContaining('src/party-status/party-status.repository.ts');
      const approve = (key: string) => t.http().post(`/api/v1/approvals/requests/${randomUUID()}/approve`).set(bearer(admin)).set('idempotency-key', key).send({}).expect(404);
      await tx.run((em) => party.assertActive('project', 'p1', em));
      expect(t.secondConnections()).toEqual([]);
      await tx.run(() => party.assertActive('project', 'p1'));
      expect(t.secondConnections()).toEqual([read]);
      await tx.run(() => tx.run((em) => party.assertActive('project', 'p1', em))); // معاملة تانية جوه الأولى
      expect(t.secondConnections()).toEqual([expect.stringContaining('test/platform.e2e-spec.ts')]);
      jest.spyOn(tx, 'run').mockImplementationOnce((work, o) => run(async (em) => { await party.assertActive('project', 'p1'); return work(em); }, o));
      await approve('read-inside');
      expect(t.secondConnections()).toEqual([expect.stringMatching(/^POST \/api\/v1\/approvals\/requests\/:id\/approve: src\/party-status\//)]);
      let beside = Promise.resolve(); // قراية ماشية بالتوازي مع المعاملة في نفس الطلب: المعاملة مش مستنياها، فمش مخالفة
      jest.spyOn(tx, 'run').mockImplementationOnce((work, o) => {
        beside = new Promise((go) => setTimeout(go, 50)).then(() => party.assertActive('project', 'p1'));
        return run(async (em) => { await em.query('SELECT pg_sleep(0.2)'); return work(em); }, o);
      });
      await approve('read-beside');
      await beside;
      expect(t.secondConnections()).toEqual([]);
    });
  });
});
