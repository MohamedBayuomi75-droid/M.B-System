import { adminToken, bearer, createTestApp, newUser, TestApp } from './app';

/**
 * 12.4 (د-7) — فحص مجمّع لأهم بنود OWASP اللي مش متغطية في ملفات تانية:
 *  A03 حقن SQL (في كل query param في الـ OpenAPI، وفي النصوص اللي بتتحفظ) · A03 XSS المخزّن (البيانات بترجع نص JSON بس) ·
 *  A01/A04 الـ mass assignment (حقل زيادة = 400) · A07 التلاعب في التوكن (alg none، وتوقيع غلط، وتعديل الدور) ·
 *  A05 رسايل الخطأ مابتكشفش تفاصيل داخلية · A01 مسار الملفات (path traversal).
 *  الباقي في ملفاته: الهيدرز وCSP والـ origin (security.e2e)، وحد المحاولات والقفل والجلسات (auth.e2e، two-factor.e2e)، ورفع الملفات (attachments.e2e)، والصلاحيات (security-matrix، matrix).
 */
describe('12.4 OWASP checks', () => {
  let t: TestApp;
  let admin: string;
  const leak = (b: unknown) => /QueryFailedError|at [A-Za-z_.]+ \(|node_modules|\/src\/|syntax error at or near|stack/i.test(JSON.stringify(b ?? ''));

  beforeAll(async () => { t = await createTestApp(); admin = await adminToken(t); });
  afterAll(async () => t?.close());

  it('A03 SQL injection: every query parameter in the OpenAPI takes injection payloads without a 500, a leak, or damage', async () => {
    const doc = (await t.http().get('/api/docs-json').set(bearer(admin)).expect(200)).body as any;
    const payloads = ["' OR '1'='1", "1; DROP TABLE users; --", "x') UNION SELECT password_hash FROM users --", '%27%20OR%201=1--'];
    const bad: string[] = [];
    let n = 0;
    for (const [p, ops] of Object.entries<any>(doc.paths)) {
      const op = ops.get;
      if (!op || p.includes('{')) continue;
      const params = (op.parameters ?? []).filter((x: any) => x.in === 'query');
      for (const prm of params) for (const v of payloads) {
        n++;
        const r = await t.http().get(`${p}?${prm.name}=${encodeURIComponent(v)}`).set(bearer(admin));
        if (r.status >= 500 || leak(r.body)) bad.push(`${p}?${prm.name} → ${r.status}`);
      }
    }
    expect(n).toBeGreaterThan(100);
    expect(bad).toEqual([]);
    const [{ c }] = await t.ds.query(`SELECT count(*)::int c FROM users`);
    expect(c).toBeGreaterThan(0);
  });

  it('A03 injection and stored XSS: hostile text is stored and returned literally, as JSON only', async () => {
    const name = `مورد'); DROP TABLE suppliers; -- <img src=x onerror=alert(1)><script>alert('x')</script>`;
    const r = await t.http().post('/api/v1/suppliers').set(bearer(admin)).send({ name });
    expect(r.status).toBe(201);
    const g = await t.http().get(`/api/v1/suppliers/${r.body.id}`).set(bearer(admin)).expect(200);
    expect(g.body.name ?? g.body.supplier?.name).toBe(name);
    expect(g.headers['content-type']).toMatch(/^application\/json/);
    expect(g.headers['x-content-type-options']).toBe('nosniff');
    const list = await t.http().get(`/api/v1/suppliers?q=${encodeURIComponent("'); DROP")}`).set(bearer(admin)).expect(200);
    expect(JSON.stringify(list.body)).toContain('DROP TABLE suppliers');
    const [{ ok }] = await t.ds.query(`SELECT to_regclass('suppliers') IS NOT NULL AS ok`);
    expect(ok).toBe(true);
  });

  it('A01/A04 mass assignment: fields that are not in the form are refused (400), not silently written', async () => {
    for (const extra of [{ id: 'chosen-id' }, { createdBy: 'someone' }, { balance: '999999' }, { deletedAt: '2027-01-01' }, { role: 'admin' }]) {
      const r = await t.http().post('/api/v1/suppliers').set(bearer(admin)).send({ name: 'مورد الحقول', ...extra });
      expect([Object.keys(extra)[0], r.status]).toEqual([Object.keys(extra)[0], 400]);
    }
    const u = await newUser(t, admin, 'owasp_viewer', 'viewer');
    // تغيير الدور من حساب المستخدم نفسه ممنوع
    expect((await t.http().patch(`/api/users/${u.id}`).set(bearer(u.token)).send({ role: 'admin' })).status).toBe(403);
    expect((await t.http().get('/api/me').set(bearer(u.token))).body.role).toBe('viewer');
  });

  it('A07 token tampering: alg none, a wrong signature, and an edited role are all 401', async () => {
    const [h, p, s] = admin.split('.');
    const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
    const payload = JSON.parse(Buffer.from(p, 'base64url').toString());
    const u = await newUser(t, admin, 'owasp_tamper', 'viewer');
    const up = JSON.parse(Buffer.from(u.token.split('.')[1], 'base64url').toString());
    const forged = [
      `${b64({ alg: 'none', typ: 'JWT' })}.${p}.`,
      `${h}.${p}.${s.slice(0, -4)}AAAA`,
      `${h}.${b64({ ...up, role: 'admin', sub: payload.sub })}.${u.token.split('.')[2]}`,
      `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ ...payload, exp: Math.floor(Date.now() / 1000) + 3600 })}.${b64('x')}`,
      'Bearer', '',
    ];
    for (const tok of forged) expect([tok.slice(0, 20), (await t.http().get('/api/v1/suppliers').set('authorization', `Bearer ${tok}`)).status]).toEqual([tok.slice(0, 20), 401]);
  });

  it('A05 errors never reveal internals (bad JSON, bad ids, unknown routes, huge input)', async () => {
    const rs = [
      await t.http().post('/api/v1/suppliers').set(bearer(admin)).set('content-type', 'application/json').send('{"name": "x",'),
      await t.http().get('/api/v1/approvals/requests/not-a-uuid').set(bearer(admin)),
      await t.http().get('/api/v1/no-such-route').set(bearer(admin)),
      await t.http().post('/api/v1/suppliers').set(bearer(admin)).send({ name: 'x'.repeat(5000) }),
      await t.http().get(`/api/v1/suppliers?q=${'%'.repeat(3)}`).set(bearer(admin)),
    ];
    for (const r of rs) {
      expect(r.status).toBeLessThan(500);
      expect(leak(r.body)).toBe(false);
      expect(r.headers['x-powered-by']).toBeUndefined();
    }
  });

  it('A01 path traversal: file and history routes never read outside their store', async () => {
    for (const p of ['/api/attachments/..%2F..%2F..%2Fetc%2Fpasswd/content', '/api/v1/history/..%2F..%2Fusers/x', '/api/v1/reference/..%2F..%2Fetc%2Fpasswd', '/app/..%2F..%2F..%2Fetc%2Fpasswd', '/api/attachments/%2e%2e%2f%2e%2e%2fpackage.json/content']) {
      const r = await t.http().get(p).set(bearer(admin));
      expect([p, r.status < 500, /root:|"dependencies"/.test(r.text ?? '')]).toEqual([p, true, false]);
    }
  });
});
