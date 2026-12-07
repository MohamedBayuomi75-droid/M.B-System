#!/usr/bin/env node
/* eslint-disable no-console */
// يوم التشغيل: خطة v1.4.5، المرحلة 13، الحزمة 13.4 (DEC-0155: التشغيل على الجديد، ومفيش رجوع بعد الفتح).
// الدليل: docs/ops/GO_LIVE_RUNBOOK.md. السكربت بيمشي مرحلة مرحلة، وكل مرحلة لازم اللي قبلها تكون ✅.
//
//   node tools/ops/go-live.js <المرحلة> --state <مجلد برّه المستودع> [خيارات]
//
//   check     فحص الجاهزية (preflight) كله من غير فشل، وG-5 وG-6 وG-8 متقفلين ✅ في المتتبّع، و2FA إجباري.
//   baseline  عدّ نسخة ملف الديسكتوب (--desktop، قراية بس) ومقارنته بالقاعدة بعد الرفع، ومطابقة R0 للـ 13 موديول.
//   dry-run   تجربة النقل للـ 13 موديول بالترتيب، مرتين، ولازم نفس النتيجة. مفيش حفظ.
//   execute   بوابة النسخة ← نقل الـ 13 موديول بالترتيب ← مطابقة R1 بعد كل موديول. **أي فرق بيوقف الباقي** (ق-4).
//             لو وقف، شغّله تاني بعد التصليح: اللي اتنقل مش بيتعاد.
//   verify    مطابقة نهائية قراية بس: أعداد الشكل القديم مقابل أعداد ملف الديسكتوب، وR1 = R0 لكل موديول.
//   open      بيسجّل وقت الفتح. **من بعده الرجوع ممنوع** (DEC-0155)، وأي عيب بيتصلّح قدام (DEFECT_REGISTER).
//   rollback  قبل الفتح بس: رجوع الموديولات اللي اتنقلت بالعكس، ومطابقة R2 = R0.
//   status    الحالة.
//
// الخيارات:
//   --state <dir>            مجلد الحالة والتقارير (برّه المستودع). أعداد وبصمات بس، مفيش قيم من البيانات.
//   --cutover "<أمر>"         أمر النقل (افتراضي: node server/dist/cli/cutover.js). على السيرفر مثلًا:
//                            "docker compose -f docker/docker-compose.yml --env-file docker/.env run --rm -v /srv/erp/backup:/backup:ro server node dist/cli/cutover.js"
//   --desktop <ملف>          (baseline) نسخة ملف الديسكتوب اللي اترفع. بيتقري بس.
//   --preflight-env <ملف>    (check) ملف docker/.env لفحص الجاهزية.  --skip-preflight للبروفة المحلية بس.
//   --tracker <ملف>          (check) متتبّع الاستثناءات (افتراضي docs/EXCEPTIONS_TRACKER.md).
//   --backup-log <ملف> --confirm-backup <وقت>   (execute/rollback) بوابة النسخة، بنفس معنى أمر النقل.
//   --by <الاسم>             اسم المنفّذ (execute/rollback/open).
//   --yes                    (open) تأكيد الفتح.
//   --accept-file-diff "<السبب>"  (baseline) قبول فرق ملف ↔ قاعدة بقرارك، والسبب بيتسجّل.
//   MB_URL و MB_TOKEN (أو ملف token.txt جوّه --state، بيتقري مع كل طلب): توكن مدير النظام.
//
// الخروج: 0 = المرحلة ✅، 1 = فيه فرق أو شرط ناقص (وقف)، 2 = خطأ في التشغيل.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const REPO = path.resolve(__dirname, '../..');
/** نفس ترتيب بروفة المرحلة 8 (MODULES في server/src/cutover/parties-cutover.ts) */
const ORDER = ['parties', 'warehouses', 'supplier-invoices', 'supplier-payments', 'projects', 'workers', 'supervisors-drivers', 'employees', 'leaves', 'attendance', 'worker-payments', 'equipment', 'costs'];
const GATES = ['G-5', 'G-6', 'G-8'];
const SKIP_DESKTOP = new Set(['users', 'auditLog']);

class Stop extends Error {}
class Usage extends Error {}

function insideRepo(p) {
  const real = (x) => { try { return fs.realpathSync(x); } catch { return path.resolve(x); } };
  const rel = path.relative(real(REPO), path.join(real(path.dirname(path.resolve(p))), path.basename(p)));
  return !rel.startsWith('..') && !path.isAbsolute(rel);
}

function parseArgs(argv) {
  const VALUED = new Set(['state', 'cutover', 'desktop', 'preflight-env', 'tracker', 'backup-log', 'confirm-backup', 'by', 'accept-file-diff']);
  const o = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) { const k = a.slice(2); if (VALUED.has(k)) o[k] = argv[++i]; else o[k] = true; }
    else o._.push(a);
  }
  return o;
}

/** أمر بسيط مفصول بمسافات (من غير shell) */
function splitCmd(s) { return String(s).trim().split(/\s+/).filter(Boolean); }

function getPath(o, p) { return p.split('.').reduce((x, k) => (x && typeof x === 'object' ? x[k] : undefined), o); }

/** عدد السجلات لكل مجموعة (بالمعرّف، زي ما الرفع بيعمل) حسب كتالوج السيرفر */
function countCollections(data, catalog) {
  const out = {};
  for (const [p, kind] of Object.entries(catalog)) {
    if (kind !== 'collection' || SKIP_DESKTOP.has(p)) continue;
    const arr = getPath(data, p);
    const ids = new Set();
    if (Array.isArray(arr)) for (const r of arr) if (r && r.id != null) ids.add(String(r.id));
    out[p] = ids.size;
  }
  return out;
}

function diffCounts(expected, actual) {
  const keys = [...new Set([...Object.keys(expected), ...Object.keys(actual)])].sort();
  return keys.filter((k) => (expected[k] || 0) !== (actual[k] || 0)).map((k) => ({ collection: k, desktop: expected[k] || 0, database: actual[k] || 0 }));
}

/** مقارنة تقريرين مطابقة (أعداد وبصمات) — من غير المصدر (records/table) */
function sameReconcile(a, b) {
  const key = (r) => JSON.stringify({ c: r.collections.map((c) => [c.collection, c.count, c.content, c.order]), o: [r.others.count, r.others.content] });
  return key(a) === key(b);
}

function makeCtx(o, env = process.env) {
  if (!o.state) throw new Usage('--state <مجلد برّه المستودع> مطلوب');
  if (insideRepo(o.state)) throw new Usage('مجلد الحالة فيه تقارير من بيانات حقيقية: ممنوع يبقى جوّه المستودع.');
  fs.mkdirSync(o.state, { recursive: true, mode: 0o700 });
  const stateFile = path.join(o.state, 'go-live-state.json');
  const ctx = {
    o, env,
    state: fs.existsSync(stateFile) ? JSON.parse(fs.readFileSync(stateFile, 'utf8')) : { createdAt: new Date().toISOString(), executed: [] },
    save() { fs.writeFileSync(stateFile, JSON.stringify(this.state, null, 2)); },
    log(event, details = {}) { fs.appendFileSync(path.join(o.state, 'go-live-log.jsonl'), `${JSON.stringify({ at: new Date().toISOString(), event, ...details })}\n`); },
    write(name, obj) { fs.writeFileSync(path.join(o.state, name), typeof obj === 'string' ? obj : JSON.stringify(obj, null, 2)); },
    cutoverCmd: splitCmd(o.cutover || env.GO_LIVE_CUTOVER || 'node server/dist/cli/cutover.js'),
  };
  return ctx;
}

function cutover(ctx, mod, action, extra = []) {
  const [cmd, ...pre] = ctx.cutoverCmd;
  const t0 = Date.now();
  const r = spawnSync(cmd, [...pre, mod, action, ...extra], { encoding: 'utf8', cwd: REPO, env: ctx.env, maxBuffer: 64 * 1024 * 1024 });
  const out = r.stdout || '';
  const i = out.indexOf('{'); const k = out.lastIndexOf('}');
  let json = null;
  if (i >= 0 && k > i) { try { json = JSON.parse(out.slice(i, k + 1)); } catch { json = null; } }
  const err = `${r.stderr || ''}`.trim().split('\n').filter((l) => !/^\s*Container\s/.test(l)).slice(-3).join(' · ');
  return { code: r.status, json, err: err || (r.error ? r.error.message : ''), seconds: Math.round((Date.now() - t0) / 100) / 10 };
}

function reconcile(ctx, mod) {
  const r = cutover(ctx, mod, 'reconcile');
  if (r.code !== 0 || !r.json) throw new Stop(`مطابقة ${mod} فشلت: ${r.err || `exit ${r.code}`}`);
  return r.json;
}

async function api(ctx, p) {
  const base = String(ctx.env.MB_URL || '').replace(/\/$/, '');
  const tf = path.join(ctx.o.state, 'token.txt');
  const token = fs.existsSync(tf) ? fs.readFileSync(tf, 'utf8').trim() : ctx.env.MB_TOKEN;
  if (!base || !token) throw new Usage('MB_URL والتوكن مطلوبين (MB_TOKEN أو token.txt جوّه --state)');
  let res;
  try { res = await fetch(`${base}${p}`, { headers: { authorization: `Bearer ${token}` } }); }
  catch (e) { throw new Stop(`مش قادر يوصل للسيرفر: ${e.cause && e.cause.message ? e.cause.message : e.message}`); }
  if (res.status === 401) throw new Stop('التوكن خلص (صالح 15 دقيقة): حط توكن جديد في token.txt وشغّل نفس المرحلة تاني.');
  if (res.status === 403) throw new Stop(`التوكن ده مش لمدير النظام (${p})`);
  if (!res.ok) throw new Stop(`السيرفر رد ${res.status} على ${p}`);
  return res.json();
}

async function databaseCounts(ctx) {
  const b = await api(ctx, '/api/bootstrap');
  return { catalog: b.meta.catalog, counts: countCollections(b.data, b.meta.catalog) };
}

function need(ctx, cond, msg) { if (!cond) throw new Stop(msg); }
function notOpened(ctx) { need(ctx, !ctx.state.openedAt, `النظام اتفتح للمستخدمين ${ctx.state.openedAt}: المرحلة دي ممنوعة بعد الفتح (DEC-0155). أي عيب بيتصلّح قدام (DEFECT_REGISTER).`); }
const line = (m) => console.log(m);

const STAGES = {
  async check(ctx) {
    notOpened(ctx);
    const o = ctx.o;
    const problems = [];
    if (o['skip-preflight']) { line('⚠️ فحص الجاهزية اتخطّى (--skip-preflight): للبروفة المحلية بس'); ctx.log('check.preflight-skipped'); }
    else {
      if (!o['preflight-env']) throw new Usage('--preflight-env <docker/.env> مطلوب');
      const argv = [path.join(__dirname, 'preflight.js'), '--env', o['preflight-env']];
      if (ctx.env.MB_URL) argv.push('--base', ctx.env.MB_URL);
      const r = spawnSync(process.execPath, argv, { encoding: 'utf8', env: ctx.env });
      line((r.stdout || '').trim());
      if (r.status !== 0) problems.push('فحص الجاهزية فيه فشل');
    }
    const tracker = fs.readFileSync(o.tracker || path.join(REPO, 'docs/EXCEPTIONS_TRACKER.md'), 'utf8');
    for (const g of GATES) {
      const row = tracker.split('\n').find((l) => l.startsWith(`| ${g} |`));
      const cells = row ? row.split('|').map((c) => c.trim()) : [];
      const ok = cells.length > 5 && cells[5].includes('✅');
      line(`${ok ? '✅' : '❌'} ${g}: ${ok ? 'متقفل' : 'لسه مش متقفل في المتتبّع'}`);
      if (!ok) problems.push(`${g} مش متقفل`);
    }
    const w = await api(ctx, '/api/v1/ops/weekly');
    const roles = w.security.twoFactorRoles || [];
    if (!roles.length) problems.push('REQUIRE_2FA_ROLES فاضي: التحقق بخطوتين مش إجباري (د-8)');
    line(`${roles.length ? '✅' : '❌'} 2FA إجباري لـ: ${roles.join('، ') || '—'}`);
    line(`ℹ️ حسابات حساسة لسه مافعّلتش 2FA: ${w.security.twoFactorPending}`);
    const already = [];
    for (const m of ORDER) { const r = reconcile(ctx, m); if (r.collections.some((c) => c.source === 'table')) already.push(m); }
    if (already.length && !ctx.state.executed.length) problems.push(`موديولات متنقلة قبل كده: ${already.join('، ')}`);
    line(`✅ أمر النقل شغّال (${ORDER.length} موديول)`);
    ctx.state.check = { at: new Date().toISOString(), ok: !problems.length, problems };
    ctx.log('check', { ok: !problems.length, problems });
    if (problems.length) throw new Stop(`مش جاهز: ${problems.join('؛ ')}`);
  },

  async baseline(ctx) {
    notOpened(ctx);
    need(ctx, ctx.state.check && ctx.state.check.ok, 'شغّل check الأول ولازم يبقى ✅');
    need(ctx, !ctx.state.executed.length, 'فيه موديولات اتنقلت: baseline قبل التنفيذ بس (أو rollback الأول)');
    const file = ctx.o.desktop;
    if (!file) throw new Usage('--desktop <نسخة ملف الديسكتوب اللي اترفع> مطلوب');
    if (insideRepo(file)) throw new Usage('ملف الديسكتوب بيانات حقيقية: ممنوع يبقى جوّه المستودع.');
    const desktop = JSON.parse(fs.readFileSync(file, 'utf8'));
    const db = await databaseCounts(ctx);
    const desktopCounts = countCollections(desktop, db.catalog);
    const diffs = diffCounts(desktopCounts, db.counts);
    for (const d of diffs) line(`❌ ${d.collection}: الملف ${d.desktop} · القاعدة ${d.database}`);
    line(`${diffs.length ? '❌' : '✅'} ملف ↔ قاعدة: ${Object.keys(desktopCounts).length} مجموعة، ${Object.values(desktopCounts).reduce((s, n) => s + n, 0)} سجل، ${diffs.length} فرق`);
    const R0 = {};
    for (const m of ORDER) R0[m] = reconcile(ctx, m);
    const notRecords = ORDER.filter((m) => R0[m].collections.some((c) => c.source !== 'records'));
    line(`${notRecords.length ? '❌' : '✅'} R0: ${ORDER.length} موديول${notRecords.length ? ` (متنقلة: ${notRecords.join('، ')})` : ''}`);
    ctx.write('R0.json', R0);
    const accepted = diffs.length && ctx.o['accept-file-diff'];
    ctx.state.desktopCounts = desktopCounts;
    ctx.state.R0 = R0;
    ctx.state.baseline = { at: new Date().toISOString(), ok: (!diffs.length || !!accepted) && !notRecords.length, diffs, ...(accepted ? { acceptedDiff: String(ctx.o['accept-file-diff']) } : {}) };
    delete ctx.state.dryRun;
    ctx.log('baseline', { diffs: diffs.length, accepted: !!accepted });
    if (notRecords.length) throw new Stop('فيه موديولات متنقلة قبل كده');
    if (diffs.length && !accepted) throw new Stop('فيه فرق بين الملف والقاعدة (ق-4): صلّح الرفع وشغّل baseline تاني، أو اقبله بقرارك بـ --accept-file-diff "<السبب>"');
  },

  async 'dry-run'(ctx) {
    notOpened(ctx);
    need(ctx, ctx.state.baseline && ctx.state.baseline.ok, 'شغّل baseline الأول ولازم يبقى ✅');
    need(ctx, !ctx.state.executed.length, 'فيه موديولات اتنقلت: dry-run قبل التنفيذ بس');
    const res = {};
    for (const m of ORDER) {
      const runs = [1, 2].map(() => cutover(ctx, m, 'dry-run'));
      const bad = runs.find((r) => r.code !== 0 || !r.json);
      if (bad) throw new Stop(`dry-run ${m} فشل: ${bad.err || `exit ${bad.code}`}`);
      const strip = (j) => JSON.stringify({ ...j, at: undefined });
      const same = strip(runs[0].json) === strip(runs[1].json);
      res[m] = { migrated: runs[0].json.collections.reduce((s, c) => s + c.migrated, 0), same, seconds: runs[0].seconds };
      line(`${same ? '✅' : '❌'} ${m.padEnd(20)} ${res[m].migrated} سجل · ${res[m].seconds} ث${same ? '' : ' · التجربتين مختلفين'}`);
      if (!same) throw new Stop(`dry-run ${m}: التجربتين طلعوا نتيجتين مختلفتين`);
    }
    ctx.state.dryRun = { at: new Date().toISOString(), ok: true, modules: res };
    ctx.log('dry-run', { ok: true });
  },

  async execute(ctx) {
    notOpened(ctx);
    need(ctx, ctx.state.dryRun && ctx.state.dryRun.ok, 'شغّل dry-run الأول ولازم يبقى ✅');
    const o = ctx.o;
    if (!o['backup-log'] || !o['confirm-backup'] || !o.by) throw new Usage('execute محتاج --backup-log و--confirm-backup و--by');
    ctx.state.R1 = ctx.state.R1 || {};
    for (const m of ORDER) {
      if (ctx.state.executed.includes(m)) { line(`↷ ${m}: اتنقل قبل كده`); continue; }
      const r = cutover(ctx, m, 'execute', ['--by', o.by, '--backup-log', o['backup-log'], '--confirm-backup', o['confirm-backup']]);
      if (r.code !== 0) { ctx.log('execute.failed', { module: m }); ctx.save(); throw new Stop(`نقل ${m} فشل ومااتحفظش حاجة منه: ${r.err || `exit ${r.code}`}. صلّح وشغّل execute تاني، أو rollback وأجّل (ق-4).`); }
      ctx.state.executed.push(m);
      const R1 = reconcile(ctx, m);
      ctx.state.R1[m] = R1;
      const allTable = R1.collections.every((c) => c.source === 'table');
      const same = sameReconcile(ctx.state.R0[m], R1);
      ctx.log('execute.module', { module: m, same, allTable, seconds: r.seconds });
      ctx.save();
      line(`${same && allTable ? '✅' : '❌'} ${m.padEnd(20)} R1 ${same ? '=' : '≠'} R0 · ${r.seconds} ث`);
      if (!same || !allTable) throw new Stop(`فرق في مطابقة ${m} بعد النقل: الباقي وقف (ق-4). قرارك: صلّح وكمّل بـ execute، أو rollback وأجّل.`);
    }
    ctx.write('R1.json', ctx.state.R1);
    ctx.state.executeDone = new Date().toISOString();
    ctx.log('execute', { ok: true });
  },

  async verify(ctx) {
    need(ctx, ORDER.every((m) => ctx.state.executed.includes(m)), 'لسه فيه موديولات مااتنقلتش: execute الأول');
    const problems = [];
    for (const m of ORDER) {
      const R = reconcile(ctx, m);
      if (!sameReconcile(ctx.state.R0[m], R) || R.collections.some((c) => c.source !== 'table')) problems.push(`${m}: المطابقة ≠ R0`);
    }
    const db = await databaseCounts(ctx);
    const diffs = diffCounts(ctx.state.desktopCounts, db.counts);
    const known = new Set((ctx.state.baseline.diffs || []).map((d) => JSON.stringify(d)));
    const fresh = diffs.filter((d) => !known.has(JSON.stringify(d)));
    for (const d of fresh) problems.push(`${d.collection}: الملف ${d.desktop} · القاعدة ${d.database}`);
    for (const p of problems) line(`❌ ${p}`);
    line(`${problems.length ? '❌' : '✅'} التحقق: ${ORDER.length} موديول، ${Object.keys(db.counts).length} مجموعة${diffs.length - fresh.length ? ` (${diffs.length - fresh.length} فرق مقبول من baseline)` : ''}`);
    ctx.state.verify = { at: new Date().toISOString(), ok: !problems.length, problems };
    ctx.log('verify', { ok: !problems.length });
    if (problems.length) throw new Stop(ctx.state.openedAt ? 'فيه فرق بعد الفتح: سجّله في DEFECT_REGISTER واتصلّح قدام.' : 'فيه فرق: الفتح ممنوع لحد ما يتصلّح (ق-4).');
  },

  async open(ctx) {
    notOpened(ctx);
    need(ctx, ctx.state.verify && ctx.state.verify.ok, 'شغّل verify الأول ولازم يبقى ✅');
    if (!ctx.o.by) throw new Usage('--by مطلوب');
    need(ctx, ctx.o.yes === true, 'الفتح نهائي ومن بعده مفيش رجوع (DEC-0155). أكّد بـ --yes');
    ctx.state.openedAt = new Date().toISOString();
    ctx.state.openedBy = ctx.o.by;
    ctx.log('open', { by: ctx.o.by });
    line(`✅ اتفتح ${ctx.state.openedAt}. من دلوقتي الرجوع ممنوع.`);
    line('الجاي: تجهيز المستخدمين (provision-users.js) لو لسه، والتقرير الأسبوعي كل أحد (weekly-ops-report.js).');
  },

  async rollback(ctx) {
    notOpened(ctx);
    const o = ctx.o;
    if (!o['backup-log'] || !o['confirm-backup'] || !o.by) throw new Usage('rollback محتاج --backup-log و--confirm-backup و--by');
    const done = [...ctx.state.executed].reverse();
    if (!done.length) { line('مفيش موديولات اتنقلت.'); return; }
    for (const m of done) {
      const r = cutover(ctx, m, 'rollback', ['--by', o.by, '--backup-log', o['backup-log'], '--confirm-backup', o['confirm-backup']]);
      if (r.code !== 0) { ctx.save(); throw new Stop(`رجوع ${m} فشل: ${r.err || `exit ${r.code}`}. البديل: استعادة النسخة اللي اتعملت قبل التنفيذ (DR_DRILL_RUNBOOK).`); }
      ctx.state.executed = ctx.state.executed.filter((x) => x !== m);
      ctx.save();
      line(`↩ ${m}`);
    }
    const problems = [];
    for (const m of done) { const R2 = reconcile(ctx, m); if (!sameReconcile(ctx.state.R0[m], R2)) problems.push(m); }
    ctx.state.rolledBackAt = new Date().toISOString();
    delete ctx.state.R1; delete ctx.state.verify; delete ctx.state.executeDone;
    ctx.log('rollback', { modules: done, mismatched: problems });
    line(`${problems.length ? '❌' : '✅'} R2 = R0${problems.length ? ` ماعدا: ${problems.join('، ')}` : ''}`);
    if (problems.length) throw new Stop('الرجوع خلص بس فيه فرق عن R0: راجع قبل أي محاولة جديدة');
  },

  async status(ctx) {
    const s = ctx.state;
    const st = (x) => (x ? (x.ok ? '✅' : '❌') : '—');
    line(`check ${st(s.check)} · baseline ${st(s.baseline)} · dry-run ${st(s.dryRun)} · execute ${s.executed.length}/${ORDER.length} · verify ${st(s.verify)} · open ${s.openedAt || '—'}`);
  },
};

function summary(ctx) {
  const s = ctx.state;
  const st = (x) => (x ? (x.ok ? '✅' : '❌') : '—');
  const L = ['# يوم التشغيل — ملخص آلي (أعداد وبصمات بس)', '',
    '| المرحلة | الحالة | الوقت |', '|---|---|---|',
    `| check | ${st(s.check)} | ${s.check ? s.check.at : ''} |`,
    `| baseline | ${st(s.baseline)} | ${s.baseline ? s.baseline.at : ''} |`,
    `| dry-run | ${st(s.dryRun)} | ${s.dryRun ? s.dryRun.at : ''} |`,
    `| execute | ${s.executed.length}/${ORDER.length} | ${s.executeDone || ''} |`,
    `| verify | ${st(s.verify)} | ${s.verify ? s.verify.at : ''} |`,
    `| open | ${s.openedAt ? '✅' : '—'} | ${s.openedAt || ''} |`, ''];
  if (s.R0) {
    L.push('| الموديول | المجموعة | R0 | R1 |', '|---|---|---|---|');
    for (const m of ORDER) for (const c of (s.R0[m] || { collections: [] }).collections) {
      const r1 = s.R1 && s.R1[m] ? s.R1[m].collections.find((x) => x.collection === c.collection) : null;
      L.push(`| ${m} | \`${c.collection}\` | ${c.count} · \`${c.content.slice(0, 8)}\` | ${r1 ? `${r1.count} · \`${r1.content.slice(0, 8)}\` · ${r1.source}` : '—'} |`);
    }
    L.push('');
  }
  if (s.baseline && s.baseline.diffs.length) {
    L.push('**فروق ملف ↔ قاعدة:**', '');
    for (const d of s.baseline.diffs) L.push(`- \`${d.collection}\`: الملف ${d.desktop} · القاعدة ${d.database}`);
    if (s.baseline.acceptedDiff) L.push(`- اتقبلت بقرار: ${s.baseline.acceptedDiff}`);
    L.push('');
  }
  ctx.write('GO_LIVE_SUMMARY.md', L.join('\n'));
}

async function main(argv = process.argv.slice(2), env = process.env) {
  const o = parseArgs(argv);
  const stage = o._[0];
  try {
    if (!STAGES[stage]) throw new Usage(`المرحلة: ${Object.keys(STAGES).join(' | ')}`);
    const ctx = makeCtx(o, env);
    try {
      line(`▶ ${stage}`);
      await STAGES[stage](ctx);
      if (stage !== 'status') line(`✓ ${stage} ✅`);
      return 0;
    } catch (e) {
      if (e instanceof Stop) { console.error(`✗ ${e.message}`); ctx.log(`${stage}.stopped`, { reason: e.message }); return 1; }
      throw e;
    } finally { ctx.save(); summary(ctx); }
  } catch (e) {
    console.error(`✗ ${e && e.message ? e.message : e}`);
    return 2;
  }
}

if (require.main === module) main().then((c) => process.exit(c));
module.exports = { main, countCollections, diffCounts, sameReconcile, ORDER };
