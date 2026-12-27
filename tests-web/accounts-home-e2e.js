// صفحة قسم المحاسبة: شريط الإعدادات، 4 أرقام من السيرفر، تنبيه غير المرحّل، و9 شاشات بروابطها.
// التشغيل: node tests-web/accounts-home-e2e.js   (محتاج build للسيرفر والواجهة + PostgreSQL للاختبار)
'use strict';
const path = require('path');
const { openWebApp } = require(path.join(__dirname, 'lib/harness'));
const { baseUser, ok, summary } = require(path.join(__dirname, 'lib/lib'));

(async () => {
  const seed = { users: [baseUser], schemaVersion: 9, projects: [{ id: 'pA', code: 'PRJ-001', name: 'مشروع الشروق', status: 'active' }] };
  const { browser, page, base: url, errors } = await openWebApp(seed);
  try {
    await page.goto(url + '/app/section/accounts');
    await page.waitForSelector('#ahNumbers');
    ok((await page.locator('#ahSettings a').count()) === 3, 'شريط الإعدادات: 3 روابط');
    ok((await page.locator('#ahNumbers [data-num]').count()) === 4, '4 أرقام');
    ok(!/[٠-٩]/.test(await page.innerText('app-accounts-home')) && /ج\.م/.test(await page.innerText('#ahNumbers')), 'أرقام اللوحة إنجليزي');
    if (process.env.OUT) { await page.waitForTimeout(900); await page.screenshot({ path: path.join(process.env.OUT, 'home.png'), fullPage: true }); }
    ok((await page.locator('#sectionBoards [data-screen]').count()) === 9, '9 شاشات');
    for (const s of ['expenses', 'banks', 'parties', 'costs', 'revenue', 'assets', 'journals', 'ledger', 'statements']) {
      const href = await page.getAttribute(`[data-screen="${s}"] h3 a`, 'href');
      ok(!!href && href.startsWith('/app/'), 'رابط شاشة ' + s);
    }
    await page.click('[data-screen="expenses"] h3 a');
    await page.waitForSelector('#expensesPage');
    ok(new URL(page.url()).pathname === '/app/expenses', 'المصروفات بتفتح');
  } finally { await browser.close(); }
  summary(errors);
})().catch((e) => { console.error(e); process.exit(1); });
