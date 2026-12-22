// تكلفة المخزون والتقييم والجرد داخل /app (13م.8أ): استلام بمتوسط متحرك، صرف بالتكلفة، رصيد سالب مرفوض، تقييم، جرد. بيانات تجريبية بس.
// التشغيل: node tests-web/inventory-e2e.js (build للسيرفر والواجهة + PostgreSQL).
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
  eq((await api('POST', '/api/sync', { changes: [up('warehouses.items', 'wi1', { code: 'A1', name: 'أسمنت تجريبي', unit: 'كيس' }), up('warehouses.locations', 'wl1', { name: 'مخزن تجريبي' })] })).status, 200, 'بيانات مصطنعة');

  console.log('[13م.8أ] استلام وصرف');
  await page.goto(url + '/app/warehouses'); await page.waitForSelector('#btnWhIn', { timeout: 20000 });
  await page.click('#btnWhIn'); await page.waitForSelector('#whPanel #invKinds [data-kind="receipt"]', { timeout: 20000 });
  ok(true, 'زرار الاستلام بيفتح قايمته');
  await page.click('#invKinds [data-kind="receipt"]'); await page.click('#rcNewItem');
  await page.fill('#niName', 'زلط تجريبي'); await page.click('#niSave');
  await page.waitForFunction(() => /زلط تجريبي/.test(document.querySelector('#rcItem')?.selectedOptions[0]?.textContent ?? ''), null, { timeout: 20000 });
  ok(true, 'صنف جديد من جوه الاستلام ويتحدد');
  if (process.env.SHOT_DIR) await page.screenshot({ path: process.env.SHOT_DIR + '/wh-panel.png' });
  await page.click('#whPanelClose');
  await page.goto(url + '/app/section/warehouses'); await page.waitForSelector('[data-board="loc-wl1"]', { timeout: 20000 });
  ok(/يوميات المخازن/.test(await page.innerText('#sectionBoards')), 'لوحة يوميات المخازن');
  await page.click('[data-board="loc-wl1"]'); await page.waitForSelector('#whActions', { timeout: 20000 });
  await page.waitForFunction(() => document.querySelector('.page-title')?.textContent.trim() === 'مخزن تجريبي', null, { timeout: 20000 });
  ok(true, 'عنوان المخزن باسمه');
  ok((await page.$$eval('#whTabs [data-tab]', (x) => x.map((e) => e.getAttribute('data-tab')).join())) === 'stock,moves,adjustments', 'تبويبات المخزن التلاتة');
  if (process.env.SHOT_DIR) await page.screenshot({ path: process.env.SHOT_DIR + '/wh-page.png' });
  console.log('[مخازن] التوريدات وحذف مخزن');
  await page.goto(url + '/app/section/warehouses'); await page.waitForSelector('[data-board="warehouses.supply"]', { timeout: 20000 });
  if (process.env.SHOT_DIR) await page.screenshot({ path: process.env.SHOT_DIR + '/wh-board.png' });
  await page.click('[data-board="warehouses.supply"]'); await page.waitForSelector('#supIssue', { timeout: 20000 });
  ok(/التوريدات/.test(await page.innerText('.page-title')), 'صفحة التوريدات');
  await page.click('#supIssue'); await page.waitForSelector('#isSave', { timeout: 20000 });
  ok(true, 'صرف توريد من صفحة التوريدات');
  eq((await api('POST', '/api/v1/warehouses/locations', { name: 'مخزن مؤقت', code: 'TMP-1' })).status, 201, 'مخزن مؤقت');
  await page.goto(url + '/app/warehouses?loc=TMP-1'); await page.waitForSelector('#btnWhMore', { timeout: 20000 });
  await page.waitForFunction(() => document.querySelector('.page-title')?.textContent.trim() === 'مخزن مؤقت', null, { timeout: 20000 });
  await page.click('#btnWhMore'); await page.click('#btnWhDelLoc'); await page.click('#whRemoveOk');
  await page.waitForFunction(() => document.querySelector('.page-title')?.textContent.trim() === 'يوميات المخازن', null, { timeout: 20000 });
  eq((await api('GET', '/api/v1/warehouses')).body.locations.map((l) => l.id).includes('TMP-1'), false, 'المخزن اتحذف');
  await page.goto(url + '/app/section/warehouses'); await page.click('#btnBoardAddLoc'); await page.waitForSelector('#appModal [data-field="name"]', { timeout: 20000 });
  ok(true, 'مخزن جديد من لوحة القسم');
  await page.goto(url + '/app/warehouses/inventory'); await page.waitForSelector('#rcItem option[value="wi1"]', { state: 'attached', timeout: 20000 });
  await page.selectOption('#rcItem', 'wi1'); await page.selectOption('#rcLoc', 'wl1'); await page.fill('#rcQty', '3'); await page.fill('#rcCost', '10'); await page.click('#rcSave'); await settle(900); if (await page.$('#invError')) console.log('ERR', await page.innerText('#invError')); await page.waitForSelector('#invDone'); await settle();
  await page.fill('#rcQty', '4'); await page.fill('#rcCost', '11.333333'); await page.click('#rcSave'); await settle(700);
  ok(digits(await page.innerText('#invDone')).includes('10.761905'), 'المتوسط المتحرك 10.761905 (6 خانات)');
  await page.click('[data-tab=issue]'); await page.selectOption('#isItem', 'wi1'); await page.selectOption('#isLoc', 'wl1'); await page.fill('#isQty', '2'); await page.click('#isSave'); await settle(700);
  ok(/تكلفة الوحدة 10(\.0+)? /.test(digits(await page.innerText('#invDone'))), 'الصرف من أقدم وارد (FIFO)', await page.innerText('#invDone'));
  await page.fill('#isQty', '100'); await page.click('#isSave'); await page.waitForSelector('#invError'); ok(/سالب|يكفيش/.test(await page.innerText('#invError')), 'الرصيد السالب مرفوض برسالة');

  console.log('[13م.8أ] التقييم');
  await page.click('[data-tab=valuation]'); await page.waitForSelector('#invValTable tbody tr'); await settle();
  ok(digits(await page.innerText('#vlTotal')).includes('55.333332'), 'إجمالي القيمة = 1×10 + 4×11.333333');
  eq(await page.isEnabled('.pt-xlsx'), true, 'تصدير Excel للتقييم');

  console.log('[13م.8أ] الجرد');
  await page.click('[data-tab=counts]'); await page.selectOption('#scLoc', 'wl1'); await page.click('#scNew'); await page.waitForSelector('#scLines .sc-counted'); await settle();
  ok(/SC-\d{4}-00001/.test(digits(await page.innerText('#scTitle'))), 'ترقيم SC-سنة-00001');
  await page.fill('.sc-counted', '4'); await page.click('#scSave'); await page.waitForSelector('#invDone'); await settle();
  ok(digits(await page.innerText('#scLines')).includes('-1'), 'الفرق -1 ظاهر');
  await page.click('#scSubmit'); await page.waitForSelector('#invError'); ok((await page.innerText('#invError')).length > 3, 'من غير مسار اعتماد بيتعرض سبب واضح');
  const bal = await api('GET', '/api/v1/inventory/valuation'); eq(bal.body.rows[0].qty, '5.00000', 'الجرد ما غيّرش الرصيد');
  await page.fill('#scReason', 'اختبار إلغاء'); await page.click('#scCancel'); await settle(700);
  ok((await page.innerText('#scTitle')).includes('ملغي'), 'إلغاء مسودة الجرد بسبب');
  console.log('[مخازن] رصيد = ممنوع، وبعد نقله = إيقاف وتشغيل');
  await page.goto(url + '/app/warehouses?loc=wl1'); await page.waitForSelector('#btnWhMore', { timeout: 20000 });
  await page.waitForFunction(() => document.querySelector('.page-title')?.textContent.trim() === 'مخزن تجريبي', null, { timeout: 20000 });
  eq((await api('POST', '/api/v1/warehouses/locations', { name: 'مخزن الاستقبال', code: 'RCV-1' })).status, 201, 'مخزن استقبال');
  await page.click('#btnWhMore'); await page.click('#btnWhDelLoc'); await page.waitForSelector('#whRemoveBal tbody tr', { timeout: 20000 });
  eq(await page.$('#whRemoveOk'), null, 'مفيش حذف وفيه رصيد');
  if (process.env.SHOT_DIR) { await settle(1500); await page.screenshot({ path: process.env.SHOT_DIR + '/wh-remove.png' }); }
  await page.click('#whMoveAll'); await page.waitForSelector('#whPanel #trSave', { timeout: 20000 });
  await page.waitForFunction(() => document.querySelector('#trLines .tr-qty')?.value, null, { timeout: 20000 });
  ok(true, 'الأرصدة جاهزة في النقل');
  await page.selectOption('#trTo', 'RCV-1'); await page.click('#trSave'); await page.waitForSelector('#invDone', { timeout: 20000 });
  await page.click('#whPanelClose');
  // تسوية الجرد المسودة لسه مفتوحة على المخزن: بتمنع لحد ما تتلغي
  for (const x of (await api('GET', '/api/v1/stock/adjustments')).body.filter((a) => a.locationId === 'wl1' && a.status === 'draft')) eq((await api('POST', '/api/v1/stock/adjustments/' + x.id + '/cancel', { reason: 'تنضيف التجربة' })).status, 200, 'إلغاء تسوية مفتوحة');
  await page.click('#btnWhMore'); await page.click('#btnWhDelLoc'); await page.fill('#whRemoveReason', 'اتقفل للتجربة'); await page.click('#whRemoveOk');
  await page.waitForSelector('#whInactive', { timeout: 20000 });
  ok(true, 'المخزن اتوقف وأزرار الحركة اختفت');
  await page.click('#btnWhReactivate'); await page.fill('#whRemoveReason', 'رجع للتجربة'); await page.click('#whRemoveOk');
  await page.waitForSelector('#whActions', { timeout: 20000 });
  ok(true, 'واتشغّل تاني');
  const real = errors.filter((e) => !/Failed to load resource/.test(e)); ok(real.length === 0, 'مفيش أخطاء في الكونسول (غير رفض السيرفر المقصود): ' + real.join(' | '));
  await browser.close(); summary();
})().catch((e) => { console.error(e); process.exit(1); });
