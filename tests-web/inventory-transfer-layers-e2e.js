// تحويل متعدد الأصناف، وطبقات التكلفة في التقييم، وإجماليات يومية المخازن (مجمّعة + إجماليات تحويل الخامات).
// التشغيل: node tests-web/inventory-transfer-layers-e2e.js (build للسيرفر والواجهة + PostgreSQL).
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
  eq((await api('POST', '/api/sync', { changes: [
    up('warehouses.items', 'sa', { code: 'SA', name: 'صنف س أ' }), up('warehouses.items', 'sb', { code: 'SB', name: 'صنف س ب' }), up('warehouses.items', 'sp', { code: 'SP', name: 'صنف ناتج' }),
    up('warehouses.locations', 'sl1', { name: 'مخزن س1' }), up('warehouses.locations', 'sl2', { name: 'مخزن س2' }),
  ] })).status, 200, 'بيانات تجريبية');
  const rc = (b) => api('POST', '/api/v1/inventory/receipts', { locationId: 'sl1', ...b });
  await rc({ itemId: 'sa', qty: '4', unitCost: '10', date: '2026-12-01' });
  await rc({ itemId: 'sa', qty: '6', unitCost: '12', date: '2026-12-02' });
  await rc({ itemId: 'sb', qty: '5', unitCost: '3', date: '2026-12-03' });

  console.log('[تحويل أصناف] من زرار المخازن');
  await page.goto(url + '/app/warehouses'); await page.waitForSelector('#btnWhMore', { timeout: 20000 });
  await page.click('#btnWhMore'); await page.click('#btnWhTransferMany'); await page.waitForSelector('#trSave', { timeout: 20000 }); await settle(400);
  await page.selectOption('#trFrom', 'sl1'); await page.selectOption('#trTo', 'sl2');
  await page.selectOption('#trLines tbody tr:nth-child(1) .tr-item', 'sa'); await page.fill('#trLines tbody tr:nth-child(1) .tr-qty', '5');
  await page.click('#trAdd');
  await page.selectOption('#trLines tbody tr:nth-child(2) .tr-item', 'sb'); await page.fill('#trLines tbody tr:nth-child(2) .tr-qty', '99');
  await page.click('#trSave'); await page.waitForSelector('#invError', { timeout: 15000 });
  ok(/سالب|يكفيش/.test(await page.innerText('#invError')), 'السطر اللي رصيده مايكفيش بيرفض المستند كله');
  eq((await api('GET', '/api/v1/inventory/layers?itemId=sa&locationId=sl2')).body.rows.length, 0, 'مفيش حاجة اتحولت');
  await page.fill('#trLines tbody tr:nth-child(2) .tr-qty', '2');
  await page.click('#trSave'); await page.waitForSelector('#invDone', { timeout: 15000 }); await settle(500);
  ok(/2 صنف/.test(await page.innerText('#invDone')), 'اتنفّذ التحويل بصنفين', await page.innerText('#invDone'));
  const l2 = (await api('GET', '/api/v1/inventory/layers?itemId=sa&locationId=sl2')).body;
  eq(l2.rows.map((r) => r.date + ':' + r.qty + '@' + r.unitCost).join(','), '2026-12-01:4.00000@10.000000,2026-12-02:1.00000@12.000000', 'الطبقات انتقلت بتكلفتها وتاريخها');

  console.log('[طبقات التكلفة] في تبويب التقييم');
  await page.goto(url + '/app/warehouses/inventory'); await page.waitForSelector('[role=tab], .tabs button, button', { timeout: 20000 });
  await page.getByRole('button', { name: 'التقييم', exact: true }).click(); await page.waitForSelector('#invValTable .vl-layers', { timeout: 15000 }); await settle(300);
  const sa = page.locator('#invValTable tbody tr', { hasText: 'صنف س أ' });
  await sa.locator('.vl-layers').click(); await page.waitForSelector('#vlLayersTable tbody tr', { timeout: 15000 });
  const total = await page.innerText('#vlLayersTotal');
  ok(/10\.00000/.test(total) && /112\.000000/.test(total), 'إجمالي الطبقات: الكمية والقيمة', total);
  eq(await page.locator('#vlLayersTable tbody tr').count(), 3, '3 طبقات (طبقتين في مخزن س2 وواحدة في س1)');
  await page.click('#vlLayersClose'); await page.waitForSelector('#vlLayers', { state: 'detached', timeout: 10000 }); ok(true, 'إخفاء الطبقات');

  console.log('[اليوميات] مجمّعة وإجماليات تحويل الخامات');
  await api('POST', '/api/v1/inventory/conversions', { locationId: 'sl1', outputItemId: 'sp', outputQty: '1', date: '2026-12-05', inputs: [{ itemId: 'sb', qty: '1' }] });
  await page.goto(url + '/app/warehouses/journals'); await page.waitForSelector('#wjTabs', { timeout: 20000 });
  await page.click('#wjTabs [data-kind="conversions"]'); await page.waitForSelector('#wjByOutput', { timeout: 15000 });
  ok((await page.innerText('#wjByOutput')).includes('صنف ناتج'), 'إجمالي الأصناف المحوّلة');
  ok((await page.innerText('#wjByInput')).includes('صنف س ب'), 'إجمالي خامات الأصناف المحوّلة');
  await page.click('#wjTabs [data-kind="items"]'); await page.waitForSelector('#wjTable tbody tr', { timeout: 15000 }); await settle(300);
  const row = (await page.locator('#wjTable tbody tr', { hasText: 'صنف س أ' }).innerText()).replace(/\s+/g, ' ');
  ok(/10\.00000/.test(row), 'حركة الأصناف مجمّعة: وارد صنف س أ', row);
  const real = errors.filter((e) => !/Failed to load resource/.test(e)); ok(real.length === 0, 'مفيش أخطاء في الكونسول: ' + real.join(' | '));
  await browser.close(); summary();
})().catch((e) => { console.error(e); process.exit(1); });
