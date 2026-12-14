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
  ok(/\/app\/warehouses\/inventory/.test(await page.getAttribute('#btnWhIn', 'href')), 'زر الاستلام جوّه /app');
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
  const real = errors.filter((e) => !/Failed to load resource/.test(e)); ok(real.length === 0, 'مفيش أخطاء في الكونسول (غير رفض السيرفر المقصود): ' + real.join(' | '));
  await browser.close(); summary();
})().catch((e) => { console.error(e); process.exit(1); });
