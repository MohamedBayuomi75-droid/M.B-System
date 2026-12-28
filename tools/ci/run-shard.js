// تشغيل جزء واحد: node tools/ci/run-shard.js server|browser <رقم الجزء | visual> <مجلد الناتج>
// ملف فشل مابيوقّفش الباقي، والنتيجة النهائية بتفضل فشل. كل ملف بيكتب عدد اختباراته ووقته في report.json.
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const lib = require('./lib');

const [kind, shard, outArg] = process.argv.slice(2);
const OUT = path.resolve(outArg), LIMIT = 8 * 60_000;
const n = kind === 'server' ? lib.SERVER_SHARDS : lib.BROWSER_SHARDS;
const items = shard === lib.VISUAL ? [lib.VISUAL] : lib.partition(lib.itemsOf(kind), n)[Number(shard) - 1];
if (!['server', 'browser'].includes(kind) || !items) { console.error('usage: run-shard.js server|browser <shard|visual> <out>'); process.exit(2); }
fs.mkdirSync(OUT, { recursive: true });
const error = (title, text) => { if (process.env.GITHUB_ACTIONS) console.log(`::error title=${title}::${text}`); };

/** كل ملف في مجموعة عمليات لوحده: السيرفر المؤقت اللي سابه اختبار واقع بيتقفل معاه، ومايأثرش على اللي بعده */
function run(args, { env, cwd = lib.ROOT, limit, tee } = {}) {
  return new Promise((resolve) => {
    const own = process.platform !== 'win32';
    const p = spawn(process.execPath, args, { cwd, env: { ...process.env, ...env }, detached: own, stdio: ['ignore', tee ? 'pipe' : 'inherit', 'inherit'] });
    let text = '', late = false;
    const kill = () => { try { if (own) process.kill(-p.pid, 'SIGKILL'); else p.kill(); } catch { /* خلصت */ } };
    p.stdout?.on('data', (d) => { text += d; process.stdout.write(d); });
    const t = limit && setTimeout(() => { late = true; kill(); }, limit);
    p.on('exit', (code) => {
      clearTimeout(t); kill();
      const done = () => resolve({ ok: code === 0 && !late, late, text });
      if (!p.stdout) return done();
      p.stdout.once('close', done); setTimeout(done, 3000); // آخر سطور الناتج بتوصل بعد الخروج بلحظة
    });
  });
}

async function browser() {
  const files = [];
  for (const id of items) {
    console.log(`::group::${id}`);
    const t = Date.now();
    const r = id === lib.VISUAL
      ? await run(['tools/discovery/visual-compare.js', '--app', '--baseline', lib.BASELINE, '--out', path.join(OUT, 'visual/app')], { limit: LIMIT, tee: true })
      : await run([id], { limit: LIMIT, tee: true, env: id.endsWith('role-guides.js') ? { GUIDES_OUT: fs.mkdtempSync(path.join(os.tmpdir(), 'role-guides-')) } : {} });
    console.log('::endgroup::');
    // الأدوات (الأدلة وفحص XSS والصور) مالهاش عدّاد: كل واحدة فحص واحد
    const m = [...r.text.matchAll(/(\d+) passed, (\d+) failed/g)].pop();
    const passed = m ? Number(m[1]) : id.endsWith('-e2e.js') ? 0 : Number(r.ok), failed = m ? Number(m[2]) : Number(!r.ok);
    files.push({ id, ok: r.ok, tests: passed + failed, passed, failed, skipped: 0, seconds: (Date.now() - t) / 1000 });
    console.log(`${r.ok ? '✓' : '✗'} ${id} — ${passed} ناجح، ${failed} فاشل، ${Math.round((Date.now() - t) / 1000)} ث`);
    if (!r.ok) error('اختبار متصفح فشل', id + (r.late ? ' (عدّى 8 دقايق)' : ''));
  }
  return { files, ok: files.every((f) => f.ok) };
}

async function server() {
  const json = path.join(OUT, 'jest.json'), dir = path.join(lib.ROOT, 'server');
  const r = await run(['node_modules/jest/bin/jest.js', '--config', 'jest.config.js', '--runInBand', '--selectProjects', 'e2e', '--json', '--outputFile', json,
    '--runTestsByPath', ...items.map((f) => path.join(lib.ROOT, f))], { cwd: dir });
  if (!fs.existsSync(json)) return { files: [], ok: false };
  const j = JSON.parse(fs.readFileSync(json, 'utf8')); fs.rmSync(json);
  const files = j.testResults.map((t) => {
    const a = t.assertionResults, c = (s) => a.filter((x) => s.includes(x.status)).length, id = path.relative(lib.ROOT, t.name).split(path.sep).join('/');
    for (const x of a.filter((y) => y.status === 'failed')) error('اختبار سيرفر فشل', `${id} › ${x.fullName}`);
    if (t.status !== 'passed' && !c(['failed'])) error('ملف سيرفر فشل', id);
    return { id, ok: t.status === 'passed', tests: a.length, passed: c(['passed']), failed: c(['failed']), skipped: c(['pending', 'skipped', 'todo', 'disabled']), seconds: (t.endTime - t.startTime) / 1000 };
  });
  return { files, ok: r.ok };
}

(async () => {
  console.log(`${kind} ${shard}: ${items.length} ملف`);
  const { files, ok } = await (kind === 'server' ? server() : browser());
  fs.writeFileSync(path.join(OUT, 'report.json'), JSON.stringify({ kind, shard, files }, null, 1) + '\n');
  const missing = items.filter((i) => !files.some((f) => f.id === i));
  if (missing.length) error('ملفات ما اتشغّلتش', missing.join(', '));
  console.log(`${kind} ${shard}: ${files.length} ملف، ${files.reduce((a, f) => a + f.passed, 0)} ناجح، ${files.reduce((a, f) => a + f.failed, 0)} فاشل`);
  process.exit(ok && !missing.length ? 0 : 1);
})();
