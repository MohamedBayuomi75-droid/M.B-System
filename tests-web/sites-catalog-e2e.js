// المواقع وكتالوج البنود (D5): موقع ← حالة ← تحويل لمشروع، وبند كتالوج ← اختياره في مقايسة. بيانات تجريبية بس.
// التشغيل: node tests-web/sites-catalog-e2e.js (build للسيرفر والواجهة + PostgreSQL).
'use strict';
const path = require('path');
const { openWebApp } = require(path.join(__dirname, 'lib/harness'));
const { baseUser, eq, ok, summary } = require(path.join(__dirname, 'lib/lib'));
(async () => {
  const seed = { users: [baseUser], schemaVersion: 9 };
  const { browser, page, base: url, errors } = await openWebApp(seed);
  const settle = (ms = 600) => page.waitForTimeout(ms);
  page.on('dialog', (d) => { void d.accept(d.type() === 'prompt' ? 'السعر' : undefined); });
  let tok = await page.evaluate(() => WebSession.token());
  page.on('request', (r) => { const h = r.headers().authorization; if (h && !r.headers()['x-e2e'] && /\/api\//.test(r.url()) && h.startsWith('Bearer ')) tok = h.slice(7); });
  const api = (m, u, body) => page.evaluate(async ([m, u, body, tok]) => {
    const res = await fetch(u, { method: m, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tok, 'x-e2e': '1', 'Idempotency-Key': 'e2e-' + Math.random().toString(36).slice(2, 12) + Date.now() }, body: body ? JSON.stringify(body) : undefined });
    let j = null; try { j = await res.json(); } catch (e) { /* */ } return { status: res.status, body: j };
  }, [m, u, body || null, tok]);
  const cu = await api('POST', '/api/v1/customers', { name: 'عميل المواقع' });
  eq(cu.status, 201, 'عميل للاختبار');

  console.log('[D5] المواقع');
  await page.goto(url + '/app/sites'); await page.waitForSelector('#siteNew', { timeout: 20000 }); await settle();
  await page.click('#siteNew'); await page.fill('#sfName', 'موقع العاشر'); await page.fill('#sfAddress', 'العاشر من رمضان');
  await page.selectOption('#sfCustomer', cu.body.id); await page.fill('#sfValue', '900000');
  await page.click('#siteSave'); await page.waitForSelector('#siteStatusBar'); await settle(500);
  await page.evaluate(() => document.querySelector('.site-set[data-set="visited"]').click()); await settle(900);
  await page.evaluate(() => document.querySelector('#siteModal .modal-footer .btn-outline').click()); await settle(400);
  ok((await page.textContent('#sitesTable')).includes('SITE-0001'), 'الموقع ظاهر بكوده التلقائي');
  ok((await page.textContent('#sitesTable')).includes('اتعاين'), 'الحالة اتغيّرت');
  await page.click('.site-convert'); await settle(1500);
  const list = await api('GET', '/api/v1/sites');
  eq(list.body.list[0].status, 'won', 'اتحوّل لمشروع');
  ok(/^PRJ-/.test(list.body.list[0].projectCode), 'كود المشروع اتسجّل');

  console.log('[D5] الكتالوج واختياره في المقايسة');
  await page.goto(url + '/app/boq-catalog'); await page.waitForSelector('#catNew'); await settle();
  await page.click('#catNew'); await page.fill('#cfName', 'خرسانة عادية'); await page.fill('#cfUnit', 'م3'); await page.fill('#cfPrice', '1750');
  await page.click('#catSave'); await settle(900);
  ok((await page.textContent('#catTable')).includes('ITM-0001'), 'البند ظاهر بكوده التلقائي');
  await page.goto(url + '/app/client-boqs'); await page.waitForSelector('#btnCatalog'); await settle();
  await page.click('button:has-text("+ مقايسة")'); await page.waitForSelector('#bqCatalogPick');
  await page.selectOption('#bqCatalogPick', { index: 1 }); await settle(300);
  eq(await page.inputValue('#bqItemsBody tr:first-child .it-name'), 'خرسانة عادية', 'البند اتنسخ من الكتالوج');
  eq(await page.inputValue('#bqItemsBody tr:first-child .it-price'), '1750.000000', 'السعر اتنسخ');
  await browser.close();
  summary(errors);
})().catch((e) => { console.error(e); process.exit(1); });
