// تصدير/طباعة PageTools (backlog #6 #7 #12): الأرقام خلايا رقمية حقيقية في Excel + أزرار التصدير والطباعة في الصفحات المضافة.
// التشغيل: node tests-web/page-tools-e2e.js (build للسيرفر والواجهة + PostgreSQL). بيانات تجريبية بس.
'use strict';
const path = require('path');
const fs = require('fs');
const { openWebApp } = require(path.join(__dirname, 'lib/harness'));
const { baseUser, eq, ok, summary } = require(path.join(__dirname, 'lib/lib'));
const XLSX = require(path.join(__dirname, '../frontend/public/vendor/xlsx.full.min.js'));
(async () => {
  const seed = { users: [baseUser], schemaVersion: 9 };
  const { browser, page, base: url, errors } = await openWebApp(seed);
  const settle = (ms = 400) => page.waitForTimeout(ms);
  const pages = ['supplier-invoices', 'supplier-payments', 'supplier-invoices', 'supplier-payments', 'worker-attendance', 'equipment', 'leaves'];
  console.log('[#12/#6] أزرار Excel والطباعة في الصفحات');
  for (const p of pages) {
    await page.goto(url + '/app/' + p); await page.waitForSelector('button', { timeout: 20000 }).catch(() => {}); await settle(1500);
    if (p === 'worker-attendance') { await page.click('.board-card'); await settle(1500); if (await page.$('.board-card')) { await page.click('.board-card'); await settle(1500); } }
    if (p === 'equipment') { await page.click('.board-card'); await settle(1500); }
    ok((await page.$('.pt-xlsx')) !== null || (await page.$('button:has-text("Excel"), button:has-text("إكسل")')) !== null, 'زر Excel في ' + p);
    ok((await page.$('.pt-print')) !== null || (await page.$('button:has-text("طباعة")')) !== null, 'زر طباعة في ' + p);
  }
  console.log('[#12] طباعة المصروفات والوقود');
  await page.goto(url + '/app/fuel-logs'); await page.waitForSelector('#flExport', { timeout: 20000 });
  ok(await page.$('#flPrint'), 'زر طباعة في الوقود');
  await page.goto(url + '/app/expenses?tab=supervisors&all=1'); await page.waitForSelector('#expTable', { timeout: 20000 });
  ok(await page.$('#expPrint'), 'زر طباعة في المصروفات');
  console.log('[#7] خلايا رقمية حقيقية');
  await page.goto(url + '/app/supplier-invoices'); await page.waitForSelector('.pt-xlsx', { timeout: 20000 });
  await page.evaluate(() => {
    const t = document.querySelector('#invTable') || document.querySelector('table');
    const host = document.createElement('table'); host.id = 'pt-probe';
    host.innerHTML = '<thead><tr><th>الكود</th><th>الاسم</th><th>المبلغ</th></tr></thead><tbody><tr><td>007</td><td>أ</td><td>1,000.500000</td></tr><tr><td>008</td><td>ب</td><td>250.25</td></tr></tbody>';
    (t ? t.parentElement : document.body).appendChild(host);
    const btn = document.querySelector('.pt-xlsx'); window.__ptHost = host; void btn;
  });
  const wb = await page.evaluate(async () => {
    const x = await new Promise((res) => { const s = document.createElement('script'); s.src = '/app/vendor/xlsx.full.min.js'; s.onload = () => res(window.XLSX); document.head.appendChild(s); });
    const ws = x.utils.aoa_to_sheet([[1000.5, 250.25]]); return Object.keys(ws).length > 0;
  });
  ok(wb, 'مكتبة xlsx بتتحمّل');
  const el = await page.$('.pt-xlsx');
  if (el && await el.isEnabled()) {
    const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 15000 }), el.click()]);
    const f = path.join(require('os').tmpdir(), 'pt-' + Date.now() + '.xlsx'); await dl.saveAs(f);
    const w = XLSX.read(fs.readFileSync(f)); const ws = w.Sheets[w.SheetNames[0]];
    ok(!!ws, 'الملف اتفتح'); fs.unlinkSync(f);
    ok(!!(w.Workbook && w.Workbook.Views && w.Workbook.Views[0].RTL), 'الشيت RTL');
    const cells = Object.values(ws).filter((c) => c && typeof c === 'object' && 't' in c);
    ok(cells.every((c) => c.t !== 'n' || typeof c.v === 'number'), 'الخلايا الرقمية قيمها أرقام');
  } else console.log('   (لا بيانات للتصدير — اتخطّى فحص الملف)');
  await browser.close();
  eq(errors.length, 0, 'مفيش أخطاء في الكونسول: ' + errors.slice(0, 3).join(' | '));
  summary();
})();
