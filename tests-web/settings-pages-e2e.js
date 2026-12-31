// الإعدادات في 3 صفحات: أماكن الصفحات المنقولة وروابطها القديمة، واسم واحد للصفحة في الكارت والعنوان وتبويب المتصفح،
// ونوافذ الضرائب وتواريخها dd/mm/yyyy، وصلاحيات الصفحات متجمّعة وبحثها، وتأكيدات البرنامج بدل المتصفح. بيانات تجريبية بس.
// التشغيل: node tests-web/settings-pages-e2e.js (بناء السيرفر والواجهة + PostgreSQL للاختبار).
'use strict';
const fs = require('fs'), path = require('path');
const { openWebApp } = require(path.join(__dirname, 'lib/harness'));
const { baseUser, eq, ok, summary } = require(path.join(__dirname, 'lib/lib'));
const SHOTS = process.env.SHOTS;
(async () => {
  const { browser, page, base: url, errors } = await openWebApp({ users: [baseUser], schemaVersion: 9 });
  const settle = (ms = 300) => page.waitForTimeout(ms);
  const shot = async (n) => { if (SHOTS) { fs.mkdirSync(SHOTS, { recursive: true }); await page.screenshot({ path: path.join(SHOTS, n + '.png'), fullPage: true }); } };
  let native = 0; page.on('dialog', (d) => { native++; void d.dismiss(); });
  const cards = async (sec) => { await page.goto(url + '/app/' + sec); await page.waitForSelector('.hrh-card, #ahSettings a'); await settle(500); return page.evaluate(() => [...document.querySelectorAll('.hrh-card a[href], a.hrh-card[href], #ahSettings a[href]')].map((a) => a.getAttribute('href').replace(/^\/app/, ''))); };

  console.log('[القوايم] 3 صفحات في الإعدادات، والمنقولة في أقسامها');
  const set = [...new Set(await cards('section/settings'))]; await shot('settings-boards');
  eq(set, ['/settings', '/users', '/controls'], 'قسم الإعدادات');
  ok((await cards('section/accounts')).includes('/accounting/posting'), 'قوالب الترحيل في المحاسبة'); ok((await cards('hr-home')).includes('/job-titles'), 'الوظائف في الموارد البشرية'); ok((await cards('section/warehouses')).includes('/suggestions'), 'الاقتراحات في المخازن والموردون');

  console.log('[الروابط القديمة والأسماء]');
  for (const [from, to] of [['/taxes', '/controls?tab=taxes'], ['/formulas', '/controls'], ['/accounting/posting', '/accounting/posting'], ['/job-titles', '/job-titles'], ['/suggestions', '/suggestions']]) { await page.goto(url + '/app' + from); await page.waitForSelector('.page-title'); await settle(); eq(new URL(page.url()).pathname + new URL(page.url()).search, '/app' + to, from); }
  for (const [p, name] of [['/settings', 'إعدادات الشركة'], ['/users', 'المستخدمون والصلاحيات'], ['/controls', 'الضوابط والنظام'], ['/suggestions', 'الاقتراحات'], ['/job-titles', 'الوظائف'], ['/accounting/posting', 'قوالب الترحيل']]) {
    await page.goto(url + '/app' + p); await page.waitForSelector('.page-title'); await settle(); eq([(await page.innerText('.page-title')).trim(), (await page.title()).includes(name)], [name, true], p + ': نفس الاسم في الصفحة وتبويب المتصفح');
  }

  console.log('[الضرائب] نوافذ وتواريخ');
  await page.goto(url + '/app/controls?tab=taxes'); await page.waitForSelector('#taxEmpty'); await page.click('#taxCodeNew'); await page.fill('#taxCodeForm [name="name"]', 'ضريبة تجريبية'); await page.fill('#taxCodeForm [name="code"]', 'demo-1'); await shot('tax-code'); await page.click('#taxCodeAdd'); await page.waitForSelector('tr[data-code="DEMO-1"]');
  await page.click('#taxVersionNew'); await page.click('#taxVersionAdd'); ok(/مطلوبين/.test(await page.innerText('#taxFormError')), 'ناقص: الرسالة جوه النافذة');
  await page.fill('#taxVersionForm [name="rate"]', '5'); await page.fill('#taxVersionForm [name="from"]', '2027-02-03'); eq(await page.getAttribute('#taxVersionForm [name="from"]', 'data-text'), '03/02/2027', 'خانة التاريخ dd/mm/yyyy');
  await page.click('#taxVersionForm mb-select .mbs-tr'); await page.click('#taxVersionForm .mbs-opt:has-text("فاتورة مورد")'); await page.click('#taxVersionForm .mbs-opt:has-text("مستخلص عميل")'); await page.keyboard.press('Escape'); await page.fill('#taxVersionForm [name="maxBase"]', '1,000'); await page.fill('#taxVersionForm [name="reason"]', 'سبب تجريبي'); await shot('tax-version'); await page.click('#taxVersionAdd'); await page.waitForSelector('tr[data-status="draft"]');
  eq([(await page.innerText('.tax-from')).trim(), (await page.innerText('.tax-to')).trim()], ['03/02/2027', 'مفتوح'], 'السريان في الجدول'); ok(/^5%$/.test((await page.innerText('tr[data-status="draft"] td:nth-child(4)')).trim()), 'النسبة'); await shot('taxes');
  await page.click('[data-act="delete"]'); await page.waitForSelector('#askBox'); await page.click('#askNo'); ok(await page.$('tr[data-status="draft"]'), 'رجوع: المسودة مكانها'); await page.click('[data-act="delete"]'); await page.click('#askYes'); await page.waitForSelector('tr[data-code="DEMO-1"]'); ok(true, 'المسودة اتحذفت بعد التأكيد');

  console.log('[الصلاحيات] متجمّعة بالقسم، والبحث');
  await page.goto(url + '/app/users'); await page.click('#btnAddUser'); await page.waitForSelector('#permMatrix'); const n = await page.locator('#permMatrix tr[data-page]').count(), groups = await page.$$eval('#permMatrix .perm-group', (x) => x.map((r) => r.innerText.trim()));
  ok(groups.length >= 8 && groups.includes('المحاسبة والحسابات') && groups.includes('الموارد البشرية'), 'عناوين الأقسام', groups.join()); await shot('perms');
  await page.check('.perm-cb[data-page="ledger.categories"][data-act="view"]'); await page.fill('#permSearch', 'قوالب'); await settle(150); eq(await page.$$eval('#permMatrix tr[data-page]', (x) => x.map((r) => r.dataset.page)), ['gl.posting'], 'البحث باسم الصفحة');
  await page.fill('#permSearch', 'مفيش كده'); await page.waitForSelector('#permNone'); await page.fill('#permSearch', ''); await settle(150); eq(await page.locator('#permMatrix tr[data-page]').count(), n, 'مسح البحث يرجّع الكل'); ok(await page.isChecked('.perm-cb[data-page="ledger.categories"][data-act="view"]'), 'الاختيار مااتأثرش بالبحث');

  console.log('[العرض] كمبيوتر وتابلت وموبايل');
  for (const [name, w, h] of [['desktop', 1400, 900], ['tablet', 820, 1100], ['mobile', 390, 844]]) {
    await page.setViewportSize({ width: w, height: h });
    for (const u of ['/section/settings', '/settings?tab=forms', '/controls?tab=taxes', '/suggestions', '/job-titles']) { await page.goto(url + '/app' + u); await page.waitForSelector('.page-title, .hrh-card'); await settle(400); const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth); ok(over <= 1, `${name} ${u}`, String(over)); await shot(`p3-${name}${u.replace(/\W+/g, '-')}`); }
  }
  await page.goto(url + '/app/users'); await page.click('#usersTabs [data-panel="sessions"]'); await page.waitForSelector('#sessTable tr[data-session]'); ok(/\b\d{2}\/\d{2}\/\d{4}\b/.test(await page.innerText('#sessTable tr[data-session]')), 'الجلسات: التاريخ dd/mm/yyyy');
  eq(native, 0, 'مفيش نوافذ متصفح');
  await browser.close(); summary(errors);
})().catch((e) => { console.error(e); process.exit(1); });
