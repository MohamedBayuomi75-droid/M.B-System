// صفحتي المصروفات وتكاليف المشروعات: كروت الفروع من الدليل، ولينك السجلات، وزرار الإضافة بيفتح نافذة الإدخال.
// التشغيل: node tests-web/spend-e2e.js   (محتاج build للسيرفر والواجهة + PostgreSQL للاختبار)
'use strict';
const path = require('path');
const { openWebApp } = require(path.join(__dirname, 'lib/harness'));
const { baseUser, ok, summary, staleReply } = require(path.join(__dirname, 'lib/lib'));

(async () => {
  const seed = { users: [baseUser], schemaVersion: 9, projects: [{ id: 'pA', code: 'PRJ-001', name: 'مشروع الشروق', status: 'active' }] };
  const { browser, page, base: url, errors } = await openWebApp(seed);
  try {
    await page.evaluate(() => fetch('/api/v1/gl/accounts/load-template', { method: 'POST', headers: { authorization: 'Bearer ' + window.__adminToken, 'Idempotency-Key': 'spend-e2e-coa-1' } }));
    console.log('[الرابط القديم للمصروفات]');
    await page.goto(url + '/app/expenses-summary');
    await page.waitForSelector('#expTab-all');
    ok(new URL(page.url()).pathname === '/app/expenses', 'بيتحوّل لصفحة المصروفات');
    console.log('[الرابط القديم لملخص التكاليف]');
    await page.goto(url + '/app/costs-summary');
    await page.waitForSelector('#costSummary');
    ok(new URL(page.url()).pathname === '/app/costs', 'بيتحوّل لصفحة التكاليف');
    await page.click('#costSummary > summary');
    await page.waitForSelector('#costSummary #spTable');
    ok((await page.locator('#costSummary .sp-card[data-fam="512"]').count()) === 1, 'ملخص الفروع جوه صفحة التكاليف');
    await staleReply(page, { name: 'ملخص التكاليف: رد فترة قديمة مايكتبش فوق الأحدث', match: '/api/v1/gl/spend/summary', read: '#spDue', tamper: (b) => ({ ...b, totals: { ...b.totals, due: '777.000000' } }),
      older: () => page.fill('#costSummary #spFrom', '2026-01-01'), newer: () => page.fill('#costSummary #spFrom', '2026-02-01') });
    if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT + 'costs.png', fullPage: true });
    await page.goto(url + '/app/expenses?add=expense');
    await page.waitForSelector('#gxModal');
    ok(true, 'رابط «مصروف جديد» بيفتح نافذة الإدخال');
    await page.goto(url + '/app/expenses?add=cost');
    await page.waitForSelector('#gxModal');
    ok(new URL(page.url()).pathname === '/app/costs', 'رابط التكلفة القديم بيروح للتكاليف');
  } finally { await browser.close(); }
  summary(errors);
})().catch((e) => { console.error(e); process.exit(1); });
