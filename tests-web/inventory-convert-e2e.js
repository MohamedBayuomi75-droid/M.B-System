// تحويل خامات لصنف: الخامات تتصرف بتكلفة الأقدم والناتج يدخل بإجمالي تكلفتها، ومرفوض لو الرصيد مايكفيش.
// التشغيل: node tests-web/inventory-convert-e2e.js (build للسيرفر والواجهة + PostgreSQL).
'use strict';
const path = require('path');
const { openWebApp } = require(path.join(__dirname, 'lib/harness'));
const { baseUser, eq, ok, summary, staleReply } = require(path.join(__dirname, 'lib/lib'));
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
  eq((await api('POST', '/api/sync', { changes: [up('warehouses.items', 'ca', { code: 'A1', name: 'خامة أ' }), up('warehouses.items', 'cb', { code: 'B2', name: 'خامة ب' }), up('warehouses.items', 'cp', { code: 'P1', name: 'منتج نهائي' }), up('warehouses.locations', 'wl1', { name: 'مخزن تجريبي' })] })).status, 200, 'بيانات مصطنعة');
  await api('POST', '/api/v1/inventory/receipts', { itemId: 'ca', locationId: 'wl1', qty: '10', unitCost: '5' });
  await api('POST', '/api/v1/inventory/receipts', { itemId: 'cb', locationId: 'wl1', qty: '4', unitCost: '12.5' });

  console.log('[تحويل خامات] من زرار المخازن');
  await page.goto(url + '/app/warehouses'); await page.waitForSelector('#btnWhMore', { timeout: 20000 });
  await page.click('#btnWhMore'); await page.click('#btnWhConvert'); await page.waitForSelector('#cvSave', { timeout: 20000 }); await settle(400);
  await page.selectOption('#cvLoc', 'wl1'); await page.selectOption('#cvOut', 'cp'); await page.fill('#cvOutQty', '3');
  await page.selectOption('#cvInputs tbody tr:nth-child(1) .cv-item', 'ca'); await page.fill('#cvInputs tbody tr:nth-child(1) .cv-qty', '4');
  await page.click('#cvAdd');
  await page.selectOption('#cvInputs tbody tr:nth-child(2) .cv-item', 'cb'); await page.fill('#cvInputs tbody tr:nth-child(2) .cv-qty', '2');
  await page.click('#cvSave'); await page.waitForSelector('#invDone', { timeout: 15000 }); await settle(600);
  ok(/تكلفة وحدة الناتج 15/.test(digits(await page.innerText('#invDone'))), 'تكلفة الوحدة = 45 ÷ 3 = 15', await page.innerText('#invDone'));
  const v = await api('GET', '/api/v1/inventory/valuation');
  eq(v.body.rows.map((r) => r.itemId + ':' + r.qty).sort().join(','), 'ca:6.00000,cb:2.00000,cp:3.00000', 'الأرصدة بعد التحويل');
  ok((await page.innerText('#cvList')).includes('منتج نهائي'), 'التحويل ظاهر في الدفتر');
  await page.fill('#cvOutQty', '1'); await page.selectOption('#cvInputs tbody tr:nth-child(1) .cv-item', 'ca'); await page.fill('#cvInputs tbody tr:nth-child(1) .cv-qty', '100');
  await page.click('#cvSave'); await page.waitForSelector('#invError', { timeout: 15000 });
  ok(/سالب|يكفيش/.test(await page.innerText('#invError')), 'الرصيد اللي مايكفيش مرفوض');
  await page.goto(url + '/app/warehouses/inventory?tab=valuation'); await page.waitForSelector('#vlTotal', { timeout: 20000 }); await settle(300);
  const vlPick = async (d) => { await page.fill('#vlAsOf', d); await page.click('#vlApply'); };
  await staleReply(page, { name: 'تقييم المخزون: رد تاريخ قديم مايكتبش فوق الأحدث', match: '/api/v1/inventory/valuation', read: '#vlTotal', older: () => vlPick('2020-01-01'), newer: () => vlPick('') });
  const real = errors.filter((e) => !/Failed to load resource/.test(e)); ok(real.length === 0, 'مفيش أخطاء في الكونسول: ' + real.join(' | '));
  await browser.close(); summary();
})().catch((e) => { console.error(e); process.exit(1); });
