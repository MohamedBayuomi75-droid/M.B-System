#!/usr/bin/env node
/* eslint-disable no-console */
// التقرير الأسبوعي للمتابعة — خطة v1.4.5، المرحلة 13، الحزمة 13.2 (DEC-0155 د-7: المتابعة أسبوعية).
//
// بيقرا ملخص التشغيل من السيرفر (GET /api/v1/ops/weekly، لمدير النظام) ويكتب تقرير Markdown وJSON.
// **قراية بس، وأعداد ونسب بس:** مفيش أسماء ولا مبالغ ولا معرّفات. ده الوحيد من أدوات التشغيل اللي **مسموح على الإنتاج**، لأنه طلب GET واحد.
//
//   MB_URL=https://erp.company.local MB_TOKEN=<توكن مدير النظام> \
//     node tools/ops/weekly-ops-report.js <مجلد التقارير برّه المستودع> [--from 2026-12-01] [--to 2026-12-08]
//
//   - الافتراضي: آخر 7 أيام لحد دلوقتي.
//   - الشهادة الداخلية: NODE_EXTRA_CA_CERTS=/srv/erp/certs/ca/ca.crt
//   - التوكن: من /app/ بعد الدخول (F12 ← Application ← sessionStorage) أو من /legacy/ (WebSession.token()). صالح 15 دقيقة.
//
// الخروج: 0 = كله تمام، 1 = فيه بند محتاج مراجعة (⚠️ أو ❌)، 2 = خطأ في التشغيل.
'use strict';
const fs = require('node:fs');
const path = require('node:path');

const REPO = path.resolve(__dirname, '../..');
const args = process.argv.slice(2);
const val = (n) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : undefined; };
const outDir = args.find((a, i) => !a.startsWith('--') && !['--from', '--to'].includes(args[i - 1]));
const die = (m) => { console.error(`✗ ${m}`); process.exit(2); };

function insideRepo(p) {
  const real = (x) => { try { return fs.realpathSync(x); } catch { return path.resolve(x); } };
  const rel = path.relative(real(REPO), path.join(real(path.dirname(path.resolve(p))), path.basename(p)));
  return !rel.startsWith('..') && !path.isAbsolute(rel);
}

const ICON = { ok: '✅', warn: '⚠️', fail: '❌' };
const fmt = (x) => (x === null || x === undefined ? '—' : typeof x === 'number' ? x.toLocaleString('en-US') : String(x));

/** بيحوّل الملخص لتقرير، وبيرجع البنود اللي محتاجة مراجعة */
function render(s) {
  const flags = [];
  const flag = (level, msg) => { flags.push({ level, msg }); return ICON[level]; };
  const L = [];
  const day = (iso) => iso.slice(0, 10);
  L.push(`# تقرير المتابعة الأسبوعي — ${day(s.period.from)} ← ${day(s.period.to)}`, '');
  L.push(`> **اتعمل:** ${s.generatedAt} · **نسخة السيرفر:** ${s.version} · **هدف p95:** ≤ ${s.targetP95Ms} ms (د-2).`);
  L.push('> أعداد ونسب بس. التقرير ده برّه المستودع.', '');

  L.push('## 1. الأداء والأخطاء', '');
  L.push('| | الطلبات | p95 (ms) | المتوسط (ms) | أخطاء المستخدم (4xx) | أخطاء السيرفر (5xx) | نسبة أخطاء السيرفر | الحالة |', '|---|---|---|---|---|---|---|---|');
  for (const [k, label] of [['reads', 'القراية (الشاشات)'], ['writes', 'الحفظ'], ['all', 'الكل']]) {
    const r = s.requests[k];
    let st = '—';
    if (r.requests) {
      st = r.withinTarget ? ICON.ok : flag('warn', `p95 ${label} ${r.p95Ms} ms فوق الهدف`);
      if (r.serverErrorRate >= 1) st = flag('fail', `أخطاء السيرفر في ${label} ${r.serverErrorRate}%`);
      else if (r.serverErrors > 0 && st === ICON.ok) st = flag('warn', `فيه ${r.serverErrors} خطأ سيرفر في ${label}`);
    }
    L.push(`| ${label} | ${fmt(r.requests)} | ${fmt(r.p95Ms)} | ${fmt(r.avgMs)} | ${fmt(r.clientErrors)} | ${fmt(r.serverErrors)} | ${r.serverErrorRate}% | ${st} |`);
  }
  if (!s.requests.all.requests) L.push('', `> ${flag('warn', 'مفيش طلبات مسجّلة في الفترة (السيرفر كان واقف؟)')} مفيش طلبات مسجّلة في الفترة.`);
  L.push('');
  if (s.slowest.length) {
    L.push('**أبطأ المسارات** (5 طلبات أو أكتر):', '', '| المسار | الطلبات | p95 (ms) | المتوسط (ms) | |', '|---|---|---|---|---|');
    for (const r of s.slowest) L.push(`| \`${r.method} ${r.route}\` | ${fmt(r.requests)} | ${fmt(r.p95Ms)} | ${fmt(r.avgMs)} | ${r.withinTarget ? ICON.ok : ICON.warn} |`);
    L.push('');
  }
  if (s.errors.length) {
    L.push('**مسارات فيها أخطاء سيرفر** (راجع `docker compose logs server`):', '', '| المسار | الطلبات | أخطاء 5xx |', '|---|---|---|');
    for (const r of s.errors) L.push(`| \`${r.method} ${r.route}\` | ${fmt(r.requests)} | ${fmt(r.serverErrors)} |`);
    L.push('');
  }

  L.push('## 2. الدخول والأمان', '');
  const sec = s.security;
  L.push('| البند | العدد | |', '|---|---|---|');
  L.push(`| دخول ناجح | ${fmt(sec.logins)} | |`);
  L.push(`| مستخدمين دخلوا | ${fmt(sec.activeUsers)} | |`);
  L.push(`| محاولات دخول فاشلة | ${fmt(sec.failedLogins)} | ${sec.failedLogins > 50 ? flag('warn', `${sec.failedLogins} محاولة دخول فاشلة`) : ''} |`);
  L.push(`| حسابات اتقفلت | ${fmt(sec.lockedAccounts)} | ${sec.lockedAccounts ? flag('warn', `${sec.lockedAccounts} حساب اتقفل`) : ''} |`);
  L.push(`| إعادة استخدام جلسة (refresh reuse) | ${fmt(sec.refreshReuse)} | ${sec.refreshReuse ? flag('fail', `${sec.refreshReuse} محاولة إعادة استخدام جلسة: راجع سجل التدقيق`) : ''} |`);
  // 13.3: الحسابات الحساسة اللي لسه مافعّلتش 2FA، والكلمات المؤقتة اللي لسه ماتغيّرتش (السيرفرات الأقدم مابترجّعش الحقول دي)
  if (sec.twoFactorPending !== undefined) {
    const roles = (sec.twoFactorRoles || []).join('، ') || '—';
    L.push(`| حسابات حساسة لسه مافعّلتش 2FA (${roles}) | ${fmt(sec.twoFactorPending)} | ${sec.twoFactorPending ? flag('warn', `${sec.twoFactorPending} حساب حساس لسه مافعّلش التحقق بخطوتين`) : ''} |`);
    if (!(sec.twoFactorRoles || []).length) L.push(`| REQUIRE_2FA_ROLES | فاضي | ${flag('fail', 'التحقق بخطوتين مش إجباري لأي دور (د-8)')} |`);
  }
  if (sec.passwordChangePending !== undefined) L.push(`| حسابات لسه ماغيّرتش كلمة السر المؤقتة | ${fmt(sec.passwordChangePending)} | |`);
  L.push('');

  L.push('## 3. النشاط (عدد التغييرات لكل مجموعة)', '');
  const act = Object.entries(s.activity);
  if (!act.length) L.push('مفيش تغييرات في الفترة.', '');
  else {
    L.push('| المجموعة | إضافة | تعديل | حذف |', '|---|---|---|---|');
    for (const [c, v] of act) L.push(`| \`${c}\` | ${fmt(v.insert)} | ${fmt(v.update)} | ${fmt(v.delete)} |`);
    L.push('');
  }

  L.push('## 4. النسخ الاحتياطي', '');
  const b = s.backup;
  let bst;
  if (b.current.state === 'ok') bst = ICON.ok;
  else if (b.current.state === 'unconfigured') bst = flag('warn', 'حالة النسخ مش متوصّلة بالسيرفر (BACKUP_STATUS_FILE)');
  else bst = flag('fail', `النسخ فيها مشكلة دلوقتي: ${b.current.problems.join('، ')}`);
  L.push(`- **الحالة دلوقتي:** ${bst} ${b.current.state}${b.current.checkedAt ? ` (آخر فحص ${b.current.checkedAt})` : ''}${b.current.problems.length ? ` — ${b.current.problems.join('، ')}` : ''}`);
  L.push(`- **تنبيهات في الفترة:** ${fmt(b.alertsInPeriod)} ${b.alertsInPeriod ? flag('warn', `${b.alertsInPeriod} تنبيه نسخ في الفترة`) : ''}`);
  L.push('- **التذكير:** اختبار الاستعادة الشهري (B-67) على الجهاز المعزول: `docs/DR_DRILL_RUNBOOK.md`.', '');

  L.push('## 5. فحوص السلامة', '');
  const g = s.integrity;
  L.push('| الفحص | العدد | |', '|---|---|---|');
  L.push(`| قيود مرحّلة مش متوازنة | ${fmt(g.unbalancedPostedJournals)} | ${g.unbalancedPostedJournals ? flag('fail', `${g.unbalancedPostedJournals} قيد مرحّل مش متوازن`) : ICON.ok} |`);
  L.push(`| طلبات حفظ معلّقة أكتر من ساعة | ${fmt(g.stuckIdempotencyKeys)} | ${g.stuckIdempotencyKeys ? flag('warn', `${g.stuckIdempotencyKeys} طلب حفظ معلّق`) : ICON.ok} |`);
  L.push(`| تحديثات قاعدة ناقصة (migrations) | ${fmt(g.pendingMigrations)} | ${g.pendingMigrations ? flag('fail', `${g.pendingMigrations} migration ناقصة`) : ICON.ok} |`, '');

  L.push('## 6. محتاج مراجعة', '');
  if (!flags.length) L.push('✅ مفيش. كله تمام.', '');
  else { for (const f of flags) L.push(`- ${ICON[f.level]} ${f.msg}`); L.push(''); }
  L.push('## 7. المراجعة الأسبوعية', '', '| | |', '|---|---|', '| راجعه | |', '| التاريخ | |', '| الإجراءات | |', '');
  return { md: L.join('\n'), flags };
}

async function main() {
  if (!outDir) die('اكتب مسار مجلد التقارير برّه المستودع، مثال: node tools/ops/weekly-ops-report.js /srv/erp/reports');
  if (insideRepo(outDir)) die('التقرير من بيانات حقيقية: ممنوع يتكتب جوّه المستودع.');
  const base = process.env.MB_URL;
  const token = process.env.MB_TOKEN;
  if (!base || !token) die('MB_URL وMB_TOKEN مطلوبين (توكن مدير النظام).');
  const qs = new URLSearchParams();
  for (const k of ['from', 'to']) if (val(k)) qs.set(k, new Date(val(k)).toISOString());
  let res;
  try { res = await fetch(`${base.replace(/\/$/, '')}/api/v1/ops/weekly${qs.size ? `?${qs}` : ''}`, { headers: { authorization: `Bearer ${token}` } }); }
  catch (e) { die(`مش قادر يوصل للسيرفر: ${e.cause && e.cause.message ? e.cause.message : e.message}`); }
  if (res.status === 401) die('التوكن مش صالح أو خلص (صالح 15 دقيقة): خد توكن جديد.');
  if (res.status === 403) die('التوكن ده مش لمدير النظام.');
  if (!res.ok) die(`السيرفر رد ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const s = await res.json();
  const { md, flags } = render(s);
  fs.mkdirSync(outDir, { recursive: true });
  const name = `WEEKLY_OPS_${s.period.from.slice(0, 10)}_${s.period.to.slice(0, 10)}`;
  fs.writeFileSync(path.join(outDir, `${name}.md`), md);
  fs.writeFileSync(path.join(outDir, `${name}.json`), JSON.stringify(s, null, 2));
  console.log(`✓ ${path.join(outDir, `${name}.md`)}`);
  if (flags.length) { console.log(`⚠️ ${flags.length} بند محتاج مراجعة:`); for (const f of flags) console.log(`  ${ICON[f.level]} ${f.msg}`); }
  else console.log('✅ كله تمام');
  process.exit(flags.length ? 1 : 0);
}

if (require.main === module) main().catch((e) => die(e && e.message ? e.message : String(e)));
module.exports = { render };
