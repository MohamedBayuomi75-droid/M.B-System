// يوميات المخازن: المشتريات والتحويلات وحركة الصنف برصيد جاري.
// التشغيل: node tests-web/warehouse-journals-e2e.js (build للسيرفر والواجهة + PostgreSQL).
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
  eq((await api('POST', '/api/sync', { changes: [up('warehouses.items', 'ja', { code: 'JA', name: 'صنف أ' }), up('warehouses.locations', 'l1', { name: 'مخزن 1' }), up('warehouses.locations', 'l2', { name: 'مخزن 2' })] })).status, 200, 'بيانات مصطنعة');
  await api('POST', '/api/v1/inventory/receipts', { itemId: 'ja', locationId: 'l1', qty: '10', unitCost: '5', date: '2027-05-01' });
  await api('POST', '/api/v1/warehouses/transfers', { itemId: 'ja', fromLocationId: 'l1', toLocationId: 'l2', qty: '3', date: '2027-05-04' });

  await page.goto(url + '/app/reports/warehouses'); await page.waitForSelector('#wrJournals', { timeout: 20000 });
  await page.click('#wrJournals'); await page.waitForSelector('#wjTable', { timeout: 20000 }); await settle(400);
  ok(digits(await page.innerText('#wjTable')).includes('50.000000'), 'يومية المشتريات فيها القيمة 50');
  await page.click('[data-kind=transfers]'); await page.waitForSelector('#wjTable tbody tr td', { timeout: 15000 }); await settle(300);
  ok((await page.innerText('#wjTable')).includes('مخزن 2'), 'يومية التحويلات فيها المخزن المستلم');
  await page.click('[data-kind=item]'); await page.selectOption('#wjItem', 'ja'); await page.selectOption('#wjLoc', 'l1'); await page.click('#wjApply'); await page.waitForSelector('#wjClosing', { timeout: 15000 });
  eq(digits(await page.innerText('#wjClosing')), '7.00000', 'رصيد آخر المدة لحركة الصنف في المخزن 1 = 7');
  eq(await page.isEnabled('#wjExport'), true, 'تصدير Excel شغال');
  await staleReply(page, { name: 'يوميات المخازن: رد يومية قديمة مايكتبش فوق الأحدث', match: '/api/v1/inventory/journals', read: '#wjTable', older: () => page.click('[data-kind=purchases]'), newer: () => page.click('[data-kind=transfers]') });
  await staleReply(page, { name: 'يوميات المخازن: الرد القديم مايظهرش بعد فتح «حركة صنف»', match: '/api/v1/inventory/journals', read: () => page.locator('#wjTable').count(), quiet: true,
    older: () => page.click('[data-kind=purchases]'), newer: () => page.click('[data-kind=item]') });
  const real = errors.filter((e) => !/Failed to load resource/.test(e)); ok(real.length === 0, 'مفيش أخطاء في الكونسول: ' + real.join(' | '));
  await browser.close(); summary();
})().catch((e) => { console.error(e); process.exit(1); });
