// مرفقات فواتير ودفعات الموردين (backlog #13): رفع (ملف/كاميرا)، عرض آمن للصور، رفض النوع الغلط والحجم، تنزيل.
// التشغيل: node tests-web/supplier-attach-e2e.js (build للسيرفر والواجهة + PostgreSQL). بيانات تجريبية بس.
'use strict';
const path = require('path');
const zlib = require('zlib');
const { openWebApp } = require(path.join(__dirname, 'lib/harness'));
const { baseUser, eq, ok, summary, staleReply, soon } = require(path.join(__dirname, 'lib/lib'));
function png() {
  const chunk = (t, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t, 'latin1'), d]); const c = Buffer.alloc(4); c.writeUInt32BE(zlib.crc32(td) >>> 0); return Buffer.concat([l, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(1, 0); ihdr.writeUInt32BE(1, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(Buffer.alloc(4))), chunk('IEND', Buffer.alloc(0))]);
}
(async () => {
  const seed = { users: [baseUser], schemaVersion: 9 };
  const { browser, page, base: url, errors } = await openWebApp(seed);
  const settle = (ms = 500) => page.waitForTimeout(ms);
  const files = () => page.locator('#attList li[data-id]').count(); // أول رفع ممكن ياخد ثواني والجهاز محمّل، فالاختبار بيستنى المرفق نفسه
  let tok = await page.evaluate(() => WebSession.token());
  page.on('request', (r) => { const h = r.headers().authorization; if (h && /\/api\//.test(r.url()) && h.startsWith('Bearer ')) tok = h.slice(7); });
  const sync = (changes) => page.evaluate(async ([changes, tok]) => (await fetch('/api/sync', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tok }, body: JSON.stringify({ changes }) })).status, [changes, tok]);
  const up = (collection, id, set) => ({ collection, id, op: 'upsert', baseRev: 0, set: { id, ...set } });
  eq(await sync([up('ledger.suppliers', 'sA', { name: 'مورد تجريبي', taxId: '', openingBalance: 0, extraFields: [], attachments: [] }),
    up('ledger.invoices', 'inv1', { supplierId: 'sA', invoiceNo: 'T-1', date: '2020-01-10', baseValue: 1000, vat: 140, stampDuty: 0, withheld: 0, totalInvoice: 1140, netInvoice: 1140, isReturn: false, attachments: [], notes: '' }),
    up('ledger.payments', 'pay1', { supplierId: 'sA', date: '2020-01-12', direction: 'pay', method: 'نقدي', amount: 100, invoiceId: 'inv1', attachments: [] })]), 200, 'بيانات تجريبية');

  console.log('[#13] فاتورة: رفع صورة، عرض آمن، رفض نوع غلط');
  await page.goto(url + '/app/supplier-invoices'); await page.waitForSelector('[data-viewinv="inv1"]', { timeout: 20000 });
  await page.click('[data-viewinv="inv1"]'); await page.waitForSelector('#attUpload', { state: 'attached', timeout: 10000 });
  ok(await page.$('#attCapture'), 'زرار الكاميرا/المسح الضوئي موجود (capture)');
  eq(await page.getAttribute('#attCapture', 'capture'), 'environment', 'capture=environment');
  await page.setInputFiles('#attUpload', { name: 'فاتورة.png', mimeType: 'image/png', buffer: png() });
  await soon(files, 1, 'المرفق ظهر في القايمة');
  await page.click('.att-view'); await page.waitForSelector('#attPreview img'); ok(true, 'معاينة الصورة');
  ok(/^blob:/.test(await page.getAttribute('#attPreview img', 'src')), 'المعاينة من blob (من غير تنفيذ)');
  await page.click('#docClose'); await page.waitForSelector('#attPreview', { state: 'detached' });
  await page.setInputFiles('#attCapture', { name: 'مسح.png', mimeType: 'image/png', buffer: png() });
  await soon(files, 2, 'رفع من الكاميرا/المسح');
  await page.setInputFiles('#attUpload', { name: 'x.exe', mimeType: 'application/octet-stream', buffer: Buffer.from('MZ....') }); await settle(400);
  ok(/غير مسموح/.test(await page.innerText('#attError')), 'نوع الملف المرفوض (قبل الرفع)');
  eq(await files(), 2, 'مفيش مرفق زيادة');
  await page.setInputFiles('#attUpload', { name: 'مزيف.pdf', mimeType: 'application/pdf', buffer: Buffer.from('MZ not a pdf at all') });
  await soon(async () => /المسموح: PDF/.test(await page.innerText('#attError')), true, 'محتوى مش PDF بامتداد pdf: السيرفر رفضه'); // «المسموح:» من رسالة السيرفر بس، والرسالة اللي قبلها من المتصفح
  eq(await files(), 2, 'مفيش مرفق من الملف المزيّف');
  await page.setInputFiles('#attUpload', { name: 'كبير.png', mimeType: 'image/png', buffer: Buffer.alloc(26 * 1024 * 1024, 1) }); await settle(600);
  ok(/25MB/.test(await page.innerText('#attError')), 'حجم أكبر من 25MB مرفوض');
  const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 10000 }), page.click('#attList li[data-id] button:has-text("تنزيل")')]);
  console.log('  li:', await page.innerText('#attList li[data-id]'), '| dl:', dl.suggestedFilename());
  ok(dl.suggestedFilename().length > 0, 'التنزيل شغال');

  console.log('[#13] دفعة: رفع مرفق');
  await page.goto(url + '/app/receivables?tab=log&part=suppliers'); await page.click('#plTable tr[data-id="pay1"] .pl-view'); await page.waitForSelector('#pvFiles #attUpload', { state: 'attached', timeout: 10000 });
  const look = await page.$eval('#pvFiles', (x) => ({ title: parseFloat(getComputedStyle(x.querySelector('h2')).fontSize), buttons: [...x.querySelectorAll('label')].map((l) => [l.getBoundingClientRect().height >= 32, getComputedStyle(l).cursor]) }));
  ok(look.title <= 16 && look.buttons.length === 2 && look.buttons.every(([tall, cursor]) => tall && cursor === 'pointer'), 'المرفقات في الورقة: عنوان صغير وزراير رفع باينة', look);
  await page.setInputFiles('#attUpload', { name: 'إيصال.png', mimeType: 'image/png', buffer: png() });
  await soon(files, 1, 'مرفق الدفعة ظهر');
  console.log('[الموردين] الرد المتأخر');
  await page.goto(url + '/app/supplier-invoices'); await page.waitForSelector('[data-viewinv="inv1"]', { timeout: 20000 });
  await staleReply(page, { name: 'الفواتير: رد بحث قديم مايكتبش فوق الأحدث', match: '/api/v1/supplier-invoices', read: '#invTable', older: () => page.fill('#invSearchBox', 'مفيش كده'), newer: () => page.fill('#invSearchBox', 'T-1') });
  await page.goto(url + '/app/receivables?tab=log'); await page.waitForSelector('#plTable tr[data-id="pay1"]', { timeout: 20000 });
  await staleReply(page, { name: 'السجل: رد بحث قديم مايكتبش فوق الأحدث', match: '/api/v1/gl/payments-log', read: '#plTable', older: () => page.fill('#plQ', 'مفيش كده'), newer: () => page.fill('#plQ', 'مورد') });
  await page.goto(url + '/app/supplier-statement?supplierId=sA'); await page.waitForSelector('#stTable', { timeout: 20000 });
  const stPick = async (d) => { await page.fill('#statementFrom', d); await page.click('#generateStatementBtn'); };
  await staleReply(page, { name: 'كشف المورد: رد فترة قديمة مايكتبش فوق الأحدث', match: '/api/v1/supplier-payments/statement/sA', read: '#stTable', older: () => stPick('2030-01-01'), newer: () => stPick('2020-01-01') });
  await browser.close();
  const real = errors.filter((e) => !/status of 400/.test(e)); // الـ 400 المتوقع = رفض السيرفر للملف المزيّف
  eq(real.length, 0, 'مفيش أخطاء كونسول غير المتوقعة: ' + real.slice(0, 3).join(' | '));
  summary();
})();
