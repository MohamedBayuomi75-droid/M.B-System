// صفحة الإيرادات: «الإيرادات» في القايمة بتفتحها، الأرقام والكروت من السيرفر، ولينكات صفحات العملاء موجودة.
// التشغيل: node tests-web/revenue-e2e.js   (محتاج build للسيرفر والواجهة + PostgreSQL للاختبار)
'use strict';
const path = require('path');
const { openWebApp } = require(path.join(__dirname, 'lib/harness'));
const { baseUser, ok, summary, staleReply } = require(path.join(__dirname, 'lib/lib'));

(async () => {
  const seed = { users: [baseUser], schemaVersion: 9, projects: [{ id: 'pA', code: 'PRJ-001', name: 'مشروع الشروق', status: 'active' }] };
  const { browser, page, base: url, errors } = await openWebApp(seed);
  try {
    console.log('[الإيرادات]');
    await page.goto(url + '/app/revenue');
    await page.waitForSelector('#rvTable', { timeout: 15000 }).catch(async (e) => { console.log(page.url(), (await page.innerText('body')).slice(0, 600)); throw e; });
    ok((await page.locator('.rv-card').count()) === 6, 'كارت «الكل» وخمس مصادر');
    ok((await page.locator('#rvProject option').count()) === 2, 'فلتر المشروعات من السيرفر');
    ok((await page.locator('#rvTable tbody tr').count()) === 1, 'من غير بيانات: سطر «مفيش إيرادات»');
    await page.click('.rv-card[data-fam="413"]');
    await page.waitForSelector('.rv-card[data-fam="413"][aria-pressed="true"]');
    ok((await page.getAttribute('.rv-card[data-fam="413"]', 'aria-pressed')) === 'true', 'الكارت بيفلتر');
    await page.click('#rvAdd');
    await page.waitForSelector('#rvAddMenu a');
    ok((await page.locator('#rvAddMenu a').count()) === 3, 'إيراد جديد: مستخلص، تحصيل، قيد');
    ok((await page.locator('.rv-links a').count()) === 4, 'لينكات صفحات العملاء');
    await staleReply(page, { name: 'الإيرادات: رد فترة قديمة مايكتبش فوق الأحدث', match: '/api/v1/gl/revenue/summary', read: '#rvDue', tamper: (b) => ({ ...b, totals: { ...b.totals, due: '777.000000' } }),
      older: () => page.fill('#rvFrom', '2026-01-01'), newer: () => page.fill('#rvFrom', '2026-02-01') });
    if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT, fullPage: true });
  } finally { await browser.close(); }
  summary(errors);
})().catch((e) => { console.error(e); process.exit(1); });
