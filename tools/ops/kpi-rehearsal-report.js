#!/usr/bin/env node
// تقرير مطابقة المؤشرات على نسخة البروفة (11.8، DEC-0150 د-12) — بيقرا بس (طلبات GET)، ومابيعدّلش أي حاجة.
// بيشغّل كل مؤشر في لوحة الإدارة ويقارنه بإجمالي التقرير اللي تحته وبعدد التنبيهات، ويكتب **أعداد ومجاميع بس** (مفيش أسماء ولا صفوف)
// في ملف Markdown **برّه المستودع**، ومعاه زمن كل طلب.
// التشغيل:
//   MB_URL=https://127.0.0.1:8443 MB_USER=<المدير> MB_PASS=<...> node tools/ops/kpi-rehearsal-report.js <ملف-التقرير.md> [--from=YYYY-MM-DD] [--to=YYYY-MM-DD]
//   (أو MB_TOKEN بدل اليوزر والباسورد؛ ولو السيرفر بشهادة داخلية: NODE_EXTRA_CA_CERTS=<ca.crt>).
//   شغّله بحساب المدير عشان كل المؤشرات تظهر. الأرقام من بيانات حقيقية: الأداة بترفض تكتب جوه المستودع.
// كود الخروج: 0 لو كل الفحوصات متطابقة، و2 لو فيه فرق (التقرير بيتكتب في الحالتين).
'use strict';
const fs = require('fs');
const path = require('path');

const REPO = path.resolve(__dirname, '../..');
const args = process.argv.slice(2);
const out = args.find((a) => !a.startsWith('--'));
const opt = (n) => (args.find((a) => a.startsWith(`--${n}=`)) || '').split('=')[1] || '';
const die = (m) => { console.error(`✗ ${m}`); process.exit(1); };

function insideRepo(p) {
  const real = (x) => { try { return fs.realpathSync(x); } catch { return path.resolve(x); } };
  const rel = path.relative(real(REPO), path.join(real(path.dirname(path.resolve(p))), path.basename(p)));
  return !rel.startsWith('..') && !path.isAbsolute(rel);
}

async function main() {
  if (!out) die('اكتب مسار ملف التقرير (برّه المستودع)، مثال: node tools/ops/kpi-rehearsal-report.js D:\\rehearsal\\kpi-report.md');
  if (insideRepo(out)) die('التقرير من بيانات حقيقية — ممنوع يتكتب جوه المستودع. اختار مسار برّه المستودع.');
  const base = (process.env.MB_URL || 'http://127.0.0.1:3000').replace(/\/+$/, '');
  let token = process.env.MB_TOKEN || '';
  if (!token) {
    if (!process.env.MB_USER || !process.env.MB_PASS) die('محتاج MB_TOKEN أو MB_USER و MB_PASS');
    const r = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: process.env.MB_USER, password: process.env.MB_PASS }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.accessToken) die(`الدخول فشل (${r.status}) ${j.message || ''}`);
    token = j.accessToken;
  }
  const ms = {};
  /** GET بس؛ الرد null لو مالكش صلاحية (403) */
  const get = async (u) => {
    const t0 = Date.now();
    const r = await fetch(base + u, { headers: { Authorization: `Bearer ${token}` } });
    ms[u.split('?')[0]] = Date.now() - t0;
    const j = await r.json().catch(() => null);
    if (r.status === 403) return null;
    if (!r.ok) die(`${u} → ${r.status} ${(j && j.message) || ''}`);
    return j;
  };
  const p = new URLSearchParams();
  if (opt('from')) p.set('from', opt('from'));
  if (opt('to')) p.set('to', opt('to'));
  const qs = p.toString() ? `?${p}` : '';

  const t0 = Date.now();
  const [kp, fin, appr, al] = await Promise.all([get(`/api/v1/kpis${qs}`), get(`/api/v1/reports/finance${qs}`), get('/api/v1/reports/approvals'), get('/api/v1/alerts')]);
  const dashboardMs = Date.now() - t0;
  if (!kp) die('ماعندكش صلاحية على لوحة الإدارة');
  const [pr, sp, wh, lb, eq] = await Promise.all(['projects', 'suppliers', 'warehouses', 'labor', 'equipment'].map((r) => get(`/api/v1/reports/${r}${qs}`)));
  const K = Object.fromEntries(kp.kpis.map((k) => [k.kpiId, k]));
  const V = (id) => (K[id] && K[id].status !== 'deferred' && K[id].status !== 'forbidden' ? K[id].values : null);
  const rule = (id) => (al ? (al.rules.find((r) => r.id === id) || {}) : {});

  /** [المؤشر، الفحص، قيمة المؤشر، قيمة المصدر، المصدر] — بيتخطّى لو أي طرف مش متاح */
  const checks = [];
  const add = (kpi, label, a, b, src) => { if (a === null || a === undefined || b === null || b === undefined) return; checks.push({ kpi, label, a: String(a), b: String(b), src, ok: String(a) === String(b) || Number(a) === Number(b) }); };
  const v = (id, k) => (V(id) ? V(id)[k] : null);
  const plus = (x, y) => (x === null || x === undefined ? null : (Number(x) + Number(y || 0)).toFixed(2));
  if (pr) {
    const T = pr.totals;
    add('K-01', 'المشاريع', v('K-01', 'total'), T.projects, 'تقرير المشاريع');
    add('K-01', 'النشطة', v('K-01', 'active'), T.active, 'تقرير المشاريع');
    add('K-03', 'الخطوات المتأخرة', v('K-03', 'lateSteps'), T.lateSteps, 'تقرير المشاريع');
    add('K-04', 'المشاريع المتأخرة', v('K-04', 'lateProjects'), T.late, 'تقرير المشاريع');
    add('K-05', 'تكلفة الفترة', v('K-05', 'total'), plus(T.costPeriod, pr.unregistered && pr.unregistered.costPeriod), 'تقرير المشاريع + أسماء مش مسجّلة');
    add('K-06', 'ليها ميزانية', v('K-06', 'withBudget'), T.withBudget, 'تقرير المشاريع');
    add('K-06', 'من حد التحذير', v('K-06', 'over90'), T.warn, 'تقرير المشاريع');
    add('K-06', 'اتجاوزت', v('K-06', 'over100'), T.over, 'تقرير المشاريع');
    add('K-07', 'قيمة العقود', v('K-07', 'value'), T.value, 'تقرير المشاريع');
  }
  if (sp) {
    const T = sp.totals;
    add('K-09', 'رصيد الموردين', v('K-09', 'total'), T.balance, 'تقرير الموردين');
    add('K-10', 'المستحق المفتوح', v('K-10', 'total'), T.openTotal, 'تقرير الموردين');
    add('K-10', 'فواتير مفتوحة', v('K-10', 'invoices'), T.openInvoices, 'تقرير الموردين');
    for (const k of ['invoices', 'invoicesNet', 'payments', 'paid']) add('K-11', k, v('K-11', k), T[k], 'تقرير الموردين');
  }
  if (wh) {
    add('K-12', 'الأصناف', v('K-12', 'items'), wh.totals.items, 'تقرير المخازن');
    add('K-12', 'تحت الحد الأدنى', v('K-12', 'belowMin'), wh.totals.belowMin, 'تقرير المخازن');
  }
  if (lb) {
    add('K-13', 'أيام الحضور', v('K-13', 'attendanceDays'), lb.totals.attendanceDays, 'تقرير العمالة');
    add('K-13', 'سجلات الحضور', v('K-13', 'records'), lb.totals.records, 'تقرير العمالة');
    if (lb.totals.balance) add('K-14', 'إجمالي المستحقات', v('K-14', 'total'), lb.totals.balance.total, 'تقرير العمالة');
  }
  if (eq) {
    add('K-15', 'المعدات', v('K-15', 'total'), eq.totals.total, 'تقرير المعدات');
    add('K-15', 'خارج الخدمة', v('K-15', 'outOfService'), eq.totals.outOfService, 'تقرير المعدات');
  }
  if (fin) {
    add('K-08', 'الإيرادات', v('K-08', 'revenue'), fin.income.revenue, 'لوحة المالية');
    add('K-08', 'المصروفات', v('K-08', 'expenses'), fin.income.expenses, 'لوحة المالية');
    add('K-08', 'صافي الربح', v('K-08', 'profit'), fin.income.netProfit, 'لوحة المالية');
    if (fin.treasuries) add('K-18', 'رصيد الخزاين', v('K-18', 'total'), fin.treasuries.total, 'لوحة المالية');
    if (fin.checks) add('K-19', 'فروق مش مفسّرة', v('K-19', 'unexplained'), fin.checks.unexplained, 'لوحة المالية');
  }
  if (appr) {
    add('K-20', 'مستني اعتمادي', v('K-20', 'pending'), appr.totals.pending, 'الاعتمادات المعلّقة');
    add('K-20', 'متأخر', v('K-20', 'stale'), appr.totals.stale, 'الاعتمادات المعلّقة');
  }
  if (al) {
    if (rule('budget').available) add('K-06', 'تنبيهات الميزانية', v('K-06', 'over90'), rule('budget').count, 'مركز التنبيهات');
    if (rule('approval').available) add('K-20', 'تنبيهات الاعتمادات', v('K-20', 'stale'), rule('approval').count, 'مركز التنبيهات');
    if (rule('project-steps').available) add('K-03', 'تنبيهات الخطوات', v('K-03', 'projects'), rule('project-steps').count, 'مركز التنبيهات');
    if (rule('stock-min').available) add('K-12', 'تنبيهات الأصناف', v('K-12', 'belowMin'), rule('stock-min').count, 'مركز التنبيهات');
  }

  const bad = checks.filter((c) => !c.ok);
  const L = [];
  const tbl = (head, rows) => { L.push(`| ${head.join(' | ')} |`, `|${head.map(() => '---').join('|')}|`); for (const r of rows) L.push(`| ${r.map((c) => String(c ?? '').replace(/\|/g, '/')).join(' | ')} |`); L.push(''); };
  L.push('# تقرير مطابقة المؤشرات على البروفة (11.8)', '',
    `> اتعمل: ${new Date().toISOString()} · السيرفر: ${base} · الفترة: ${kp.filter ? `${kp.filter.from} ← ${kp.filter.to}` : '—'}`,
    `> النتيجة: **${bad.length ? `فيه ${bad.length} فرق` : 'كله متطابق'}** (${checks.length - bad.length}/${checks.length}) · زمن اللوحة كاملة: **${dashboardMs} ms**`, '',
    '> التقرير فيه أعداد ومجاميع بس (مفيش أسماء)، بس برضه من بيانات حقيقية: يتحفظ برّه المستودع.', '');
  L.push('## 1. المطابقة: المؤشر = مصدره', '');
  tbl(['', 'المؤشر', 'الفحص', 'قيمة المؤشر', 'قيمة المصدر', 'المصدر'], checks.map((c) => [c.ok ? '✅' : '❌', c.kpi, c.label, c.a, c.b, c.src]));
  L.push('## 2. حالة المؤشرات', '');
  tbl(['المؤشر', 'الحالة', 'الأرقام'], kp.kpis.map((k) => [k.kpiId, k.status, k.values ? Object.entries(k.values).filter(([, x]) => typeof x !== 'object').map(([n, x]) => `${n}=${x}`).join(' · ') : '—']));
  if (al) {
    L.push('## 3. التنبيهات', '', `الكل ${al.totals.total} · محتاج تصرف ${al.totals.danger} · تحذير ${al.totals.warn}`, '');
    tbl(['القاعدة', 'متاحة', 'العدد', 'محتاج تصرف'], al.rules.map((r) => [r.label, r.available ? 'أيوه' : 'لأ', r.count, r.danger]));
  }
  L.push('## 4. الأزمنة (ms)', '');
  tbl(['الطلب', 'الزمن'], [['اللوحة كاملة (بالتوازي)', dashboardMs], ...Object.entries(ms)]);

  fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
  fs.writeFileSync(out, L.join('\n'), 'utf8');
  console.log(`${bad.length ? '✗' : '✓'} التقرير اتكتب: ${path.resolve(out)} — ${checks.length - bad.length}/${checks.length} متطابق · اللوحة ${dashboardMs} ms`);
  process.exit(bad.length ? 2 : 0);
}
main().catch((e) => die(e && e.stack ? e.stack : String(e)));
