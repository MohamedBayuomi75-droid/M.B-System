// مركز التنبيهات (11.7، DEC-0150 د-9): /app/alerts — الجدول = API، والشريط في اللوحة، وفلتر القاعدة والمستوى، و«فتح» بيفتح المستند نفسه
// (المشروع، وفاتورة المورد، والعامل، والصنف)، والحدود من الإعدادات (حفظ ← التنبيهات بتتحسب من جديد)، والتصدير، والطباعة، والصلاحيات.
// التشغيل: node tests-web/alerts-e2e.js   (محتاج build للسيرفر والواجهة الجديدة + PostgreSQL للاختبار). بيانات تجريبية بس.
'use strict';
const path = require('path');
const fs = require('fs');
const { openWebApp } = require(path.join(__dirname, 'lib/harness'));
const { baseUser, eq, ok, summary } = require(path.join(__dirname, 'lib/lib'));
(async () => {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const shift = (d) => new Date(Date.parse(`${today}T12:00:00Z`) + d * 86400000).toISOString().slice(0, 10);
  const E = (o) => Object.assign({ extraFields: [], attachments: [] }, o);
  const seed = {
    users: [baseUser], schemaVersion: 9,
    projects: [
      E({ id: 'pA', code: 'PRJ-001', name: 'مشروع الشروق', status: 'active', value: 100000, budget: 1000, progress: 40 }),
      E({ id: 'pB', code: 'PRJ-002', name: 'برج النيل', status: 'active', value: 300000, budget: 2000, progress: 10 }),
    ],
    expenses: [
      { id: 'x1', date: today, project: 'مشروع الشروق', amount: 2500, type: 'نثريات', notes: '' },
      { id: 'x2', date: today, project: 'برج النيل', amount: 1900, type: 'نثريات', notes: '' },
    ],
    ledger: {
      suppliers: [E({ id: 'sp1', name: 'مورد الحديد' })],
      invoices: [
        { id: 'i1', supplierId: 'sp1', invoiceNo: 'F-OLD', date: shift(-200), baseValue: 4000, vat: 0, stampDuty: 0, withheld: 0, totalInvoice: 4000, netInvoice: 4000, isReturn: false, attachments: [] },
        { id: 'i2', supplierId: 'sp1', invoiceNo: 'F-NEW', date: shift(-10), baseValue: 1000, vat: 0, stampDuty: 0, withheld: 0, totalInvoice: 1000, netInvoice: 1000, isReturn: false, attachments: [] },
      ],
      payments: [],
    },
    workers: [
      E({ id: 'w1', code: 'WRK-001', name: 'عامل البطاقة المنتهية', status: 'active', workerType: 'temporary', dailyWage: 300, idCardExpiry: shift(-3), departmentId: '__core_workers_temp__', categoryId: '__core_workers_temp__' }),
      E({ id: 'w2', code: 'WRK-002', name: 'عامل البطاقة القريبة', status: 'active', workerType: 'temporary', dailyWage: 300, idCardExpiry: shift(12), departmentId: '__core_workers_temp__', categoryId: '__core_workers_temp__' }),
    ],
    warehouses: { items: [{ id: 'it1', code: 'ITM-0001', name: 'أسمنت', unit: 'شكارة', minQty: 50 }], locations: [{ id: 'l1', name: 'المخزن الرئيسي' }], movements: [] },
  };
  const { browser, page, base: url, errors } = await openWebApp(seed);
  const settle = (ms = 400) => page.waitForTimeout(ms);
  let adminTok = await page.evaluate(() => WebSession.token());
  page.on('request', (r) => { const h = r.headers().authorization; if (h && !r.headers()['x-e2e'] && /\/api\//.test(r.url()) && h.startsWith('Bearer ')) adminTok = h.slice(7); });
  const api = (m, u, body, tok) => page.evaluate(async ([m, u, body, tok]) => {
    const res = await fetch(u, { method: m, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tok, 'x-e2e': '1' }, body: body ? JSON.stringify(body) : undefined });
    let j = null; try { j = await res.json(); } catch (e) { /* */ } return { status: res.status, body: j };
  }, [m, u, body || null, tok || adminTok]);
  const ar = (n) => page.evaluate((n) => (Number(n) || 0).toLocaleString('en-US'), n);
  const rowsOf = () => page.evaluate(() => [...document.querySelectorAll('#alTable tbody tr[data-id]')].map((r) => r.getAttribute('data-id')));
  const card = (k) => page.innerText(`#alCards [data-k="${k}"] .num`).then((s) => s.trim());
  const XLSX = require(path.join(__dirname, '../frontend/public/vendor/xlsx.full.min.js'));
  const alertsResp = () => page.waitForResponse((x) => /\/api\/v1\/alerts(\?|$)/.test(x.url()) && x.request().method() === 'GET');
  const gotoAlerts = async (qs = '') => { await Promise.all([alertsResp(), page.goto(url + '/app/alerts' + qs)]); await page.waitForSelector('#alTable'); await settle(300); };
  const openFrom = async (key) => { await gotoAlerts(); await page.click(`#alTable tr[data-id="${key}"] .al-open`); await settle(900); };

  console.log('[11.7] الشريط في اللوحة = API');
  await page.goto(url + '/app/dashboard'); await page.waitForSelector('.kpi-card'); await page.waitForSelector('#bellBadge .nav-badge'); await settle(300);
  const A = (await api('GET', '/api/v1/alerts')).body;
  ok(Number(await page.innerText('#bellBadge .nav-badge')) >= A.totals.total, 'العدد على الجرس', A.totals.total);
  await page.click('#bellBtn'); await page.waitForSelector('#bellAlerts'); await settle(200);
  ok((await page.innerText('#bellAlerts')).includes(await ar(A.totals.total)) && (await page.innerText('#bellAlerts [data-lvl="danger"]')).includes(await ar(A.totals.danger)), 'العدد وعدد «محتاج تصرف» في القايمة');
  await Promise.all([alertsResp(), page.click('#bellAlerts')]); await page.waitForSelector('#alTable'); await settle(300);
  ok(page.url().includes('/app/alerts'), 'القايمة بتفتح مركز التنبيهات');

  console.log('[11.7] القواعد بالبيانات التجريبية');
  const keys = A.rows.map((x) => x.key);
  for (const k of ['budget:pA', 'budget:pB', 'supplier-age:i1', 'person-doc:workers:w1:idCardExpiry', 'person-doc:workers:w2:idCardExpiry', 'stock-min:it1']) ok(keys.includes(k), `التنبيه ${k}`);
  ok(!keys.includes('supplier-age:i2'), 'فاتورة عمرها 10 أيام مش متأخرة');
  eq(A.rows.find((x) => x.key === 'budget:pA').level, 'danger', 'الشروق تجاوز الميزانية');
  eq(A.rows.find((x) => x.key === 'budget:pB').level, 'warn', 'برج النيل 95% (تحذير)');
  eq(A.rows.find((x) => x.key === 'person-doc:workers:w2:idCardExpiry').level, 'warn', 'بطاقة قربت تنتهي = تحذير');
  const K = Object.fromEntries((await api('GET', '/api/v1/kpis')).body.kpis.map((x) => [x.kpiId, x.values]));
  eq([A.rows.filter((x) => x.rule === 'budget').length, A.rows.filter((x) => x.rule === 'stock-min').length], [K['K-06'].over90, K['K-12'].belowMin], 'الميزانية والمخزون = مؤشرات اللوحة');

  console.log('[11.7] الشاشة = API');
  eq(await rowsOf(), keys, 'الصفوف وبنفس الترتيب (المهم الأول)');
  eq([await card('total'), await card('danger'), await card('warn')], [await ar(A.totals.total), await ar(A.totals.danger), await ar(A.totals.warn)], 'الكروت');
  await Promise.all([alertsResp(), page.click('#alRules [data-rule="budget"]')]); await settle(300);
  eq(await rowsOf(), A.rows.filter((x) => x.rule === 'budget').map((x) => x.key), 'فلتر القاعدة: الميزانية');
  await Promise.all([alertsResp(), page.click('#alCards [data-k="warn"]')]); await settle(300);
  eq(await page.evaluate(() => [...document.querySelectorAll('#alTable tbody tr[data-id]')].every((r) => r.getAttribute('data-level') === 'warn')), true, 'فلتر المستوى: تحذير');
  await Promise.all([alertsResp(), page.click('#alCards [data-k="total"]')]); await settle(300);

  console.log('[11.7] «فتح» بيفتح المستند');
  await openFrom('budget:pA');
  ok(page.url().includes('/app/projects?open=pA'), 'لينك المشروع', page.url());
  await page.waitForSelector('#appModal', { timeout: 8000 });
  ok(/تعديل مشروع/.test(await page.innerText('#appModal .modal-header')), 'المشروع اتفتح');
  await openFrom('supplier-age:i1');
  await page.waitForSelector('.modal-overlay', { timeout: 8000 }); await settle(300);
  ok((await page.innerText('.modal-overlay')).includes('F-OLD'), 'فاتورة المورد اتفتحت');
  await openFrom('person-doc:workers:w1:idCardExpiry');
  await page.waitForSelector('#appModal', { timeout: 8000 });
  ok(/تعديل عامل/.test(await page.innerText('#appModal .modal-header')), 'العامل اتفتح');
  await openFrom('stock-min:it1');
  eq(await page.inputValue('#whSearch'), 'أسمنت', 'المخازن متفلترة على الصنف');

  console.log('[11.7] الحدود من الإعدادات');
  const setTh = async (v) => {
    await gotoAlerts(); await page.click('#alThresholds a'); await page.waitForSelector('#alertsForm #th_supplierAgeDays'); await settle(200);
    const before = await page.inputValue('#th_supplierAgeDays');
    for (const [k, x] of Object.entries(v)) await page.fill('#th_' + k, String(x));
    await Promise.all([page.waitForResponse((x) => /\/api\/v1\/alerts\/thresholds$/.test(x.url()) && x.request().method() === 'PUT'), page.click('#thSave')]); await settle(300);
    return before;
  };
  eq(await setTh({ supplierAgeDays: 300, docSoonDays: 5 }), '90', 'الافتراضي 90 يوم');
  await gotoAlerts();
  const A2 = (await api('GET', '/api/v1/alerts')).body;
  eq(A2.thresholds, { budgetWarnPct: 90, supplierAgeDays: 300, approvalDays: 3, docSoonDays: 5, archiveSoonDays: 30, archiveLaterDays: 60, guaranteeSoonDays: 30, chequeSoonDays: 7, invoiceDueDays: 30 }, 'الحدود اتحفظت');
  const k2 = await rowsOf();
  ok(!k2.includes('supplier-age:i1') && !k2.includes('person-doc:workers:w2:idCardExpiry') && k2.includes('person-doc:workers:w1:idCardExpiry'), 'التنبيهات اتحسبت بالحدود الجديدة', JSON.stringify(k2));
  eq(k2, A2.rows.map((x) => x.key), 'الشاشة = API بعد الحفظ');
  await setTh({ supplierAgeDays: 90, docSoonDays: 30 });
  eq((await api('GET', '/api/v1/alerts')).body.thresholds.supplierAgeDays, 90, 'رجعت للافتراضي');
  await gotoAlerts();

  console.log('[11.7] التصدير والطباعة');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#alExport')]);
  const f = path.join(require('os').tmpdir(), `al-${Date.now()}.xlsx`); await dl.saveAs(f);
  const wb = XLSX.read(fs.readFileSync(f)); fs.unlinkSync(f);
  const aoa = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, defval: '' });
  eq([dl.suggestedFilename(), wb.SheetNames, aoa.length - 3], [`alerts-${today}.xlsx`, ['التنبيهات'], (await rowsOf()).length], 'ملف Excel');
  await page.evaluate(() => { window.__printed = 0; window.print = () => { window.__printed++; }; }); await page.click('#alPrint');
  eq(await page.evaluate(() => window.__printed), 1, 'طباعة');

  console.log('[11.7] الصلاحيات');
  eq((await api('POST', '/api/users', { username: 'al_wh', password: 'Data#User#2026', name: 'أمين المخزن', role: 'warehouse' })).status, 201, 'مستخدم «مخازن»');
  const ctx2 = await browser.newContext({ viewport: { width: 1400, height: 900 }, locale: 'ar-EG' });
  const p2 = await ctx2.newPage();
  await p2.goto(url + '/app/login'); await p2.waitForSelector('input[type="password"]');
  await p2.fill('#username', 'al_wh'); await p2.fill('#password', 'Data#User#2026'); await p2.click('#loginBtn');
  await p2.waitForSelector('#dashFrom', { timeout: 20000 }); await p2.waitForTimeout(500);
  await p2.goto(url + '/app/alerts'); await p2.waitForSelector('#alTable', { timeout: 15000 }); await p2.waitForTimeout(400);
  const off = await p2.evaluate(() => [...document.querySelectorAll('#alRules [data-off]')].map((x) => x.getAttribute('data-rule')));
  const shown = await p2.evaluate(() => [...new Set([...document.querySelectorAll('#alTable tbody tr[data-id]')].map((r) => r.getAttribute('data-rule')))]);
  ok(off.includes('supplier-age') && off.includes('person-doc') && !off.includes('stock-min'), 'القواعد اللي مالوش صلاحية على مصدرها «مش متاحة»', JSON.stringify(off));
  ok(shown.every((r) => !off.includes(r)) && shown.includes('stock-min'), 'التنبيهات من القواعد المتاحة بس', JSON.stringify(shown));
  ok(!(await p2.$('#alThresholds a')), 'مفيش تعديل للحدود');
  await p2.goto(url + '/app/controls'); await p2.waitForTimeout(600); ok(p2.url().includes('/forbidden'), 'الضوابط والنظام: ممنوع');
  await ctx2.close();

  console.log('[11.8] أداة مطابقة البروفة (بتقرا بس): كل مؤشر = تقريره، والتنبيهات = المؤشرات، وأعداد ومجاميع بس برّه المستودع');
  const { spawnSync } = require('child_process');
  const repTool = path.join(__dirname, '../tools/ops/kpi-rehearsal-report.js');
  const repOut = path.join(require('os').tmpdir(), `kpi-rehearsal-${Date.now()}.md`);
  const repEnv = { ...process.env, MB_URL: url, MB_TOKEN: adminTok };
  const rr = spawnSync(process.execPath, [repTool, repOut], { env: repEnv, encoding: 'utf8' });
  eq(rr.status, 0, 'كل فحوصات المطابقة متطابقة' + (rr.status ? ` (${rr.stderr || ''}${fs.existsSync(repOut) ? fs.readFileSync(repOut, 'utf8').split('\n').filter((l) => /❌/.test(l)).join(' | ') : ''})` : ''));
  const rep = fs.readFileSync(repOut, 'utf8');
  ok(/## 1\. /.test(rep) && /✅/.test(rep) && !/❌/.test(rep), 'التقرير فيه المطابقة وكلها ✅');
  ok(!['أسمنت', 'برج النيل', 'عامل البطاقة', 'مشروع الشروق', 'مورد الحديد', 'المخزن الرئيسي'].some((n) => rep.includes(n)), 'التقرير أعداد ومجاميع بس (مفيش أسماء من البيانات)');
  const rr2 = spawnSync(process.execPath, [repTool, path.join(__dirname, '../docs/kpi-rehearsal.md')], { env: repEnv, encoding: 'utf8' });
  ok(rr2.status === 1 && /ممنوع يتكتب جوه المستودع/.test(rr2.stderr) && !fs.existsSync(path.join(__dirname, '../docs/kpi-rehearsal.md')), 'التقرير جوه المستودع: مرفوض');
  fs.rmSync(repOut, { force: true });

  await browser.close();
  summary(errors);
})().catch((e) => { console.error(e); process.exit(1); });
