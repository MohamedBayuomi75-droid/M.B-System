// إيقاف/أرشفة الأطراف بسبب إلزامي داخل /app (13م.8ب): بديل الحذف النهائي، منع المعاملات المفتوحة، إعادة التفعيل. بيانات تجريبية بس.
// التشغيل: node tests-web/party-status-e2e.js (build للسيرفر والواجهة + PostgreSQL).
'use strict';
const path = require('path');
const { openWebApp } = require(path.join(__dirname, '../tests-merge/harness'));
const { baseUser, eq, ok, summary } = require(path.join(__dirname, '../tests-merge/lib'));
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
  eq((await api('POST', '/api/sync', { changes: [
    up('clients.customers', 'cu1', { name: 'عميل تجريبي' }), up('clients.customers', 'cu2', { name: 'عميل تاني' }),
    up('warehouses.items', 'wi1', { code: 'A1', name: 'صنف تجريبي', unit: 'كيس' }), up('warehouses.locations', 'wl1', { name: 'مخزن' }),
  ] })).status, 200, 'بيانات مصطنعة');

  console.log('[13م.8ب] عميل: إيقاف بسبب');
  await page.goto(url + '/app/customers'); await page.waitForSelector('#cusTable tbody tr .btn-deact', { timeout: 20000 }); await settle();
  eq(await page.$$eval('#cusTable .btn-deact', (e) => e.length), 2, 'زر الإيقاف في كل صف (بدل الحذف النهائي)');
  eq(await page.$$eval('.btn-del-cust', (e) => e.length), 0, 'مفيش رابط حذف للشاشة الكاملة');
  await page.click('#cusTable .btn-deact[data-id="cu1"]'); await page.waitForSelector('#pdConfirm');
  eq(await page.isDisabled('#pdConfirm'), true, 'التأكيد متعطّل من غير سبب');
  await page.fill('#pdReason', 'عميل اتوقف التعامل معاه'); await page.click('#pdConfirm'); await settle(900);
  ok((await page.$$eval('.party-inactive-tag', (e) => e.length)) === 1, 'علامة «موقوف» ظهرت');
  console.log('[13م.8ب] إعادة التفعيل');
  await page.click('#cusTable .btn-deact[data-id="cu1"]'); await page.waitForSelector('#pdConfirm'); await page.fill('#pdReason', 'رجع يتعامل'); await page.click('#pdConfirm'); await settle(900);
  eq(await page.$$eval('.party-inactive-tag', (e) => e.length), 0, 'اتفعّل تاني');
  const hist = await api('GET', '/api/v1/party-status/customer/cu1'); eq(hist.body.history.length, 1, 'التاريخ محفوظ (مفيش حذف)');

  console.log('[13م.8ب] صنف برصيد: ممنوع');
  eq((await api('POST', '/api/v1/inventory/receipts', { itemId: 'wi1', locationId: 'wl1', qty: '2', unitCost: '5' })).status, 201, 'استلام');
  await page.goto(url + '/app/warehouses'); await page.waitForSelector('[data-tab=items]'); await page.click('[data-tab=items]'); await page.waitForSelector('.btn-deact', { timeout: 20000 });
  await page.click('.btn-deact'); await page.waitForSelector('#pdBlockers'); ok(/رصيد مخزني/.test(await page.innerText('#pdBlockers')), 'سبب المنع ظاهر');
  eq(await page.isDisabled('#pdConfirm'), true, 'التأكيد متعطّل مع وجود معاملات مفتوحة');
  const real = errors.filter((e) => !/Failed to load resource/.test(e)); ok(real.length === 0, 'مفيش أخطاء كونسول: ' + real.join(' | '));
  await browser.close(); summary();
})().catch((e) => { console.error(e); process.exit(1); });
