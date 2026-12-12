// استيراد Excel (D4): رفع ملف حقيقي ← ربط الأعمدة ← معاينة (مكرر/مرفوض) ← تأكيد. بيانات تجريبية بس.
// التشغيل: node tests-web/excel-import-e2e.js (build للسيرفر والواجهة + PostgreSQL).
'use strict';
const fs = require('fs'), os = require('os'), path = require('path');
const { openWebApp } = require(path.join(__dirname, 'lib/harness'));
const { baseUser, eq, ok, summary } = require(path.join(__dirname, 'lib/lib'));
const XLSX = require(path.join(__dirname, '../frontend/public/vendor/xlsx.full.min.js'));
(async () => {
  const seed = { users: [baseUser], schemaVersion: 9 };
  const { browser, page, base: url, errors } = await openWebApp(seed);
  const settle = (ms = 500) => page.waitForTimeout(ms);
  const file = path.join(os.tmpdir(), `imp-${Date.now()}.xlsx`);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([
    ['اسم العميل', 'التليفون', 'رصيد أول المدة'],
    ['عميل استيراد ١', '01000000001', 100],
    ['عميل استيراد ٢', '01000000002', 'abc'],
    ['عميل استيراد ١', '01000000003', 5],
  ]), 'Sheet1');
  fs.writeFileSync(file, XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }));

  console.log('[D4] رفع وربط ومعاينة');
  await page.goto(url + '/app/excel-import?type=customers'); await page.waitForSelector('#eiType option', { state: 'attached', timeout: 20000 }); await settle();
  eq(await page.inputValue('#eiType'), 'customers', 'النوع من الرابط');
  await page.setInputFiles('#eiFile', file); await page.waitForSelector('#eiMap');
  eq(await page.$$eval('.ei-map[data-key="name"]', (x) => x.length), 1, 'حقل الاسم متاح للربط');
  ok((await page.inputValue('.ei-map[data-key="name"]')) !== '-1', 'الاسم اتربط تلقائي');
  await page.click('#eiPreview'); await page.waitForSelector('#eiResult'); await settle();
  eq((await page.textContent('#eiGood')).trim(), '1', 'صف صالح واحد');
  eq((await page.textContent('#eiDup')).trim(), '1', 'مكرر داخل الملف');
  eq((await page.textContent('#eiRej')).trim(), '1', 'مرفوض (رصيد مش رقم)');
  const list = async () => page.evaluate(async () => { const t = WebSession.token(); const r = await fetch('/api/v1/parties/customers', { headers: { Authorization: 'Bearer ' + t } }); return r.status; });
  void list;

  console.log('[D4] تأكيد');
  await page.click('#eiCommit'); await page.waitForSelector('#eiResult:has-text("تم الاستيراد")', { timeout: 5000 });
  eq((await page.textContent('#eiGood')).trim(), '1', 'اتضاف صف واحد');
  await page.click('#eiPreview').catch(() => {});
  await browser.close();
  fs.rmSync(file, { force: true });
  summary(errors);
})().catch((e) => { console.error(e); process.exit(1); });
