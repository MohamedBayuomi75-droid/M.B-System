// أرشيف المخازن والحسابات (D3): لوحات ← مجلدات (تلقائي/يدوي) ← مجلد، ونقل للسلة واسترجاع. بيانات تجريبية بس.
// التشغيل: node tests-web/archive-hub-e2e.js (build للسيرفر والواجهة + PostgreSQL).
'use strict';
const path = require('path');
const { openWebApp } = require(path.join(__dirname, 'lib/harness'));
const { baseUser, eq, ok, summary } = require(path.join(__dirname, 'lib/lib'));
(async () => {
  const seed = { users: [baseUser], schemaVersion: 9 };
  const { browser, page, base: url, errors } = await openWebApp(seed);
  const settle = (ms = 400) => page.waitForTimeout(ms);
  let tok = await page.evaluate(() => WebSession.token());
  page.on('request', (r) => { const h = r.headers().authorization; if (h && !r.headers()['x-e2e'] && /\/api\//.test(r.url()) && h.startsWith('Bearer ')) tok = h.slice(7); });
  const api = (m, u, body) => page.evaluate(async ([m, u, body, tok]) => {
    const res = await fetch(u, { method: m, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tok, 'x-e2e': '1' }, body: body ? JSON.stringify(body) : undefined });
    let j = null; try { j = await res.json(); } catch (e) { /* */ } return { status: res.status, body: j };
  }, [m, u, body || null, tok]);
  eq((await api('POST', '/api/sync', { changes: [
    { collection: 'warehouses.locations', id: 'LOC-01', op: 'upsert', baseRev: 0, set: { id: 'LOC-01', name: 'المخزن الرئيسي' } },
    { collection: 'warehouses.items', id: 'itm1', op: 'upsert', baseRev: 0, set: { id: 'itm1', code: 'IT-0001', name: 'أسمنت' } },
  ] })).status, 200, 'seed');
  page.on('dialog', (d) => { void d.accept(); });

  console.log('[D3] أرشيف المخازن: اللوحات والمجلد التلقائي');
  await page.goto(url + '/app/warehouse-archive'); await page.waitForSelector('#ahBoards', { timeout: 20000 });
  eq(await page.$$eval('#ahBoards .cat-card[data-board]', (x) => x.length), 4, 'أربع لوحات');
  await page.click('.cat-card[data-board="loc"]'); await page.waitForSelector('#ahFolders .cat-card');
  ok((await page.textContent('#ahFolders')).includes('المخزن الرئيسي'), 'المخزن ظاهر كمجلد تلقائي');
  eq(await page.$('#ahNew'), null, 'مفيش زرار مجلد جديد في اللوحة التلقائية');
  await page.click('#ahFolders .cat-card'); await page.waitForSelector('#ahFolder'); await settle(500);
  ok((await page.textContent('#ahFolder')).includes('مجلد تلقائي'), 'اتفتح المجلد وانفعّل');
  eq(await page.$('#ahRename'), null, 'التلقائي مايتغيرش اسمه');

  console.log('[D3] نقل للسلة ثم استرجاع');
  await page.click('#ahTrash'); await page.waitForSelector('#ahFolders'); await settle(600);
  await page.click('#ahBack'); await page.waitForSelector('#ahBoards'); await settle(300);
  ok((await page.textContent('#ahTrashCard')).includes('1'), 'السلة فيها مجلد');
  await page.click('#ahTrashCard'); await page.waitForSelector('#ahTrashTable tbody tr[data-trash]');
  await page.click('.btn-ah-restore'); await settle(900);
  eq(await page.$$eval('#ahTrashTable tbody tr[data-trash]', (x) => x.length), 0, 'السلة فاضية بعد الاسترجاع');

  console.log('[D3] أرشيف الحسابات: مجلد يدوي');
  await page.goto(url + '/app/accounts-archive'); await page.waitForSelector('#ahBoards');
  await page.click('.cat-card[data-board="exp"]'); await page.waitForSelector('#ahNew');
  await page.click('#ahNew'); await page.fill('#ahNewName', 'مصروفات يناير'); await page.fill('#ahNewCode', 'EXP-01'); await page.click('#ahCreateSave'); await settle(900);
  ok((await page.textContent('#ahFolders')).includes('مصروفات يناير'), 'المجلد اليدوي ظهر');
  await page.fill('#ahSearch', 'zzz'); await settle(700);
  ok((await page.textContent('#ahFolders')).includes('لا مجلدات مطابقة'), 'البحث بيفلتر');
  await page.fill('#ahSearch', 'EXP-01'); await settle(700);
  eq(await page.$$eval('#ahFolders .cat-card[data-folder]', (x) => x.length), 1, 'البحث بالكود');
  await browser.close();
  summary(errors);
})().catch((e) => { console.error(e); process.exit(1); });
