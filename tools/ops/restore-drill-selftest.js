#!/usr/bin/env node
// 12.7 — اختبار تمرين الاستعادة هنا **ببيانات تجريبية بس** (مفيش أي بيانات حقيقية):
//   1) «سيرفر إنتاج» وهمي: PostgreSQL 16 بأرشفة WAL زي docker-compose بالظبط، وmigrations، ودور التطبيق، وبيانات من الـ API
//      (سجلات، ومرفق، ومستخدم مفعّل 2FA).
//   2) النسخ بالسكربتات الحقيقية (docker/backup/backup-full.sh وoffsite.sh) — نسخة محلية ونسخة مشفّرة خارجية.
//   3) لحظة T1 (ومعاها manifest)، وبعدها تغيير، وأرشفة WAL ونقلها مشفّرة.
//   4) التمرين:
//      أ) من النسخة المشفّرة لنقطة T1، وبالبرنامج والدخول: لازم يطابق الـ manifest بالظبط، والتغيير اللي بعد T1 مش موجود.
//      ب) من النسخة المحلية لآخر لحظة: التغيير موجود، وRPO اتقاس.
//      ج) المفتاح الغلط، والملف المتعدّل، ومفتاح 2FA الغلط، وعلامة الإنتاج، ومن غير --isolated: كلهم بيقفوا في الخطوة الصح.
// التشغيل: node tools/ops/restore-drill-selftest.js   (محتاج PostgreSQL 16 وbuild للسيرفر). لو root بيعيد تشغيل نفسه بمستخدم postgres.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawn, spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '../..');
if (typeof process.getuid === 'function' && process.getuid() === 0) {
  const r = spawnSync('su', ['postgres', '-s', '/bin/sh', '-c', `cd '${ROOT}' && exec '${process.execPath}' '${__filename}'`], { stdio: 'inherit' });
  process.exit(r.status ?? 1);
}
const { Client } = require(path.join(ROOT, 'server/node_modules/pg'));
const { drill, manifestOf } = require('./restore-drill');
const { totpAt, currentStep } = require(path.join(ROOT, 'server/dist/auth/totp.js'));

const PG = ['/usr/lib/postgresql/16/bin', '/usr/local/bin', '/usr/bin'].find((d) => fs.existsSync(path.join(d, 'pg_ctl')));
let pass = 0, fail = 0;
const ok = (c, name, extra) => { if (c) { pass++; console.log('  ✓', name); } else { fail++; console.log('  ✗', name, extra !== undefined ? '→ ' + JSON.stringify(extra).slice(0, 600) : ''); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sh = (cmd, argv, opts = {}) => { const r = spawnSync(cmd, argv, { encoding: 'utf8', ...opts }); if (r.status !== 0) throw new Error(`${cmd} ${argv.join(' ')} → ${r.status}\n${r.stdout}\n${r.stderr}`); return r.stdout; };

(async () => {
  const T = fs.mkdtempSync(path.join(os.tmpdir(), 'drill-selftest-'));
  const SRC = path.join(T, 'src'), BK = path.join(T, 'backup'), OFF = path.join(T, 'offsite'), OPT = path.join(T, 'opt'), KEY = path.join(T, 'backup.key');
  const PORT = 55600 + Math.floor(Math.random() * 300), APP_PORT = PORT + 1000;
  // كل الأسرار هنا مصطنعة للاختبار بس
  const ENV = {
    NODE_ENV: 'production', DB_USER: 'unified', DB_NAME: 'unified', DB_PASSWORD: 'drill-owner-' + crypto.randomBytes(6).toString('hex'),
    DB_APP_PASSWORD: 'drill-app-' + crypto.randomBytes(6).toString('hex'), JWT_SECRET: crypto.randomBytes(32).toString('base64'),
    TOTP_ENC_KEY: crypto.randomBytes(32).toString('hex'), ADMIN_INITIAL_PASSWORD: 'Drill#Init#2026', REQUIRE_2FA_ROLES: '', COOKIE_SECURE: 'false', LOG_LEVEL: 'error',
  };
  const envFile = path.join(T, 'drill.env');
  fs.writeFileSync(envFile, Object.entries(ENV).map(([k, v]) => `${k}=${v}`).join('\n') + '\n', { mode: 0o600 });
  let app = null, srcUp = false;
  const dbEnv = { PGHOST: '127.0.0.1', PGPORT: String(PORT), PGUSER: 'unified', PGPASSWORD: ENV.DB_PASSWORD, PGDATABASE: 'unified' };
  const psql = (sql) => sh(path.join(PG, 'psql'), ['-XAtq', '-v', 'ON_ERROR_STOP=1', '-c', sql], { env: { ...process.env, ...dbEnv } }).trim();
  const startApp = async () => {
    app = spawn(process.execPath, [path.join(ROOT, 'server/dist/main.js')], { cwd: path.join(ROOT, 'server'), stdio: ['ignore', 'ignore', 'inherit'],
      env: { ...process.env, ...ENV, DB_HOST: '127.0.0.1', DB_PORT: String(PORT), DB_USER: 'unified_app', DB_PASSWORD: ENV.DB_APP_PASSWORD, PORT: String(APP_PORT) } });
    for (let i = 0; i < 60; i++) { try { if ((await fetch(`http://127.0.0.1:${APP_PORT}/api/health`)).status === 200) return; } catch { /* */ } await sleep(500); }
    throw new Error('source app did not start');
  };
  const stopApp = async () => { if (app) { app.kill('SIGTERM'); await new Promise((r) => (app.exitCode !== null ? r() : app.once('exit', r))); app = null; } };
  const api = async (m, p, body, tok, raw) => {
    const r = await fetch(`http://127.0.0.1:${APP_PORT}${p}`, { method: m, headers: { ...(raw ? {} : { 'Content-Type': 'application/json' }), ...(tok ? { Authorization: 'Bearer ' + tok } : {}) }, body: raw || (body ? JSON.stringify(body) : undefined) });
    return { status: r.status, body: await r.json().catch(() => null) };
  };
  try {
    console.log('[12.7] «سيرفر إنتاج» وهمي بأرشفة WAL زي docker-compose');
    fs.mkdirSync(path.join(BK, 'wal'), { recursive: true }); fs.mkdirSync(OFF);
    fs.writeFileSync(path.join(T, 'pw'), ENV.DB_PASSWORD);
    sh(path.join(PG, 'initdb'), ['-D', SRC, '-U', 'unified', '--pwfile', path.join(T, 'pw'), '--auth-local=trust', '--auth-host=scram-sha-256', '-E', 'UTF8']);
    const W = path.join(BK, 'wal');
    sh(path.join(PG, 'pg_ctl'), ['-D', SRC, '-l', path.join(T, 'src.log'), '-w', 'start', '-o',
      `-p ${PORT} -c listen_addresses=127.0.0.1 -c unix_socket_directories=${T} -c wal_level=replica -c archive_mode=on -c archive_timeout=60 -c max_wal_senders=4 -c "archive_command=test ! -f ${W}/%f.gz && gzip -c %p > ${W}/%f.gz.tmp && mv ${W}/%f.gz.tmp ${W}/%f.gz"`]);
    srcUp = true;
    sh(path.join(PG, 'createdb'), ['-h', T, '-p', String(PORT), '-U', 'unified', 'unified']);
    psql(`CREATE ROLE unified_app LOGIN PASSWORD '${ENV.DB_APP_PASSWORD}'; REVOKE CREATE ON SCHEMA public FROM PUBLIC;`);
    sh(process.execPath, ['node_modules/typeorm/cli.js', 'migration:run', '-d', 'dist/database/data-source.js'], { cwd: path.join(ROOT, 'server'), env: { ...process.env, ...ENV, DB_HOST: '127.0.0.1', DB_PORT: String(PORT) } });
    ok(Number(psql('SELECT count(*) FROM typeorm_migrations')) > 10, 'migrations اتطبّقت');

    console.log('[12.7] بيانات تجريبية من الـ API');
    await startApp();
    let r = await api('POST', '/api/auth/login', { username: 'admin', password: ENV.ADMIN_INITIAL_PASSWORD });
    const ADMIN_PW = 'Drill#Admin#2026#x';
    await api('POST', '/api/auth/change-password', { newPassword: ADMIN_PW }, r.body.accessToken);
    const admin = (await api('POST', '/api/auth/login', { username: 'admin', password: ADMIN_PW })).body.accessToken;
    const up = (collection, id, set) => ({ collection, id, op: 'upsert', baseRev: 0, set });
    r = await api('POST', '/api/sync', { changes: [up('projects', 'dp1', { name: 'مشروع تمرين 1' }), up('projects', 'dp2', { name: 'مشروع تمرين 2' }), up('workers', 'dw1', { name: 'عامل تمرين', projectId: 'dp1' }), up('ledger.invoices', 'di1', { supplierId: 'ds1', totalInvoice: 1500 })] }, admin);
    ok(r.status === 200, 'مزامنة السجلات', r);
    const fd = new FormData();
    const png = fs.readFileSync(path.join(ROOT, 'server/test/fixtures/pdf/rc4-128.pdf'));
    fd.append('file', new Blob([png]), 'drill.pdf');
    r = await api('POST', '/api/attachments?collection=ledger.invoices&recordId=di1', null, admin, fd);
    ok(r.status === 201, 'مرفق', r);
    r = await api('POST', '/api/users', { username: 'drill2fa', password: 'Drill#User#2026', role: 'viewer' }, admin);
    const u2 = (await api('POST', '/api/auth/login', { username: 'drill2fa', password: 'Drill#User#2026' })).body.accessToken;
    const setup = await api('POST', '/api/auth/2fa/setup', { password: 'Drill#User#2026' }, u2);
    r = await api('POST', '/api/auth/2fa/enable', { otp: totpAt(setup.body.secret, currentStep()) }, u2);
    ok(r.status === 200 || r.status === 201, 'مستخدم مفعّل 2FA (سرّه متشفّر بـ TOTP_ENC_KEY)', r);

    console.log('[12.7] النسخ بالسكربتات الحقيقية');
    fs.mkdirSync(OPT);
    for (const f of fs.readdirSync(path.join(ROOT, 'docker/backup'))) fs.writeFileSync(path.join(OPT, f), fs.readFileSync(path.join(ROOT, 'docker/backup', f), 'utf8').replace(/\/opt\/backup/g, OPT), { mode: 0o755 });
    sh(process.execPath, [path.join(OPT, 'crypt.mjs'), 'keygen', KEY]);
    const bEnv = { ...process.env, PATH: `${PG}:${process.env.PATH}`, ...dbEnv, BACKUP_ROOT: BK, OFFSITE_DIR: OFF, BACKUP_KEY_FILE: KEY };
    sh('sh', [path.join(OPT, 'backup-full.sh')], { env: bEnv });
    ok(fs.readdirSync(path.join(BK, 'base')).some((f) => f.endsWith('.tar.gz')) && fs.readdirSync(path.join(OFF, 'base')).some((f) => f.endsWith('.tar.gz.enc')), 'نسخة كاملة محلية ومشفّرة خارجية');

    console.log('[D-0005] check.sh: الحالة اللي السيرفر بيقراها');
    const check = (env = bEnv) => { const r = spawnSync('sh', [path.join(OPT, 'check.sh')], { env, encoding: 'utf8' }); const f = path.join(BK, 'status', 'status.json'); return { code: r.status, s: fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : null, mode: fs.existsSync(f) ? (fs.statSync(f).mode & 0o777) : 0, err: r.stderr }; };
    const logLine = (kind, status) => fs.appendFileSync(path.join(BK, 'backup-log.jsonl'), `{"at":"${new Date().toISOString().replace(/\.\d+Z$/, 'Z')}","kind":"${kind}","status":"${status}","file":"","bytes":"","sha256":"","message":"selftest"}\n`);
    let ck = check();
    ok(ck.code === 0 && ck.s?.status === 'ok' && ck.mode === 0o644, 'كله تمام: status/status.json = ok (مقروء للسيرفر)', ck);
    logLine('offsite', 'failed');
    ck = check();
    ok(ck.code === 1 && ck.s?.status === 'alert' && /offsite-failed;/.test(ck.s.problems), 'فشل النقل للخارج ← alert (offsite-failed)', ck);
    logLine('offsite', 'ok');
    ck = check();
    ok(ck.code === 0 && ck.s?.status === 'ok', 'نجح بعدها ← رجع ok', ck);
    ck = check({ ...bEnv, OFFSITE_DIR: path.join(T, 'not-mounted') });
    ok(ck.code === 1 && /offsite-unavailable;/.test(ck.s?.problems || ''), 'مجلد النسخة الخارجية مش متركّب ← alert', ck);

    console.log('[12.7] تغيير قبل T1، وT1، وتغيير بعدها');
    r = await api('POST', '/api/sync', { changes: [up('projects', 'dp3', { name: 'مشروع بعد النسخة وقبل T1' })] }, admin);
    ok(r.status === 200, 'تغيير بعد النسخة الكاملة (هيرجع من WAL)');
    await stopApp(); // مفيش كتابة في الخلفية وقت أخد الـ manifest
    await sleep(1200);
    const c = new Client({ ...{ host: '127.0.0.1', port: PORT, user: 'unified', password: ENV.DB_PASSWORD, database: 'unified' } });
    await c.connect();
    const M1 = await manifestOf(c);
    const T1 = (await c.query(`SELECT to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS t`)).rows[0].t;
    await sleep(1200);
    await c.query(`CREATE TABLE drill_after_t1 (x int); INSERT INTO drill_after_t1 VALUES (1)`);
    const last = (await c.query(`SELECT pg_walfile_name(pg_switch_wal()) AS w`)).rows[0].w;
    for (let i = 0; i < 60 && (await c.query(`SELECT last_archived_wal FROM pg_stat_archiver`)).rows[0].last_archived_wal < last; i++) await sleep(500);
    await c.end();
    sh('sh', [path.join(OPT, 'offsite.sh'), 'wal'], { env: bEnv });
    const expect = path.join(T, 'manifest-T1.json');
    fs.writeFileSync(expect, JSON.stringify({ at: T1, tables: M1 }));
    ok(fs.readdirSync(path.join(OFF, 'wal')).some((f) => f.endsWith('.gz.enc')), 'WAL اتنقل مشفّر للخارج');

    const D = (extra, env = {}) => { const keep = { ...process.env }; Object.assign(process.env, env); return drill({ isolated: true, 'pg-bin': PG, port: String(PORT + 7), ...extra }).finally(() => { for (const k of Object.keys(env)) { if (k in keep) process.env[k] = keep[k]; else delete process.env[k]; } }); };

    console.log('[12.7] (أ) من النسخة المشفّرة لنقطة T1 + البرنامج والدخول');
    let rep = await D({ backup: OFF, key: KEY, env: envFile, until: T1, expect, app: 'start', keep: process.env.DRILL_KEEP }, { DRILL_USERNAME: 'admin', DRILL_PASSWORD: ADMIN_PW });
    ok(rep.ok, 'التمرين نجح', { failedStep: rep.failedStep, error: rep.error });
    const S = Object.fromEntries(rep.steps.map((s) => [s.step, s]));
    ok(S['pick-backup']?.encrypted === true && S['verify-and-decrypt']?.checksumsVerified >= 2, 'البصمات اتراجعت وفك التشفير', S['verify-and-decrypt']);
    ok(S.reconcile?.matchesExpect === true, 'المطابقة مع T1: كل الجداول بالظبط (عدد وبصمة)', S.reconcile);
    ok(!rep.manifest?.drill_after_t1, 'التغيير اللي بعد T1 مش موجود');
    ok(S.secrets?.ownerPassword && S.secrets?.appPassword && S.secrets?.twoFactorSecretsDecrypted === 1, 'الأسرار: باسورد القاعدة ودور التطبيق ومفتاح 2FA', S.secrets);
    ok(S.attachments?.live === 1, 'المرفقات: 1 سليم', S.attachments);
    ok(S.login?.status === 200 && Object.values(S['read-journeys']?.endpoints || {}).every((s) => s === 200) && S['read-journeys']?.attachment === 'sha256-match', 'الدخول، والشاشات الأساسية، وتنزيل المرفق بنفس البصمة', S['read-journeys']);
    ok(rep.rpoSeconds === null && rep.rtoSeconds > 0 && rep.withinRto === true, `RTO اتقاس (${rep.rtoSeconds} ث)`);
    ok(!fs.existsSync(rep.workDir || '/nonexistent'), 'المجلد المؤقت اتمسح');

    console.log('[12.7] (ب) من النسخة المحلية لآخر لحظة');
    rep = await D({ backup: BK });
    ok(rep.ok, 'التمرين نجح', { failedStep: rep.failedStep, error: rep.error });
    ok(rep.manifest?.drill_after_t1?.rows === 1 && rep.manifest?.projects && rep.manifest.projects.rows === M1.projects.rows, 'آخر تغيير رجع', rep.manifest?.drill_after_t1);
    ok(typeof rep.rpoSeconds === 'number' && rep.withinRpo === true, `RPO اتقاس (${rep.rpoSeconds} ث)`);
    ok(rep.steps.find((s) => s.step === 'secrets')?.skipped, 'من غير --env: الأسرار متعلّمة «اتخطّت»');

    console.log('[12.7] (ج) الحالات اللي لازم تقف');
    const wrongKey = path.join(T, 'wrong.key');
    sh(process.execPath, [path.join(OPT, 'crypt.mjs'), 'keygen', wrongKey]);
    rep = await D({ backup: OFF, key: wrongKey });
    ok(!rep.ok && rep.failedStep === 'verify-and-decrypt' && /المفتاح غلط/.test(rep.error), 'مفتاح غلط ← وقف في فك التشفير', rep.error);
    const OFF2 = path.join(T, 'offsite-tampered');
    fs.cpSync(OFF, OFF2, { recursive: true });
    const enc = path.join(OFF2, 'base', fs.readdirSync(path.join(OFF2, 'base')).find((f) => f.endsWith('.enc')));
    const buf = fs.readFileSync(enc); buf[buf.length >> 1] ^= 0xff; fs.writeFileSync(enc, buf);
    rep = await D({ backup: OFF2, key: KEY });
    ok(!rep.ok && /البصمة مش مطابقة/.test(rep.error), 'ملف متعدّل ← وقف عند البصمة', rep.error);
    const badEnv = path.join(T, 'bad.env');
    fs.writeFileSync(badEnv, fs.readFileSync(envFile, 'utf8').replace(/^TOTP_ENC_KEY=.*$/m, 'TOTP_ENC_KEY=' + crypto.randomBytes(32).toString('hex')));
    rep = await D({ backup: BK, env: badEnv });
    ok(!rep.ok && rep.failedStep === 'secrets' && /2FA: 0 اتفكّوا و1 فشلوا/.test(rep.error), 'مفتاح 2FA غلط ← وقف في الأسرار', rep.error);
    rep = await D({ backup: BK }, { ERP_PRODUCTION: '1' });
    ok(!rep.ok && rep.failedStep === 'guard', 'جهاز متعلّم إنتاج ← رفض', rep.error);
    rep = await drill({ backup: BK, 'pg-bin': PG });
    ok(!rep.ok && rep.failedStep === 'guard' && /--isolated/.test(rep.error), 'من غير --isolated ← رفض', rep.error);
    const busy = fs.mkdtempSync(path.join(T, 'busy-')); fs.writeFileSync(path.join(busy, 'x'), '1');
    rep = await D({ backup: BK, work: busy });
    ok(!rep.ok && /مش فاضي/.test(rep.error) && fs.existsSync(path.join(busy, 'x')), 'مجلد هدف مش فاضي ← رفض ومفيش حاجة اتمسحت', rep.error);
  } catch (e) {
    fail++; console.log('  ✗ crashed:', e.message);
  } finally {
    await stopApp();
    if (srcUp) spawnSync(path.join(PG, 'pg_ctl'), ['-D', SRC, '-m', 'fast', '-w', 'stop']);
    if (!process.env.DRILL_KEEP) fs.rmSync(T, { recursive: true, force: true });
  }
  console.log(`\n${fail ? '✗ FAILED' : '✓ ALL PASSED'}: ${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
