// صفحة المركز المالي: بتتفتح من القايمة، خمس مجموعات من السيرفر، والكارت بيغيّر التفاصيل.
// التشغيل: node tests-web/position-e2e.js   (محتاج build للسيرفر والواجهة + PostgreSQL للاختبار)
'use strict';
const path = require('path');
const { openWebApp } = require(path.join(__dirname, 'lib/harness'));
const { baseUser, ok, summary, staleReply } = require(path.join(__dirname, 'lib/lib'));

(async () => {
  const { browser, page, base: url, errors } = await openWebApp({ users: [baseUser], schemaVersion: 9 });
  try {
    console.log('[المركز المالي]');
    await page.goto(url + '/app/financial-position');
    await page.waitForSelector('#fpTable');
    ok(/\/accounting\/statements\?view=position$/.test(page.url()), 'الرابط القديم بيوصل لتبويب المركز المالي في القوائم');
    ok((await page.locator('[data-total]').count()) === 5, 'خمس مجموعات');
    ok((await page.locator('.fp-card[data-key="fixed"]').count()) === 1 && (await page.locator('.fp-card[data-key="capital"]').count()) === 1, 'الأصول ورأس المال');
    await page.click('.fp-card[data-key="customers"]');
    await page.waitForSelector('#fpOpen[href$="/client-accounts"]');
    ok(true, 'الكارت بيغيّر التفاصيل واللينك');
    ok((await page.locator('#nav [data-section="accounts"]').count()) === 1, 'قسم الحسابات موجود');
    await staleReply(page, { name: 'المركز المالي: رد تاريخ قديم مايكتبش فوق الأحدث', match: '/api/v1/gl/position/summary', read: '#fpNet', tamper: (b) => ({ ...b, net: '777.000000' }),
      older: () => page.fill('#fpAsOf', '2026-01-31'), newer: () => page.fill('#fpAsOf', '2026-02-28') });
    if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT, fullPage: true });
  } finally { await browser.close(); }
  summary(errors);
})().catch((e) => { console.error(e); process.exit(1); });
