#!/usr/bin/env node
/* eslint-disable no-console */
// فحص الجاهزية قبل التشغيل على سيرفر الشركة — خطة v1.4.5، المرحلة 13، الحزمة 13.1 (DEC-0155، H-2).
//
// **بيقرا بس.** مابيغيّرش أي ملف ولا إعداد، ومابيطبعش أي قيمة سر (بيقول «ناقص» أو «ضعيف» بس).
//
//   node tools/ops/preflight.js --env docker/.env [--compose docker/docker-compose.yml] [--base https://erp.company.local]
//                               [--ca <ca.crt>] [--json <ملف>] [--now <ISO>]
//
//   --env      ملف الإعدادات اللي الـ compose بيقراه (على السيرفر بس، عمره ما يدخل المستودع)
//   --compose  ملف الـ compose (افتراضي: docker/docker-compose.yml جنب الأداة)
//   --base     عنوان النظام شغّال (اختياري): بيفحص /api/health، والـ migrations، والساعة، وإن Swagger مقفول
//   --ca       الشهادة الجذرية للاتصال بـ --base (افتراضي: CERT_DIR/ca/ca.crt لو موجودة)
//   --json     يكتب النتيجة JSON كمان (من غير أي سر)
//   --min-free أقل نسبة مساحة فاضية مقبولة لمجلدات النسخ (افتراضي 10%؛ أقل من الضعف = تنبيه)
//
// الخروج: 0 = مفيش «فشل» (ممكن يبقى فيه «تنبيه»)، 1 = فيه فشل واحد على الأقل، 2 = خطأ في الاستخدام.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const http = require('node:http');
const https = require('node:https');

const FAIL = 'fail';
const WARN = 'warn';
const OK = 'ok';

/** قراية ملف .env (KEY=VALUE، والسطور اللي بتبدأ بـ # تعليق). القيم بتفضل جوّه الأداة ومابتتطبعش. */
function parseEnv(text) {
  const env = {};
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const i = line.indexOf('=');
    if (i < 1) continue;
    let v = line.slice(i + 1).trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    env[line.slice(0, i).trim()] = v;
  }
  return env;
}

const PLACEHOLDER = /change-?me|changeme|example|password123|^secret$|^devpass$/i;
const weak = (v, min) => !v || v.length < min || PLACEHOLDER.test(v);

/** فحوصات الإعدادات (مفيش أي قيمة في الرسايل) */
function checkEnv(env) {
  const r = [];
  const add = (id, status, msg) => r.push({ id, area: 'الإعدادات', status, msg });
  add('S1', env.NODE_ENV === 'production' ? OK : FAIL, env.NODE_ENV === 'production' ? 'NODE_ENV = production' : 'NODE_ENV لازم يبقى production');
  for (const k of ['DB_PASSWORD', 'DB_APP_PASSWORD']) add('S2', weak(env[k], 16) ? FAIL : OK, weak(env[k], 16) ? `${k} ناقص أو ضعيف أو لسه القيمة الافتراضية (16 حرف على الأقل)` : `${k} متحدد`);
  if (env.DB_PASSWORD && env.DB_PASSWORD === env.DB_APP_PASSWORD) add('S2', FAIL, 'DB_PASSWORD وDB_APP_PASSWORD لازم يختلفوا (مالك القاعدة غير دور التطبيق)');
  add('S3', weak(env.JWT_SECRET, 32) ? FAIL : OK, weak(env.JWT_SECRET, 32) ? 'JWT_SECRET ناقص أو أقل من 32 حرف أو لسه القيمة الافتراضية' : 'JWT_SECRET متحدد (32 حرف أو أكتر)');
  const totpOk = /^([0-9a-fA-F]{64}|[A-Za-z0-9+/]{43}=)$/.test(env.TOTP_ENC_KEY || '');
  add('S4', totpOk ? OK : FAIL, totpOk ? 'TOTP_ENC_KEY متحدد (D-0006)' : 'TOTP_ENC_KEY لازم يتحدد (32 بايت: openssl rand -hex 32). من غيره تغيير JWT_SECRET بيلغي تسجيلات 2FA (D-0006)');
  const roles = (env.REQUIRE_2FA_ROLES || 'admin').split(',').map((x) => x.trim()).filter(Boolean);
  const missing = ['admin', 'financeManager'].filter((x) => !roles.includes(x));
  add('S5', missing.length ? FAIL : OK, missing.length ? `REQUIRE_2FA_ROLES لازم يشمل: ${missing.join('، ')} (DEC-0155 د-8)` : 'التحقق بخطوتين إجباري لمدير النظام والمدير المالي');
  add('S6', /^true$/i.test(env.SWAGGER_ENABLED || '') ? FAIL : OK, /^true$/i.test(env.SWAGGER_ENABLED || '') ? 'SWAGGER_ENABLED لازم يبقى false في الإنتاج' : 'Swagger مقفول');
  add('S6', /^false$/i.test(env.COOKIE_SECURE || '') ? FAIL : OK, /^false$/i.test(env.COOKIE_SECURE || '') ? 'COOKIE_SECURE لازم يبقى true (HTTPS)' : 'الكوكيز Secure');
  add('S7', env.ADMIN_INITIAL_PASSWORD ? WARN : OK, env.ADMIN_INITIAL_PASSWORD ? 'ADMIN_INITIAL_PASSWORD لسه متحدد: فضّيه بعد أول دخول للأدمن' : 'ADMIN_INITIAL_PASSWORD فاضي');
  add('S8', env.SERVER_NAME ? OK : FAIL, env.SERVER_NAME ? 'SERVER_NAME متحدد' : 'SERVER_NAME ناقص');
  for (const k of ['CERT_DIR', 'BACKUP_DIR', 'OFFSITE_DIR', 'BACKUP_KEY_FILE']) if (!env[k]) add('S9', FAIL, `${k} ناقص`);
  return r;
}

/** الشهادة: موجودة، وصالحة، وفيها اسم السيرفر، والمفتاح بتاعها */
function checkCert(env, now) {
  const r = [];
  const add = (id, status, msg) => r.push({ id, area: 'HTTPS', status, msg });
  if (!env.CERT_DIR) return r;
  const crt = path.join(env.CERT_DIR, 'fullchain.crt');
  const key = path.join(env.CERT_DIR, 'server.key');
  if (!fs.existsSync(crt) || !fs.existsSync(key)) { add('C1', FAIL, 'fullchain.crt أو server.key مش موجودين في CERT_DIR (tools/ops/internal-ca.sh)'); return r; }
  let cert;
  try { cert = new crypto.X509Certificate(fs.readFileSync(crt)); } catch { add('C1', FAIL, 'fullchain.crt مش شهادة صالحة'); return r; }
  const days = Math.floor((Date.parse(cert.validTo) - now.getTime()) / 86400000);
  if (days < 0) add('C2', FAIL, 'الشهادة منتهية');
  else if (Date.parse(cert.validFrom) > now.getTime()) add('C2', FAIL, 'الشهادة لسه مابدأتش (راجع ساعة السيرفر)');
  else add('C2', days < 30 ? WARN : OK, days < 30 ? `الشهادة باقيلها ${days} يوم: جدّدها بنفس الأمر` : `الشهادة صالحة (باقيلها ${days} يوم)`);
  if (env.SERVER_NAME) {
    const names = (cert.subjectAltName || '').split(',').map((x) => x.trim().replace(/^(DNS|IP Address):/, ''));
    add('C3', names.includes(env.SERVER_NAME) ? OK : FAIL, names.includes(env.SERVER_NAME) ? 'اسم السيرفر جوّه الشهادة' : 'SERVER_NAME مش جوّه أسماء الشهادة (SAN)');
  }
  try {
    const k = crypto.createPrivateKey(fs.readFileSync(key));
    add('C4', cert.checkPrivateKey(k) ? OK : FAIL, cert.checkPrivateKey(k) ? 'المفتاح بتاع الشهادة' : 'server.key مش بتاع الشهادة');
  } catch { add('C4', FAIL, 'server.key مش مفتاح صالح'); }
  if (fs.existsSync(path.join(env.CERT_DIR, 'ca', 'ca.key'))) add('C5', WARN, 'مفتاح السلطة (ca/ca.key) لسه على السيرفر: احفظه أوفلاين وامسحه من هنا');
  return r;
}

const statSafe = (p) => { try { return fs.statSync(p); } catch { return null; } };

/** النسخ: المجلدات والمفتاح والحالة والمساحة */
function checkBackup(env, now, minFree = 10) {
  const r = [];
  const add = (id, status, msg) => r.push({ id, area: 'النسخ', status, msg });
  const root = statSafe('/');
  for (const k of ['BACKUP_DIR', 'OFFSITE_DIR']) {
    if (!env[k]) continue;
    const st = statSafe(env[k]);
    if (!st || !st.isDirectory()) { add('B1', FAIL, `${k} مش موجود`); continue; }
    add('B1', OK, `${k} موجود`);
    if (root && st.dev === root.dev) add('B2', WARN, `${k} على نفس قرص النظام: لازم جهاز تخزين منفصل (B-66)`);
    try {
      const s = fs.statfsSync(env[k]);
      const pct = Math.round((s.bavail / s.blocks) * 100);
      add('B3', pct < minFree ? FAIL : pct < minFree * 2 ? WARN : OK, `المساحة الفاضية في ${k}: ${pct}%`);
    } catch { /* statfs مش متاح */ }
  }
  if (env.OFFSITE_DIR && env.BACKUP_DIR && path.resolve(env.OFFSITE_DIR) === path.resolve(env.BACKUP_DIR)) add('B2', FAIL, 'OFFSITE_DIR لازم يبقى غير BACKUP_DIR');
  if (env.BACKUP_KEY_FILE) {
    const st = statSafe(env.BACKUP_KEY_FILE);
    if (!st) add('B4', FAIL, 'مفتاح تشفير النسخ مش موجود (node docker/backup/crypt.mjs keygen)');
    else add('B4', (st.mode & 0o077) ? WARN : OK, (st.mode & 0o077) ? 'مفتاح تشفير النسخ مقروء لغير المالك: chmod 600' : 'مفتاح تشفير النسخ موجود ومحمي');
  }
  if (env.BACKUP_DIR && statSafe(env.BACKUP_DIR)) {
    const f = path.join(env.BACKUP_DIR, 'status', 'status.json');
    if (!fs.existsSync(f)) add('B5', WARN, 'مفيش حالة نسخ لسه (status.json): طبيعي قبل أول نسخة، ولازم تظهر قبل الفتح للمستخدمين');
    else {
      let s = null;
      try { s = JSON.parse(fs.readFileSync(f, 'utf8')); } catch { /* */ }
      if (!s) add('B5', FAIL, 'status.json مش مقروء');
      else {
        const ageMin = Math.round((now.getTime() - Date.parse(s.at)) / 60000);
        if (!(ageMin >= 0) || ageMin > 90) add('B5', FAIL, `فحص النسخ واقف (آخر فحص من ${ageMin} دقيقة)`);
        else add('B5', s.status === 'ok' ? OK : FAIL, s.status === 'ok' ? 'آخر فحص للنسخ سليم' : `فحص النسخ فيه مشاكل: ${String(s.problems || '').trim()}`);
      }
    }
  }
  return r;
}

/** الـ compose: القاعدة والسيرفر مش مكشوفين، وNginx بس اللي بينشر */
function checkCompose(text) {
  const r = [];
  const add = (id, status, msg) => r.push({ id, area: 'الحاويات', status, msg });
  const services = {};
  let inServices = false;
  let cur = null;
  for (const line of text.split(/\r?\n/)) {
    if (/^services:\s*$/.test(line)) { inServices = true; continue; }
    if (/^\S/.test(line)) { inServices = false; cur = null; continue; }
    if (!inServices) continue;
    const m = /^ {2}([A-Za-z0-9_-]+):\s*$/.exec(line);
    if (m) { cur = m[1]; services[cur] = { ports: false, logging: false }; continue; }
    if (cur && /^ {4}ports:/.test(line)) services[cur].ports = true;
    if (cur && /^ {4}logging:/.test(line)) services[cur].logging = true;
  }
  for (const s of ['db', 'server', 'nginx', 'backup']) if (!services[s]) add('K1', FAIL, `الخدمة ${s} مش موجودة في الـ compose`);
  for (const [s, v] of Object.entries(services)) if (v.ports && s !== 'nginx') add('K2', FAIL, `الخدمة ${s} بتنشر منفذ برّه: Nginx بس اللي ينشر`);
  if (services.nginx && !services.nginx.ports) add('K2', FAIL, 'Nginx مش بينشر 443');
  if (!r.some((c) => c.id === 'K2')) add('K2', OK, 'Nginx بس اللي بينشر، والقاعدة والسيرفر جوّه شبكة الحاويات');
  const noRotate = ['db', 'server', 'nginx', 'backup'].filter((s) => services[s] && !services[s].logging);
  add('K3', noRotate.length ? WARN : OK, noRotate.length ? `تدوير اللوجات مش متضبط لـ: ${noRotate.join('، ')} (اللوج هيكبر لحد ما يملا القرص)` : 'تدوير اللوجات متضبط لكل الخدمات');
  return r;
}

function get(url, ca) {
  return new Promise((resolve) => {
    const u = new URL(url);
    const mod = u.protocol === 'https:' ? https : http;
    const req = mod.get(u, { ca, timeout: 10000 }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { body += c; });
      res.on('end', () => resolve({ status: res.statusCode, body, date: res.headers.date }));
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', (e) => resolve({ status: 0, error: e.message }));
  });
}

/** النظام شغّال: الصحة، والـ migrations، والساعة، وSwagger */
async function checkLive(base, ca, now) {
  const r = [];
  const add = (id, status, msg) => r.push({ id, area: 'التشغيل', status, msg });
  const h = await get(new URL('/api/health', base).href, ca);
  if (h.status !== 200) { add('L1', FAIL, `/api/health مش بيرد (${h.status || h.error})`); return r; }
  let j = null;
  try { j = JSON.parse(h.body); } catch { /* */ }
  if (!j) { add('L1', FAIL, '/api/health رد مش JSON'); return r; }
  add('L1', j.status === 'ok' ? OK : FAIL, j.status === 'ok' ? `السيرفر شغّال (نسخة ${j.version})` : `حالة السيرفر: ${j.status}`);
  add('L2', j.db && j.db.up ? OK : FAIL, j.db && j.db.up ? 'القاعدة شغّالة' : 'القاعدة مش متاحة');
  add('L3', j.migrations && j.migrations.pending === 0 ? OK : FAIL, j.migrations ? `migrations ناقصة: ${j.migrations.pending}` : 'حالة الـ migrations مش معروفة');
  if (j.migrations && j.migrations.pending === 0) r[r.length - 1].msg = `كل الـ migrations متطبّقة (${j.migrations.applied})`;
  const skew = Math.round(Math.abs(Date.parse(j.time) - now.getTime()) / 1000);
  add('L4', skew > 120 ? FAIL : OK, skew > 120 ? `فرق الساعة بين السيرفر والجهاز ده ${skew} ثانية: ظبط NTP` : 'الساعة مظبوطة');
  const d = await get(new URL('/api/docs', base).href, ca);
  add('L5', d.status === 200 ? FAIL : OK, d.status === 200 ? '/api/docs مفتوحة: لازم تبقى مقفولة في الإنتاج' : 'Swagger مش متاح من برّه');
  return r;
}

async function preflight({ envText, composeText, base, ca, now = new Date(), minFree = 10 }) {
  const env = parseEnv(envText);
  const checks = [...checkEnv(env), ...checkCert(env, now), ...checkBackup(env, now, minFree)];
  if (composeText != null) checks.push(...checkCompose(composeText));
  if (base) {
    let caBuf = ca;
    if (!caBuf && env.CERT_DIR && fs.existsSync(path.join(env.CERT_DIR, 'ca', 'ca.crt'))) caBuf = fs.readFileSync(path.join(env.CERT_DIR, 'ca', 'ca.crt'));
    checks.push(...(await checkLive(base, caBuf, now)));
  }
  const marker = process.env.PREFLIGHT_PRODUCTION_MARKER || '/etc/unified-erp/production';
  checks.push({ id: 'P1', area: 'الحماية', status: fs.existsSync(marker) ? OK : WARN, msg: fs.existsSync(marker) ? 'السيرفر متعلّم «إنتاج»: تمرين الاستعادة والحِمل والمطابقة بيرفضوا يشتغلوا عليه' : `علامة الإنتاج مش موجودة: sudo mkdir -p ${path.dirname(marker)} && sudo touch ${marker}` });
  const fails = checks.filter((c) => c.status === FAIL).length;
  const warns = checks.filter((c) => c.status === WARN).length;
  return { at: now.toISOString(), ok: fails === 0, fails, warns, checks };
}

function arg(name) { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : undefined; }

async function main() {
  const envFile = arg('env');
  if (!envFile) { console.error('الاستخدام: node tools/ops/preflight.js --env <docker/.env> [--compose ...] [--base https://...] [--ca ...] [--json ...]'); process.exit(2); }
  if (!fs.existsSync(envFile)) { console.error(`✗ ${envFile} مش موجود`); process.exit(2); }
  const composeFile = arg('compose') || path.join(__dirname, '../../docker/docker-compose.yml');
  const res = await preflight({
    envText: fs.readFileSync(envFile, 'utf8'),
    composeText: fs.existsSync(composeFile) ? fs.readFileSync(composeFile, 'utf8') : null,
    base: arg('base'),
    ca: arg('ca') ? fs.readFileSync(arg('ca')) : undefined,
    now: arg('now') ? new Date(arg('now')) : new Date(),
    minFree: arg('min-free') != null ? Number(arg('min-free')) : 10,
  });
  const icon = { ok: '✅', warn: '⚠️', fail: '❌' };
  console.log(`فحص الجاهزية — ${res.at}`);
  for (const c of res.checks) console.log(`${icon[c.status]} [${c.id}] ${c.area}: ${c.msg}`);
  console.log(res.ok ? `\n✓ جاهز: مفيش فشل (${res.warns} تنبيه)` : `\n✗ مش جاهز: ${res.fails} فشل، ${res.warns} تنبيه`);
  if (arg('json')) fs.writeFileSync(arg('json'), JSON.stringify(res, null, 2));
  process.exit(res.ok ? 0 : 1);
}

if (require.main === module) main().catch((e) => { console.error('✗', e && e.message ? e.message : e); process.exit(2); });
module.exports = { parseEnv, checkEnv, checkCert, checkBackup, checkCompose, checkLive, preflight };
