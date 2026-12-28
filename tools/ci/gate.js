// آخر job («CI gate»): بيشتغل دايمًا، وده الاسم الوحيد اللي يتحط في قواعد حماية الفرع (بينجح في المسار السريع كمان).
// التشغيل: FAST=.. NEEDS='{"job":{"result":".."}}' node tools/ci/gate.js <مجلد النتايج> <مجلد الصور المجمّع>
const fs = require('fs');
const path = require('path');
const lib = require('./lib');

const [dir, merged] = process.argv.slice(2);
const needs = Object.fromEntries(Object.entries(JSON.parse(process.env.NEEDS)).map(([k, v]) => [k, v.result]));
fs.mkdirSync(dir, { recursive: true });
const reports = fs.readdirSync(dir).map((d) => path.join(dir, d, 'report.json')).filter((f) => fs.existsSync(f)).map((f) => JSON.parse(fs.readFileSync(f, 'utf8')));
const fast = process.env.FAST === 'true';
const { errors, totals } = lib.verify({ fast, needs, reports });
const v = lib.mergeVisual(dir, merged);
if (v.clashes.length) errors.push(`صور بنفس الاسم من جزئين: ${v.clashes.join(', ')}`);

const line = (k) => `${k}: ${totals[k].files} files, ${totals[k].tests} tests, ${totals[k].passed} passed, ${totals[k].failed} failed, ${totals[k].skipped} skipped`;
const shards = reports.map((r) => `${r.kind} ${r.shard}: ${r.files.length} files, ${Math.round(r.files.reduce((a, f) => a + f.seconds, 0))}s`).sort();
console.log(`::notice title=CI totals::${fast ? 'fast' : 'full'} | ${line('server')} | ${line('browser')} | images ${v.files}`);
console.log(`::notice title=CI shards::${shards.join(' | ')}`);
// الأوقات الفعلية: انسخها في tools/ci/timings.json لو الأجزاء بقت مش متوازنة
console.log(`::notice title=CI timings::${JSON.stringify(Object.fromEntries(reports.flatMap((r) => r.files).map((f) => [f.id, Math.round(f.seconds * 10) / 10])))}`);
console.log(`::notice title=CI tests per file::${JSON.stringify(Object.fromEntries(reports.flatMap((r) => r.files).map((f) => [f.id, f.tests])))}`);
for (const e of errors) console.log(`::error title=CI gate::${e}`);
if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY,
  [`## ${errors.length ? '❌' : '✅'} ${fast ? 'مسار سريع' : 'تشغيل كامل'}`, '', `- ${line('server')}`, `- ${line('browser')}`, ...shards.map((s) => `- ${s}`), ...errors.map((e) => `- ❌ ${e}`), ''].join('\n'));
process.exit(errors.length ? 1 : 0);
