#!/usr/bin/env node
// 12.7 — تمرين الاستعادة (خطة v1.4.5، المرحلة 12، د-5). **على جهاز معزول بس، عمره ما يتعمل على الإنتاج.**
//
// بياخد نسخة من مجلد النسخ (المحلي `BACKUP_DIR` أو المشفّر الخارجي `OFFSITE_DIR`)، ومفتاح التشفير من مكانه المحفوظ (B-67)،
// ونسخة `docker/.env` (الأسرار)، وبيعمل:
//   1) يتأكد من البصمات، ويفك التشفير (المفتاح الغلط أو الملف المتعدّل = وقوف بسبب واضح).
//   2) يستعيد النسخة الكاملة + WAL (لآخر لحظة أو لوقت محدد) في مجلد **جديد**، ويشغّل PostgreSQL **خاص بيه** على 127.0.0.1 بس.
//   3) الأسرار: باسورد صاحب القاعدة وباسورد دور التطبيق بيدخلوا فعلًا، ومفتاح 2FA بيفك أسرار كل المستخدمين.
//   4) المطابقة: عدد الصفوف وبصمة كل جدول (ومقارنتها بملف `--expect` لو موجود)، والتحقق من المرفقات.
//   5) البرنامج: يشغّل السيرفر على القاعدة المسترجعة، والصحة، والدخول (DRILL_USERNAME / DRILL_PASSWORD [/ DRILL_OTP] من env بس)،
//      وقراية من كل شاشة أساسية، وتنزيل مرفق ومطابقة بصمته.
//   6) يقيس RPO (وقت العطل − آخر عملية اترجعت) وRTO (من بداية التمرين لحد ما الدخول نجح)، ويقارنهم بـ 15 دقيقة و4 ساعات.
//   7) يكتب تقرير JSON + Markdown (**أعداد وأوقات بس**)، ويقفل كل حاجة ويمسح المجلد المؤقت.
//
// الاستخدام:
//   node tools/ops/restore-drill.js run --isolated --backup <مجلد> [--key <ملف>] [--env <docker/.env>] [--until "<وقت>"]
//        [--incident "<وقت العطل>"] [--expect <manifest.json>] [--app start|<url>] [--work <مجلد فاضي>] [--port 5499]
//        [--pg-bin <مجلد أدوات PostgreSQL 16>] [--out <ملف بدون امتداد>] [--keep]
//   node tools/ops/restore-drill.js manifest --db <postgres://...> --out <ملف.json>
//        ← قراية بس (معاملة READ ONLY): عدد الصفوف وبصمة MD5 لكل جدول. مفيش أي بيانات بتطلع غير الأعداد والبصمات.
//
// الحماية: لازم `--isolated`، وبيرفض لو الجهاز متعلّم إنتاج (`/etc/unified-erp/production` أو ERP_PRODUCTION=1)، وبيرفض
// يشتغل كـ root (PostgreSQL نفسه بيرفض)، والمجلد الهدف لازم يكون فاضي، ومابيتصلش بأي قاعدة غير اللي هو شغّلها.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const net = require('net');
const { spawn, spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '../..');
const { Client } = require(path.join(ROOT, 'server/node_modules/pg'));
const RPO_TARGET_SEC = 15 * 60; // B-64
const RTO_TARGET_SEC = 4 * 3600; // B-64
const PRODUCTION_MARKERS = ['/etc/unified-erp/production'];

// ---------- أدوات صغيرة
function args(argv) {
  const o = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) { o._.push(a); continue; }
    const k = a.slice(2);
    if (i + 1 < argv.length && !argv[i + 1].startsWith('--')) o[k] = argv[++i]; else o[k] = true;
  }
  return o;
}
class DrillError extends Error { constructor(step, msg) { super(msg); this.step = step; } }
const sha256File = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const readEnvFile = (f) => Object.fromEntries(fs.readFileSync(f, 'utf8').split(/\r?\n/).filter((l) => /^\s*[A-Za-z_][A-Za-z0-9_]*\s*=/.test(l))
  .map((l) => { const i = l.indexOf('='); let v = l.slice(i + 1).trim(); if (/^(['"]).*\1$/.test(v)) v = v.slice(1, -1); return [l.slice(0, i).trim(), v]; }));
const freePort = () => new Promise((res, rej) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); s.on('error', rej); });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function run(cmd, argv, opts = {}) {
  const r = spawnSync(cmd, argv, { encoding: 'utf8', maxBuffer: 64 << 20, ...opts });
  if (r.error) throw r.error;
  if (r.status !== 0) throw new Error(`${path.basename(cmd)} exited ${r.status}: ${(r.stderr || r.stdout || '').trim().split('\n').slice(-3).join(' | ')}`);
  return r.stdout;
}
function pgTool(bin, name) {
  const p = bin ? path.join(bin, name) : name;
  if (bin && !fs.existsSync(p)) throw new DrillError('setup', `أداة PostgreSQL مش موجودة: ${p}`);
  return p;
}
function findPgBin(given) {
  if (given) return given;
  for (const d of ['/usr/lib/postgresql/16/bin', '/usr/local/bin', '/usr/bin']) if (fs.existsSync(path.join(d, 'pg_ctl'))) return d;
  return '';
}

// ---------- الحماية: عمره ما يشتغل على الإنتاج
function guard(o) {
  if (!o.isolated) throw new DrillError('guard', 'التمرين لازم يتشغّل بـ --isolated (تأكيد إن ده جهاز معزول مش سيرفر الإنتاج)');
  if (process.env.ERP_PRODUCTION === '1' || PRODUCTION_MARKERS.some((m) => fs.existsSync(m))) throw new DrillError('guard', 'الجهاز ده متعلّم إنه سيرفر الإنتاج — التمرين ممنوع هنا');
  if (typeof process.getuid === 'function' && process.getuid() === 0) throw new DrillError('guard', 'شغّل التمرين بمستخدم عادي مش root (PostgreSQL بيرفض root)');
}

// ---------- مجموعة النسخ
function pickBackup(dir, until) {
  const base = path.join(dir, 'base');
  if (!fs.existsSync(base)) throw new DrillError('backup', `مفيش مجلد base جوه ${dir}`);
  const files = fs.readdirSync(base);
  const enc = files.some((f) => /\.tar\.gz\.enc$/.test(f));
  const ext = enc ? '.tar.gz.enc' : '.tar.gz';
  let ts = files.map((f) => (f.match(/^(\d{8}T\d{6}Z)\.tar\.gz(\.enc)?$/) || [])[1]).filter(Boolean).sort();
  if (until) {
    const lim = parseTime(until, 'وقت الهدف').getTime();
    ts = ts.filter((t) => tsDate(t).getTime() <= lim);
  }
  if (!ts.length) throw new DrillError('backup', until ? 'مفيش نسخة كاملة قبل وقت الهدف' : 'مفيش نسخة كاملة في المجلد');
  return { encrypted: enc, ts: ts[ts.length - 1], archive: path.join(base, ts[ts.length - 1] + ext), walDir: path.join(dir, 'wal') };
}
// وقت من المستخدم: ISO ("2026-11-17T08:15:00Z") أو شكل PostgreSQL ("2026-11-17 10:15:00+02") — بيرجع Date
function parseTime(s, what) {
  const norm = String(s).trim().replace(' ', 'T').replace(/([+-]\d{2})$/, '$1:00');
  const d = new Date(norm);
  if (Number.isNaN(d.getTime())) throw new DrillError('setup', `${what} مش مفهوم: ${s}`);
  return d;
}
const pgTime = (d) => d.toISOString().replace('T', ' ').replace('Z', '+00');
const tsDate = (t) => new Date(`${t.slice(0, 4)}-${t.slice(4, 6)}-${t.slice(6, 8)}T${t.slice(9, 11)}:${t.slice(11, 13)}:${t.slice(13, 15)}Z`);
function newestMtime(dir) {
  let m = 0;
  for (const sub of ['base', 'wal', 'dump']) {
    const d = path.join(dir, sub);
    if (fs.existsSync(d)) for (const f of fs.readdirSync(d)) m = Math.max(m, fs.statSync(path.join(d, f)).mtimeMs);
  }
  return new Date(m);
}
function checkSum(file) {
  const s = file + '.sha256';
  if (!fs.existsSync(s)) return false;
  const want = fs.readFileSync(s, 'utf8').trim().split(/\s+/)[0];
  if (want !== sha256File(file)) throw new DrillError('checksum', `البصمة مش مطابقة — الملف بايظ أو متعدّل: ${path.basename(file)}`);
  return true;
}
function decrypt(inp, out, key) {
  const r = spawnSync(process.execPath, [path.join(ROOT, 'docker/backup/crypt.mjs'), 'dec', inp, out, key], { encoding: 'utf8' });
  if (r.status !== 0) throw new DrillError('decrypt', `فك التشفير فشل (المفتاح غلط أو الملف متعدّل): ${path.basename(inp)}`);
}

// ---------- المطابقة: عدد الصفوف وبصمة كل جدول (بتشتغل على أي اتصال — جوه معاملة قراية بس)
async function manifestOf(client) {
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  try {
    const tables = (await client.query(`SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename`)).rows.map((r) => r.tablename);
    const out = {};
    for (const t of tables) {
      const q = client.escapeIdentifier(t);
      const [r] = (await client.query(`SELECT count(*)::bigint AS n, md5(coalesce(string_agg(md5(x::text), '' ORDER BY md5(x::text)), '')) AS h FROM ${q} x`)).rows;
      out[t] = { rows: Number(r.n), md5: r.h };
    }
    return out;
  } finally { await client.query('ROLLBACK'); }
}
function compareManifests(got, want) {
  const diff = [];
  for (const t of new Set([...Object.keys(want), ...Object.keys(got)])) {
    if (!got[t]) diff.push({ table: t, problem: 'missing' });
    else if (!want[t]) diff.push({ table: t, problem: 'extra' });
    else if (got[t].rows !== want[t].rows) diff.push({ table: t, problem: 'rows', want: want[t].rows, got: got[t].rows });
    else if (got[t].md5 !== want[t].md5) diff.push({ table: t, problem: 'content' });
  }
  return diff;
}

// ---------- التمرين
async function drill(o) {
  const T0 = Date.now();
  const steps = [];
  const report = { tool: 'restore-drill', version: 1, startedAt: new Date(T0).toISOString(), host: os.hostname(), ok: false, steps };
  const step = async (name, fn) => {
    const t = Date.now();
    try { const r = await fn(); steps.push({ step: name, ok: true, seconds: +((Date.now() - t) / 1000).toFixed(1), ...(r && typeof r === 'object' ? r : {}) }); return r; }
    catch (e) { steps.push({ step: name, ok: false, seconds: +((Date.now() - t) / 1000).toFixed(1), error: e.message }); throw new DrillError(name, e.message); }
  };
  const pgBin = findPgBin(o['pg-bin']);
  const work = path.resolve(o.work || fs.mkdtempSync(path.join(os.tmpdir(), 'restore-drill-')));
  // مجلد --work: بيتمسح في الآخر بس لو كان فاضي والتمرين هو اللي ملاه (created). مجلد مش فاضي = رفض من غير ما يتلمس
  const data = path.join(work, 'data'), walPlain = path.join(work, 'wal'), src = path.join(work, 'src');
  const env = o.env ? readEnvFile(o.env) : {};
  const dbUser = env.DB_USER || 'unified', dbName = env.DB_NAME || 'unified';
  let pgStarted = false, app = null, client = null, created = !o.work; // بيمسح بس المجلد اللي هو عمله
  const port = Number(o.port || 5499);
  try {
    guard(o);
    if (!o.backup) throw new DrillError('setup', 'لازم --backup <مجلد النسخ>');
    if (fs.existsSync(work) && fs.readdirSync(work).length) throw new DrillError('setup', `المجلد ${work} مش فاضي — التمرين بيرفض`);
    fs.mkdirSync(work, { recursive: true, mode: 0o700 });
    created = true;

    const b = await step('pick-backup', () => {
      const x = pickBackup(path.resolve(o.backup), o.until);
      if (x.encrypted && !o.key) throw new DrillError('pick-backup', 'النسخة مشفّرة — لازم --key <ملف المفتاح من مكانه المحفوظ>');
      return { base: x.ts, encrypted: x.encrypted, untilRequested: o.until || null, _b: x };
    });
    const B = b._b; delete steps[steps.length - 1]._b;

    await step('verify-and-decrypt', () => {
      fs.mkdirSync(src, { mode: 0o700 });
      const verified = checkSum(B.archive) ? 1 : 0;
      let archive = B.archive;
      if (B.encrypted) { archive = path.join(src, 'base.tar.gz'); decrypt(B.archive, archive, o.key); }
      B.plainArchive = archive;
      fs.mkdirSync(walPlain, { mode: 0o700 });
      let wal = 0, walChecked = 0;
      for (const f of fs.existsSync(B.walDir) ? fs.readdirSync(B.walDir).sort() : []) {
        const m = f.match(/^(.+)\.gz(\.enc)?$/);
        if (!m || f.endsWith('.sha256') || f.endsWith('.tmp')) continue;
        if (!!m[2] !== B.encrypted) continue;
        const full = path.join(B.walDir, f);
        if (checkSum(full)) walChecked++;
        let gz = full;
        if (B.encrypted) { gz = path.join(src, f.replace(/\.enc$/, '')); decrypt(full, gz, o.key); }
        fs.writeFileSync(path.join(walPlain, m[1]), zlib.gunzipSync(fs.readFileSync(gz)));
        if (B.encrypted) fs.unlinkSync(gz);
        wal++;
      }
      return { checksumsVerified: verified + walChecked, walFiles: wal };
    });

    await step('restore-files', () => {
      fs.mkdirSync(data, { mode: 0o700 });
      run('tar', ['-C', data, '-xzf', B.plainArchive]);
      if (B.encrypted) fs.unlinkSync(B.plainArchive);
      const ver = fs.readFileSync(path.join(data, 'PG_VERSION'), 'utf8').trim();
      const local = (run(pgTool(pgBin, 'postgres'), ['--version']).match(/(\d+)\./) || [])[1];
      if (ver !== local) throw new DrillError('restore-files', `النسخة من PostgreSQL ${ver} والجهاز عليه ${local} — لازم نفس الإصدار`);
      const conf = [
        `restore_command = 'cp "${walPlain}/%f" "%p"'`,
        o.until ? `recovery_target_time = '${pgTime(parseTime(o.until, 'وقت الهدف'))}'` : '',
        "recovery_target_action = 'promote'",
        'archive_mode = off', // المسترجعة ممنوع تأرشف فوق أي أرشيف
      ].filter(Boolean).join('\n');
      fs.appendFileSync(path.join(data, 'postgresql.auto.conf'), '\n# restore-drill\n' + conf + '\n');
      fs.writeFileSync(path.join(data, 'recovery.signal'), '');
      for (const f of ['postmaster.pid', 'postmaster.opts']) if (fs.existsSync(path.join(data, f))) fs.unlinkSync(path.join(data, f));
      return { pgVersion: ver };
    });

    const rec = await step('start-and-recover', async () => {
      run(pgTool(pgBin, 'pg_ctl'), ['-D', data, '-l', path.join(work, 'postgres.log'), '-w', '-t', '3600', '-o',
        `-p ${port} -c listen_addresses=127.0.0.1 -c unix_socket_directories=${work} -c archive_mode=off`, 'start']);
      pgStarted = true;
      client = new Client({ host: work, port, user: dbUser, database: dbName });
      await client.connect();
      for (let i = 0; i < 3600; i++) {
        if (!(await client.query('SELECT pg_is_in_recovery() AS r')).rows[0].r) break;
        await sleep(1000);
      }
      const [r] = (await client.query(`SELECT pg_is_in_recovery() AS rec, pg_last_xact_replay_timestamp() AS last FROM pg_control_system()`)).rows;
      if (r.rec) throw new Error('الاستعادة ماخلصتش');
      return { lastReplayedCommit: r.last ? new Date(r.last).toISOString() : null };
    });

    await step('secrets', async () => {
      if (!o.env) return { skipped: 'مفيش --env (نسخة docker/.env)' };
      const tryLogin = async (user, password) => { const c = new Client({ host: '127.0.0.1', port, user, password, database: dbName }); try { await c.connect(); return true; } catch { return false; } finally { await c.end().catch(() => {}); } };
      const owner = await tryLogin(dbUser, env.DB_PASSWORD || ''), appRole = await tryLogin('unified_app', env.DB_APP_PASSWORD || '');
      const { totpKey, decryptSecret } = require(path.join(ROOT, 'server/dist/auth/totp.js'));
      const key = totpKey({ ...env });
      let ok2fa = 0, bad2fa = 0;
      for (const u of (await client.query(`SELECT totp_secret FROM users WHERE totp_secret IS NOT NULL`)).rows) { try { decryptSecret(u.totp_secret, key); ok2fa++; } catch { bad2fa++; } }
      if (!owner || !appRole || bad2fa) throw new Error(`الأسرار: باسورد صاحب القاعدة ${owner ? 'سليم' : 'غلط'}، ودور التطبيق ${appRole ? 'سليم' : 'غلط'}، و2FA: ${ok2fa} اتفكّوا و${bad2fa} فشلوا`);
      return { ownerPassword: true, appPassword: true, twoFactorSecretsDecrypted: ok2fa };
    });

    const manifest = await step('reconcile', async () => {
      const m = await manifestOf(client);
      const out = { tables: Object.keys(m).length, rows: Object.values(m).reduce((s, x) => s + x.rows, 0) };
      if (o.expect) {
        const diff = compareManifests(m, JSON.parse(fs.readFileSync(o.expect, 'utf8')).tables);
        out.expectDiff = diff;
        if (diff.length) throw new Error(`المطابقة: ${diff.length} جدول مختلف (${diff.slice(0, 5).map((d) => d.table + ':' + d.problem).join('، ')})`);
        out.matchesExpect = true;
      }
      out._m = m;
      return out;
    });
    report.manifest = manifest._m; delete steps.find((s) => s.step === 'reconcile')._m;

    await step('attachments', async () => {
      const { verifyAttachments } = require(path.join(ROOT, 'server/dist/files/attachments-verify.js'));
      const r = await verifyAttachments({ query: (sql, p) => client.query(sql, p).then((x) => x.rows) }, { deep: true });
      const bad = Object.entries(r.problems).filter(([, n]) => n > 0);
      if (bad.length) throw new Error(`المرفقات: ${bad.map(([k, n]) => `${k}=${n}`).join('، ')}`);
      return { live: r.totals.live, bytes: r.totals.bytes, problems: 0 };
    });

    if (o.app) {
      const base = await step('app-start', async () => {
        let url = o.app;
        if (o.app === 'start' || o.app === true) {
          if (!o.env) throw new Error('--app start محتاج --env');
          const p = await freePort();
          url = `http://127.0.0.1:${p}`;
          const childEnv = { ...process.env, ...env, NODE_ENV: env.NODE_ENV || 'production', DATABASE_URL: '', DB_HOST: '127.0.0.1', DB_PORT: String(port), DB_USER: 'unified_app', DB_PASSWORD: env.DB_APP_PASSWORD || '', DB_NAME: dbName, PORT: String(p), DB_MIGRATIONS_RUN: 'false' };
          delete childEnv.DATABASE_URL;
          app = spawn(process.execPath, [path.join(ROOT, 'server/dist/main.js')], { cwd: path.join(ROOT, 'server'), env: childEnv, stdio: ['ignore', 'ignore', 'pipe'] });
          app.stderr.on('data', () => {});
        }
        for (let i = 0; i < 120; i++) {
          try { const r = await fetch(url + '/api/health'); if (r.status === 200) return { url: url.replace(/\/\/[^/]*@/, '//'), health: 200 }; } catch { /* لسه */ }
          if (app && app.exitCode !== null) throw new Error(`السيرفر وقف (exit ${app.exitCode})`);
          await sleep(1000);
        }
        throw new Error('السيرفر ماردّش على /api/health في دقيقتين');
      });
      const url = base.url;
      const tok = await step('login', async () => {
        const username = process.env.DRILL_USERNAME, password = process.env.DRILL_PASSWORD;
        if (!username || !password) throw new Error('حط DRILL_USERNAME وDRILL_PASSWORD في env (مابيتكتبوش في أي ملف)');
        const r = await fetch(url + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password, ...(process.env.DRILL_OTP ? { otp: process.env.DRILL_OTP } : {}) }) });
        const j = await r.json().catch(() => ({}));
        if (r.status !== 200 || !j.accessToken) throw new Error(`الدخول فشل (${r.status} ${j.code || ''})`);
        report.rtoSeconds = Math.round((Date.now() - T0) / 1000);
        return { status: 200, _t: j.accessToken };
      });
      const token = tok._t; delete steps.find((s) => s.step === 'login')._t;
      await step('read-journeys', async () => {
        const H = { Authorization: 'Bearer ' + token };
        const paths = ['/api/v1/kpis', '/api/v1/projects', '/api/v1/suppliers', '/api/v1/supplier-invoices', '/api/v1/supplier-payments', '/api/v1/workers', '/api/v1/employees', '/api/v1/equipment', '/api/v1/warehouses', '/api/v1/field-items', '/api/v1/approvals/inbox'];
        const res = {};
        for (const p of paths) res[p] = (await fetch(url + p, { headers: H })).status;
        const bad = Object.entries(res).filter(([, s]) => s !== 200 && s !== 403);
        // 403 = المستخدم ده مالوش الشاشة (مش عطل)، أي حاجة غير كده = عطل
        const [att] = (await client.query(`SELECT id::text, sha256 FROM attachments WHERE deleted_at IS NULL AND content IS NOT NULL ORDER BY created_at DESC LIMIT 1`)).rows;
        let attachment = 'none';
        if (att) {
          const r = await fetch(`${url}/api/attachments/${att.id}/content`, { headers: H });
          attachment = r.status === 200 ? (crypto.createHash('sha256').update(Buffer.from(await r.arrayBuffer())).digest('hex') === att.sha256 ? 'sha256-match' : 'sha256-MISMATCH') : `status-${r.status}`;
          if (attachment === 'sha256-MISMATCH' || (r.status !== 200 && r.status !== 403)) bad.push(['attachment', attachment]);
        }
        if (bad.length) throw new Error(`شاشات مارجعتش: ${bad.map(([p, s]) => `${p}=${s}`).join('، ')}`);
        return { endpoints: res, attachment };
      });
    }

    // RPO: من آخر عملية اترجعت لحد وقت العطل (أو أحدث ملف في مجموعة النسخ)
    const incident = o.incident ? parseTime(o.incident, 'وقت العطل') : newestMtime(path.resolve(o.backup));
    const last = rec.lastReplayedCommit ? new Date(rec.lastReplayedCommit) : tsDate(B.ts);
    report.incidentAt = incident.toISOString();
    report.lastRestoredCommit = last.toISOString();
    report.rpoSeconds = o.until ? null : Math.max(0, Math.round((incident - last) / 1000));
    report.pointInTime = o.until || null;
    report.rtoTechnicalSeconds = Math.round((Date.now() - T0) / 1000);
    report.targets = { rpoSeconds: RPO_TARGET_SEC, rtoSeconds: RTO_TARGET_SEC };
    report.withinRpo = report.rpoSeconds === null ? null : report.rpoSeconds <= RPO_TARGET_SEC;
    report.withinRto = (report.rtoSeconds ?? report.rtoTechnicalSeconds) <= RTO_TARGET_SEC;
    report.ok = steps.every((s) => s.ok);
  } catch (e) {
    report.ok = false;
    report.failedStep = e.step || 'unknown';
    report.error = e.message;
  } finally {
    if (app) { app.kill('SIGTERM'); await new Promise((r) => (app.exitCode !== null ? r() : app.once('exit', r))); }
    if (client) await client.end().catch(() => {});
    if (pgStarted) { try { run(pgTool(pgBin, 'pg_ctl'), ['-D', data, '-m', 'fast', '-w', 'stop']); } catch { /* */ } }
    report.finishedAt = new Date().toISOString();
    report.totalSeconds = Math.round((Date.now() - T0) / 1000);
    if (!o.keep && created && fs.existsSync(work)) fs.rmSync(work, { recursive: true, force: true });
    else report.workDir = work;
  }
  return report;
}

function markdown(r) {
  const yes = (b) => (b === null || b === undefined ? '—' : b ? '✅' : '❌');
  const lines = [
    `# تقرير تمرين الاستعادة`, '',
    `- **النتيجة:** ${r.ok ? '✅ نجح' : `❌ فشل في «${r.failedStep}»: ${r.error}`}`,
    `- **البداية:** ${r.startedAt} · **المدة الكلية:** ${r.totalSeconds} ث`,
    r.pointInTime ? `- **استعادة لنقطة زمنية:** ${r.pointInTime}` : `- **RPO الفعلي:** ${r.rpoSeconds ?? '—'} ث (الهدف ${RPO_TARGET_SEC}) ${yes(r.withinRpo)} — وقت العطل ${r.incidentAt || '—'}، وآخر عملية اترجعت ${r.lastRestoredCommit || '—'}`,
    `- **RTO (لحد ما الدخول نجح):** ${r.rtoSeconds ?? '—'} ث، والجزء الفني ${r.rtoTechnicalSeconds ?? '—'} ث (الهدف ${RTO_TARGET_SEC}) ${yes(r.withinRto)}`,
    '', '| الخطوة | النتيجة | الثواني | التفاصيل |', '|---|---|---|---|',
    ...r.steps.map((s) => { const { step, ok, seconds, error, ...rest } = s; return `| ${step} | ${ok ? '✅' : '❌'} | ${seconds} | ${error ? error : JSON.stringify(rest).replace(/\|/g, '/')} |`; }),
  ];
  if (r.manifest) lines.push('', `**المطابقة:** ${Object.keys(r.manifest).length} جدول، ${Object.values(r.manifest).reduce((s, x) => s + x.rows, 0)} صف. (عدد الصفوف وبصمة كل جدول في ملف JSON — أعداد وبصمات بس)`);
  lines.push('', '> الوقت الحقيقي للاستعادة = المدة دي + اكتشاف العطل + القرار + إحضار المفتاح والأسرار + تجهيز الجهاز.');
  return lines.join('\n') + '\n';
}

async function main() {
  const o = args(process.argv.slice(2));
  const cmd = o._[0];
  if (cmd === 'manifest') {
    if (!o.db || !o.out) { console.error('usage: restore-drill.js manifest --db <url> --out <file.json>'); process.exit(2); }
    const c = new Client({ connectionString: o.db });
    await c.connect();
    try {
      const m = await manifestOf(c);
      fs.writeFileSync(o.out, JSON.stringify({ at: new Date().toISOString(), tables: m }, null, 2));
      console.log(`manifest: ${Object.keys(m).length} tables, ${Object.values(m).reduce((s, x) => s + x.rows, 0)} rows → ${o.out}`);
    } finally { await c.end(); }
    return;
  }
  if (cmd !== 'run') { console.error('usage: restore-drill.js run --isolated --backup <dir> [...] | manifest --db <url> --out <file>'); process.exit(2); }
  const r = await drill(o);
  const summary = { ok: r.ok, failedStep: r.failedStep, error: r.error, rpoSeconds: r.rpoSeconds, rtoSeconds: r.rtoSeconds, rtoTechnicalSeconds: r.rtoTechnicalSeconds, steps: r.steps.map((s) => `${s.ok ? '✓' : '✗'} ${s.step} ${s.seconds}s`) };
  console.log(JSON.stringify(summary, null, 2));
  if (o.out) {
    fs.writeFileSync(o.out + '.json', JSON.stringify(r, null, 2));
    fs.writeFileSync(o.out + '.md', markdown(r));
    console.log(`report → ${o.out}.json / .md`);
  }
  process.exitCode = r.ok ? 0 : 1;
}
if (require.main === module) main().catch((e) => { console.error('✗', e.message); process.exit(2); });
module.exports = { drill, manifestOf, compareManifests, markdown };
