// المصاريف (13م.4ج، DEC-0156 م-2): الجدول الموحّد بالفلاتر، ونافذة المصروف بالبنود (والمعدة)، والنسخة القديمة (supervisorExpenses)،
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
  page.on('dialog', (d) => d.accept('سبب تجريبي'));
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


  console.log('[مركز المصروفات] جدول موحّد بالفلاتر');
  await page.goto(url + '/app/expenses'); await page.waitForSelector('#exCenterTable', { timeout: 20000 }); await settle(500);
  eq(await page.innerText('#exCount2'), '1', 'سجل واحد');
  eq(await texts('#exCenterTable tbody tr td:nth-child(4)'), ['وجبات'], 'البند');
  ok((await page.innerText('#exCenterTable tbody tr td:nth-child(7)')).includes('غير مرحَّل'), 'غير مرحَّل');
  await page.click('.btn-view-exp[data-id="x1"]'); await page.waitForSelector('#expDetail');
  eq(await texts('#expDetLines tbody td:first-child'), ['وجبات'], 'تفاصيل المصروف بالبنود');
  ok(await page.$('#expDetail app-attachments'), 'لوحة المرفقات في التفاصيل');
  await page.click('#expDetail .modal-close');

  console.log('[مركز المصروفات] مصروف مشرف بالبنود (والنسخة القديمة)');
  await page.click('#btnAddGx'); await page.click('.btn-pick-kind[data-kind="supervisor"]'); await page.waitForSelector('#expModal');
  eq(await page.inputValue('#exSection'), 'انتقالات', 'نوع المصاريف = أول قسم');
  await page.selectOption('#exPerson', 's1');
  await page.fill('#exLines .ex-line:nth-child(1) .ex-item', 'مواصلات'); await page.fill('#exLines .ex-line:nth-child(1) .ex-amt', '100');
  await page.click('#btnExAddLine');
  await page.fill('#exLines .ex-line:nth-child(2) .ex-item', 'بند تجريبي'); await page.fill('#exLines .ex-line:nth-child(2) .ex-amt', '50');
  eq(await page.innerText('#exTotal'), '150', 'الإجمالي');
  await Promise.all([page.waitForResponse((x) => x.url().endsWith('/api/v1/expenses') && x.request().method() === 'POST'), page.click('#btnSaveEx')]); await settle(800);
  ok(!(await page.$('#expModal')), 'اتحفظ');
  const sup = (await api('GET', '/api/v1/expenses/center?kind=supervisor')).body;
  eq([sup.count, sup.total], [1, 150], 'المشرفون: سجل بـ 150');
  const sid = sup.rows[0].id;
  eq(sup.rows[0].type, '2 بنود', 'النوع = «2 بنود»');

  console.log('[مركز المصروفات] فلتر الفئة وإدارة البنود');
  await page.click('[data-ck="supervisor"]'); await settle(700);
  eq(await page.innerText('#exCount2'), '1', 'فلتر المشرفين');
  await page.click(`.btn-edit-exp[data-id="${sid}"]`); await page.waitForSelector('#expModal');
  eq(await page.inputValue('#exLines .ex-line:nth-child(2) .ex-item'), 'بند تجريبي', 'التعديل بالبنود');
  await page.click('#btnExManageItems'); await page.waitForSelector('#expItemsModal');
  await page.fill('#pItemNew', 'بند للحذف'); await page.click('#btnAddPItem'); await settle(400);
  ok((await page.$$eval('#pItemList .pitem-row', (xs) => xs.map((x) => x.getAttribute('data-item')))).includes('بند للحذف'), 'إضافة بند');
  await page.click('#pItemList .pitem-row[data-item="بند للحذف"] .btn-del-pitem'); await settle(400);
  ok(!(await page.$('#pItemList .pitem-row[data-item="بند للحذف"]')), 'حذف بند من القايمة');
  await page.click('#expItemsModal .modal-close'); await page.click('#expModal .modal-close');

  console.log('[مركز المصروفات] مصروف معدة');
  await page.click('#btnAddGx'); await page.click('.btn-pick-kind[data-kind="equipment"]'); await page.waitForSelector('#vexpDept');
  await page.selectOption('#exPerson', 'q1');
  await page.fill('#exLines .ex-line:nth-child(1) .ex-item', 'الضريبة السنوية'); await page.fill('#exLines .ex-line:nth-child(1) .ex-amt', '400');
  await Promise.all([page.waitForResponse((x) => x.url().endsWith('/api/v1/expenses') && x.request().method() === 'POST'), page.click('#btnSaveEx')]); await settle(800);
  await page.click('[data-ck="equipment"]'); await settle(700);
  eq(await texts('#exCenterTable tbody tr td:nth-child(3)'), ['لودر كبير'], 'اسم المعدة');

  console.log('[مركز المصروفات] زرار واحد لكل أنواع الإدخال');
  eq(await page.$$eval('#btnAddExp, #btnExpLimit, #btnExpAdmin, #expPrint, #expCompBoard, #exNewKind', (x) => x.length), 0, 'الأزرار القديمة اتشالت');
  ok(await page.$('#expExport'), 'تصدير Excel موجود');
  // بنود المصروف محتاجة الدليل (الطلب من الصفحة بمفتاح Idempotency)
  for (const u of ['/api/v1/gl/accounts/load-template', '/api/v1/gl/expense-items/sync']) {
    eq(await page.evaluate(async ([u, t]) => (await fetch(u, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + t, 'x-e2e': '1', 'Idempotency-Key': 'e2e-' + u.length + '-' + Date.now() } })).status, [u, adminTok]), 201, 'تجهيز ' + u.split('/').pop());
  }
  await page.goto(page.url()); await page.waitForSelector('#btnAddGx');
  await page.click('#btnAddGx'); await page.waitForSelector('#gxPickModal');
  eq(await page.$$eval('#gxPickModal .btn-pick-kind', (x) => x.length), 5, 'الأشخاص والمعدة');
  await page.click('#pickExpense'); await page.waitForSelector('#gxModal');
  ok(await page.$$eval('#gxAccount option[value]:not([value=""])', (x) => x.every((o) => !o.textContent.trim().startsWith('5'))), 'المصروف الإداري من غير حسابات التكاليف');
  ok(await page.$('#gxTreasury'), 'اختيار الخزنة أو البنك في المصروف');
  eq(await page.$$eval('#exMonths', (x) => x.length), 0, 'الرسم البياني اتشال');
  ok(await page.isDisabled('#gxAccount'), 'البند مقفول لحد ما يتختار الفرع');
  await page.selectOption('#gxBranch', { index: 1 });
  await page.selectOption('#gxAccount', { index: 1 });
  await page.fill('#gxDesc', 'مصروف بمبلغ واحد'); await page.fill('#gxAmount', '1250.5');
  await page.click('#gxPay [data-pay="bank"]');
  const [saved] = await Promise.all([page.waitForResponse((x) => /\/api\/v1\/general-expenses$/.test(x.url()) && x.request().method() === 'POST'), page.click('#btnGxSave')]);
  const sv = await saved.json();
  eq([saved.status(), sv.total, sv.payMethod, sv.lines.length], [201, '1250.500000', 'bank', 1], 'حفظ من الشكل الجديد بمبلغ واحد');
  await page.goto(page.url()); await page.waitForSelector('#btnAddGx');

  console.log('[مركز المصروفات] الأقسام');
  eq((await api('POST', '/api/v1/expenses/sections', { tab: 'equipment', op: 'add', name: 'تشغيل' })).status, 201, 'قسم جديد');
  eq((await api('GET', '/api/v1/expenses/options?kind=equipment')).body.sections.includes('تشغيل'), true, 'قسم جديد');

  console.log('[مركز المصروفات] الإلغاء بسبب (سلة)');
  await page.click('[data-ck="supervisor"]'); await settle(700);
  await Promise.all([page.waitForResponse((x) => /\/cancel$/.test(x.url())), page.click(`.btn-del-exp[data-id="${sid}"]`)]); await settle(800);
  eq(await page.innerText('#exCount2'), '0', 'اتلغى');

  console.log('[مركز المصروفات] «عرض فقط»');
  eq((await api('POST', '/api/users', { username: 'ex_v', password: 'Data#User#2026', name: 'مشاهد', role: 'viewer' })).status, 201, 'مستخدم «عرض فقط»');
  const ctx2 = await browser.newContext({ viewport: { width: 1400, height: 900 }, locale: 'ar-EG' });
  const p2 = await ctx2.newPage();
  const p2err = []; p2.on('console', (m) => { if (m.type() === 'error') p2err.push(m.text()); });
  await p2.goto(url + '/app/login'); await p2.waitForSelector('input[type="password"]');
  await p2.fill('#username', 'ex_v'); await p2.fill('#password', 'Data#User#2026'); await p2.click('#loginBtn');
  await p2.waitForURL((u) => !u.pathname.includes('login'), { timeout: 30000 });
  await p2.goto(url + '/app/expenses'); await p2.waitForSelector('#exCenterTable', { timeout: 20000 }); await p2.waitForTimeout(500);
  ok(await p2.$('#btnAddGx:disabled') && await p2.$('.btn-edit-exp:disabled') && await p2.$('.btn-del-exp:disabled'), 'مفيش إضافة ولا تعديل ولا حذف');
  ok(!p2err.some((x) => /40[0-9]/.test(x)), 'مفيش أخطاء طلبات في الكونسول', p2err);
  await ctx2.close();

  await browser.close();
  summary(errors);
})().catch((e) => { console.error(e); process.exit(1); });
