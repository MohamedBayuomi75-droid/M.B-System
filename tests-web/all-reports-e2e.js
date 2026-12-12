// التقارير الشاملة (D5): صفحة واحدة بكل التقارير بحسب الصلاحية، مع بحث وتنقّل. بيانات تجريبية بس.
// التشغيل: node tests-web/all-reports-e2e.js (build للسيرفر والواجهة + PostgreSQL).
'use strict';
const path = require('path');
const { openWebApp } = require(path.join(__dirname, 'lib/harness'));
const { baseUser, eq, ok, summary } = require(path.join(__dirname, 'lib/lib'));
(async () => {
  const { browser, page, base: url, errors } = await openWebApp({ users: [baseUser], schemaVersion: 9 });
  const settle = (ms = 400) => page.waitForTimeout(ms);
  await page.goto(url + '/app/all-reports'); await page.waitForSelector('#allReportsPage .ar-card', { timeout: 20000 });
  ok((await page.$$eval('[data-sec]', (x) => x.length)) >= 5, 'الأقسام ظاهرة للمدير');
  ok((await page.$$eval('.ar-card', (x) => x.length)) >= 12, 'كل التقارير ظاهرة للمدير');
  await page.fill('#arSearch', 'مخازن'); await settle();
  const cards = await page.$$eval('.ar-card', (x) => x.map((c) => c.getAttribute('data-path')));
  ok(cards.includes('/reports/warehouses'), 'البحث بيجيب تقارير المخازن');
  ok(!cards.includes('/reports/projects'), 'البحث بيخفي غير المطابق');
  await page.fill('#arSearch', 'zzzz'); await settle();
  ok((await page.textContent('#arEmpty')).includes('مفيش'), 'رسالة لما مفيش نتيجة');
  await page.fill('#arSearch', 'المشاريع'); await settle();
  await page.click('.ar-card[data-path="/reports/projects"]'); await page.waitForURL('**/reports/projects'); 
  ok(page.url().includes('/reports/projects'), 'الضغط فتح التقرير');
  await browser.close();
  summary(errors);
})().catch((e) => { console.error(e); process.exit(1); });
