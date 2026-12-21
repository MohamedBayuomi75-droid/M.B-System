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
  await page.click('#whoami'); await page.waitForSelector('#compactMoneyBtn');
  ok(!!(await page.$('#compactMoneyBtn')), 'الزرار موجود في قايمة الحساب');
  await page.click('#compactMoneyBtn'); await settle(300);
  eq(await page.evaluate(() => localStorage.getItem('uiCompactMoney')), '1', 'الاختيار اتحفظ');
  await page.click('#compactMoneyBtn'); await settle(200);


  console.log('[UI2] بحث شامل في الهيدر');
  await page.goto(url + '/app/customers'); await page.waitForSelector('#gSearch'); await settle(300);
  await page.fill('#gSearch', 'ج'); await settle(600);
  eq(await page.$('#gsPop'), null, 'حرف واحد = مفيش بحث');
  await page.fill('#gSearch', 'عميل'); await page.waitForSelector('#gsPop .gs-grp[data-type="customers"] .gs-item', { timeout: 10000 });
  ok((await page.textContent('#gsPop')).includes('أ عميل'), 'النتايج فيها العملاء');
  await page.fill('#gSearch', 'zzzz-لا-يوجد'); await page.waitForSelector('#gsEmpty', { timeout: 10000 }); ok(true, 'رسالة «مفيش نتايج»');
  await page.fill('#gSearch', 'عميل'); await page.waitForSelector('#gsPop .gs-item'); await page.click('#gsPop .gs-grp[data-type="customers"] .gs-item');
  await page.waitForURL('**/app/customers'); ok(true, 'الضغط على نتيجة بيفتح صفحتها');

  console.log('[UI2] مفضلة التقارير');
  await page.goto(url + '/app/all-reports'); await page.waitForSelector('#allReportsPage .ar-star'); await settle(300);
  eq(await page.$('#arFavs'), null, 'مفيش مفضلة في الأول');
  await page.click('.ar-star[data-star="/reports/projects"]'); await settle(200);
  ok(!!(await page.$('#arFavs [data-path="/reports/projects"]')), 'التقرير ظهر في المفضلة');
  await page.reload(); await page.waitForSelector('#arFavs'); ok(true, 'المفضلة بتفضل بعد التحديث');
  await page.click('.ar-star[data-star="/reports/projects"]'); await settle(200);
  eq(await page.$('#arFavs'), null, 'اتشالت من المفضلة');

  console.log('[UI2] حفظ فلتر التقرير');
  await page.goto(url + '/app/reports/projects'); await page.waitForSelector('#fSave', { timeout: 15000 }); await settle(500);
  ok(await page.$eval('#fLoad', (b) => b.disabled), 'زرار «المحفوظ» مقفول قبل الحفظ');
  await page.check('#prActiveOnly').catch(() => {});
  await page.click('#fSave'); await settle(200);
  ok(!(await page.$eval('#fLoad', (b) => b.disabled)), 'اتفعّل بعد الحفظ');
  eq(!!(await page.evaluate(() => localStorage.getItem('rptFilter:/reports/projects'))), true, 'الفلتر اتحفظ في المتصفح');

  console.log('[UI2] كروت الموبايل');
  await page.setViewportSize({ width: 390, height: 800 });
  await page.goto(url + '/app/customers'); await page.waitForSelector('#cusTable tbody tr[data-id], #cusTable tbody tr'); await settle(800);
  eq(await page.$eval('#cusTable tbody tr', (r) => getComputedStyle(r).display), 'block', 'الصف بقى كارت على الموبايل');
  eq(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), true, 'مفيش سحب بالعرض');

  eq(errors.filter((e) => !/google|favicon|proxy/i.test(e)).length, 0, 'من غير أخطاء JS');
  await browser.close();
  summary();
})().catch((e) => { console.error(e); process.exit(1); });
