// تعديلات مخصصة (D6): تبويب الإعدادات ← تعريف خانة ومعاينة ← ظهورها في نموذج العميل ← الإلزام. بيانات تجريبية بس.
// التشغيل: node tests-web/custom-fields-e2e.js (build للسيرفر والواجهة + PostgreSQL).
'use strict';
const path = require('path');
const { openWebApp } = require(path.join(__dirname, 'lib/harness'));
const { baseUser, eq, ok, summary } = require(path.join(__dirname, 'lib/lib'));
(async () => {
  const seed = { users: [baseUser], schemaVersion: 9 };
  const { browser, page, base: url, errors } = await openWebApp(seed);
  const settle = (ms = 500) => page.waitForTimeout(ms);

  console.log('[D6] تعريف خانة من الإعدادات');
  await page.goto(url + '/app/settings'); await page.waitForSelector('.set-tab[data-panel="custom"]', { timeout: 20000 });
  await page.click('.set-tab[data-panel="custom"]'); await page.waitForSelector('#cfTable'); await page.waitForSelector('.cf-ent'); await settle();
  await page.click('#cfAdd'); await page.waitForSelector('.cf-row'); await page.fill('.cf-row:last-child .cf-label', 'رقم السجل التجاري');
  await page.check('.cf-row:last-child .cf-req');
  await settle(300);
  ok((await page.textContent('#cfPreview')).includes('رقم السجل التجاري'), 'المعاينة الحيّة بتعرض الخانة قبل الحفظ');
  await page.click('#cfAdd'); await page.waitForFunction(() => document.querySelectorAll('.cf-row').length === 2); await page.fill('.cf-row:last-child .cf-label', 'التقييم');
  await page.selectOption('.cf-row:last-child .cf-type', 'list'); await settle(200);
  await page.fill('.cf-row:last-child .cf-opts', 'ممتاز، جيد');
  await page.click('#cfSave'); await page.waitForFunction(() => !document.querySelector('.cf-row .cf-label'), null, { timeout: 15000 }).catch(() => {});
  eq(await page.$$eval('.cf-row', (x) => x.length), 2, 'خانتين محفوظين');
  eq(await page.$('.cf-row:first-child .cf-label'), null, 'الاسم بقى ثابت بعد الحفظ');

  console.log('[D6] الخانة في نموذج العميل + الإلزام');
  await page.goto(url + '/app/customers'); await page.waitForSelector('#cusNew'); await settle();
  await page.click('#cusNew'); await page.waitForSelector('#cusExtra [data-extra]');
  ok((await page.textContent('#cusExtra')).includes('رقم السجل التجاري'), 'الخانة ظاهرة في النموذج');
  eq(await page.$$eval('#cusExtra select.ef-value option', (x) => x.length), 3, 'خانة القايمة فيها اختياراتها');
  await page.fill('input[data-field="name"]', 'عميل خانات'); await page.click('#cusSave'); await settle(900);
  ok((await page.textContent('#cusError')).includes('رقم السجل التجاري'), 'الإلزام بيرفض الحفظ برسالة واضحة');
  await page.fill('#cusExtra [data-extra="0"] input', '12345'); await page.click('#cusSave'); await settle(1200);
  eq(await page.$('#cusError'), null, 'اتحفظ بعد ملء الخانة المطلوبة');

  console.log('[D6] نفس الخانات للمشاريع');
  await page.goto(url + '/app/settings'); await page.waitForSelector('.set-tab[data-panel="custom"]', { timeout: 20000 });
  await page.click('.set-tab[data-panel="custom"]'); await page.waitForSelector('.cf-ent[data-ent="projects"]');
  await page.click('.cf-ent[data-ent="projects"]'); await settle(300);
  await page.click('#cfAdd'); await page.waitForSelector('.cf-row'); await page.fill('.cf-row:last-child .cf-label', 'رقم الترخيص');
  await page.click('#cfSave'); await settle(900);
  await page.goto(url + '/app/projects'); await page.waitForSelector('#btnAddProject', { timeout: 20000 }); await settle();
  await page.click('#btnAddProject'); await page.waitForSelector('#appModal');
  await page.waitForFunction(() => (document.querySelector('#appModal') || {}).textContent.includes('رقم الترخيص'), null, { timeout: 8000 });
  ok(true, 'خانة المشروع ظاهرة في نموذج المشروع');
  await browser.close();
  summary(errors.filter((e) => !/status of 400/.test(e)));
})().catch((e) => { console.error(e); process.exit(1); });
