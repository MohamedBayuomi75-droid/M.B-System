// Playwright harness للاختبارات على الويب: سيرفر NestJS حقيقي + PostgreSQL جديد لكل اختبار، ودخول admin، وزرع بيانات الاختبار عبر /api/sync.
// المتطلبات: npm --prefix server run build + PostgreSQL (WEB_TEST_DATABASE_URL، الافتراضي حاوية التطوير على 55432). بيانات اختبار بس.
const path = require('path');
const fs = require('fs');
const { chromium } = require(process.env.PLAYWRIGHT_PATH || 'playwright');
const ROOT = process.env.APP_ROOT || path.resolve(__dirname, '../..');
const CHROME_PATH = process.env.CHROME_PATH || '';
const ADMIN_PW = 'Harness#Admin#2026';
const ADMIN_INIT = 'Harness#Init#2026';

async function freePort() {
  const net = require('net');
  return new Promise((resolve) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); }); });
}

async function startWebServer() {
  const { Client } = require(path.join(ROOT, 'server/node_modules/pg'));
  const adminUrl = process.env.WEB_TEST_DATABASE_URL || 'postgres://unified:devpass@localhost:55432/postgres';
  const db = 'unified_ui_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const c = new Client({ connectionString: adminUrl }); await c.connect(); await c.query(`CREATE DATABASE "${db}"`); await c.end();
  const u = new URL(adminUrl); u.pathname = '/' + db;
  const port = await freePort();
  const { spawn } = require('child_process');
  const proc = spawn(process.execPath, [path.join(ROOT, 'server/dist/main.js')], {
    env: { ...process.env, DATABASE_URL: u.toString(), PORT: String(port), NODE_ENV: 'test', LOG_LEVEL: 'warn', DB_MIGRATIONS_RUN: 'true',
      COOKIE_SECURE: 'false', LOGIN_RATE_LIMIT_PER_MIN: '1000', ADMIN_INITIAL_PASSWORD: ADMIN_INIT, JWT_SECRET: 'harness-secret-'.padEnd(48, 'x'), SWAGGER_ENABLED: 'false' },
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  let stderr = '';
  proc.stderr.on('data', (d) => { stderr += d; });
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 600; i++) { // لحد دقيقة: الجهاز البطيء بيتأخر في تشغيل السيرفر
    try { const r = await fetch(base + '/api/health'); if (r.ok) break; } catch (e) { /* لسه */ }
    if (proc.exitCode !== null) throw new Error('server exited: ' + stderr.slice(-500));
    await new Promise((r) => setTimeout(r, 100));
  }
  const stop = async () => {
    proc.kill('SIGTERM');
    await new Promise((r) => (proc.exitCode !== null ? r() : proc.once('exit', r)));
    const c2 = new Client({ connectionString: adminUrl }); await c2.connect(); await c2.query(`DROP DATABASE IF EXISTS "${db}" WITH (FORCE)`); await c2.end();
  };
  return { base, stop };
}

/**
 * زرع بيانات الاختبار: seed بشكل {collection: [records]} أو {parent: {child: [records]}} (زي مفاتيح الكتالوج، مثلًا 'ledger.suppliers')،
 * والمفاتيح الغير مجموعات (إعدادات/قوائم مرجعية) بتتكتب كمستندات. السجلات لازم يبقى ليها id.
 */
const CORE_DEPTS = {
  employees: [{ id: '__core_employees__', name: 'الموظفين' }],
  workers: [{ id: '__core_workers_perm__', name: 'عمال الشركة', dailiesName: 'يوميات عمالة الشركة' }, { id: '__core_workers_temp__', name: 'عمالة مؤقتة', dailiesName: 'يوميات عمالة مؤقتة' }],
  supervisors: [{ id: '__core_supervisors__', name: 'المشرفين' }],
  drivers: [{ id: '__core_drivers__', name: 'سائقين الشركة' }, { id: '__core_drivers_ext__', name: 'سائقون من خارج الشركة' }],
  equipment: [{ id: '__core_eq_machinery__', name: 'المعدات' }, { id: '__core_eq_private__', name: 'السيارات الملاكى' }, { id: '__core_eq_trucks__', name: 'سيارات النقل' }, { id: '__core_eq_external__', name: 'سيارات خارجية' }],
};
/** الأقسام الأساسية الثابتة (كانت الواجهة القديمة بتزرعها عند أول تحميل) */
function withCoreDepartments(seed) {
  const deps = Array.isArray(seed.departments) ? seed.departments.slice() : [];
  for (const [kind, list] of Object.entries(CORE_DEPTS)) for (const c of list) {
    if (!deps.some((d) => d && d.id === c.id)) deps.push({ ...c, kind, system: true, locked: true, core: true });
  }
  return { ...seed, departments: deps };
}

async function seedData(base, token, seed) {
  if (!seed) return;
  seed = withCoreDepartments(seed);
  const H = { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token };
  const meta = (await (await fetch(base + '/api/bootstrap', { headers: H })).json()).meta;
  const flat = {};
  for (const [k, v] of Object.entries(seed)) {
    if (k === 'users' || k === 'schemaVersion') continue;
    if (meta.catalog[k] !== undefined) flat[k] = v;
    else if (v && typeof v === 'object' && !Array.isArray(v)) for (const [k2, v2] of Object.entries(v)) flat[k + '.' + k2] = v2;
  }
  const changes = [], docs = [];
  for (const [path, v] of Object.entries(flat)) {
    const kind = meta.catalog[path];
    if (kind === 'collection' && Array.isArray(v)) {
      for (const rec of v) { if (rec && rec.id != null && rec.id !== '') changes.push({ collection: path, id: String(rec.id), op: 'upsert', baseRev: 0, set: rec }); }
    } else if (kind === 'doc' || kind === 'lookup' || kind === 'meta-flag') docs.push({ key: path, baseRev: (meta.docRevs && meta.docRevs[path]) || 0, op: 'set', value: v });
  }
  for (let i = 0; i < changes.length; i += 200) {
    const r = await fetch(base + '/api/sync', { method: 'POST', headers: H, body: JSON.stringify({ changes: changes.slice(i, i + 200) }) });
    if (!r.ok) throw new Error('seed sync failed ' + r.status + ' ' + (await r.text()).slice(0, 300));
    const j = await r.json();
    if (j.conflicts && j.conflicts.length) throw new Error('seed conflicts: ' + JSON.stringify(j.conflicts.slice(0, 3)));
  }
  if (docs.length) {
    const r = await fetch(base + '/api/sync', { method: 'POST', headers: H, body: JSON.stringify({ changes: [], docs }) });
    if (!r.ok) throw new Error('seed docs failed ' + r.status + ' ' + (await r.text()).slice(0, 300));
    const j = await r.json();
    if (j.docConflicts && j.docConflicts.length) throw new Error('seed doc conflicts: ' + JSON.stringify(j.docConflicts.slice(0, 3)));
  }
}

async function openWebApp(seed) {
  const srv = await startWebServer();
  const browser = await chromium.launch({ ...(CHROME_PATH && fs.existsSync(CHROME_PATH) ? { executablePath: CHROME_PATH } : {}), args: ['--no-sandbox'] });
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 }, locale: 'ar-EG' });
  // دخول admin + تغيير كلمة المرور الإجباري (الكوكي بيتحفظ في الـ context)
  let r = await ctx.request.post(srv.base + '/api/auth/login', { data: { username: 'admin', password: ADMIN_INIT } });
  let tok = (await r.json()).accessToken;
  r = await ctx.request.post(srv.base + '/api/auth/change-password', { data: { newPassword: ADMIN_PW }, headers: { authorization: 'Bearer ' + tok } });
  if (!r.ok()) throw new Error('change-password failed ' + r.status());
  r = await ctx.request.post(srv.base + '/api/auth/login', { data: { username: 'admin', password: ADMIN_PW } });
  tok = (await r.json()).accessToken;
  await seedData(srv.base, tok, seed);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource: the server responded with a status of (401|403|409)/.test(m.text())) errors.push('console: ' + m.text()); });
  // توكن الأدمن للاختبارات اللي بتعمل طلبات API من الصفحة (WebSession.token): آخر توكن الصفحة نفسها بتجدّده
  await page.addInitScript(({ tok0 }) => {
    window.__adminToken = tok0;
    window.WebSession = { token: () => window.__adminToken };
    // بيانات السيرفر بشكل DATA (bootstrap) — للاختبارات اللي بتتأكد إن السجلات وصلت للسيرفر
    window.__loadData = async () => { const r = await fetch('/api/bootstrap', { headers: { authorization: 'Bearer ' + window.__adminToken } }); window.DATA = (await r.json()).data; return true; };
  }, { tok0: tok });
  page.on('request', (rq) => { const h = rq.headers().authorization; if (h && !rq.headers()['x-e2e'] && /\/api\//.test(rq.url()) && h.startsWith('Bearer ')) page.evaluate((t) => { window.__adminToken = t; }, h.slice(7)).catch(() => {}); });
  await page.goto(srv.base + '/app/');
  // الصفحة بتجدّد الجلسة أول ما تفتح والتوكن القديم بيقف: نستنى توكنها الجديد، مش وقت ثابت
  await page.waitForFunction((t) => window.__adminToken !== t, tok, { timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(600);
  const close = browser.close.bind(browser);
  browser.close = async () => { await close(); await srv.stop(); };
  return { browser, page, errors, base: srv.base, ctx };
}

module.exports = { openWebApp, startWebServer, seedData, ROOT, ADMIN_PW, ADMIN_INIT };
