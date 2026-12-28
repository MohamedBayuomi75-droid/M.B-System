// الدفعة 3: الذمم (لينا/علينا) وزرار السداد، وفاتورة إيراد من غير المقاولات، والموازنة مقابل الفعلي.
// التشغيل: node tests-web/batch3-e2e.js   (محتاج build للسيرفر والواجهة + PostgreSQL للاختبار)
'use strict';
const path = require('path');
const { openWebApp } = require(path.join(__dirname, 'lib/harness'));
const { baseUser, ok, summary, staleReply } = require(path.join(__dirname, 'lib/lib'));

(async () => {
  const seed = {
    users: [baseUser], schemaVersion: 9,
    projects: [{ id: 'pA', code: 'PRJ-001', name: 'مشروع الشروق', status: 'active' }, { id: 'pB', code: 'PRJ-002', name: 'برج النيل', status: 'active' }],
    clients: { customers: [{ id: 'cu1', name: 'عميل تجريبي' }] },
    ledger: { suppliers: [{ id: 's1', name: 'مورد تجريبي' }], invoices: [{ id: 'i1', supplierId: 's1', invoiceNo: 'F-1', date: '2026-01-05', netInvoice: 750, totalInvoice: 750 }] },
  };
  const { browser, page, base: url, errors } = await openWebApp(seed);
  try {
    await page.evaluate(() => fetch('/api/v1/gl/accounts/load-template', { method: 'POST', headers: { authorization: 'Bearer ' + window.__adminToken, 'Idempotency-Key': 'batch3-e2e-coa' } }));

    console.log('[الذمم]');
    await page.goto(url + '/app/receivables');
    await page.waitForSelector('#oiTable');
    await page.click('#oiOut');
    await page.waitForSelector('#oiTable .oi-pay');
    ok((await page.textContent('#oiTable')).includes('مورد تجريبي'), 'فاتورة المورد ظاهرة في «علينا»');
    ok((await page.locator('#oiTable tr.oi-overdue').count()) >= 0 && (await page.locator('[data-bucket="over"]').count()) === 1, 'شرائح العمر');
    await staleReply(page, { name: 'الذمم: رد «لينا» القديم مايكتبش فوق «علينا»', match: '/api/v1/gl/open-items', read: '#oiTable',
      older: () => page.click('#oiIn'), newer: () => page.click('#oiOut') });
    await page.click('#oiTable .oi-pay'); await page.waitForFunction(() => document.querySelector('#oiAmount')?.value, null, { timeout: 5000 }).catch(() => {});
    ok((await page.inputValue('#oiAmount')) === '750', 'المبلغ المتبقي متعبّي لوحده');
    await page.click('#oiSave');
    await page.waitForSelector('.oi-done, #oiForm .alert-error');
    if (await page.locator('#oiForm .alert-error').count()) throw new Error(await page.textContent('#oiForm .alert-error'));
    await page.waitForSelector('#oiTable .oi-pay', { state: 'detached' });
    ok(true, 'بعد السداد الفاتورة خرجت من المفتوح');
    if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT + 'receivables.png', fullPage: true });

    console.log('[إيراد من غير المقاولات]');
    await page.goto(url + '/app/revenue');
    await page.waitForSelector('#rvTabOther');
    await page.click('#rvTabOther');
    await page.click('#riAdd');
    await page.waitForSelector('#riCustomer option[value="cu1"]', { state: 'attached' });
    await page.selectOption('#riKind', 'supervision');
    await page.selectOption('#riCustomer', 'cu1');
    await page.fill('#riDesc', 'إشراف تجريبي');
    await page.fill('#riAmount', '1200');
    await page.click('#riSave');
    await page.waitForSelector('#riTable .ri-approve');
    ok((await page.textContent('#riTable')).includes('RI-'), 'الفاتورة اتحفظت مسودة برقم');
    if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT + 'revenue-other.png', fullPage: true });
    await page.click('#rvTabContracting');
    await page.waitForSelector('#rvOrders');
    ok(true, 'تبويب المقاولات وأوامر التغيير');

    console.log('[تحليل التكاليف]');
    await page.goto(url + '/app/costs');
    await page.click('#expTab-budget');
    await page.waitForSelector('#caProject option[value="pB"]', { state: 'attached' });
    await page.waitForSelector('#caBoq');
    ok(!!(await page.inputValue('#caProject')), 'أول مشروع مفتوح على طول');
    await staleReply(page, { name: 'الموازنة مقابل الفعلي: رد المشروع القديم مايكتبش فوق الأحدث', match: '/api/v1/project-cost/boq', read: '#caUnlinked', tamper: (b) => ({ ...b, totals: { ...b.totals, actual: '777.000000' } }),
      older: () => page.selectOption('#caProject', 'pB'), newer: () => page.selectOption('#caProject', 'pA') });
    if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT + 'cost-analysis.png', fullPage: true });
  } finally { await browser.close(); }
  summary(errors);
})().catch((e) => { console.error(e); process.exit(1); });
