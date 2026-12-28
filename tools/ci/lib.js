// تنظيم الـ CI: مين بيشتغل فين، وإمتى المسار السريع، والحكم النهائي. منطق بس (الاختبار: selftest.js).
// ملفات الاختبار بتتقرا من القرص، فأي ملف جديد بيدخل لوحده من غير ما حد يكتبه في ci.yml.
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '../..');
const SERVER_SHARDS = 3;
const BROWSER_SHARDS = 4;
const VISUAL = 'visual';
const BASELINE = 'docs/discovery/app-baseline-ci/';
const TOOLS = ['tools/ui/role-guides.js', 'tools/security/xss-probe.js', VISUAL];
const walk = (dir) => fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap((d) =>
  (d.name === 'node_modules' || d.name === 'dist' ? [] : d.isDirectory() ? walk(`${dir}/${d.name}`) : [`${dir}/${d.name}`]));

const serverFiles = () => walk('server/test').filter((f) => f.endsWith('.e2e-spec.ts')).sort();
const browserItems = () => [...walk('tests-web').filter((f) => f.endsWith('-e2e.js')).sort(), ...TOOLS];
const itemsOf = (kind) => (kind === 'server' ? serverFiles() : browserItems());

/** تقسيم متوازن بالوقت: الأطول الأول، وكل ملف يروح لأخف جزء. نفس النتيجة على كل جهاز. الملف اللي مالوش وقت بياخد المتوسط */
function partition(items, n) {
  const times = JSON.parse(fs.readFileSync(path.join(__dirname, 'timings.json'), 'utf8'));
  const known = items.map((i) => times[i]).filter((t) => t > 0);
  const avg = known.length ? known.reduce((a, b) => a + b, 0) / known.length : 1;
  const cost = (i) => times[i] || avg;
  const shards = Array.from({ length: n }, () => ({ load: 0, items: [] }));
  for (const i of [...items].sort((a, b) => cost(b) - cost(a) || (a < b ? -1 : 1))) {
    const s = shards.reduce((m, x) => (x.load < m.load ? x : m)); s.items.push(i); s.load += cost(i);
  }
  return shards.map((s) => s.items);
}

/** مستندات بيقراها كود أو اختبار (زي openapi.json وكتالوج المؤشرات): تعديلها بيشغّل كل الاختبارات */
function docsUsedByCode() {
  const src = ['server/src', 'server/test', 'tests-web', 'tools'].flatMap(walk).filter((f) => /\.(ts|js|json|sh)$/.test(f) && !f.startsWith('tools/ci/'));
  return [...new Set(src.flatMap((f) => fs.readFileSync(path.join(ROOT, f), 'utf8').match(/docs\/[A-Za-z0-9_./-]+/g) || []).map((r) => r.replace(/[./]+$/, '')))];
}
function docsOnly(files) {
  const used = docsUsedByCode();
  const bad = files.filter((f) => !f.startsWith(BASELINE) && (!(/^docs\/.*\.md$/.test(f) || /^[^/]+\.md$/.test(f)) || used.some((u) => f === u || f.startsWith(`${u}/`))));
  return { ok: files.length > 0 && !bad.length, bad };
}

/** المسار السريع: push، وأب مباشر واحد آخر تشغيلة CI ليه خضرا بالكامل، والتغيير توثيق/بصمات بس. أي شك = تشغيل كامل */
function decide({ event, parents, files, runs }) {
  const no = (reason) => ({ fast: false, reason });
  if (event !== 'push') return no(`الحدث ${event}`);
  if (parents.length !== 1) return no('مش commit بأب واحد');
  const d = docsOnly(files); if (!d.ok) return no(`تغيير برّه التوثيق والبصمات: ${d.bad.slice(0, 3).join(', ') || 'مفيش ملفات'}`);
  if (!runs) return no('حالة الأب مش معروفة');
  const last = runs.filter((r) => r.event === 'push' || r.event === 'workflow_dispatch').sort((a, b) => b.run_number - a.run_number)[0];
  if (!last || last.status !== 'completed' || last.conclusion !== 'success') return no(`الأب المباشر مش أخضر (${last ? last.conclusion || last.status : 'مالوش تشغيلة'})`);
  return { fast: true, reason: 'توثيق/بصمات بس، والأب المباشر أخضر بالكامل' };
}

/** الحكم النهائي: كل job نجح، وكل ملف اتشغّل مرة واحدة ونجح، وفيه اختبارات فعلاً */
function verify({ fast, needs, reports }) {
  const errors = [], totals = {};
  for (const [job, r] of Object.entries(needs)) if (r !== 'success' && !(fast && job === 'server' && r === 'skipped')) errors.push(`${job}: ${r}`);
  for (const kind of ['server', 'browser']) {
    const want = fast ? (kind === 'server' ? [] : [VISUAL]) : itemsOf(kind);
    const got = reports.filter((r) => r.kind === kind).flatMap((r) => r.files), ids = got.map((f) => f.id);
    for (const w of want) { const c = ids.filter((i) => i === w).length; if (c !== 1) errors.push(`${w}: اتشغّل ${c} مرة`); }
    for (const i of new Set(ids)) if (!want.includes(i)) errors.push(`${i}: مش متوقع`);
    for (const f of got) { if (!f.ok) errors.push(`${f.id}: فشل`); else if (!f.tests) errors.push(`${f.id}: من غير ولا اختبار`); }
    const sum = (k) => got.reduce((a, f) => a + (f[k] || 0), 0);
    totals[kind] = { files: got.length, tests: sum('tests'), passed: sum('passed'), failed: sum('failed'), skipped: sum('skipped') };
  }
  return { errors, totals };
}

/** لقطات الأجزاء في مجلد واحد. ملف بنفس الاسم من جزئين = تعارض، والأول مابيتكتبش فوقه */
function mergeVisual(resultsDir, outDir) {
  const clashes = []; let files = 0;
  const copy = (from, rel) => { for (const d of fs.readdirSync(path.join(from, rel), { withFileTypes: true })) {
    const r = rel ? `${rel}/${d.name}` : d.name;
    if (d.isDirectory()) { copy(from, r); continue; }
    const to = path.join(outDir, r); if (fs.existsSync(to)) { clashes.push(r); continue; }
    fs.mkdirSync(path.dirname(to), { recursive: true }); fs.copyFileSync(path.join(from, r), to); files += 1;
  } };
  for (const d of fs.readdirSync(resultsDir).sort()) { const v = path.join(resultsDir, d, 'visual'); if (d.startsWith('result-') && fs.existsSync(v)) copy(v, ''); }
  return { files, clashes };
}

/** GitHub بيقصّ الملاحظة عند 4096 حرف: التقرير الطويل بيتقسم، وكل قطعة JSON كاملة لوحدها */
function chunk(entries, max = 3500) {
  const out = [[]]; let size = 0;
  for (const e of entries) { const n = JSON.stringify(e).length + 1; if (size + n > max) { out.push([]); size = 0; } out.at(-1).push(e); size += n; }
  return out.map((x) => JSON.stringify(Object.fromEntries(x)));
}

module.exports = { chunk, ROOT, SERVER_SHARDS, BROWSER_SHARDS, VISUAL, BASELINE, serverFiles, browserItems, itemsOf, partition, docsUsedByCode, docsOnly, decide, verify, mergeVisual };
