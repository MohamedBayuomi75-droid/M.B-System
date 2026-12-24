// صرف خامات لمقاول باطن: الصرف بيتسجل على المقاول ويظهر في كشف حسابه.
// التشغيل: node tests-web/inventory-sub-issue-e2e.js (build للسيرفر والواجهة + PostgreSQL).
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
  eq((await api('POST', '/api/sync', { changes: [up('warehouses.items', 'sa', { code: 'A1', name: 'دهان' }), up('warehouses.locations', 'wl1', { name: 'مخزن تجريبي' }), up('projects', 'pj1', { name: 'مشروع تجريبي', status: 'active' })] })).status, 200, 'بيانات مصطنعة');
  const sub = await api('POST', '/api/v1/subcontractors/parties', { name: 'مقاول تجريبي' }); eq(sub.status, 201, 'مقاول تجريبي');
  await api('POST', '/api/v1/inventory/receipts', { itemId: 'sa', locationId: 'wl1', qty: '10', unitCost: '7.5' });

  console.log('[صرف لمقاول] من زرار المخازن');
  await page.goto(url + '/app/warehouses'); await page.waitForSelector('#btnWhOut', { timeout: 20000 });
  await page.click('#btnWhOut'); await page.click('#invKinds [data-kind="sub"]'); await page.waitForSelector('#isSave', { timeout: 20000 }); await settle(400);
  await page.selectOption('#isItem', 'sa'); await page.selectOption('#isLoc', 'wl1'); await page.fill('#isQty', '4'); await page.selectOption('#isSub', sub.body.id);
  await page.click('#isSave'); await page.waitForSelector('#invError', { timeout: 15000 });
  ok(/مشروع/.test(await page.innerText('#invError')), 'الصرف للمقاول من غير مشروع مرفوض برسالة');
  await page.selectOption('#isProject', 'pj1'); await page.click('#isSave'); await page.waitForSelector('#invDone', { timeout: 15000 }); await settle(500);
  const st = await api('GET', '/api/v1/subcontractors/parties/' + sub.body.id + '/statement');
  eq(st.body.rows.map((r) => r.type + ':' + r.amount).join(','), 'خامات مصروفة:30.000000', 'الصرف ظاهر في كشف حساب المقاول');
  eq((await api('POST', '/api/v1/subcontractors/parties', { name: 'مقاول تاني' })).status, 201, 'مقاول من غير حركات');
  await page.goto(url + '/app/subcontractors'); await page.waitForSelector('#subList li', { timeout: 20000 });
  const stmtOf = async (n) => { await page.click('#subList li:has-text("' + n + '")'); await page.click('[data-tab="statement"]'); };
  await staleReply(page, { name: 'كشف مقاول الباطن: رد مقاول قديم مايكتبش فوق الأحدث', match: /\/subcontractors\/parties\/[^/]+\/statement$/, read: '#ptStatement', older: () => stmtOf('مقاول تجريبي'), newer: () => stmtOf('مقاول تاني') });
  const real = errors.filter((e) => !/Failed to load resource/.test(e)); ok(real.length === 0, 'مفيش أخطاء في الكونسول: ' + real.join(' | '));
  await browser.close(); summary();
})().catch((e) => { console.error(e); process.exit(1); });
