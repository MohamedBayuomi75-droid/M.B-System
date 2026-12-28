// اختبار ذاتي لتنظيم الـ CI: التقسيم، والمسار السريع، والحكم النهائي. من غير قاعدة ولا متصفح.
// التشغيل: node --test tools/ci/selftest.js
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const lib = require('./lib');

const server = lib.serverFiles(), browser = lib.browserItems();
const flat = (shards) => shards.flat().sort();
const results = (kind, shards, files = (s) => s.map((id) => ({ id, ok: true, tests: 2, passed: 2, failed: 0, skipped: 0, seconds: 1 }))) =>
  shards.map((s, i) => ({ kind, shard: String(i + 1), files: files(s) }));
const full = () => ({
  fast: false, needs: { plan: 'success', build: 'success', static: 'success', server: 'success', browser: 'success' },
  reports: [...results('server', lib.partition(server, lib.SERVER_SHARDS)), ...results('browser', lib.partition(browser, lib.BROWSER_SHARDS))],
});

test('كل ملف اختبار داخل في جزء واحد بس', () => {
  assert.deepEqual(flat(lib.partition(server, lib.SERVER_SHARDS)), [...server].sort());
  assert.deepEqual(flat(lib.partition(browser, lib.BROWSER_SHARDS)), [...browser].sort());
  const onDisk = fs.readdirSync(path.join(lib.ROOT, 'tests-web')).filter((f) => /-e2e\.js$/.test(f)).map((f) => `tests-web/${f}`);
  assert.deepEqual(onDisk.filter((f) => !browser.includes(f)), []);
  for (const x of ['tools/ui/role-guides.js', 'tools/security/xss-probe.js', lib.VISUAL]) assert.ok(browser.includes(x), x);
});

test('التقسيم ثابت، والملف الجديد اللي مالوش وقت بيدخل برضه', () => {
  assert.deepEqual(lib.partition(browser, 4), lib.partition([...browser].reverse(), 4));
  assert.ok(lib.partition([...browser, 'tests-web/brand-new-e2e.js'], 4).flat().includes('tests-web/brand-new-e2e.js'));
  assert.ok(lib.partition(browser, 4).every((s) => s.length));
});

test('المسار السريع للتوثيق والبصمات بس', () => {
  assert.equal(lib.docsOnly(['docs/HANDOFF.md', 'CLAUDE.md', 'docs/discovery/app-baseline-ci/app/home.png', 'docs/discovery/app-baseline-ci/REQUEST']).ok, true);
  for (const f of ['server/src/main.ts', 'frontend/src/styles.scss', 'tests-web/app-e2e.js', 'tests-web/README.md', '.github/workflows/ci.yml', 'tools/ci/lib.js', 'docker/x.yml', 'package.json',
    'docs/api/openapi.json', 'docs/web/collections-map.json', 'docs/modules/KPI_CATALOG.md', 'docs/modules/KPI_PERMISSIONS_MATRIX.md', 'docs/training/admin.md', 'docs/ops/run.sh'])
    assert.equal(lib.docsOnly(['docs/HANDOFF.md', f]).ok, false, f);
  assert.equal(lib.docsOnly([]).ok, false);
});

test('المسار السريع محتاج أب واحد أخضر بالكامل', () => {
  const ok = { event: 'push', parents: ['p'], files: ['docs/HANDOFF.md'], runs: [{ run_number: 5, event: 'push', status: 'completed', conclusion: 'success' }] };
  assert.equal(lib.decide(ok).fast, true);
  const run = (o) => ({ ...ok, runs: [{ ...ok.runs[0], ...o }] });
  for (const [name, x] of Object.entries({
    'أب فشل': run({ conclusion: 'failure' }), 'أب اتلغى': run({ conclusion: 'cancelled' }), 'أب لسه شغّال': run({ status: 'in_progress', conclusion: null }),
    'أب من غير تشغيلة': { ...ok, runs: [] }, 'الـ API ماردش': { ...ok, runs: null }, 'دمج': { ...ok, parents: ['p', 'q'] }, 'أول commit': { ...ok, parents: [] },
    'PR': { ...ok, event: 'pull_request' }, 'تشغيل يدوي': { ...ok, event: 'workflow_dispatch' }, 'تشغيلة PR للأب': run({ event: 'pull_request' }), 'كود': { ...ok, files: ['server/src/main.ts'] },
    'آخر تشغيلة للأب فشلت': { ...ok, runs: [ok.runs[0], { ...ok.runs[0], run_number: 6, conclusion: 'failure' }] },
  })) assert.equal(lib.decide(x).fast, false, name);
});

test('الحكم النهائي: التشغيلة الكاملة', () => {
  assert.deepEqual(lib.verify(full()).errors, []);
  assert.equal(lib.verify(full()).totals.server.files, server.length);
  const bad = (name, change) => { const x = full(); change(x); assert.ok(lib.verify(x).errors.length, name); };
  for (const j of ['plan', 'build', 'static', 'server', 'browser']) for (const r of ['failure', 'cancelled', 'skipped']) bad(`${j} ${r}`, (x) => { x.needs[j] = r; });
  bad('ملف ما اتشغّلش', (x) => { x.reports[0].files.pop(); });
  bad('جزء كامل ناقص', (x) => { x.reports.pop(); });
  bad('ملف اتشغّل مرتين', (x) => { x.reports[1].files.push(x.reports[0].files[0]); });
  bad('ملف فشل', (x) => { x.reports[0].files[0].ok = false; });
  bad('ملف من غير ولا اختبار', (x) => { x.reports[0].files[0].tests = 0; });
});

test('الحكم النهائي: المسار السريع', () => {
  const fast = () => ({ fast: true, needs: { plan: 'success', build: 'success', static: 'success', server: 'skipped', browser: 'success' }, reports: results('browser', [[lib.VISUAL]]) });
  assert.deepEqual(lib.verify(fast()).errors, []);
  const x = fast(); x.reports = []; assert.ok(lib.verify(x).errors.length, 'المقارنة بالصور لازم تشتغل');
  const y = fast(); y.needs.browser = 'failure'; assert.ok(lib.verify(y).errors.length);
  const z = fast(); z.needs.server = 'failure'; assert.ok(lib.verify(z).errors.length);
});

test('تجميع الصور مايكتبش ملف فوق ملف', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ci-merge-'));
  const put = (s, f, text) => { const p = path.join(dir, s, 'visual', f); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); };
  put('result-browser-1', 'app/a.png', 'A'); put('result-browser-2', 'app/b.png', 'B'); fs.mkdirSync(path.join(dir, 'result-server-1'));
  const out = path.join(dir, 'merged');
  assert.deepEqual(lib.mergeVisual(dir, out), { files: 2, clashes: [] });
  assert.equal(fs.readFileSync(path.join(out, 'app/a.png'), 'utf8'), 'A');
  put('result-browser-3', 'app/a.png', 'C');
  assert.deepEqual(lib.mergeVisual(dir, path.join(dir, 'merged2')).clashes, ['app/a.png']);
  assert.equal(fs.readFileSync(path.join(dir, 'merged2/app/a.png'), 'utf8'), 'A');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('تقرير الأعداد بيتقسم من غير ما حاجة تضيع', () => {
  const all = [...server, ...browser].map((id) => [id, [12, 123.4]]), parts = lib.chunk(all);
  assert.ok(parts.length > 1 && parts.length <= 6 && parts.every((x) => x.length < 4096));
  assert.deepEqual(Object.assign({}, ...parts.map((x) => JSON.parse(x))), Object.fromEntries(all));
});
