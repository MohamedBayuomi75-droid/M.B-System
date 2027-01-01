// نوافذ إدخال قسم الحسابات: 3 خانات في الصف، الملاحظات خانة كبيرة بعد الخانات، وزر المرفقات بيرفع على المستند نفسه.
// التشغيل: node tests-web/entry-forms-e2e.js (build للسيرفر والواجهة + PostgreSQL). بيانات تجريبية بس.
'use strict';
const path = require('path');
const { openWebApp } = require(path.join(__dirname, 'lib/harness'));
const { baseUser, eq, ok, summary } = require(path.join(__dirname, 'lib/lib'));
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const pic = (name) => ({ name, mimeType: 'image/png', buffer: PNG });
const D = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(new Date()), YEAR = Number(D.slice(0, 4));

(async () => {
  const X = { extraFields: [], attachments: [] };
  const seed = { users: [baseUser], schemaVersion: 9, projects: [{ id: 'p1', code: 'PRJ-001', name: 'مشروع تجريبي', status: 'active' }],
    employees: [{ ...X, id: 'e1', code: 'EMP-001', name: 'موظف تجريبي', status: 'active', basicSalary: 8500.75, hireDate: '2026-05-01', jobTitle: 'محاسب' }],
    workers: [{ ...X, id: 'w1', code: 'W-001', name: 'عامل تجريبي', status: 'active', dailyWage: 250 }] };
  const { browser, page, base: url, errors } = await openWebApp(seed);
  let tok = await page.evaluate(() => WebSession.token());
  page.on('request', (r) => { const h = r.headers().authorization; if (h && /\/api\//.test(r.url()) && h.startsWith('Bearer ')) tok = h.slice(7); });
  const api = (m, u, body) => page.evaluate(async ([m, u, body, tok]) => {
    const r = await fetch(u, { method: m, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tok, 'Idempotency-Key': 'k' + Math.random() }, body: body ? JSON.stringify(body) : undefined });
    return { s: r.status, j: await r.json().catch(() => null) };
  }, [m, u, body || null, tok]);
  const up = (collection, id, set) => ({ collection, id, op: 'upsert', baseRev: 0, set: { id, ...set } });
  eq((await api('POST', '/api/sync', { changes: [up('ledger.suppliers', 'sA', { name: 'مورد تجريبي', taxId: '111-222-333', commercialReg: '55120', openingBalance: 0, ...X }), up('clients.customers', 'cA', { name: 'عميل تجريبي', code: 'CUS-001' })] })).s, 200, 'مورد وعميل تجريبي');
  for (const u of ['accounts/load-template', 'expense-items/sync', 'cost-centers/sync-projects']) ok((await api('POST', '/api/v1/gl/' + u)).s < 300, 'تجهيز ' + u);
  const accId = (rows, c) => rows.find((a) => a.code === c)?.id;
  const accounts = (await api('GET', '/api/v1/gl/accounts')).j.rows;
  const cash = (await api('POST', '/api/v1/gl/treasuries', { code: 'C1', name: 'خزنة تجريبية', kind: 'cash', accountId: accId(accounts, '1211') })).j;
  ok(cash?.id, 'خزنة تجريبية');
  // رصيد للخزنة: قيد معتمد من مستخدم تاني ومرحَّل، لأن الصرف مايعديش المتاح
  await api('POST', '/api/v1/gl/fiscal-years', { year: YEAR });
  const fm = (await api('POST', '/api/users', { username: 'ef_fm', password: 'Data#User#2026', name: 'المدير المالي', role: 'financeManager' })).j;
  await api('PUT', '/api/users/' + (fm.user || fm).id + '/doc-actions', { approve: true });
  const fmCtx = await require('playwright').request.newContext({ baseURL: url });
  const login = await (await fmCtx.post('/api/auth/login', { data: { username: 'ef_fm', password: 'Data#User#2026' } })).json();
  const asFm = async (u, body) => (await fmCtx.post(u, { headers: { Authorization: 'Bearer ' + login.accessToken, 'Idempotency-Key': 'fm-' + Math.random() }, data: body })).status();
  await api('POST', '/api/v1/approvals/config/document-types', { code: 'gl-journal', name: 'قيد يومية', module: 'gl.journals' });
  await api('POST', '/api/v1/approvals/config/workflows', { documentType: 'gl-journal', levels: [{ mode: 'ANY', approvers: [{ type: 'USER', ref: (fm.user || fm).id }] }] });
  const jn = async () => (await api('GET', '/api/v1/gl/journals/' + j.id)).j;
  let j = (await api('POST', '/api/v1/gl/journals', { date: `${YEAR}-01-01`, description: 'تغذية الخزنة', lines: [{ accountId: accId(accounts, '1211'), debit: '5000', credit: '0' }, { accountId: accId(accounts, '3111'), debit: '0', credit: '5000' }] })).j;
  j = (await api('POST', '/api/v1/gl/journals/' + j.id + '/submit', { rev: j.rev })).j;
  await asFm('/api/v1/approvals/requests/' + j.approvalRequestId + '/approve', {});
  eq(await asFm('/api/v1/gl/journals/' + j.id + '/post', { rev: (await jn()).rev }), 201, 'رصيد الخزنة اترحّل');
  await page.setViewportSize({ width: 1366, height: 900 });

  const attached = async (collection, recordId) => ((await api('GET', `/api/attachments?collection=${collection}&recordId=${encodeURIComponent(recordId)}`)).j ?? []).map((a) => a.filename);
  const go = async (p, sel) => { await page.goto(url + '/app/' + p); await page.waitForSelector(sel, { timeout: 20000 }); await page.click(sel); };
  /** أقصى عدد خانات في الصف، ومكان وحجم الملاحظات، وزر المرفقات */
  const shape = (box) => page.evaluate((box) => {
    const mo = document.querySelector(box), body = mo.querySelector('.modal-body'), R = (e) => e.getBoundingClientRect();
    const grids = [...mo.querySelectorAll('.form-grid')], fields = grids.flatMap((g) => [...g.children]).filter((c) => R(c).width && !c.classList.contains('fx-notes') && !['DATALIST', 'P', 'SMALL'].includes(c.tagName));
    const cols = grids.map((g) => getComputedStyle(g).gridTemplateColumns.split(' ').length);
    const note = mo.querySelector('.fx-notes textarea'), last = Math.max(...fields.map((f) => R(f).bottom)), add = mo.querySelector('.rf-add');
    return { cols: [...new Set(cols)].join(), afterFields: !!note && R(note).top >= last - 1, big: !!note && R(note).height >= 100 && R(note).width >= R(body).width * 0.9, add: !!add && R(add).top >= (note ? R(note).bottom : last) - 1, spill: body.scrollWidth - body.clientWidth };
  }, box);
  const looks = async (name, box, files = true) => { await page.waitForSelector(box); await page.waitForTimeout(250); eq(await shape(box), { cols: '3', afterFields: true, big: true, add: files, spill: 0 }, `${name}: 3 خانات في الصف والملاحظات كبيرة في الآخر${files ? ' وزر المرفقات تحتها' : ''}`); };
  // جسم رد الحفظ بيتقرا في Node قبل ما يوصل للصفحة (زي D-0001 في accounting-e2e): المتصفح أحيانًا بيضيّعه في CI
  const bodies = new Map();
  await page.context().route(/\/api\/v1\/(gl\/vouchers|supplier-invoices|supplier-payments|dues\/pay-many|costs)$/, async (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    const response = await route.fetch({ maxRetries: 2 }), body = await response.text(); // اتصال خامل السيرفر قفله في نفس اللحظة: الطلب ماوصلش فبيتعاد
    bodies.set(new URL(route.request().url()).pathname, body); return route.fulfill({ response, body });
  });
  const post = (re, click) => Promise.all([page.waitForResponse((r) => re.test(r.url()) && r.request().method() === 'POST'), page.click(click)]).then(([r]) => JSON.parse(bodies.get(new URL(r.url()).pathname)));
  const gone = async (box) => { try { await page.waitForSelector(box, { state: 'detached', timeout: 15000 }); } catch (e) { throw new Error('النافذة ماقفلتش: ' + (await page.locator('.modal .err, .modal .alert-error').allInnerTexts()).join(' | ')); } };

  console.log('[1] سند قبض: اختيار الملفات والرفع على القيد');
  await go('accounting/treasury', '.btn-voucher-in');
  const V = '.modal-overlay .modal';
  await page.waitForSelector('#vAmt'); await looks('سند القبض', V);
  await page.fill('#vAmt', '77'); await page.mouse.click(6, 6); await page.mouse.click(1350, 890); await page.waitForTimeout(400);
  eq(await page.locator('#vAmt').inputValue().catch(() => 'النافذة اتقفلت'), '77', 'الضغط برة النافذة مابيقفلهاش واللي اتكتب بيفضل');
  eq(await page.locator(V + ' .modal-footer button').allInnerTexts(), ['حفظ'], 'آخر النافذة: حفظ بس من غير إلغاء');
  await page.click(V + ' .modal-close'); await gone('#vAmt'); await page.click('.btn-voucher-in'); await page.waitForSelector('#vAmt');
  await page.setInputFiles('#vFile', { name: 'برنامج.exe', mimeType: 'application/octet-stream', buffer: Buffer.from('MZ') });
  ok((await page.innerText(V + ' app-record-files .err')).includes('برنامج.exe'), 'النوع الغلط بيترفض قبل الحفظ وباسم الملف');
  await page.setInputFiles('#vFile', [pic('إيصال-1.png'), pic('إيصال-2.png')]);
  eq(await page.locator('.rf-list li').count(), 2, 'أكتر من ملف في المرة');
  await page.click('.rf-list li:first-child button'); await page.waitForFunction(() => document.querySelectorAll('.rf-list li').length === 1); eq(await page.innerText('.rf-list li span'), 'إيصال-2.png', 'شيل ملف قبل الحفظ');
  await page.fill('#vDate', D); await page.fill('#vAmt', '125.50'); await page.selectOption('#vAccount', accId(accounts, '1213')); await page.fill('#vDesc', 'سند تجريبي بمرفق');
  const voucher = await post(/\/api\/v1\/gl\/vouchers$/, '#btnSaveVoucher'); await gone('#btnSaveVoucher');
  const vId = voucher.id; await page.waitForFunction(() => !document.querySelector('.rf-list'));
  await page.waitForTimeout(600); eq(await attached('gl-journals', vId), ['إيصال-2.png'], 'ملف السند على القيد نفسه');

  console.log('[2] باقي نوافذ الحسابات');
  await go('accounting/journals', '#btnAddJournal'); await page.waitForSelector(V + ' .rf-add'); ok(true, 'القيد اليدوي: زر المرفقات');
  await go('receivables', '#btnNewReceipt'); await looks('سند القبض / التحصيل', '#cwForm');
  await go('accounting/assets', '#btnNewAsset'); await looks('الأصل الثابت', V);
  await go('accounting/assets?tab=issued', '#btnNewGar'); await looks('خطاب الضمان الصادر', V);
  await go('accounting/assets?tab=received', '#btnNewRg'); await looks('خطاب الضمان الوارد', V);
  await go('expenses', '#btnAddGx'); await looks('المصروف', '#gxModal .modal');

  console.log('[3] فاتورة ودفعة مورد');
  await go('supplier-invoices', '#openAddInvoiceModalBtnGlobal'); await looks('فاتورة المورد', V);
  await page.selectOption('#inv_supplier', 'sA'); await page.fill('#inv_number', 'T-77'); await page.fill('#inv_date', D); await page.fill('#inv_baseValue', '1000.5');
  await page.setInputFiles('#invFile', pic('فاتورة.png'));
  const inv = await post(/\/api\/v1\/supplier-invoices$/, '#m_save'); await gone('#m_save');
  eq(await attached('ledger.invoices', inv.id), ['فاتورة.png'], 'ملف الفاتورة اتسجّل عليها');
  await go('receivables', '#btnNewPay'); await page.selectOption('#pwKind', 'supplier'); await looks('سند الصرف', '#pwForm');
  await page.waitForSelector('#pwParty:not([disabled])'); await page.selectOption('#pwParty', 'sA'); await page.waitForSelector('#pwInvoices, #pwNoInvoices'); await page.fill('#pwDate', D); await page.selectOption('#pwTreasury', cash.id); await page.fill('#pwAmount', '200'); await page.fill('#pwNotes', 'ملاحظة دفعة');
  await page.setInputFiles('#pwFile', pic('تحويل.png'));
  const pay = await post(/\/api\/v1\/supplier-payments$/, '#pwSave:not([disabled])'); await gone('#pwForm');
  eq(await attached('ledger.payments', pay.id), ['تحويل.png'], 'ملف الدفعة اتسجّل عليها');

  console.log('[4] سلفة لعامل: الملف بيظهر بعد كده في السجل');
  await go('receivables?tab=payable&type=people', '#dmTable tr[data-id="worker:w1"] .dm-add, [data-kind="all"]'); await page.selectOption('#dmState', 'all'); await page.click('#dmTable tr[data-id="worker:w1"] .dm-add'); await looks('بدل أو خصم أو سلفة', '#daForm');
  await page.selectOption('#daType', 'advance'); await page.selectOption('#daTreasury', cash.id); await page.fill('#daDate', D); await page.fill('#daAmount', '150'); await page.fill('#daItem', 'سلفة تجريبية'); await page.setInputFiles('#daFile', pic('إيصال-سلفة.png'));
  const due = await post(/\/api\/v1\/dues\/pay-many$/, '#daSave'); await gone('#daForm');
  eq(await attached('workerPayments', due.ids[0]), ['إيصال-سلفة.png'], 'ملف الصرف اتسجّل عليه');
  await page.click('#oiLog'); await page.click(`#plTable tr[data-id="${due.ids[0]}"] .pl-view`);
  await page.waitForSelector('#pvFiles #attList li[data-id]'); ok((await page.innerText('#pvFiles #attList')).includes('إيصال-سلفة.png'), '«عرض» في السجل بيبيّن الملف'); ok(!/ج\.م\s*ج\.م/.test(await page.innerText('#pvModal')), 'العملة مكتوبة مرة واحدة');

  console.log('[5] إضافة مستحقات لشخص');
  await page.goto(url + '/app/costs?view=dues'); await page.waitForSelector('.board-card, #btnAddCost', { timeout: 20000 });
  for (let i = 0; i < 3 && !(await page.locator('#btnAddCost').count()); i++) { await page.locator('.board-card').first().click(); await page.waitForTimeout(800); }
  await page.click('#btnAddCost'); await looks('مستحقات شخص', V);
  await page.selectOption('#cstFPerson', { index: 1 }); await page.locator('.cst-item').first().fill('بند تجريبي'); await page.locator('.cst-amt').first().fill('40');
  await page.setInputFiles('#cstFile', pic('كشف.png'));
  const cost = await post(/\/api\/v1\/costs$/, '#btnSaveCost'); await gone('#btnSaveCost');
  eq(await attached('costs', cost.id), ['كشف.png'], 'ملف المستحقات اتسجّل عليها');

  console.log('[6] السداد من الذمم، ورسالة فشل الرفع');
  await page.goto(url + '/app/receivables'); await page.waitForSelector('[data-party="supplier:sA"] .oi-pay', { timeout: 20000 }); await page.click('[data-party="supplier:sA"] .oi-pay'); await page.waitForSelector('#pwDueLine'); await looks('السداد من الذمم', '#pwForm');
  await page.fill('#pwAmount', '100'); if (await page.locator('.pw-inv-amt').count()) await page.fill('.pw-inv-amt', '100'); await page.fill('#pwDate', D); await page.selectOption('#pwTreasury', cash.id); await page.fill('#pwNotes', 'ملاحظة سداد'); await page.setInputFiles('#pwFile', pic('سداد.png'));
  const failUpload = (r) => r.request().method() === 'POST' ? r.fulfill({ status: 500, contentType: 'application/json', body: '{"error":{"message":"عطل تجريبي"}}' }) : r.continue();
  await page.context().route('**/api/attachments?*', failUpload);
  const oi = await post(/\/api\/v1\/supplier-payments$/, '#pwSave:not([disabled])'); await gone('#pwForm');
  const told = await page.innerText('#payDone');
  ok(oi.id && /المرفق ماترفعش/.test(told), 'السداد اتحفظ والمستخدم عرف إن الملف ماترفعش: ' + told);
  await page.context().unroute('**/api/attachments?*', failUpload);
  eq((await api('GET', '/api/v1/supplier-payments/' + oi.id)).j?.notes, 'ملاحظة سداد', 'الملاحظة اتحفظت مع السداد');

  console.log('[7] الموبايل: عمود واحد');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(url + '/app/costs?view=dues'); await page.waitForSelector('.board-card, #btnAddCost', { timeout: 20000 });
  for (let i = 0; i < 3 && !(await page.locator('#btnAddCost').count()); i++) { await page.locator('.board-card').first().click(); await page.waitForTimeout(800); }
  await page.click('#btnAddCost'); await page.waitForSelector('#cstFNotes');
  const mob = await shape(V); eq([mob.cols, mob.spill], ['1', 0], 'الموبايل: عمود واحد من غير خروج عن الشاشة');

  await browser.close();
  const real = errors.filter((e) => !/status of 500/.test(e)); // الـ 500 المتوقع = عطل الرفع التجريبي
  eq(real.length, 0, 'مفيش أخطاء كونسول: ' + real.slice(0, 3).join(' | '));
  summary();
})().catch((e) => { console.error(e); process.exit(1); });
