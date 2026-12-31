// المقايسات وأعمال الحصر (13م.6ب، DEC-0156 م-4): حصر بالأبعاد (حجم) والإجمالي من السيرفر بـ Money، مقايسة بنود ببند ربط الحصر، الإلغاء بسبب، و«عرض فقط».
// التشغيل: node tests-web/client-quantities-e2e.js (build للسيرفر والواجهة + PostgreSQL). بيانات تجريبية بس.
'use strict';
const path = require('path');
const { openWebApp } = require(path.join(__dirname, 'lib/harness'));
const { baseUser, eq, ok, summary } = require(path.join(__dirname, 'lib/lib'));
const { answer } = require(path.join(__dirname, 'lib/ask'));
(async () => {
  const seed = { users: [baseUser], schemaVersion: 9 };
  const { browser, page, base: url, errors } = await openWebApp(seed);
  const settle = (ms = 400) => page.waitForTimeout(ms);
  let adminTok = await page.evaluate(() => WebSession.token());
  const api = (m, u, body, tok) => page.evaluate(async ([m, u, body, tok]) => {
    const res = await fetch(u, { method: m, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tok, 'x-e2e': '1' }, body: body ? JSON.stringify(body) : undefined });
    let j = null; try { j = await res.json(); } catch (e) { /* */ } return { status: res.status, body: j };
  }, [m, u, body || null, tok || adminTok]);
  const up = (collection, id, set) => ({ collection, id, op: 'upsert', baseRev: 0, set: { id, ...set } });
  const texts = (sel) => page.evaluate((sel) => [...document.querySelectorAll(sel)].map((x) => x.textContent.trim()), sel);
  const digits = (s) => s.replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace(/[٬,]/g, '').replace(/٫/g, '.');

  eq((await api('POST', '/api/sync', { changes: [up('clients.customers', 'cu1', { name: 'عميل تجريبي' }), up('projects', 'pA', { name: 'مشروع ألف', status: 'active' })] })).status, 200, 'بيانات مصطنعة');
  eq((await api('POST', '/api/users', { username: 'cq_v', password: 'Data#User#2026', name: 'مشاهد', role: 'viewer' })).status, 201, 'مستخدم «عرض فقط»');

  console.log('[13م.6ب] حصر بالأبعاد');
  await page.goto(url + '/app/client-surveys'); await page.waitForSelector('#wsTable', { timeout: 20000 }); await settle(300);
  await page.click('#btnNewSurvey'); await page.waitForSelector('#wsModal');
  await page.selectOption('#wsfCust', 'cu1'); await page.selectOption('#wsfProj', 'pA'); await page.fill('#wsfType', 'خرسانة');
  await page.fill('#wsItemsBody tr:nth-child(1) .it-name', 'قواعد');
  await page.selectOption('#wsItemsBody tr:nth-child(1) .it-method', 'حجم');
  await page.fill('#wsItemsBody tr:nth-child(1) .it-len', '2.5'); await page.fill('#wsItemsBody tr:nth-child(1) .it-wid', '1.2'); await page.fill('#wsItemsBody tr:nth-child(1) .it-hei', '0.3');
  await page.fill('#wsItemsBody tr:nth-child(1) .it-cnt', '4'); await page.fill('#wsItemsBody tr:nth-child(1) .it-price', '100.10');
  await page.click('#btnSaveSurvey'); await page.waitForSelector('#wsTable .btn-open-ws', { timeout: 20000 });
  const codes = await texts('#wsTable tbody tr td:first-child');
  eq(codes.length, 1, 'حصر واحد'); ok(/^WS-\d{4}-00001$/.test(codes[0]), 'رقم WS: ' + codes[0]);
  await page.click('.btn-open-ws'); await page.waitForSelector('#wsDetail'); await settle(300);
  ok(digits(await page.innerText('#wsdTotal')).startsWith('360.36'), 'الإجمالي 360.36 (3.6 × 100.10 بالسيرفر)');
  await page.click('.btn-ws-st[data-st="معتمد"]'); await settle(700);
  eq((await page.innerText('#wsdStatus')).trim(), 'معتمد', 'الحالة معتمد');
  void answer(page, 'اتلغى للاختبار'); await page.click('#btnCancelSurvey'); await settle(900);
  eq((await page.innerText('#wsdStatus')).trim(), 'ملغي', 'الإلغاء بسبب');
  ok(await page.$eval('#btnEditSurvey', (b) => b.disabled), 'الملغي مابيتعدّلش');

  console.log('[13م.6ب] مقايسة');
  await page.goto(url + '/app/client-boqs'); await page.waitForSelector('#bqTable', { timeout: 20000 }); await settle(300);
  await page.click('#btnNewBoq'); await page.waitForSelector('#bqModal');
  await page.selectOption('#bqfCust', 'cu1'); await page.fill('#bqfTitle', 'مقايسة تشطيبات');
  await page.fill('#bqItemsBody tr:nth-child(1) .it-name', 'دهان'); await page.fill('#bqItemsBody tr:nth-child(1) .it-qty', '10.5'); await page.fill('#bqItemsBody tr:nth-child(1) .it-price', '100.10');
  await page.fill('#bqItemsBody tr:nth-child(2) .it-name', 'بند صغير'); await page.fill('#bqItemsBody tr:nth-child(2) .it-qty', '0.1'); await page.fill('#bqItemsBody tr:nth-child(2) .it-price', '0.2');
  await page.click('#btnSaveBoq'); await settle(900);
  ok(/^BQ-\d{4}-00001$/.test((await texts('#bqTable tbody tr td:first-child'))[0]), 'رقم BQ');
  await page.click('.btn-open-bq'); await page.waitForSelector('#bqDetail'); await settle(300);
  ok(digits(await page.innerText('#bqdTotal')).startsWith('1051.07'), 'الإجمالي 1051.07 (Money، من غير float)');
  eq((await page.$$('#bqdItems tbody tr')).length, 2, 'بندين');
  void answer(page, 'مقايسة مكررة'); await page.click('#btnCancelBoq'); await settle(900);
  eq((await page.innerText('#bqdStatus')).trim(), 'ملغي', 'إلغاء المقايسة بسبب');

  console.log('[13م.6ب] «عرض فقط»');
  const ctx2 = await browser.newContext({ viewport: { width: 1400, height: 900 }, locale: 'ar-EG' });
  const p2 = await ctx2.newPage();
  await p2.goto(url + '/app/login'); await p2.waitForSelector('input[type="password"]');
  await p2.fill('#username', 'cq_v'); await p2.fill('#password', 'Data#User#2026'); await p2.click('#loginBtn'); await p2.waitForTimeout(1500);
  for (const [route, tbl, btn] of [['client-boqs', '#bqTable', '#btnNewBoq'], ['client-surveys', '#wsTable', '#btnNewSurvey']]) {
    await p2.goto(url + '/app/' + route); await p2.waitForTimeout(2500);
    ok((await p2.$(tbl)) === null || (await p2.$eval(btn, (b) => b.disabled).catch(() => true)), route + ': المشاهد من غير إضافة');
  }
  await ctx2.close();
  await browser.close();
  summary(errors);
})().catch((e) => { console.error(e); process.exit(1); });
