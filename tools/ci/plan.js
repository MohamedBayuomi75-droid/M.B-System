// أول job في الـ CI: تشغيل كامل ولا المسار السريع؟ (الشروط في lib.decide). أي خطأ = تشغيل كامل.
const { execFileSync } = require('child_process');
const fs = require('fs');
const lib = require('./lib');

const git = (...a) => execFileSync('git', a, { cwd: lib.ROOT, encoding: 'utf8' });
(async () => {
  const event = process.env.GITHUB_EVENT_NAME || 'local';
  let d;
  try {
    const parents = git('rev-list', '--parents', '-n', '1', 'HEAD').trim().split(' ').slice(1);
    const files = parents.length === 1 ? git('diff', '--name-only', '--no-renames', '-z', parents[0], 'HEAD').split('\0').filter(Boolean) : [];
    let runs = null;
    if (event === 'push' && parents.length === 1 && lib.docsOnly(files).ok) {
      const r = await fetch(`${process.env.GITHUB_API_URL}/repos/${process.env.GITHUB_REPOSITORY}/actions/workflows/ci.yml/runs?head_sha=${parents[0]}&per_page=50`,
        { headers: { Authorization: `Bearer ${process.env.GITHUB_TOKEN}`, Accept: 'application/vnd.github+json' } });
      if (r.ok) runs = (await r.json()).workflow_runs;
    }
    d = lib.decide({ event, parents, files, runs });
  } catch (e) { d = { fast: false, reason: `تعذر التحديد: ${e.message}` }; }
  const range = (n) => Array.from({ length: n }, (_, i) => String(i + 1));
  const out = { fast: String(d.fast), server: JSON.stringify(range(lib.SERVER_SHARDS)), browser: JSON.stringify(d.fast ? [lib.VISUAL] : range(lib.BROWSER_SHARDS)) };
  if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, Object.entries(out).map(([k, v]) => `${k}=${v}\n`).join(''));
  console.log(`::notice title=CI plan::${d.fast ? 'مسار سريع' : 'تشغيل كامل'}: ${d.reason}`);
  console.log(out);
})();
