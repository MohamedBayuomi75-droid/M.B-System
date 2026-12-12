// تحسينات العرض: زرار المبالغ المختصرة، فرز الجداول بالضغط على العمود، أزرار الحالة الفاضية. بيانات تجريبية بس.
// التشغيل: node tests-web/ui-enhance-e2e.js (build للسيرفر والواجهة + PostgreSQL).
'use strict';
const path = require('path');
const { openWebApp } = require(path.join(__dirname, 'lib/harness'));
const { baseUser, eq, ok, summary } = require(path.join(__dirname, 'lib/lib'));
(async () => {
  const seed = { users: [baseUser], schemaVersion: 9 };
  const { browser, page, base: url, errors } = await openWebApp(seed);
  const settle = (ms = 500) => page.waitForTimeout(ms);

  console.log('[UI] الحالة الفاضية: زرار إضافة عميل');
  await page.goto(url + '/app/customers'); await page.waitForSelector('#cusNew', { timeout: 20000 }); await settle(800);
  ok(!!(await page.$('#cusEmptyNew')), 'زرار «إضافة» ظاهر في الحالة الفاضية');
  await page.click('#cusEmptyNew'); await page.waitForSelector('#cusSave'); ok(true, 'الزرار بيفتح نموذج الإضافة');

  console.log('[UI] الفرز بالضغط على رأس العمود');
  await page.goto(url + '/app/customers'); await page.waitForSelector('#cusNew'); await settle(500);
  await page.click('#cusNew'); await page.waitForSelector('input[data-field="name"]');
  for (const n of ['ب عميل', 'أ عميل', 'ج عميل']) { await page.fill('input[data-field="name"]', n); await page.click('#cusSave'); await settle(900); if (await page.$('#cusNew')) { /* list */ } else { await page.waitForSelector('#cusNew'); } await page.click('#cusNew'); await page.waitForSelector('input[data-field="name"]'); }
  await page.goto(url + '/app/customers'); await page.waitForSelector('table tbody tr'); await settle(800);
  const names = () => page.$$eval('table tbody tr td:nth-child(2)', (x) => x.map((e) => e.textContent.trim()));
  const th = 'table thead th:nth-child(2)';
  const before = await names();
  await page.click(th); await settle(300);
  const asc = await names();
  eq(asc, [...asc].sort((a, b) => a.localeCompare(b, 'ar')), 'ضغطة أولى = ترتيب تصاعدي');
  await page.click(th); await settle(300);
  const desc = await names();
  eq(desc, [...asc].reverse(), 'ضغطة تانية = تنازلي');
  await page.click(th); await settle(300);
  eq(await names(), before, 'ضغطة تالتة = الترتيب الأصلي');

  console.log('[UI] زرار المبالغ المختصرة');
  ok(!!(await page.$('#compactMoneyBtn')), 'الزرار موجود في الشريط');
  await page.click('#compactMoneyBtn'); await settle(300);
  eq(await page.evaluate(() => localStorage.getItem('uiCompactMoney')), '1', 'الاختيار اتحفظ');
  await page.click('#compactMoneyBtn'); await settle(200);

  eq(errors.filter((e) => !/google|favicon|proxy/i.test(e)).length, 0, 'من غير أخطاء JS');
  await browser.close();
  summary();
})().catch((e) => { console.error(e); process.exit(1); });
