#!/usr/bin/env node
// تقرير بروفة المحاسبة (10.8، DEC-0148 د-1) — بيقرا بس (طلبات GET)، ومابيعدّلش أي حاجة.
// بيشتغل على نسخة البروفة على اللابتوب (سيرفر بنسخة من البيانات الحقيقية)، ويكتب تقرير Markdown **برّه المستودع**:
//   - فحوصات بوابة التفعيل بنتايجها
//   - ميزان المراجعة (متوازن؟) والقوائم المالية (الدخل والميزانية والربحية لكل مركز)
//   - المطابقة: الملخص، وكل طرف فيه فرق مش مفسّر
//   - دفعات الترحيل (الحالات، والمستندات المتخطّاة بأسبابها)، والأرصدة الافتتاحية
// التشغيل:
//   MB_URL=https://127.0.0.1:8443 MB_USER=<مدير مالي> MB_PASS=<...> node tools/ops/gl-rehearsal-report.js <ملف-التقرير.md> [--as-of=YYYY-MM-DD] [--from=YYYY-MM-DD]
//   (أو MB_TOKEN بدل اليوزر والباسورد؛ ولو السيرفر بشهادة داخلية: NODE_EXTRA_CA_CERTS=<ca.crt>). التقرير فيه أسماء وأرصدة حقيقية: ممنوع يتكتب جوه المستودع (الأداة بترفض).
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
  if (!out) die('اكتب مسار ملف التقرير (برّه المستودع)، مثال: node tools/ops/gl-rehearsal-report.js D:\\rehearsal\\report.md');
  if (insideRepo(out)) die('التقرير فيه بيانات حقيقية — ممنوع يتكتب جوه المستودع. اختار مسار برّه المستودع.');
  const base = (process.env.MB_URL || 'http://127.0.0.1:3000').replace(/\/+$/, '');
  let token = process.env.MB_TOKEN || '';
  if (!token) {
    if (!process.env.MB_USER || !process.env.MB_PASS) die('محتاج MB_TOKEN أو MB_USER و MB_PASS');
    const r = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: process.env.MB_USER, password: process.env.MB_PASS }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.accessToken) die(`الدخول فشل (${r.status}) ${j.message || ''}`);
    token = j.accessToken;
  }
  const get = async (u) => {
    const r = await fetch(base + u, { headers: { Authorization: `Bearer ${token}` } }); // GET بس
    const j = await r.json().catch(() => null);
    if (!r.ok) die(`${u} → ${r.status} ${(j && j.message) || ''}`);
    return j;
  };

  const act = await get('/api/v1/gl/activation');
  const opening = await get('/api/v1/gl/opening');
  const openingPosted = (opening.rows || []).find((x) => x.status === 'posted');
  const asOf = opt('as-of') || new Date().toISOString().slice(0, 10);
  const from = opt('from') || (openingPosted && openingPosted.asOf) || `${asOf.slice(0, 4)}-01-01`;
  const [tb, fsx, rc, batches] = await Promise.all([
    get(`/api/v1/gl/reports/trial-balance?to=${asOf}`),
    get(`/api/v1/gl/reports/statements?from=${from}&to=${asOf}`),
    get(`/api/v1/gl/posting/reconciliation?asOf=${asOf}&onlyUnexplained=1`),
    get('/api/v1/gl/posting/batches'),
  ]);

  const L = [];
  const mark = (ok) => (ok ? '✅' : '❌');
  const tbl = (head, rows) => { L.push(`| ${head.join(' | ')} |`, `|${head.map(() => '---').join('|')}|`); for (const r of rows) L.push(`| ${r.map((c) => String(c ?? '').replace(/\|/g, '/')).join(' | ')} |`); L.push(''); };
  L.push('# تقرير بروفة المحاسبة (10.8)', '', `> اتعمل: ${new Date().toISOString()} · السيرفر: ${base} · لحد: ${asOf} · الفترة: ${from} ← ${asOf}`, `> الحالة: **${act.modeLabel}** · جاهز للتفعيل: **${act.ready ? 'أيوه' : 'لأ'}**`, '', '> ⚠️ التقرير فيه بيانات حقيقية — يتحفظ برّه المستودع، ومايتبعتش غير للمدير المالي.', '');
  L.push('## 1. فحوصات البوابة', '');
  tbl(['', 'الفحص', 'التفصيل'], act.gates.map((g) => [mark(g.ok), g.label, g.detail]));
  L.push('## 2. ميزان المراجعة', '', `${mark(tb.balanced)} ${tb.balanced ? 'متوازن' : 'مش متوازن'} — الافتتاحي: مدين ${tb.totals.openDebit} / دائن ${tb.totals.openCredit} · الحركة: مدين ${tb.totals.debit} / دائن ${tb.totals.credit} · الختامي: مدين ${tb.totals.closeDebit} / دائن ${tb.totals.closeCredit} · عدد الحسابات: ${tb.rows.length}`, '');
  L.push('## 3. القوائم المالية', '');
  tbl(['البند', 'المبلغ'], [['إجمالي الإيرادات', fsx.income.revenue.total], ['إجمالي المصروفات', fsx.income.expenses.total], ['صافي الربح / الخسارة', fsx.income.netProfit]]);
  if (fsx.balanceSheet) {
    const b = fsx.balanceSheet;
    tbl(['الميزانية', 'المبلغ'], [['الأصول', b.assets.total], ['الالتزامات', b.liabilities.total], ['حقوق الملكية', b.equity.total], ['ربح لسه ماتقفلش', b.unclosedProfit], ['الالتزامات + حقوق الملكية', b.totalLiabilitiesAndEquity], ['متوازنة', mark(b.balanced)]]);
  }
  tbl(['مركز التكلفة', 'الإيرادات', 'المصروفات', 'الربح'], fsx.byCostCenter.map((r) => [`${r.code} — ${r.name}`, r.revenue, r.expenses, r.profit]));
  L.push('## 4. المطابقة', '', `${mark(rc.reconciled)} ${rc.reconciled ? 'متطابق' : 'فيه فروق مش مفسّرة'}`, '');
  for (const [k, title] of [['suppliers', 'الموردين'], ['people', 'العمالة والموظفين والمعدات']]) {
    const s = rc[k].summary;
    L.push(`### ${title}`, '', `العدد ${s.count} · الفرعي ${s.subledger} · الأستاذ ${s.ledger} · افتتاحي ${s.opening} · مش مترحّل ${s.unposted} · **مش مفسّر ${s.unexplained} (${s.unexplainedCount})** · على الأستاذ من غير طرف ${s.ledgerWithoutParty}`, '');
    if (rc[k].rows.length) tbl(['الطرف', 'الفرعي', 'الأستاذ', 'افتتاحي', 'مش مترحّل', 'مش مفسّر'], rc[k].rows.map((r) => [r.name, r.subledger, r.ledger, r.opening, r.unposted, r.unexplained]));
  }
  L.push('## 5. دفعات الترحيل', '');
  const byStatus = {};
  for (const b of batches.rows || []) byStatus[b.statusLabel || b.status] = (byStatus[b.statusLabel || b.status] || 0) + 1;
  tbl(['الحالة', 'عدد الدفعات'], Object.entries(byStatus));
  const withSkips = (batches.rows || []).filter((b) => b.skippedCount > 0 && b.status !== 'cancelled');
  if (withSkips.length) {
    const reasons = {};
    for (const b of withSkips) for (const s of (await get(`/api/v1/gl/posting/batches/${b.id}`)).skipped || []) reasons[s.reason || s.message || '—'] = (reasons[s.reason || s.message || '—'] || 0) + 1;
    L.push('المستندات المتخطّاة بأسبابها:', '');
    tbl(['السبب', 'العدد'], Object.entries(reasons));
  }
  L.push('## 6. الأرصدة الافتتاحية', '');
  tbl(['التاريخ', 'الحالة'], (opening.rows || []).map((o) => [o.asOf, o.statusLabel || o.status]));
  L.push('## 7. سجل البوابة', '');
  tbl(['الوقت', 'الحدث', 'المرجع', 'بواسطة'], act.log.map((l) => [String(l.at).slice(0, 16).replace('T', ' '), l.kindLabel, l.reference, l.by]));

  fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
  fs.writeFileSync(out, L.join('\n'), 'utf8');
  console.log(`✓ التقرير اتكتب: ${path.resolve(out)} — ${act.gates.filter((g) => g.ok).length}/${act.gates.length} فحص عدّى`);
}
main().catch((e) => die(e && e.stack ? e.stack : String(e)));
