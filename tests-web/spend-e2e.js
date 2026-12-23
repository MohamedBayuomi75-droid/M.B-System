// صفحتي المصروفات وتكاليف المشروعات: كروت الفروع من الدليل، ولينك السجلات، وزرار الإضافة بيفتح نافذة الإدخال.
// التشغيل: node tests-web/spend-e2e.js   (محتاج build للسيرفر والواجهة + PostgreSQL للاختبار)
'use strict';
const path = require('path');
const { openWebApp } = require(path.join(__dirname, 'lib/harness'));
const { baseUser, ok, summary } = require(path.join(__dirname, 'lib/lib'));

(async () => {
  const seed = { users: [baseUser], schemaVersion: 9, projects: [{ id: 'pA', code: 'PRJ-001', name: 'مشروع الشروق', status: 'active' }] };
  const { browser, page, base: url, errors } = await openWebApp(seed);
  try {
    await page.evaluate(() => fetch('/api/v1/gl/accounts/load-template', { method: 'POST', headers: { authorization: 'Bearer ' + window.__adminToken, 'Idempotency-Key': 'spend-e2e-coa-1' } }));
    console.log('[الرابط القديم للمصروفات]');
    await page.goto(url + '/app/expenses-summary');
    await page.waitForSelector('#expSummary');
    ok(new URL(page.url()).pathname === '/app/expenses', 'بيتحوّل لصفحة المصروفات');
    await page.click('#expSummary > summary');
    await page.waitForSelector('#expSummary #spTable');
    ok((await page.locator('#expSummary .sp-card[data-fam="61"]').count()) === 1, 'ملخص الفروع جوه صفحة المصروفات');
    console.log('[الرابط القديم لملخص التكاليف]');
    await page.goto(url + '/app/costs-summary');
    await page.waitForSelector('#costSummary');
    ok(new URL(page.url()).pathname === '/app/costs', 'بيتحوّل لصفحة التكاليف');
    await page.click('#costSummary > summary');
    await page.waitForSelector('#costSummary #spTable');
    ok((await page.locator('#costSummary .sp-card[data-fam="512"]').count()) === 1, 'ملخص الفروع جوه صفحة التكاليف');
    if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT + 'costs.png', fullPage: true });
    await page.goto(url + '/app/expenses?add=expense');
    await page.waitForSelector('#gxModal');
    ok(true, 'رابط «مصروف جديد» بيفتح نافذة الإدخال');
  } finally { await browser.close(); }
  summary(errors);
})().catch((e) => { console.error(e); process.exit(1); });
