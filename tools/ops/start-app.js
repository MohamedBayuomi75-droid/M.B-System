// تشغيل البرنامج بالنسخة الجاهزة (السريعة): السيرفر والواجهة من عنوان واحد على http://localhost:3000/app/
// بيبني بس لو الكود اتغيّر من آخر تشغيل، وبعدها يشغّل السيرفر ويفتح المتصفح. التشغيل: node tools/ops/start-app.js   (‎--no-open من غير متصفح، ‎--check يقول محتاج بناء ولا لأ وبس)
// وضع التطوير (التعديل بيظهر على طول) بيفضل زي ما هو: npm run start:dev في server وnpm start في frontend.
const fs = require('fs'), path = require('path'), os = require('os');
const { createHash } = require('crypto');
const { spawn, spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '../..');
const PORT = Number(process.env.PORT || 3000), HOME = `http://localhost:${PORT}/app/`;
const PARTS = [
  { name: 'السيرفر', dir: 'server', from: ['src', 'package.json', 'package-lock.json', 'tsconfig.json', 'tsconfig.build.json'], out: 'dist/main.js', cmd: ['node_modules/typescript/bin/tsc', '-p', 'tsconfig.build.json'] },
  { name: 'الواجهة', dir: 'frontend', from: ['src', 'public', 'angular.json', 'package.json', 'package-lock.json', 'tsconfig.json', 'tsconfig.app.json', 'ngsw-config.json'], out: 'dist/frontend/browser/index.html', cmd: ['node_modules/@angular/cli/bin/ng.js', 'build'] },
];

function* files(p) {
  const st = fs.statSync(p, { throwIfNoEntry: false });
  if (!st) return;
  if (!st.isDirectory()) { yield [p, st]; return; }
  for (const n of fs.readdirSync(p).sort()) yield* files(path.join(p, n));
}
/** بصمة الكود من أسماء الملفات وأحجامها ووقت تعديلها */
function signature(part, root = ROOT) {
  const h = createHash('sha256');
  for (const f of part.from) for (const [p, st] of files(path.join(root, part.dir, f))) h.update(`${path.relative(root, p)}|${st.size}|${st.mtimeMs}\n`);
  return h.digest('hex');
}
const stampOf = (part, root = ROOT) => path.join(root, part.dir, 'dist', '.built');
function needsBuild(part, root = ROOT) {
  if (!fs.existsSync(path.join(root, part.dir, part.out))) return true;
  try { return fs.readFileSync(stampOf(part, root), 'utf8') !== signature(part, root); } catch { return true; }
}
function build(part) {
  const sig = signature(part); // قبل البناء: أي تعديل أثناءه بيتبني المرة الجاية
  fs.rmSync(stampOf(part), { force: true });
  const r = spawnSync(process.execPath, part.cmd, { cwd: path.join(ROOT, part.dir), stdio: 'inherit', env: { ...process.env, NG_CLI_ANALYTICS: 'false' } });
  if (r.status !== 0) return false;
  fs.writeFileSync(stampOf(part), sig);
  return true;
}
const up = async () => { try { return (await fetch(`http://localhost:${PORT}/api/health`, { signal: AbortSignal.timeout(3000) })).ok; } catch { return false; } };
const openBrowser = () => { if (!process.argv.includes('--no-open')) spawn('cmd', ['/c', 'start', '', HOME], { detached: true, stdio: 'ignore' }).unref(); };

async function main() {
  if (process.argv.includes('--check')) { for (const p of PARTS) console.log(`${p.dir}: ${needsBuild(p) ? 'build' : 'ready'}`); return; }
  if (await up()) { console.log('The program is already running. Opening it...'); openBrowser(); return; }
  for (const p of PARTS) {
    if (!needsBuild(p)) continue;
    console.log(`Preparing the new version (${p.dir})... this happens only after an update.`);
    if (!build(p)) { console.error(`\nBuild failed (${p.dir}). The program was not started. Keep this window open and send its text.`); process.exitCode = 1; return; }
  }
  const server = spawn(process.execPath, ['dist/main.js'], { cwd: path.join(ROOT, 'server'), stdio: 'inherit', env: { ...process.env, PORT: String(PORT) } });
  server.on('exit', (code) => process.exit(code ?? 1));
  for (let i = 0; i < 240 && !(await up()); i++) await new Promise((r) => setTimeout(r, 500));
  if (!(await up())) { console.error('The server did not answer within two minutes. Read the messages above.'); return; }
  console.log(`\nReady: ${HOME}`);
  for (const list of Object.values(os.networkInterfaces())) for (const a of list || []) if (a.family === 'IPv4' && !a.internal && /^(192\.168|10)\./.test(a.address)) console.log(`From another computer on the same network: http://${a.address}:${PORT}/app/`);
  console.log('Close this window to stop the program.');
  openBrowser();
}
module.exports = { signature, needsBuild, stampOf };
if (require.main === module) void main();
