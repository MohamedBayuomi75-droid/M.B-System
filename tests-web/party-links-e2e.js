// أرصدة وكشوف الموردين والعملاء داخل /app (13م.7ج): روابط داخلية ومرفقات وتصدير بدل الشاشة الكاملة.
// (قديم:) أرشيف العملاء + تقارير الحسابات (13م.6ح، DEC-0156 م-4/م-5): رفع مرفق على مستند عميل، تجميعه في الأرشيف بفلاتره وتنزيله، وتقرير ربحية المشاريع بـ Money. بيانات تجريبية بس.
// التشغيل: node tests-web/client-archive-e2e.js (build للسيرفر والواجهة + PostgreSQL).
'use strict';
const path = require('path');
const zlib = require('zlib');
const { openWebApp } = require(path.join(__dirname, 'lib/harness'));
const { baseUser, eq, ok, summary } = require(path.join(__dirname, 'lib/lib'));
function png() {
  const chunk = (t, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t, 'latin1'), d]); const c = Buffer.alloc(4); c.writeUInt32BE(zlib.crc32(td) >>> 0); return Buffer.concat([l, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(1, 0); ihdr.writeUInt32BE(1, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(Buffer.alloc(4))), chunk('IEND', Buffer.alloc(0))]);
}
(async () => {
  const seed = { users: [baseUser], schemaVersion: 9 };
  const { browser, page, base: url, errors } = await openWebApp(seed);
  const settle = (ms = 400) => page.waitForTimeout(ms);
  let adminTok = await page.evaluate(() => WebSession.token());
  page.on('request', (r) => { const h = r.headers().authorization; if (h && !r.headers()['x-e2e'] && /\/api\//.test(r.url()) && h.startsWith('Bearer ')) adminTok = h.slice(7); });
  const api = (m, u, body, tok) => page.evaluate(async ([m, u, body, tok]) => {
    const res = await fetch(u, { method: m, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tok, 'x-e2e': '1', 'Idempotency-Key': 'e2e-' + Math.random().toString(36).slice(2, 14) }, body: body ? JSON.stringify(body) : undefined });
    let j = null; try { j = await res.json(); } catch (e) { /* */ } return { status: res.status, body: j };
  }, [m, u, body || null, tok || adminTok]);
  const up = (collection, id, set) => ({ collection, id, op: 'upsert', baseRev: 0, set: { id, ...set } });
  const digits = (s) => s.replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace(/[٬,]/g, '').replace(/٫/g, '.').replace(/[؜‎‏]/g, '').replace(/−/g, '-');
  const num = async (sel) => digits((await page.innerText(sel)).trim());

  eq((await api('POST', '/api/sync', { changes: [up('clients.customers', 'cu1', { name: 'عميل تجريبي' }), up('ledger.suppliers', 'su1', { id: 'su1', name: 'مورد تجريبي', openingBalance: 0, extraFields: [], attachments: [] })] })).status, 200, 'بيانات مصطنعة');

  console.log('[13م.7ج] العملاء: كشف الحساب والمرفقات والتصدير');
  await page.goto(url + '/app/customers'); await page.waitForSelector('#cusTable tbody tr', { timeout: 20000 }); await settle();
  eq(await page.isEnabled('.pt-xlsx'), true, 'Excel العملاء شغال');
  const [xd] = await Promise.all([page.waitForEvent('download', { timeout: 15000 }), page.click('.pt-xlsx')]); ok(xd.suggestedFilename().length > 0, 'تنزيل Excel العملاء');
  const href = await page.getAttribute('.btn-view-cust', 'href'); ok(/\/app\/client-accounts\?customerId=cu1/.test(href), 'زر التفاصيل بيفتح كشف الحساب الداخلي');
  await page.click('.btn-edit-cust'); await page.waitForSelector('#cusAttachments #attUpload', { state: 'attached' });
  await page.setInputFiles('#attUpload', { name: 'cust-id.png', mimeType: 'image/png', buffer: png() }); await page.waitForFunction(() => /cust-id.png/.test(document.querySelector('#attList')?.innerText || ''), null, { timeout: 15000 }).catch(() => {});
  ok((await page.innerText('#attList')).includes('cust-id.png'), 'مرفق العميل اترفع من الصفحة');
  await page.goto(url + '/app/client-accounts?customerId=cu1'); await page.waitForSelector('#acClosing', { timeout: 20000 });
  ok((await page.$('#acClosing')) !== null, 'كشف الحساب اتفتح على العميل من الرابط');

  console.log('[13م.7ج] الموردين: كشف الحساب والفواتير والدفعات والمرفقات');
  await page.goto(url + '/app/suppliers'); await page.waitForSelector('#supList .supplier-item', { timeout: 20000 });
  await page.click('#supList .supplier-item'); await page.waitForSelector('#supStatementPdf');
  ok(/supplier-statement\?supplierId=su1/.test(await page.getAttribute('#supStatementPdf', 'href')), 'كشف الحساب داخلي');
  ok(/supplier-invoices\?supplierId=su1/.test(await page.getAttribute('#supTabInvoices', 'href')) && /receivables\?tab=log&part=suppliers&party=supplier:su1/.test(decodeURIComponent(await page.getAttribute('#supTabPayments', 'href'))), 'تبويب الفواتير والدفعات داخلي');
  await page.waitForSelector('#supCard app-attachments #attUpload', { state: 'attached' });
  await page.setInputFiles('#attUpload', { name: 'sup-doc.png', mimeType: 'image/png', buffer: png() }); await page.waitForFunction(() => /sup-doc.png/.test(document.querySelector('#attList')?.innerText || ''), null, { timeout: 15000 }).catch(() => {});
  ok((await page.innerText('#attList')).includes('sup-doc.png'), 'مرفق المورد اترفع');
  await page.goto(url + '/app/supplier-statement?supplierId=su1'); await page.waitForSelector('#stTable', { timeout: 20000 }); await settle(400);
  ok((await page.$('#printStatementPageBtn')) !== null && (await page.$('.pt-xlsx')) !== null, 'طباعة وExcel في كشف المورد');
  const [sd] = await Promise.all([page.waitForEvent('download', { timeout: 15000 }), page.click('.pt-xlsx')]); ok(sd.suggestedFilename().length > 0, 'تنزيل كشف المورد');
  await page.goto(url + '/app/supplier-invoices?supplierId=su1'); await page.waitForSelector('#invFilterSupplier', { state: 'attached' }); await settle(500); // mb-select: القيمة في input مخفي
  eq(await page.inputValue('#invFilterSupplier'), 'su1', 'فلتر المورد اتطبق من الرابط');

  await browser.close();
  summary(errors);
})().catch((e) => { console.error(e); process.exit(1); });
