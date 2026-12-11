// المصاريف (13م.4ج، DEC-0156 م-2): لوحات الفئات والأقسام والجدول، ونافذة المصروف بالبنود (والمعدة)، والنسخة القديمة (supervisorExpenses)،
// وإدارة البنود والأقسام، والتفاصيل، والحذف، و«عرض فقط». الواجهة القديمة شايفة نفس السجلات.
// التشغيل: node tests-web/expenses-e2e.js (build للسيرفر والواجهة + PostgreSQL). بيانات تجريبية بس.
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
  page.on('dialog', (d) => d.accept());
  const api = (m, u, body, tok) => page.evaluate(async ([m, u, body, tok]) => {
    const res = await fetch(u, { method: m, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tok, 'x-e2e': '1' }, body: body ? JSON.stringify(body) : undefined });
    let j = null; try { j = await res.json(); } catch (e) { /* */ } return { status: res.status, body: j };
  }, [m, u, body || null, tok || adminTok]);
  const up = (collection, id, set) => ({ collection, id, op: 'upsert', baseRev: 0, set: { id, ...set } });
  const texts = (sel) => page.evaluate((sel) => [...document.querySelectorAll(sel)].map((x) => x.textContent.trim()), sel);
  const listResp = () => page.waitForResponse((x) => /\/api\/v1\/expenses(\?|$)/.test(x.url()) && x.request().method() === 'GET');

  eq((await api('POST', '/api/sync', {
    changes: [
      up('supervisors', 's1', { code: 'SUP-001', name: 'سامي المشرف', status: 'active' }),
      up('workers', 'w1', { code: 'WRK-001', name: 'عامل أول', status: 'active' }),
      up('equipment', 'q1', { code: 'EQ-001', name: 'لودر كبير', status: 'active' }),
      up('expenses', 'x1', { personKind: 'worker', personId: 'w1', date: '2026-03-01', type: 'وجبات', amount: 120, section: 'أكل', notes: 'غدا', lines: [{ item: 'وجبات', amount: 120 }] }),
    ],
  })).status, 200, 'بيانات مصطنعة');
  eq((await api('POST', '/api/v1/expenses/sections', { tab: 'workers', op: 'add', name: 'أكل' })).status, 201, 'قسم «أكل»');
  eq((await api('POST', '/api/v1/expenses/sections', { tab: 'supervisors', op: 'add', name: 'انتقالات' })).status, 201, 'قسم «انتقالات»');

  console.log('[13م.4ج] لوحات الفئات والأقسام والجدول');
  await page.goto(url + '/app/expenses'); await page.waitForSelector('.exp-kind-board', { timeout: 20000 }); await settle(300);
  eq((await texts('.exp-kind-board .board-card-title')).length, 5, 'خمس فئات');
  ok(await page.$('#expCompBoard'), 'لوحة التكاليف الشاملة');
  await Promise.all([listResp(), page.click('.exp-kind-board[data-exp-tab="workers"]')]); await settle(300);
  eq(await texts('.exp-sec-board .board-card-title'), ['الكل', 'أكل'], 'لوحات الأقسام');
  await Promise.all([listResp(), page.click('.exp-sec-board[data-exp-sec="أكل"]')]); await settle(300);
  eq(await page.innerText('#expCount'), '1', 'جدول القسم');
  eq(await texts('#expTable tbody tr td:nth-child(3)'), ['وجبات'], 'بند المصروف');
  await page.click('.btn-view-exp[data-id="x1"]'); await page.waitForSelector('#expDetail');
  eq(await texts('#expDetLines tbody td:first-child'), ['وجبات'], 'تفاصيل المصروف بالبنود');
  await page.click('#expDetail .modal-close');

  console.log('[13م.4ج] مصروف مشرف بالبنود (والنسخة القديمة)');
  await Promise.all([listResp(), page.click('#btnExpSecBack')]); await Promise.all([listResp(), page.click('#btnExpBackKinds')]); await settle(200);
  await Promise.all([listResp(), page.click('.exp-kind-board[data-exp-tab="supervisors"]')]); await settle(300);
  await page.click('#btnAddExp'); await page.waitForSelector('#expModal');
  eq(await page.inputValue('#exSection'), 'انتقالات', 'نوع المصاريف = أول قسم');
  await page.selectOption('#exPerson', 's1');
  await page.fill('#exLines .ex-line:nth-child(1) .ex-item', 'مواصلات'); await page.fill('#exLines .ex-line:nth-child(1) .ex-amt', '100');
  await page.click('#btnExAddLine');
  await page.fill('#exLines .ex-line:nth-child(2) .ex-item', 'بند تجريبي'); await page.fill('#exLines .ex-line:nth-child(2) .ex-amt', '50');
  eq(await page.innerText('#exTotal'), '150', 'الإجمالي');
  await Promise.all([page.waitForResponse((x) => x.url().endsWith('/api/v1/expenses') && x.request().method() === 'POST'), page.click('#btnSaveEx')]); await settle(500);
  ok(!(await page.$('#expModal')), 'اتحفظ');
  const sup = (await api('GET', '/api/v1/expenses?tab=supervisors')).body;
  eq([sup.all.count, sup.all.total], [1, 150], 'المشرفون: سجل بـ 150');
  const sid = sup.rows[0].id;
  eq(sup.rows[0].type, '2 بنود', 'النوع = «2 بنود»');

  console.log('[13م.4ج] إدارة البنود');
  await Promise.all([listResp(), page.click('.exp-sec-board[data-show-all="1"]')]); await settle(300);
  await page.click(`.btn-edit-exp[data-id="${sid}"]`); await page.waitForSelector('#expModal');
  eq(await page.inputValue('#exLines .ex-line:nth-child(2) .ex-item'), 'بند تجريبي', 'التعديل بالبنود');
  await page.click('#btnExManageItems'); await page.waitForSelector('#expItemsModal');
  await page.fill('#pItemNew', 'بند للحذف'); await page.click('#btnAddPItem'); await settle(400);
  ok((await page.$$eval('#pItemList .pitem-row', (xs) => xs.map((x) => x.getAttribute('data-item')))).includes('بند للحذف'), 'إضافة بند');
  await page.click('#pItemList .pitem-row[data-item="بند للحذف"] .btn-del-pitem'); await settle(400);
  ok(!(await page.$('#pItemList .pitem-row[data-item="بند للحذف"]')), 'حذف بند من القايمة');
  await page.click('#expItemsModal .modal-close'); await page.click('#expModal .modal-close');

  console.log('[13م.4ج] مصروف معدة');
  await Promise.all([listResp(), page.click('#btnExpSecBack')]); await Promise.all([listResp(), page.click('#btnExpBackKinds')]); await settle(200);
  await Promise.all([listResp(), page.click('.exp-kind-board[data-exp-tab="equipment"]')]); await settle(300);
  ok(await page.$('#btnExpFuel'), '⛽ صرف وقود');
  await page.click('#btnAddExp'); await page.waitForSelector('#vexpDept');
  await page.selectOption('#exPerson', 'q1');
  await page.fill('#exLines .ex-line:nth-child(1) .ex-item', 'الضريبة السنوية'); await page.fill('#exLines .ex-line:nth-child(1) .ex-amt', '400');
  await Promise.all([page.waitForResponse((x) => x.url().endsWith('/api/v1/expenses') && x.request().method() === 'POST'), page.click('#btnSaveEx')]); await settle(500);
  ok((await page.innerText('#expTitle')).includes('كل'), 'بعد الحفظ: جدول المعدات');
  eq(await texts('#expTable tbody tr td:nth-child(2)'), ['لودر كبير'], 'اسم المعدة');

  console.log('[13م.4ج] الأقسام');
  await Promise.all([listResp(), page.click('#btnExpSecBack')]); await settle(200);
  await page.click('#btnExpAddSec'); await page.fill('#expSecName', 'تشغيل');
  await Promise.all([listResp(), page.click('#btnDoExpSec')]); await settle(300);
  eq(await texts('.exp-sec-board .board-card-title'), ['الكل', 'تشغيل'], 'قسم جديد');
  ok((await page.innerText('.exp-sec-board[data-exp-sec="تشغيل"]')).includes('🔧'), 'أيقونة القسم');

  console.log('[13م.4ج] الواجهة القديمة شايفة نفس السجلات');
  await page.goto(url + '/app/'); await page.evaluate(() => window.__loadData()); await page.waitForFunction((sid) => typeof DATA !== 'undefined' && (DATA.expenses || []).some((e) => e.id === sid && e.amount === 150) && (DATA.supervisorExpenses || []).some((e) => e.id === sid), sid, { timeout: 15000 });
  ok(true, 'expenses وsupervisorExpenses في DATA');
  adminTok = await page.evaluate(() => WebSession.token());

  console.log('[13م.4ج] الحذف');
  await page.goto(url + '/app/expenses?tab=supervisors&all=1'); await page.waitForSelector('#expTable', { timeout: 20000 }); await settle(300);
  await Promise.all([listResp(), page.click(`.btn-del-exp[data-id="${sid}"]`)]); await settle(300);
  eq(await page.innerText('#expCount'), '0', 'اتحذف');

  console.log('[13م.4ج] «عرض فقط»');
  eq((await api('POST', '/api/users', { username: 'ex_v', password: 'Data#User#2026', name: 'مشاهد', role: 'viewer' })).status, 201, 'مستخدم «عرض فقط»');
  const ctx2 = await browser.newContext({ viewport: { width: 1400, height: 900 }, locale: 'ar-EG' });
  const p2 = await ctx2.newPage();
  const p2err = []; p2.on('console', (m) => { if (m.type() === 'error') p2err.push(m.text()); });
  await p2.goto(url + '/app/login'); await p2.waitForSelector('input[type="password"]');
  await p2.fill('#username', 'ex_v'); await p2.fill('#password', 'Data#User#2026'); await p2.click('#loginBtn');
  await p2.waitForTimeout(1500);
  await p2.goto(url + '/app/expenses?tab=workers&all=1'); await p2.waitForSelector('#expTable', { timeout: 20000 }); await p2.waitForTimeout(300);
  ok(await p2.$('#btnAddExp:disabled') && await p2.$('.btn-edit-exp:disabled') && await p2.$('.btn-del-exp:disabled'), 'مفيش إضافة ولا تعديل ولا حذف');
  ok(!p2err.some((x) => /40[0-9]/.test(x)), 'مفيش أخطاء طلبات في الكونسول', p2err);
  await ctx2.close();

  await browser.close();
  summary(errors);
})().catch((e) => { console.error(e); process.exit(1); });
