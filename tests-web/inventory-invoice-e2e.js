// استلام بنود فاتورة مورد في المخزن: الصنف المقترح، استلام جزئي، البند المستلم يتقفل، وزرار «استلام للمخزن» في الفاتورة. بيانات تجريبية بس.
// التشغيل: node tests-web/inventory-invoice-e2e.js (build للسيرفر والواجهة + PostgreSQL).
'use strict';
const path = require('path');
const { openWebApp } = require(path.join(__dirname, 'lib/harness'));
const { baseUser, eq, ok, summary } = require(path.join(__dirname, 'lib/lib'));
(async () => {
  const seed = { users: [baseUser], schemaVersion: 9 };
  const { browser, page, base: url, errors } = await openWebApp(seed);
  const settle = (ms = 400) => page.waitForTimeout(ms);
  let adminTok = await page.evaluate(() => WebSession.token());
  page.on('request', (r) => { const h = r.headers().authorization; if (h && !r.headers()['x-e2e'] && /\/api\//.test(r.url()) && h.startsWith('Bearer ')) adminTok = h.slice(7); });
  const api = (m, u, body) => page.evaluate(async ([m, u, body, tok]) => {
    const res = await fetch(u, { method: m, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tok, 'x-e2e': '1', 'Idempotency-Key': 'e2e-' + Math.random().toString(36).slice(2, 14) }, body: body ? JSON.stringify(body) : undefined });
    let j = null; try { j = await res.json(); } catch (e) { /* */ } return { status: res.status, body: j };
  }, [m, u, body || null, adminTok]);
  const up = (collection, id, set) => ({ collection, id, op: 'upsert', baseRev: 0, set: { id, ...set } });
  const digits = (s) => s.replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace(/[٬,]/g, '').replace(/٫/g, '.').replace(/[؜‎‏]/g, '');
  eq((await api('POST', '/api/sync', { changes: [up('warehouses.items', 'wi1', { code: 'A1', name: 'أسمنت تجريبي', unit: 'كيس' }), up('warehouses.items', 'wi2', { code: 'B2', name: 'حديد تجريبي', unit: 'طن' }), up('warehouses.locations', 'wl1', { name: 'مخزن تجريبي' }),
    up('ledger.suppliers', 'ws1', { name: 'مورد تجريبي' }), up('ledger.invoices', 'wv1', { supplierId: 'ws1', invoiceNo: 'WV-1', date: '2027-03-01', isReturn: false, description: 'أسمنت\nحديد', internalCode: 'A1\nB2', quantity: '10\n5', unitPrice: '50\n300' })] })).status, 200, 'بيانات مصطنعة');

  console.log('[استلام من فاتورة] من زرار الفاتورة');
  await page.goto(url + '/app/warehouses/inventory?invoice=wv1'); await page.waitForSelector('#ivTable tbody tr', { timeout: 20000 }); await settle(400);
  eq((await page.$$('#ivTable tbody tr')).length, 2, 'بندين من الفاتورة');
  eq(await page.inputValue('#ivTable tr[data-line="0"] .iv-item'), 'wi1', 'الصنف اتقترح بالكود الداخلي');
  await page.selectOption('#ivLoc', 'wl1');
  await page.fill('#ivTable tr[data-line="1"] .iv-qty', '2');
  await page.click('#ivSave'); await page.waitForSelector('#invDone', { timeout: 15000 }); await settle(500);
  ok(/2 بند/.test(digits(await page.innerText('#invDone'))), 'اتسجل استلام البندين');
  const v = await api('GET', '/api/v1/inventory/valuation');
  eq(v.body.rows.map((r) => r.itemId + ':' + r.qty).sort().join(','), 'wi1:10.00000,wi2:2.00000', 'الأرصدة بعد الاستلام');
  ok((await page.innerText('#ivTable tr[data-line="0"]')).includes('0.00000'), 'الباقي في البند الأول صفر');
  eq(await page.isDisabled('#ivTable tr[data-line="0"] .iv-on'), true, 'البند المستلم بالكامل متقفل');

  console.log('[استلام من فاتورة] زرار «استلام للمخزن» في الفاتورة');
  await page.goto(url + '/app/supplier-invoices'); await page.waitForSelector('[data-viewinv-btn="wv1"]', { timeout: 20000 });
  await page.click('[data-viewinv-btn="wv1"]'); await page.waitForSelector('#m_to_stock'); await page.click('#m_to_stock');
  await page.waitForSelector('#ivTable tbody tr', { timeout: 20000 });
  ok(/warehouses\/inventory/.test(page.url()), 'الزرار فتح شاشة المخزن على الفاتورة');
  console.log('[بضاعة للمخزن] فاتورة ← أصناف ← انتظار استلام ← تم الاستلام');
  const made = await api('POST', '/api/v1/supplier-invoices', { supplierId: 'ws1', invoiceNo: 'WV-2', date: '2027-03-02', isReturn: false, baseValue: '400', toStock: true,
    description: 'رمل تجريبي\nأسمنت تجريبي', internalCode: 'SND-1\nA1', supplierItemCode: 'S-77\n', unit: 'متر³\nكيس', quantity: '10\n4', unitPrice: '20\n50' });
  eq([made.status, made.body?.message], [201, undefined], 'فاتورة بضاعة للمخزن');
  const all = await api('GET', '/api/v1/warehouses');
  const sand = all.body.items.find((x) => x.internalCode === 'SND-1');
  eq([sand?.name, sand?.unit, sand?.total], ['رمل تجريبي', 'متر³', '0'], 'الصنف الجديد اتسجل من غير رصيد');
  ok(/^ITM-\d{4}$/.test(sand?.code), 'وله كود برنامج منفصل عن الكود الداخلي');
  eq(all.body.items.filter((x) => x.code === 'A1').length, 1, 'الصنف الموجود ماتكررش');
  await page.goto(url + '/app/warehouses?tab=items'); await page.waitForSelector('#whItemsList tr[data-id="' + sand.id + '"]', { timeout: 20000 });
  await page.waitForFunction((id) => /S-77 — مورد تجريبي/.test(document.querySelector('#whItemsList tr[data-id="' + id + '"]')?.textContent ?? ''), sand.id, { timeout: 20000 });
  ok(true, 'صفحة الأصناف بتقرا كود المورد من الفاتورة');
  if (process.env.SHOT_DIR) await page.screenshot({ path: process.env.SHOT_DIR + '/wh-items.png' });
  await page.goto(url + '/app/warehouses'); await page.waitForSelector('#whAwaiting', { timeout: 20000 });
  eq((await page.innerText('#whAwaiting')).trim(), '1', 'فاتورة واحدة في الانتظار (القديمة مش داخلة)');
  if (process.env.SHOT_DIR) { await page.click('#btnWhMore'); await page.screenshot({ path: process.env.SHOT_DIR + '/wh-header.png' }); await page.click('#btnWhMore'); }
  await page.click('#btnWhIn'); await page.click('#awTable .aw-open'); await page.waitForSelector('#ivTable tbody tr', { timeout: 20000 }); await settle(400);
  await page.selectOption('#ivLoc', 'wl1');
  await page.fill('#ivTable tr[data-line="0"] .iv-qty', '8'); await page.fill('#ivNotes', '2 متر ناقصين');
  if (process.env.SHOT_DIR) await page.screenshot({ path: process.env.SHOT_DIR + '/wh-receive.png' });
  await page.click('#ivSave'); await page.waitForSelector('#invDone', { timeout: 15000 }); await settle(500);
  const moves = (await api('GET', '/api/v1/warehouses/movements')).body;
  ok(moves.some((m) => m.itemId === sand.id && Number(m.qty) === 8 && /2 متر ناقصين/.test(m.notes)), 'استلام جزئي بالمشكلة مكتوبة');
  eq((await api('GET', '/api/v1/inventory/awaiting')).body.rows.map((r) => [r.invoiceNo, r.lines]), [['WV-2', 1]], 'الباقي لسه مستني');
  const real = errors.filter((e) => !/Failed to load resource/.test(e)); ok(real.length === 0, 'مفيش أخطاء في الكونسول: ' + real.join(' | '));
  await browser.close(); summary();
})().catch((e) => { console.error(e); process.exit(1); });
