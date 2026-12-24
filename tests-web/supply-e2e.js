// توريد الخامات لعميل (G8): الصرف «توريد لعميل» من شاشة المخازن، ثم صفحة التوريد: سعر، مستخلص (إنشاء/اعتماد)، وتقارير.
// التشغيل: node tests-web/supply-e2e.js (build للسيرفر والواجهة + PostgreSQL).
'use strict';
const path = require('path');
const { openWebApp } = require(path.join(__dirname, 'lib/harness'));
const { baseUser, eq, ok, summary, staleReply } = require(path.join(__dirname, 'lib/lib'));
(async () => {
  const seed = { users: [baseUser], schemaVersion: 9 };
  const { browser, page, base: url, errors } = await openWebApp(seed);
  let adminTok = await page.evaluate(() => WebSession.token());
  page.on('request', (r) => { const h = r.headers().authorization; if (h && !r.headers()['x-e2e'] && /\/api\//.test(r.url()) && h.startsWith('Bearer ')) adminTok = h.slice(7); });
  const api = (m, u, body) => page.evaluate(async ([m, u, body, tok]) => {
    const res = await fetch(u, { method: m, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tok, 'x-e2e': '1', 'Idempotency-Key': 'e2e-' + Math.random().toString(36).slice(2, 12) }, body: body ? JSON.stringify(body) : undefined });
    let j = null; try { j = await res.json(); } catch (e) { /* */ } return { status: res.status, body: j };
  }, [m, u, body || null, adminTok]);
  const up = (collection, id, set) => ({ collection, id, op: 'upsert', baseRev: 0, set: { id, ...set } });
  eq((await api('POST', '/api/sync', { changes: [up('clients.customers', 'cu1', { name: 'عميل توريد' }), up('projects', 'p1', { name: 'مشروع توريد' }), up('warehouses.items', 'sx1', { name: 'رمل', code: 'SND' }), up('warehouses.locations', 'SL1', { name: 'مخزن توريد' })] })).status, 200, 'بيانات أساسية');
  eq((await api('POST', '/api/v1/inventory/receipts', { itemId: 'sx1', locationId: 'SL1', qty: '100', unitCost: '10', date: '2026-12-01' })).status, 201, 'استلام');

  console.log('[السعر] من صفحة التوريد');
  await page.goto(url + '/app/warehouses'); await page.waitForSelector('#btnWhOut', { timeout: 20000 });
  await page.click('#btnWhOut'); await page.click('#invKinds [data-kind="supply"]'); await page.click('#invSupplyLink'); await page.waitForSelector('#spSave', { timeout: 15000 });
  await page.selectOption('#spCust', 'cu1'); await page.selectOption('#spItem', 'sx1'); await page.fill('#spPrice', '15.5'); await page.fill('#spFrom', '2026-01-01'); await page.click('#spSave');
  await page.waitForSelector('#supDone', { timeout: 15000 }); await page.waitForSelector('#supPrices tbody tr .sp-expire', { timeout: 15000 });
  ok(/15\.50/.test(await page.innerText('#supPrices')), 'السعر ظهر');

  console.log('[الصرف] نوع توريد لعميل من شاشة المخازن');
  await page.goto(url + '/app/warehouses/inventory?tab=issue');
  await page.waitForSelector('#isSupplyCust', { timeout: 15000 });
  await page.selectOption('#isItem', 'sx1'); await page.selectOption('#isLoc', 'SL1'); await page.fill('#isQty', '10'); await page.selectOption('#isProject', 'p1');
  await page.selectOption('#isSupplyCust', 'cu1'); await page.waitForSelector('#isVehicle', { timeout: 5000 }); await page.fill('#isVehicle', 'س 123'); await page.fill('#isHaulFee', '300');
  await page.click('#isSave'); await page.waitForFunction(() => /اتسجل الصرف/.test(document.body.innerText), null, { timeout: 15000 });

  console.log('[المستخلص] معاينة وإنشاء واعتماد');
  await page.goto(url + '/app/warehouses/supply'); await page.waitForSelector('#sxPreview', { timeout: 20000 });
  await page.selectOption('#sxCust', 'cu1'); await page.selectOption('#sxProject', 'p1'); await page.fill('#sxDate', '2027-03-01'); await page.click('#sxPreview');
  await page.waitForSelector('#supUnbilled tbody tr td[style*="monospace"]', { timeout: 15000 });
  ok(/155\.00/.test(await page.innerText('#supUnbilled')), 'إيراد 155');
  await page.click('#sxCreate'); await page.waitForSelector('#supExtracts tbody tr[data-code]', { timeout: 15000 });
  ok(/TSE-/.test(await page.innerText('#supExtracts')), 'رقم المستخلص');
  await page.locator('#supExtracts .sx-approve').first().click(); await page.waitForFunction(() => /معتمد/.test(document.querySelector('#supExtracts').innerText), null, { timeout: 15000 });
  eq(await page.locator('#supExtracts .sx-approve').count(), 0, 'زرار الاعتماد اختفى');

  console.log('[التقارير] لوحة التقارير');
  await page.selectOption('#srKind', 'customer-totals'); await page.click('#srRun'); await page.waitForSelector('#supReport tbody tr', { timeout: 15000 });
  ok(/155\.00/.test(await page.innerText('#supReport')), 'إجمالي التوريد للعميل');
  const srPick = async (d) => { await page.fill('#srFrom', d); await page.click('#srRun'); };
  await staleReply(page, { name: 'تقارير التوريدات: رد فترة قديمة مايكتبش فوق الأحدث', match: /\/reports$/, read: '#supReport', older: () => srPick('2099-01-01'), newer: () => srPick('') });
  const real = errors.filter((e) => !/Failed to load resource/.test(e)); ok(real.length === 0, 'مفيش أخطاء في الكونسول: ' + real.join(' | '));
  await browser.close(); summary();
})().catch((e) => { console.error(e); process.exit(1); });
