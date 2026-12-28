// تقارير الموردين والمخازن (11.4، DEC-0150 د-10): /app/reports/suppliers و/app/reports/warehouses — الجدول والإجمالي = API (= مؤشرات اللوحة K-09…K-12)،
// واللينكات من اللوحة بنفس الفترة، والفلاتر، والتصدير Excel (الأرقام كأرقام)، والطباعة، والصلاحيات.
// التشغيل: node tests-web/supplier-warehouse-reports-e2e.js   (محتاج build للسيرفر والواجهة الجديدة + PostgreSQL للاختبار). بيانات تجريبية بس.
'use strict';
const path = require('path');
const fs = require('fs');
const { openWebApp } = require(path.join(__dirname, 'lib/harness'));
const { baseUser, eq, ok, summary, staleReply } = require(path.join(__dirname, 'lib/lib'));
(async () => {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const shift = (d) => new Date(Date.parse(`${today}T12:00:00Z`) + d * 86400000).toISOString().slice(0, 10);
  const month1 = `${today.slice(0, 7)}-01`;
  const E = (o) => Object.assign({ extraFields: [], attachments: [] }, o);
  const seed = {
    users: [baseUser], schemaVersion: 9,
    ledger: {
      suppliers: [E({ id: 'sp1', name: 'مورد الحديد' }), E({ id: 'sp2', name: 'مورد الرمل' }), E({ id: 'sp3', name: 'مورد قديم' })],
      invoices: [
        { id: 'i1', supplierId: 'sp1', invoiceNo: 'F-1', date: shift(-10), baseValue: 1000, vat: 0, stampDuty: 0, withheld: 0, totalInvoice: 1000, netInvoice: 1000, isReturn: false, attachments: [] },
        { id: 'i2', supplierId: 'sp1', invoiceNo: 'F-2', date: shift(-120), baseValue: 4000, vat: 0, stampDuty: 0, withheld: 0, totalInvoice: 4000, netInvoice: 4000, isReturn: false, attachments: [] },
        { id: 'i3', supplierId: 'sp2', invoiceNo: 'R-1', date: shift(-45), baseValue: 600, vat: 0, stampDuty: 0, withheld: 0, totalInvoice: 600, netInvoice: 600, isReturn: false, attachments: [] },
      ],
      payments: [{ id: 'y1', supplierId: 'sp1', date: shift(-3), amount: 400, direction: 'pay', invoiceId: 'i1', method: 'نقدي' }],
    },
    warehouses: {
      items: [{ id: 'it1', code: 'ITM-0001', name: 'أسمنت', unit: 'شكارة', minQty: 50 }, { id: 'it2', code: 'ITM-0002', name: 'رمل', unit: 'م3', minQty: 0 }],
      locations: [{ id: 'l1', name: 'المخزن الرئيسي' }, { id: 'l2', name: 'مخزن الموقع' }],
      movements: [
        { id: 'MV-0001', type: 'in', itemId: 'it1', locationId: 'l1', qty: 20, date: shift(-2) },
        { id: 'MV-0002', type: 'transfer', itemId: 'it1', locationId: 'l1', toLocationId: 'l2', qty: 5, date: shift(-1) },
        { id: 'MV-0003', type: 'in', itemId: 'it2', locationId: 'l1', qty: 9, date: shift(-100) },
      ],
    },
  };
  const { browser, page, base: url, errors } = await openWebApp(seed);
  const settle = (ms = 400) => page.waitForTimeout(ms);
  let adminTok = await page.evaluate(() => WebSession.token());
  page.on('request', (r) => { const h = r.headers().authorization; if (h && /\/api\//.test(r.url()) && h.startsWith('Bearer ')) adminTok = h.slice(7); });
  const api = (m, u, body, tok) => page.evaluate(async ([m, u, body, tok]) => {
    const res = await fetch(u, { method: m, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tok }, body: body ? JSON.stringify(body) : undefined });
    let j = null; try { j = await res.json(); } catch (e) { /* */ } return { status: res.status, body: j };
  }, [m, u, body || null, tok || adminTok]);
  const ids = (t) => page.evaluate((t) => [...document.querySelectorAll(`${t} tbody tr[data-id]`)].map((r) => r.getAttribute('data-id')), t);
  const money = (n) => page.evaluate((n) => (n === null || n === undefined ? '—' : (Number(n) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })), n);
  const card = (c, k) => page.innerText(`${c} [data-k="${k}"] .num`).then((s) => s.trim());
  const XLSX = require(path.join(__dirname, '../frontend/public/vendor/xlsx.full.min.js'));
  const download = async (btn) => {
    const [dl] = await Promise.all([page.waitForEvent('download'), page.click(btn)]);
    const f = path.join(require('os').tmpdir(), `rep-${Date.now()}.xlsx`); await dl.saveAs(f);
    const wb = XLSX.read(fs.readFileSync(f)); fs.unlinkSync(f);
    return { name: dl.suggestedFilename(), sheets: wb.SheetNames, aoa: XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, defval: '' }) };
  };

  console.log('[11.4] اللينكات من اللوحة بنفس الفترة');
  await page.goto(url + '/app/dashboard?tab=sup'); await page.waitForSelector('.kpi-card'); await settle(300);
  ok(await page.isVisible('#dashSupReport'), 'لينك «تقرير الموردين» في تبويب الموردين');
  await page.goto(url + '/app/dashboard?tab=stock'); await page.waitForSelector('.kpi-card'); await settle(300);
  ok(await page.isVisible('#dashWhReport'), 'لينك «تقرير المخازن» في تبويب المخازن');
  await page.goto(url + '/app/dashboard?tab=sup'); await page.waitForSelector('.kpi-card'); await settle(300);
  await page.fill('#dashFrom', shift(-60)); await Promise.all([page.waitForResponse((x) => /\/api\/v1\/kpis\?/.test(x.url()) && x.url().includes('from=' + shift(-60))), page.click('#dashApply')]); await settle(300);
  await Promise.all([page.waitForResponse((x) => /\/api\/v1\/reports\/suppliers/.test(x.url())), page.click('#dashSupReport')]);
  await page.waitForSelector('#srTable'); await settle(400);
  eq([await page.inputValue('#srFrom'), await page.inputValue('#srTo')], [shift(-60), today], 'تقرير الموردين: نفس فترة اللوحة');

  console.log('[11.4] تقرير الموردين = السيرفر = مؤشرات اللوحة');
  const S = (await api('GET', `/api/v1/reports/suppliers?from=${shift(-60)}&to=${today}`)).body;
  const K = Object.fromEntries((await api('GET', `/api/v1/kpis?from=${shift(-60)}&to=${today}`)).body.kpis.map((x) => [x.kpiId, x.values]));
  eq(await ids('#srTable'), S.rows.map((x) => x.supplierId), 'نفس الموردين وبنفس الترتيب');
  eq([S.totals.balance, S.totals.openTotal, S.totals.aging.d90p, S.totals.invoicesNet, S.totals.paid], [K['K-09'].total, K['K-10'].total, K['K-10'].d90p, K['K-11'].invoicesNet, K['K-11'].paid], 'الإجمالي = K-09/K-10/K-11');
  eq([S.totals.openTotal, S.totals.aging.d0_30, S.totals.aging.d31_60, S.totals.aging.d90p], ['5200.00', '600.00', '600.00', '4000.00'], 'البيانات التجريبية بتطلع أرقام (مش أصفار)');
  eq([await card('#srCards', 'balance'), await card('#srCards', 'd90p'), await card('#srCards', 'paid')], [await money(S.totals.balance), await money(S.totals.aging.d90p), await money(S.totals.paid)], 'الكروت = السيرفر');
  const sp1 = S.rows.find((x) => x.supplierId === 'sp1');
  eq([sp1.aging.d0_30, sp1.aging.d90p, sp1.oldestDays, sp1.paid], ['600.00', '4000.00', 120, '400.00'], 'مورد الحديد: الأعمار والمدفوع');
  await page.check('#srOpenOnly'); await settle(200);
  ok(!(await ids('#srTable')).includes('sp3'), '«اللي عليهم مستحقات بس» بتخفي المورد اللي مالوش حاجة');
  const sx = await download('#srExport');
  eq([sx.name, sx.sheets], [`suppliers-report-${shift(-60)}-${today}.xlsx`, ['الموردين']], 'ملف Excel: الاسم والشيت');
  const sh = sx.aoa[2], sb = sx.aoa.slice(3, -1), st = sx.aoa[sx.aoa.length - 1];
  const sci = sh.indexOf('المستحق');
  eq([sb.length, typeof sb[0][sci], st[0], st[sci]], [(await ids('#srTable')).length, 'number', 'الإجمالي', Number(S.totals.openTotal)], 'الصفوف المعروضة، والأرقام كأرقام، والإجمالي = السيرفر');
  await page.evaluate(() => { window.__printed = 0; window.print = () => { window.__printed++; }; });
  await page.click('#srPrint'); eq(await page.evaluate(() => window.__printed), 1, 'طباعة تقرير الموردين');
  const srPick = async (d) => { await page.fill('#srFrom', d); await page.click('#srApply'); };
  await staleReply(page, { name: 'تقرير الموردين: رد فترة قديمة مايكتبش فوق الأحدث', match: '/api/v1/reports/suppliers', read: '#srCards', older: () => srPick(today), newer: () => srPick(shift(-60)) });

  console.log('[11.4] تقرير المخازن = السيرفر = K-12');
  await page.goto(url + '/app/dashboard?tab=stock'); await page.waitForSelector('.kpi-card'); await settle(300);
  await Promise.all([page.waitForResponse((x) => /\/api\/v1\/reports\/warehouses/.test(x.url())), page.click('#dashWhReport')]);
  await page.waitForSelector('#wrTable tbody tr[data-id]'); await settle(400);
  eq([await page.inputValue('#wrFrom'), await page.inputValue('#wrTo')], [month1, today], 'تقرير المخازن: فترة اللوحة (الشهر الحالي)');
  const W = (await api('GET', `/api/v1/reports/warehouses?from=${month1}&to=${today}`)).body;
  const K12 = (await api('GET', `/api/v1/kpis?ids=K-12&from=${month1}&to=${today}`)).body.kpis[0].values;
  eq([W.totals.items, W.totals.belowMin, W.totals.movements], [K12.items, K12.belowMin, K12.movements], 'الإجمالي = K-12');
  eq(await ids('#wrTable'), W.rows.map((x) => x.id), 'نفس الأصناف');
  eq(await page.getAttribute('#wrTable tr[data-id="it1"]', 'data-below'), 'true', 'الأسمنت تحت الحد الأدنى');
  eq(W.rows.find((x) => x.id === 'it1').shortage, 30, 'العجز = الحد − الرصيد');
  await page.check('#wrBelowOnly'); await settle(200);
  eq(await ids('#wrTable'), ['it1'], '«تحت الحد الأدنى بس»');
  await page.uncheck('#wrBelowOnly');
  await page.selectOption('#wrLocation', 'l2'); await page.fill('#wrFrom', shift(-30));
  await Promise.all([page.waitForResponse((x) => /\/api\/v1\/reports\/warehouses\?.*locationId=l2/.test(x.url())), page.click('#wrApply')]); await settle(300);
  ok(/مخزن الموقع/.test(await page.innerText('#wrFilter')), 'اسم المخزن في الفلتر');
  const W2 = (await api('GET', `/api/v1/reports/warehouses?from=${shift(-30)}&to=${today}&locationId=l2`)).body;
  const r2 = W2.rows.find((x) => x.id === 'it1');
  eq([r2.trIn, r2.closing, r2.qty], [5, 5, 5], 'مخزن الموقع: التحويل الوارد وآخر المدة = الرصيد');
  const wx = await download('#wrExport');
  eq([wx.name, wx.sheets], [`warehouses-report-${shift(-30)}-${today}.xlsx`, ['المخازن']], 'ملف Excel المخازن');
  const wh = wx.aoa[2], wrow = wx.aoa.slice(3).find((r) => r[0] === 'ITM-0001');
  eq([wh.includes('تحويل وارد'), wrow[wh.indexOf('تحويل وارد')], typeof wrow[wh.indexOf('آخر المدة')]], [true, 5, 'number'], 'أعمدة التحويل بمخزن معيّن، والكميات كأرقام');
  await page.evaluate(() => { window.__printed = 0; window.print = () => { window.__printed++; }; });
  await page.click('#wrPrint'); eq(await page.evaluate(() => window.__printed), 1, 'طباعة تقرير المخازن');
  const wrPick = async (l) => { await page.selectOption('#wrLocation', l); await page.click('#wrApply'); };
  await staleReply(page, { name: 'تقرير المخازن: رد مخزن قديم مايكتبش فوق الأحدث', match: '/api/v1/reports/warehouses', read: '#wrTable', older: () => wrPick('l1'), newer: () => wrPick('l2') });

  console.log('[11.4] الصلاحيات');
  eq((await api('POST', '/api/users', { username: 'rep4_wh', password: 'Data#User#2026', name: 'أمين المخزن', role: 'warehouse' })).status, 201, 'مستخدم «مخازن»');
  const ctx2 = await browser.newContext({ viewport: { width: 1400, height: 900 }, locale: 'ar-EG' });
  const p2 = await ctx2.newPage();
  await p2.goto(url + '/app/login'); await p2.waitForSelector('input[type="password"]');
  await p2.fill('#username', 'rep4_wh'); await p2.fill('#password', 'Data#User#2026'); await p2.click('#loginBtn');
  await p2.waitForSelector('.kpi-card', { timeout: 20000 }); await p2.goto(url + '/app/dashboard?tab=stock'); await p2.waitForSelector('.kpi-card', { timeout: 20000 }); await p2.waitForTimeout(500);
  ok(await p2.isVisible('#dashWhReport') && !(await p2.$('#dashSupReport')), 'أمين المخزن: لينك المخازن أيوه، والموردين لأ');
  await p2.goto(url + '/app/reports/suppliers'); await p2.waitForSelector('#srError', { timeout: 15000 });
  ok(/صلاحية/.test(await p2.innerText('#srError')) && !(await p2.$('#srTable')), 'تقرير الموردين: رسالة «ماعندكش صلاحية» ومفيش أرقام');
  await p2.goto(url + '/app/reports/warehouses'); await p2.waitForSelector('#wrTable', { timeout: 15000 });
  ok(true, 'تقرير المخازن بيفتح له');
  await ctx2.close();

  await browser.close();
  summary(errors);
})().catch((e) => { console.error(e); process.exit(1); });
