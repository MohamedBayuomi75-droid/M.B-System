#!/usr/bin/env node
// 12.8 (د-6) — المطابقة النهائية: أداة واحدة بتجمّع المطابقات الموجودة في تقرير واحد، **أعداد ومجاميع بس، برّه المستودع**،
// بتتشغّل على **نسخة البروفة**، وفي الآخر خانة توقيع للمستخدم. **قراية بس**: القاعدة باتصال READ ONLY، والـ API طلبات GET بس.
//   1) القاعدة (server/dist/cli/final-reconcile.js): مطابقة النقل لكل موديول (عدد وبصمة كل مجموعة)، وعدد كل مجموعة بالشكل القديم،
//      والتحقق من المرفقات. ومع --expect: مقارنة بتقرير قديم (مثلًا قبل النقل على نفس البروفة).
//   2) المؤشرات (tools/ops/kpi-rehearsal-report.js): كل مؤشر في اللوحة مقابل التقرير اللي تحته.
//   3) المحاسبة (tools/ops/gl-rehearsal-report.js): بوابة التفعيل، والميزان، والقوائم، والمطابقة.
// التشغيل (على البروفة، مش الإنتاج):
//   DATABASE_URL=postgres://...  MB_URL=https://127.0.0.1:8443 MB_USER=<المدير> MB_PASS=<...> \
//     node tools/ops/final-reconcile.js <مجلد فاضي برّه المستودع> [--expect <db.json قديم>] [--deep] [--dir <مجلد المرفقات القديم>] [--from=YYYY-MM-DD] [--to=YYYY-MM-DD] [--as-of=YYYY-MM-DD] [--skip-api]
//   (أو DB_HOST/DB_PORT/DB_USER/DB_PASSWORD/DB_NAME، وMB_TOKEN بدل اليوزر والباسورد، وNODE_EXTRA_CA_CERTS للشهادة الداخلية)
// كود الخروج: 0 = كل الأجزاء متطابقة، 1 = فيه فرق أو جزء فشل (التقرير بيتكتب في الحالتين)، 2 = خطأ في التشغيل.
'use strict';
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const REPO = path.resolve(__dirname, '../..');
const args = process.argv.slice(2);
const flag = (n) => args.includes(`--${n}`);
const val = (n) => { const i = args.indexOf(`--${n}`); if (i >= 0) return args[i + 1]; const e = args.find((a) => a.startsWith(`--${n}=`)); return e ? e.slice(n.length + 3) : undefined; };
const VALUED = new Set(['--expect', '--dir']);
const outDir = args.find((a, i) => !a.startsWith('--') && !VALUED.has(args[i - 1]));
const die = (m) => { console.error(`✗ ${m}`); process.exit(2); };

function insideRepo(p) {
  const real = (x) => { try { return fs.realpathSync(x); } catch { return path.resolve(x); } };
  const rel = path.relative(real(REPO), path.join(real(path.dirname(path.resolve(p))), path.basename(p)));
  return !rel.startsWith('..') && !path.isAbsolute(rel);
}

function run(label, cmd, argv, env = process.env) {
  const t0 = Date.now();
  const r = spawnSync(cmd, argv, { encoding: 'utf8', env, cwd: REPO });
  const tail = `${r.stdout || ''}${r.stderr || ''}`.trim().split('\n').slice(-3).join(' · ');
  return { label, code: r.status, seconds: Math.round((Date.now() - t0) / 100) / 10, tail };
}

function main() {
  if (!outDir) die('اكتب مسار مجلد فاضي برّه المستودع للتقرير، مثال: node tools/ops/final-reconcile.js D:\\rehearsal\\final');
  if (insideRepo(outDir)) die('التقرير من بيانات حقيقية — ممنوع يتكتب جوه المستودع. اختار مسار برّه المستودع.');
  if (fs.existsSync(outDir) && fs.readdirSync(outDir).length) die(`المجلد مش فاضي: ${outDir}`);
  if (fs.existsSync('/etc/unified-erp/production') || process.env.ERP_PRODUCTION === '1') die('الجهاز ده متعلّم إنتاج — المطابقة النهائية بتتعمل على نسخة البروفة.');
  const cli = path.join(REPO, 'server/dist/cli/final-reconcile.js');
  if (!fs.existsSync(cli)) die('السيرفر مش متبني: npm --prefix server run build');
  fs.mkdirSync(outDir, { recursive: true });
  const P = (f) => path.join(outDir, f);
  const parts = [];

  const dbArgs = [cli, '--out', P('db.json')];
  if (val('expect')) dbArgs.push('--expect', path.resolve(val('expect')));
  if (flag('deep')) dbArgs.push('--deep');
  if (val('dir')) dbArgs.push('--dir', path.resolve(val('dir')));
  console.log('[1/3] القاعدة …');
  parts.push({ key: 'db', ...run('القاعدة: النقل، والشكل القديم، والمرفقات', process.execPath, dbArgs) });
  const db = fs.existsSync(P('db.json')) ? JSON.parse(fs.readFileSync(P('db.json'), 'utf8')) : null;

  const range = ['from', 'to'].filter((n) => val(n)).map((n) => `--${n}=${val(n)}`);
  if (!flag('skip-api')) {
    console.log('[2/3] المؤشرات …');
    parts.push({ key: 'kpi', file: 'kpi.md', ...run('المؤشرات: اللوحة مقابل التقارير', process.execPath, [path.join(__dirname, 'kpi-rehearsal-report.js'), P('kpi.md'), ...range]) });
    console.log('[3/3] المحاسبة …');
    const glArgs = [path.join(__dirname, 'gl-rehearsal-report.js'), P('gl.md'), ...(val('as-of') ? [`--as-of=${val('as-of')}`] : []), ...(val('from') ? [`--from=${val('from')}`] : [])];
    parts.push({ key: 'gl', file: 'gl.md', ...run('المحاسبة (وضع الظل): البوابة، والميزان، والقوائم، والمطابقة', process.execPath, glArgs) });
  }

  // نتيجة المحاسبة: الميزان والقوائم لازم ✅ — بوابة التفعيل ممكن يكون فيها ❌ طبيعي (المحاسبة لسه ظل)، فبتتعرض للمراجعة بس
  const gl = parts.find((p) => p.key === 'gl');
  if (gl && gl.code === 0 && fs.existsSync(P('gl.md'))) {
    const t = fs.readFileSync(P('gl.md'), 'utf8');
    const balanced = /✅ متوازن/.test(t);
    gl.code = balanced ? 0 : 1;
    gl.tail = `${balanced ? 'الميزان متوازن' : 'الميزان مش متوازن'} · ${(t.match(/✅/g) || []).length} ✅ / ${(t.match(/❌/g) || []).length} ❌ (راجع gl.md)`;
  }
  const ok = parts.every((p) => p.code === 0);
  const mark = (p) => (p.code === 0 ? '✅' : p.code === null ? '⛔' : '❌');
  const L = [];
  L.push('# المطابقة النهائية (12.8، د-6)', '');
  L.push(`> **الوقت:** ${new Date().toISOString()} · **السيرفر:** ${(process.env.MB_URL || '—').replace(/\/\/[^@/]*@/, '//')} · **النتيجة:** ${ok ? '✅ كل الأجزاء متطابقة' : '❌ فيه فرق أو جزء فشل'}`);
  L.push('> أعداد ومجاميع وبصمات بس. **التقرير ده برّه المستودع، وماينفعش يتحط فيه.**', '');
  L.push('## 1. الأجزاء', '', '| | الجزء | المدة (ث) | الملخص | الملف |', '|---|---|---|---|---|');
  for (const p of parts) L.push(`| ${mark(p)} | ${p.label} | ${p.seconds} | ${String(p.tail || '').replace(/\|/g, '/')} | ${p.key === 'db' ? 'db.json' : p.file} |`);
  if (db) {
    L.push('', '## 2. النقل لكل موديول', '', '| الموديول | المجموعة | المصدر | العدد | البصمة |', '|---|---|---|---|---|');
    for (const m of db.modules) for (const c of m.collections) L.push(`| ${m.module} | ${c.collection} | ${c.source === 'table' ? 'الجدول (اتنقل)' : 'records'} | ${c.count} | \`${String(c.content).slice(0, 12)}\` |`);
    L.push('', `**باقي المجموعات:** ${db.others.collections} مجموعة، ${db.others.count} سجل، البصمة \`${String(db.others.content).slice(0, 12)}\`.`);
    L.push(`**الشكل القديم كله:** ${db.legacy.collections} مجموعة، ${db.legacy.count} سجل.`);
    L.push('', '## 3. المرفقات', '', `${db.attachments.ok ? '✅ سليمة' : '❌ فيها مشكلة'} · ${Object.entries(db.attachments.totals).map(([k, v]) => `${k}=${v}`).join('، ')}`);
    const bad = Object.entries(db.attachments.problems).filter(([, v]) => v);
    if (bad.length) L.push('', `المشاكل: ${bad.map(([k, v]) => `${k}=${v}`).join('، ')} (المعرّفات: \`npm --prefix server run verify-attachments -- --out <ملف>\`)`);
    if (db.compare) {
      L.push('', '## 4. المقارنة بالتقرير القديم', '', `مقابل تقرير ${db.compare.against}: **${db.compare.matched} متطابق، ${db.compare.mismatches.length} فرق.**`);
      if (db.compare.mismatches.length) { L.push('', '| البند | المتوقع | الفعلي |', '|---|---|---|'); for (const m of db.compare.mismatches) L.push(`| ${m.what} | ${m.expected} | ${m.actual} |`); }
    }
  }
  L.push('', '## التوقيع', '', 'أنا راجعت التقرير ده والملفات اللي معاه (`db.json`، و`kpi.md`، و`gl.md`)، والفروق اللي فيه (لو فيه) متفسّرة ومقبولة:', '',
    '| الاسم | الدور | القرار (موافق / مرفوض) | التاريخ | التوقيع |', '|---|---|---|---|---|', '| | | | | |');
  fs.writeFileSync(P('FINAL_RECONCILIATION.md'), L.join('\n') + '\n', 'utf8');
  console.log(`${ok ? '✓' : '✗'} التقرير: ${path.resolve(P('FINAL_RECONCILIATION.md'))}`);
  process.exit(ok ? 0 : 1);
}
main();
