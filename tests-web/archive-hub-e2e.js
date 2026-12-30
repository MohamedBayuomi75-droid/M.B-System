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

  const texts = (sel) => page.$$eval(sel, (x) => x.map((e) => e.textContent.trim()));
  const shot = async (name) => { if (process.env.SHOTS) { await settle(500); await page.screenshot({ path: path.join(process.env.SHOTS, name + '.png'), fullPage: true }); } };
  console.log('[D3] أرشيف المخازن: التبويبات والمجلد التلقائي');
  await page.goto(url + '/app/warehouse-archive'); await page.waitForURL(/\/app\/archive\/supply\?tab=warehouse/); await page.waitForSelector('[data-folder="warehouse:LOC-01"]', { timeout: 20000 });
  eq(await texts('#arcTabs .board-card-title'), ['الموردون', 'المخازن', 'الأصناف', 'حركات وفواتير المخازن', 'مستندات عامة', 'كل المستندات'], 'تبويبات القسم');
  eq(await page.$('#btnFolderAdd'), null, 'مفيش زرار مجلد جديد في التبويب التلقائي'); await shot('20-supply');
  await page.click('#arcTabs [data-tab="item"]'); await page.waitForSelector('[data-folder="item:itm1"]'); await page.click('[data-folder="item:itm1"]');
  await page.waitForSelector('#btnDocAdd'); eq(await page.$('#btnFolderRename'), null, 'التلقائي مايتغيرش اسمه');
  await page.click('#btnDocAdd'); await page.setInputFiles('#docFile', { name: 'شهادة.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF') });
  await page.click('#docSave'); await page.waitForSelector('#docTable tr[data-doc^="SUP-"]'); ok(true, 'أول مستند بيفعّل مجلد الصنف');

  console.log('[D3] مجلد يدوي: إنشاء وإعادة تسمية وسلة');
  await page.goto(url + '/app/accounts-archive'); await page.waitForURL(/\/app\/archive\/accounts/); await page.waitForSelector('#btnFolderAdd'); await shot('21-accounts-empty');
  await page.click('#btnFolderAdd'); await page.waitForSelector('#folderForm'); await page.click('#folderSave'); ok(/اكتب اسم/.test(await page.innerText('#folderError')), 'مفيش مجلد من غير اسم'); await shot('22-folder-form');
  await page.fill('#folderName', 'مصروفات يناير'); await page.fill('#folderCode', 'EXP-01'); await page.click('#folderSave'); await page.waitForURL(/archive\/folder\/acc-exp/); await page.waitForSelector('#btnFolderRename');
  ok(await page.$('#btnDocAdd'), 'المجلد الجديد بيتفتح والرفع متاح');
  await page.click('#btnFolderRename'); eq(await page.inputValue('#folderName'), 'مصروفات يناير', 'الاسم الحالي في النافذة'); await page.fill('#folderName', 'مصروفات يناير 2027'); await page.click('#folderSave');
  await page.waitForFunction(() => /2027/.test(document.querySelector('.page-title')?.textContent || '')); await shot('23-manual-folder');
  await page.goto(url + '/app/archive/accounts'); await page.waitForSelector('#arcFolders .arc-card'); await page.fill('#arcFolderQ', 'zzz'); await page.waitForSelector('#arcFolders .arc-card', { state: 'detached' });
  await page.fill('#arcFolderQ', 'EXP-01'); await page.waitForSelector('#arcFolders .arc-card'); ok(true, 'البحث بالكود');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#listXlsx')]); ok(/أرشيف-الحسابات.*\.xlsx$/.test(dl.suggestedFilename()), 'تصدير المجلدات Excel', dl.suggestedFilename());
  await page.click('#arcFolders .arc-card'); await page.click('#btnFolderTrash'); await page.click('#askNo'); await page.waitForSelector('#askBox', { state: 'detached' }); await page.click('#btnFolderTrash'); await page.click('#askYes');
  await page.waitForURL(/\/app\/archive\/accounts/); await page.waitForSelector('#arcFolders .arc-none'); ok(true, 'المجلد اتنقل للسلة');
  await page.goto(url + '/app/archive/trash?tab=folders'); await page.waitForSelector('#docTrashTable tr[data-trash]'); ok(/أرشيف الحسابات/.test(await page.innerText('#docTrashTable')), 'السلة بتقول المجلد من فين'); await shot('24-trash');
  await page.click('.btn-doc-restore'); await page.waitForSelector('#docTrashTable .table-empty');
  await page.goto(url + '/app/archive/accounts'); await page.waitForSelector('#arcFolders .arc-card'); ok(/مصروفات يناير 2027/.test(await page.innerText('#arcFolders')), 'رجع مكانه');
  await browser.close();
  summary(errors);
})().catch((e) => { console.error(e); process.exit(1); });
