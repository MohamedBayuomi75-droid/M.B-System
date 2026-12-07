import { adminToken, bearer, createTestApp, login, newUser, sync, TestApp } from './app';
import { RequestStatsService, bucketOf, p95FromBuckets } from '../src/ops/request-stats.service';
import { OpsService } from '../src/ops/ops.service';

/** 13.2 (DEC-0155 د-7): إحصائيات الطلبات بالساعة + ملخص التشغيل الأسبوعي. أعداد بس، والمسارات قوالب من غير معرّفات. كل البيانات مصطنعة. */
describe('13.2 weekly ops summary', () => {
  let t: TestApp;
  let admin: string;
  const up = (collection: string, id: string, set: Record<string, unknown>) => ({ collection, id, op: 'upsert', baseRev: 0, set: { id, ...set } });

  beforeAll(async () => {
    t = await createTestApp({}, { listen: true });
    admin = await adminToken(t);
  });
  afterAll(async () => t?.close());

  it('latency buckets and p95 from the histogram', () => {
    expect([bucketOf(5), bucketOf(100), bucketOf(101), bucketOf(999), bucketOf(5001)]).toEqual([0, 0, 1, 3, 6]);
    expect(p95FromBuckets([0, 0, 0, 0, 0, 0, 0])).toBeNull();
    expect(p95FromBuckets([95, 5, 0, 0, 0, 0, 0])).toBe(100);
    expect(p95FromBuckets([90, 0, 0, 10, 0, 0, 0])).toBe(1000);
    expect(p95FromBuckets([90, 0, 0, 0, 0, 0, 10])).toBe(Infinity);
  });

  it('API requests are counted per route template (no ids), errors split 4xx/5xx; health and UI are not counted', async () => {
    const F = '/api/v1/field-items';
    for (let i = 0; i < 6; i++) expect((await t.http().get(F).set(bearer(admin))).status).toBe(200);
    expect((await t.http().get(`${F}/secret-record-id-123`).set(bearer(admin))).status).toBe(404);
    expect((await t.http().get(F)).status).toBe(401);
    await t.http().get('/api/health');
    await t.http().get('/api/v1/does-not-exist-xyz').set(bearer(admin));
    // كتابة: سجل مصطنع
    expect((await sync(t, admin, { changes: [up('projects', 'ops-p1', { name: 'مشروع تشغيل سري', code: 'OPS-1' })] })).status).toBe(200);

    const r = await t.http().get('/api/v1/ops/weekly').set(bearer(admin));
    expect(r.status).toBe(200);
    const text = JSON.stringify(r.body);
    expect(text).not.toContain('secret-record-id-123');
    expect(text).not.toContain('مشروع تشغيل سري');
    expect(text).not.toContain('OPS-1');
    expect(text).not.toContain('/api/health');
    expect(text).not.toContain('does-not-exist-xyz');

    const routes = r.body.slowest.concat(r.body.errors);
    expect(r.body.slowest.find((x: { route: string; method: string }) => x.method === 'GET' && x.route === '/api/v1/field-items')).toMatchObject({ requests: 7 }); // 6 ناجحين + 401
    // الطلب بمعرّف اتسجّل على القالب، مش على المعرّف
    const [byId] = await t.ds.query(`SELECT sum("requests")::int n, sum("client_errors")::int e FROM "ops_request_stats" WHERE "route" = '/api/v1/field-items/:id'`);
    expect(byId).toEqual({ n: 1, e: 1 });
    expect(r.body.requests.all.clientErrors).toBeGreaterThanOrEqual(3); // 404 + 401 + المسار المش موجود
    expect(r.body.requests.all.serverErrors).toBe(0);
    expect(r.body.requests.writes.requests).toBeGreaterThanOrEqual(1);
    expect(r.body.requests.reads.p95Ms).toMatch(/^(≤|>) \d+$/);
    expect(typeof r.body.requests.reads.withinTarget).toBe('boolean');
    expect(routes.every((x: { route: string }) => !/\/[0-9a-f-]{8,}/.test(x.route))).toBe(true);
    // النشاط بالمجموعة والنوع
    expect(r.body.activity.projects.insert).toBeGreaterThanOrEqual(1);
    // الدخول
    expect(r.body.security.logins).toBeGreaterThanOrEqual(1);
    expect(r.body.security.activeUsers).toBeGreaterThanOrEqual(1);
    // السلامة
    expect(r.body.integrity).toEqual({ unbalancedPostedJournals: 0, stuckIdempotencyKeys: 0, pendingMigrations: 0 });
    expect(r.body.backup.current.state).toBe('unconfigured');
  });

  it('5xx and slow requests are recorded and accumulate across flushes in the same hour', async () => {
    const stats = t.app.get(RequestStatsService);
    const at = new Date(Date.now() - 2 * 3600_000);
    stats.record('POST', '/api/v1/test-route', 500, 6000, at);
    await stats.flush();
    stats.record('POST', '/api/v1/test-route', 201, 50, at);
    for (let i = 0; i < 3; i++) stats.record('POST', '/api/v1/test-route', 201, 3000, at);
    await stats.flush();
    const [row] = await t.ds.query(`SELECT * FROM "ops_request_stats" WHERE "route" = '/api/v1/test-route'`);
    expect([row.requests, row.server_errors, row.b0, row.b5, row.b6]).toEqual([5, 1, 1, 3, 1]);
    const r = await t.http().get('/api/v1/ops/weekly').set(bearer(admin));
    expect(r.body.errors[0]).toMatchObject({ method: 'POST', route: '/api/v1/test-route', serverErrors: 1 });
    expect(r.body.slowest[0]).toMatchObject({ route: '/api/v1/test-route', p95Ms: '> 5000', withinTarget: false });
  });

  it('period filter, validation, and failed logins', async () => {
    expect((await login(t, 'admin', 'Wrong#Password#1')).res.status).toBe(401);
    const svc = t.app.get(OpsService);
    const now = await svc.weekly({});
    expect(now.security.failedLogins).toBeGreaterThanOrEqual(1);
    const old = await svc.weekly({ from: '2020-01-01T00:00:00Z', to: '2020-01-08T00:00:00Z' });
    expect(old.requests.all.requests).toBe(0);
    expect(old.requests.all.p95Ms).toBeNull();
    expect(old.activity).toEqual({});
    expect((await t.http().get('/api/v1/ops/weekly?from=2026-12-08T00:00:00Z&to=2026-12-01T00:00:00Z').set(bearer(admin))).status).toBe(400);
    expect((await t.http().get('/api/v1/ops/weekly?from=2026-01-01T00:00:00Z&to=2026-12-01T00:00:00Z').set(bearer(admin))).status).toBe(400);
    expect((await t.http().get('/api/v1/ops/weekly?from=yesterday').set(bearer(admin))).status).toBe(400);
  });

  it('the weekly report tool writes Markdown + JSON outside the repo, with no names, and flags what needs review', async () => {
    const { spawn } = require('node:child_process') as typeof import('node:child_process');
    const { mkdtempSync, readFileSync, readdirSync, rmSync } = require('node:fs') as typeof import('node:fs');
    const { tmpdir } = require('node:os') as typeof import('node:os');
    const { join, resolve } = require('node:path') as typeof import('node:path');
    const TOOL = resolve(__dirname, '../../tools/ops/weekly-ops-report.js');
    const run = (argv: string[], env: Record<string, string>) => new Promise<{ code: number | null; out: string }>((res) => {
      const c = spawn(process.execPath, [TOOL, ...argv], { env: { ...process.env, ...env } });
      let out = '';
      c.stdout.on('data', (d) => { out += d; }); c.stderr.on('data', (d) => { out += d; });
      c.on('close', (code) => res({ code, out }));
    });
    const dir = mkdtempSync(join(tmpdir(), 'weekly-'));
    try {
      const r = await run([dir], { MB_URL: t.url!, MB_TOKEN: admin });
      // الـ 500 المصطنع من الاختبار اللي فات + النسخ مش متوصّلة = محتاج مراجعة
      expect(r.code).toBe(1);
      const files = readdirSync(dir).sort();
      expect(files).toHaveLength(2);
      expect(files[0]).toMatch(/^WEEKLY_OPS_\d{4}-\d{2}-\d{2}_\d{4}-\d{2}-\d{2}\.json$/);
      const md = readFileSync(join(dir, files[1]), 'utf8');
      for (const h of ['## 1. الأداء والأخطاء', '## 2. الدخول والأمان', '## 3. النشاط', '## 4. النسخ الاحتياطي', '## 5. فحوص السلامة', '## 6. محتاج مراجعة']) expect(md).toContain(h);
      expect(md).toContain('/api/v1/test-route');
      expect(md).toContain('حالة النسخ مش متوصّلة');
      for (const v of ['مشروع تشغيل سري', 'OPS-1', 'secret-record-id-123', 'ops_fm']) expect(md).not.toContain(v);
      // ممنوع جوّه المستودع، والتوكن الغلط
      expect((await run([resolve(__dirname, '../tmp-weekly')], { MB_URL: t.url!, MB_TOKEN: admin })).code).toBe(2);
      expect((await run([join(dir, 'x')], { MB_URL: t.url!, MB_TOKEN: 'bad' })).out).toContain('التوكن');
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it('only admins (manageUsers) can read it', async () => {
    const fm = await newUser(t, admin, 'ops_fm', 'financeManager');
    expect((await t.http().get('/api/v1/ops/weekly').set(bearer(fm.token))).status).toBe(403);
    expect((await t.http().get('/api/v1/ops/weekly')).status).toBe(401);
  });

  it('13.3: counts sensitive accounts (REQUIRE_2FA_ROLES) that have not enrolled 2FA yet, and the report flags them', async () => {
    const { render } = require('../../tools/ops/weekly-ops-report.js') as { render: (s: unknown) => { md: string; flags: { level: string; msg: string }[] } };
    const svc = t.app.get(OpsService);
    try {
      process.env.REQUIRE_2FA_ROLES = 'financeManager';
      const s = await svc.weekly({});
      expect(s.security.twoFactorRoles).toEqual(['financeManager']);
      expect(s.security.twoFactorPending).toBe(1); // ops_fm من الاختبار اللي فات
      expect(typeof s.security.passwordChangePending).toBe('number');
      const { md, flags } = render(s);
      expect(md).toContain('حسابات حساسة لسه مافعّلتش 2FA (financeManager) | 1');
      expect(flags.some((f) => f.level === 'warn' && f.msg.includes('التحقق بخطوتين'))).toBe(true);
      expect(md).not.toContain('ops_fm');

      delete process.env.REQUIRE_2FA_ROLES;
      const none = await svc.weekly({});
      expect(none.security).toMatchObject({ twoFactorRoles: [], twoFactorPending: 0 });
      expect(render(none).flags.some((f) => f.level === 'fail' && f.msg.includes('مش إجباري'))).toBe(true);
    } finally { delete process.env.REQUIRE_2FA_ROLES; }
  });
});
