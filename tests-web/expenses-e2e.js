// المصروفات (المجموعة 6) وتكاليف المواقع (المجموعة 5): تبويبات /expenses واختيار البنود، ونافذة الإدخال، وتبويب العُهد في /costs.
// التشغيل: node tests-web/expenses-e2e.js (build للسيرفر والواجهة + PostgreSQL). بيانات تجريبية بس.
'use strict';
const path = require('path');
const { openWebApp } = require(path.join(__dirname, 'lib/harness'));
const { baseUser, eq, ok, soon, summary, staleReply } = require(path.join(__dirname, 'lib/lib'));
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
(async () => {
  const seed = { users: [baseUser], schemaVersion: 9, projects: [{ id: 'pA', code: 'PRJ-001', name: 'مشروع الشروق', status: 'active' }] };
  const { browser, page, base: url, errors } = await openWebApp(seed);
  let adminTok = null;
  page.on('request', (r) => { const h = r.headers().authorization; if (h && !r.headers()['x-e2e'] && /\/api\//.test(r.url()) && h.startsWith('Bearer ')) adminTok = h.slice(7); });
  adminTok = adminTok || await (await page.waitForFunction(() => WebSession.token())).jsonValue();
  // جسم رد الحفظ بيتقرا في Node قبل ما يوصل للصفحة (زي D-0001 في accounting-e2e): Playwright أحيانًا بيضيّعه تحت الحمل
  const bodies = new Map();
  await page.context().route(/\/api\/v1\/general-expenses(\/batch)?$/, async (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    const response = await route.fetch({ maxRetries: 2 }), body = await response.text(); // اتصال خامل السيرفر قفله في نفس اللحظة: الطلب ماوصلش فبيتعاد
    bodies.set(new URL(route.request().url()).pathname, body); return route.fulfill({ response, body });
  });
  const bodyOf = (r) => JSON.parse(bodies.get(new URL(r.url()).pathname)); // بالعنوان: الـ service worker بيبدّل الطلب نفسه
  const call = (m, u, body) => page.evaluate(async ([m, u, body, tok]) => {
    const res = await fetch(u, { method: m, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tok, 'x-e2e': '1', 'Idempotency-Key': 'e2e-' + Math.random().toString(36).slice(2) + Date.now() }, body: body ? JSON.stringify(body) : undefined });
    let j = null; try { j = await res.json(); } catch (e) { /* */ } return { status: res.status, body: j };
  }, [m, u, body || null, adminTok]);
  // الصفحة ممكن تجدّد الجلسة وقت الطلب، فالتوكن القديم بيرجّع 401: بنعيد بالتوكن الحالي
  const api = async (m, u, body) => {
    let r = await call(m, u, body);
    for (let i = 0; i < 5 && r.status === 401; i++) { await page.waitForTimeout(1000); adminTok = (await page.evaluate(() => WebSession.token())) || adminTok; r = await call(m, u, body); }
    return r;
  };
  const itemBtn = '#gxRow1 .mbs-tr';
  const codes = async () => { await page.click(itemBtn); await page.waitForSelector('#gxRow1 .mbs-opt'); const x = await page.$$eval('#gxRow1 .mbs-opt', (o) => o.map((e) => e.textContent.trim().slice(0, 4))); await page.click(itemBtn); return x; };
  // البند من القايمة والبحث اللي جواها
  const pickItem = async (q, code = q) => {
    const starts = (sel) => page.waitForFunction(([x, c]) => document.querySelector(x)?.textContent.trim().startsWith(c), [sel, code]);
    await page.click(itemBtn); await page.fill('#gxRow1 .mbs-sb input', q); await starts('#gxRow1 .mbs-opt'); await page.click('#gxRow1 .mbs-opt >> nth=0'); await starts(itemBtn); await page.waitForTimeout(100);
  };
  const goes = (sel) => page.$eval(sel, (a) => a.getAttribute('href').replace(/[0-9a-f]{8}-[0-9a-f-]{27}/, 'ID')); // الرابط رايح فين
  const openTab = async (id) => { await page.click('#expTab-' + id); await page.click('#btnAddGx'); await page.waitForSelector('#gxModal'); };
  const close = () => page.click('#gxModal .modal-close');

  for (const u of ['/api/v1/gl/accounts/load-template', '/api/v1/gl/expense-items/sync', '/api/v1/gl/cost-centers/sync-projects']) ok((await api('POST', u)).status < 300, 'تجهيز ' + u.split('/').pop());
  const accounts = (await api('GET', '/api/v1/gl/accounts')).body;
  const a1212 = (accounts.rows || accounts.accounts || accounts).find((a) => a.code === '1212');
  eq((await api('POST', '/api/v1/gl/treasuries', { code: 'CUST-1', name: 'عُهدة موقع الشروق', kind: 'custody', accountId: a1212.id, custodian: 'سامي المشرف' })).status, 201, 'عُهدة على 1212');

  console.log('[تجهيز] قيد إهلاك مرحَّل على 6311 وتغذية العُهدة');
  const day = new Date().toISOString().slice(0, 10), shown = day.split('-').map(Number).reverse().join('/');
  const list = accounts.rows || accounts.accounts || accounts, idOf = (code) => list.find((a) => a.code === code).id;
  const cc = (await api('GET', '/api/v1/general-expenses/options')).body.costCenters.find((c) => c.kind === 'admin').id;
  await api('POST', '/api/v1/gl/fiscal-years', { year: Number(day.slice(0, 4)) });
  const fm = (await api('POST', '/api/users', { username: 'ex_fm', password: 'Data#User#2026', name: 'المدير المالي', role: 'financeManager' })).body;
  await api('PUT', '/api/users/' + (fm.user || fm).id + '/doc-actions', { approve: true });
  const { request } = require('playwright');
  const fmCtx = await request.newContext({ baseURL: url });
  const login = await (await fmCtx.post('/api/auth/login', { data: { username: 'ex_fm', password: 'Data#User#2026' } })).json();
  const asFm = async (u, body) => { const r = await fmCtx.post(u, { headers: { Authorization: 'Bearer ' + login.accessToken, 'Idempotency-Key': 'fm-' + Math.random().toString(36).slice(2) }, data: body }); return { status: r.status(), body: await r.json() }; };
  await api('POST', '/api/v1/approvals/config/document-types', { code: 'gl-journal', name: 'قيد يومية', module: 'gl.journals' });
  await api('POST', '/api/v1/approvals/config/workflows', { documentType: 'gl-journal', levels: [{ mode: 'ANY', approvers: [{ type: 'USER', ref: (fm.user || fm).id || login.user.id }] }] });
  const postJournal = async (description, debit, amount) => {
    let j = (await api('POST', '/api/v1/gl/journals', { date: day, description, lines: [{ ...debit, debit: amount, credit: '0' }, { accountId: idOf('3111'), debit: '0', credit: amount }] })).body;
    j = (await api('POST', '/api/v1/gl/journals/' + j.id + '/submit', { rev: j.rev })).body;
    await asFm('/api/v1/approvals/requests/' + j.approvalRequestId + '/approve', {});
    return asFm('/api/v1/gl/journals/' + j.id + '/post', { rev: (await api('GET', '/api/v1/gl/journals/' + j.id)).body.rev });
  };
  const ccA = (await api('GET', '/api/v1/general-expenses/options')).body.costCenters.find((c) => c.projectId === 'pA').id;
  const posted = await postJournal('إهلاك الشهر', { accountId: idOf('6311'), costCenterId: cc }, '450.75');
  const funded = await postJournal('تغذية العُهدة', { accountId: a1212.id }, '5000');
  const onSite = await postJournal('تكلفة موقع بقيد', { accountId: idOf('5151'), costCenterId: ccA }, '900');
  eq([posted.status, funded.status, onSite.status], [201, 201, 201], 'القيود اترحّلت');

  console.log('[المصروفات] ستة تبويبات من غير أرشيف ولا عُهد ولا ملخص');
  await page.goto(url + '/app/expenses'); await page.waitForSelector('#gxStats', { timeout: 20000 });
  eq(await page.$$eval('[role="tab"]', (x) => x.map((t) => t.id.replace('expTab-', ''))), ['all', 'office', 'payroll', 'tenders', 'finance', 'recurring'], 'التبويبات');
  eq(await page.$$eval('#expSummary, #exCenterTable, #gxRecurringTable', (x) => x.length), 0, 'مفيش جداول متكدسة');
  await page.waitForSelector('#gxTable tr[data-ledger]');
  const row = await page.innerText('#gxTable tr[data-ledger]');
  ok(row.includes('6311') && row.includes(posted.body.number) && row.includes(shown), 'الإهلاك ظاهر في «الكل» من القيد', row);
  eq(await page.$$eval('#gxTable tr[data-ledger] .gx-view', (x) => x.length), 0, 'للعرض بس');
  ok((await page.innerText('#gxStats')).includes('(1)'), 'محسوب في الكارت');
  const sources = (box) => page.$$eval(box + ' [data-src]', (x) => x.map((b) => [b.dataset.src, b.getAttribute('aria-pressed'), b.textContent.trim()]));
  eq(await sources('#gxSources'), [['', 'true', 'الكل'], ['docs', 'false', 'سندات المصروفات (0)0.00'], ['manual', 'false', 'قيد يدوي (1)450.75']], 'الإجمالي متقسّم بمصدره');
  eq([await page.innerText('#gxTable tr[data-ledger] .gx-src'), await goes('#gxTable tr[data-ledger] .gx-src')], ['قيد يدوي', '/app/accounting/journals?open=ID'], 'السطر مكتوب عليه مصدره وبيفتحه');
  await page.click('#gxSources [data-src="docs"]');
  await soon(() => page.evaluate(() => [document.querySelectorAll('#gxTable tr[data-ledger]').length, document.querySelector('#gxSum').textContent.trim()]), [0, '0.00'], 'مصدر واحد: الجدول والكارت بتوعه بس');
  eq((await sources('#gxSources')).map((x) => x[1]), ['false', 'true', 'false'], 'التقسيم فاضل على الكل');
  await page.click('#gxSources [data-src="manual"]'); await soon(() => page.textContent('#gxSum').then((x) => x.trim()), '450.75', 'والقيود لوحدها');
  await page.fill('#gxFrom', '2099-01-01'); await soon(() => sources('#gxSources'), [], 'فترة من غير قيود: رجع للكل');
  await page.fill('#gxFrom', ''); await soon(async () => (await sources('#gxSources')).map((x) => x[1]), ['true', 'false', 'false'], 'ومفيش مصدر متعلّق');
  await page.click('#btnGxTree'); await page.waitForSelector('#gxTreePanel tr[data-acc="6311"]');
  ok(await page.$('#gxTreeTable tr[data-acc="63"]') && await page.$('#gxTreeTable tr[data-acc="66"]'), '63 و66 في الشجرة');
  eq(await page.$$eval('#gxTable', (x) => x.length), 0, 'الشجرة بدل الجدول');
  await staleReply(page, { name: 'شجرة المصروفات: رد فترة قديمة مايكتبش فوق الأحدث', match: '/api/v1/general-expenses/tree', read: '#gxTreeTable', older: () => page.fill('#gxFrom', '2099-01-01'), newer: () => page.fill('#gxFrom', '') });
  await page.click('#btnGxTree'); await page.waitForSelector('#gxTable');

  await page.click('#btnGxBudgets'); await page.waitForSelector('#gxBudgetsTable'); await page.waitForTimeout(300);
  const year = await page.inputValue('#gxbYear');
  await staleReply(page, { name: 'ميزانيات البنود: رد سنة قديمة مايكتبش فوق الأحدث', match: '/api/v1/general-expenses/budgets', read: '#gxBudgetsTable', tamper: (b) => ({ ...b, rows: [{ accountId: 'old', code: '6999', name: 'سنة قديمة', budget: '1', used: '0', remaining: '1', over: false }] }),
    older: () => page.fill('#gxbYear', String(Number(year) - 1)), newer: () => page.fill('#gxbYear', year) });
  await page.click('#btnGxBudgets'); await page.waitForSelector('#gxBudgetsTable', { state: 'detached' });

  console.log('[المصروفات] البنود حسب التبويب');
  await openTab('all');
  let c = await codes();
  ok(c.length > 20 && c.every((x) => x.startsWith('6')), 'الكل: المجموعة 6 بس', c);
  ok(['6111', '6114', '6124', '6127', '6135', '6412', '6515'].every((x) => c.includes(x)), 'مفيش حسابات مختفية', c);
  eq(await page.$$eval('#gxPay option[value="sites"], #gxEquipment, #gxSplit, #gxModal details, #gxSearch', (x) => x.length), 0, 'من غير عُهدة موقع ولا معدة');
  await close();
  for (const [tab, re] of [['office', /^61[23]/], ['payroll', /^611/], ['tenders', /^62/], ['finance', /^6[45]/]]) {
    await openTab(tab);
    c = await codes();
    ok(c.length > 0 && c.every((x) => re.test(x)), 'بنود تبويب ' + tab, c);
    await close();
  }
  await openTab('all');
  const chosen = () => page.$eval(itemBtn, (b) => b.textContent.trim().slice(0, 4));
  await pickItem('ايجار المقر', '6121');
  eq(await chosen(), '6121', 'البحث من غير همزة');
  await pickItem('٦١٣٥', '6135'); await page.waitForSelector('#gxEquipment');
  eq(await chosen(), '6135', 'البحث بأرقام عربية');
  eq(await page.$eval('#gxDate', (x) => x.dataset.text), shown, 'التاريخ في النافذة بنفس شكل الجدول');
  ok(await page.isVisible('#gxParty') && await page.isVisible('#gxDocType') && await page.isVisible('#gxExt') && await page.isVisible('#gxNotes'), 'الصف الرابع ظاهر على طول');
  eq(await page.$$eval('#gxMonths', (x) => x.length), 0, 'عدد الشهور مستخبي لحد التفعيل');
  await page.check('#gxPrepaid'); await page.waitForSelector('#gxMonths'); await page.uncheck('#gxPrepaid');
  for (const width of [1400, 800]) {
    await page.setViewportSize({ width, height: 900 });
    eq(await page.evaluate(() => { const top = (s) => Math.round(document.querySelector(s).getBoundingClientRect().top); return top('#gxDocType + .mbx') - top('#gxExt'); }), 0, 'نوع ورقم المستند جنب بعض على عرض ' + width);
  }
  await page.setViewportSize({ width: 1400, height: 900 });
  await close();

  console.log('[المصروفات] البند اللي ليه شاشة تانية مقفول هنا');
  const saves = () => page.$$eval('#btnGxSave, #btnGxSaveSend', (x) => x.map((b) => b.disabled));
  await openTab('payroll');
  await page.click(itemBtn); await page.waitForSelector('#gxRow1 .mbs-opt');
  ok((await page.$$eval('#gxRow1 .mbs-opt', (x) => x.map((o) => o.textContent))).some((x) => x.includes('6111') && x.includes('بيتسجّل من «الذمم والمدفوعات (لنا وعلينا)»')), 'القايمة بتقول البند بيتسجّل منين');
  await page.click(itemBtn);
  await pickItem('6111'); await page.waitForSelector('#gxLocked');
  ok((await page.innerText('#gxLocked')).includes('رواتب الموظفين بتتحسب لوحدها، وبتتدفع من فئة الأفراد والمعدات في «الذمم والمدفوعات (لنا وعلينا)»'), 'السبب مكتوب');
  eq([await goes('#gxLocked a'), await saves()], ['/app/receivables?tab=payable&type=people', [true, true]], 'رابط المكان الصح، والحفظ مقفول');
  await pickItem('6112'); await page.waitForSelector('#gxAutoNote');
  eq([await page.$$eval('#gxLocked', (x) => x.length), await saves()], [0, [false, false]], 'التأمينات مفتوحة بتنبيه');
  ok((await page.innerText('#gxAutoNote')).includes('حصة الشركة في التأمينات'), 'والتنبيه بيقول ليه');
  await close();

  console.log('[المصروفات] الآجل باسم الطرف');
  await openTab('office'); await pickItem('6122');
  await page.fill('#gxDesc', 'اشتراك نت آجل'); await page.fill('#gxAmount', '300'); await page.selectOption('#gxPay', 'credit'); await page.waitForSelector('#gxCredit');
  await page.selectOption('#gxCredit', idOf('2242'));
  ok(/الجهة المستفيدة \*/.test(await page.$eval('#gxParty', (x) => x.closest('label').textContent)), 'الخانة عليها نجمة');
  await page.click('#btnGxSave'); await page.waitForFunction(() => /محتاج اسم الطرف/.test(document.body.textContent)); ok(await page.$('#gxModal'), 'من غير اسم مابيتحفظش');
  await page.fill('#gxParty', 'شركة الاتصالات');
  const [owed] = await Promise.all([page.waitForResponse((x) => /\/api\/v1\/general-expenses$/.test(x.url()) && x.request().method() === 'POST'), page.click('#btnGxSave')]);
  eq([owed.status(), bodyOf(owed).partyName], [201, 'شركة الاتصالات'], 'اتحفظ باسمه');
  await page.waitForSelector('#gxDetail'); await page.click('#gxDetail .modal-close');
  await openTab('tenders');
  await pickItem('6211');
  await page.waitForFunction(() => /المناقصة/.test(document.querySelector('#gxRow2').textContent)); ok(true, 'خانة المناقصة');
  await close();

  console.log('[المصروفات] حفظ بمرفق');
  await openTab('office');
  await pickItem('6135'); await page.waitForSelector('#gxEquipment');
  await pickItem('6121');
  eq(await page.$$eval('#gxEquipment', (x) => x.length), 0, 'المعدة للسيارات الإدارية بس');
  ok((await page.textContent('#gxTreasury')).includes('المتاح'), 'الرصيد المتاح ظاهر');
  ok((await page.innerText('#gxModal .rf-add')).includes('إضافة مرفقات'), 'زر المرفقات ظاهر في النافذة');
  await page.setInputFiles('#gxFile', { name: 'receipt.png', mimeType: 'image/png', buffer: PNG });
  await page.fill('#gxDesc', 'إيجار المقر'); await page.fill('#gxAmount', '1250.5');
  await page.selectOption('#gxPay', 'bank');
  const uploaded = page.waitForResponse((x) => /\/api\/attachments\?/.test(x.url()) && x.request().method() === 'POST');
  const [saved] = await Promise.all([page.waitForResponse((x) => /\/api\/v1\/general-expenses$/.test(x.url()) && x.request().method() === 'POST'), page.click('#btnGxSave')]);
  const sv = bodyOf(saved);
  eq([saved.status(), sv.total, sv.payMethod, sv.accountCode], [201, '1250.500000', 'bank', '6121'], 'اتحفظ مسودة');
  eq((await uploaded).status(), 201, 'المرفق اترفع مع الحفظ');
  await page.waitForSelector('#gxDetail'); await page.click('#gxDetail .modal-close');

  console.log('[إدخال مجمّع]');
  await page.click('#expTab-all'); await page.click('#btnGxBatch'); await page.waitForSelector('#gxbModal .gxb-row');
  eq(await page.$$eval('#gxbModal .gxb-project, #gxbModal .gxb-treasury option[value^="sites"]', (x) => x.length), 0, 'من غير مشروع ولا عُهدة في المصروفات');
  ok((await page.textContent('#gxbModal .gxb-treasury')).includes('المتاح'), 'الخزنة برصيدها');
  eq(await page.$eval('#gxbModal .gxb-item option[value="' + idOf('6111') + '"]', (o) => [o.disabled, /من «الذمم والمدفوعات \(لنا وعلينا\)»/.test(o.textContent)]), [true, true], 'البند المقفول ظاهر باسم شاشته ومايتختارش');
  await page.selectOption('#gxbModal .gxb-item >> nth=0', idOf('6121'));
  await page.fill('#gxbModal .gxb-desc >> nth=0', 'مصروف مجمّع'); await page.fill('#gxbModal .gxb-amount >> nth=0', '75');
  const [bt] = await Promise.all([page.waitForResponse((x) => /general-expenses\/batch$/.test(x.url())), page.click('#btnGxbSave')]);
  eq([bt.status(), bodyOf(bt).created], [201, 1], 'اتحفظ المجمّع');

  console.log('[المصاريف الدورية]');
  await page.click('#expTab-recurring'); await page.waitForSelector('#gxRecurringTable');
  ok(await page.$('#btnGxrGen'), 'زرار توليد مسودات الشهر');
  await page.click('#btnGxrNew'); await page.waitForSelector('#gxrModal');
  eq([await page.$eval('#gxrAcc option[value="' + idOf('6111') + '"]', (o) => o.disabled), await page.$$eval('#gxrParty', (x) => x.length)], [true, 0], 'البند المقفول مايتكررش');
  await page.fill('#gxrName', 'إيجار مخزن الأدوات'); await page.selectOption('#gxrAcc', idOf('6121')); await page.fill('#gxrAmt', '700'); await page.fill('#gxrDesc', 'إيجار المخزن');
  await page.selectOption('#gxrPay', 'credit'); await page.waitForSelector('#gxrParty'); await page.selectOption('#gxrCredit', idOf('2242'));
  await page.click('#btnGxrSave'); ok(await page.$('#gxrModal'), 'المتكرر الآجل كمان محتاج الطرف');
  await page.fill('#gxrParty', 'صاحب المخزن');
  const [rec] = await Promise.all([page.waitForResponse((x) => /\/recurring$/.test(x.url()) && x.request().method() === 'POST'), page.click('#btnGxrSave')]);
  eq([rec.status(), rec.request().postDataJSON().partyName], [201, 'صاحب المخزن'], 'المتكرر اتحفظ باسم الطرف');
  await page.waitForSelector('#gxRecurringTable tr[data-rec]');
  await page.click('#gxRecurringTable .gxr-toggle'); await page.waitForFunction(() => /موقوف/.test(document.querySelector('#gxRecurringTable tr[data-rec]').textContent));
  eq((await api('POST', '/api/v1/general-expenses/recurring', { name: 'اشتراك الإنترنت', accountId: idOf('6122'), description: 'اشتراك الإنترنت', amount: '850', dayOfMonth: 1, payMethod: 'cash' })).status, 201, 'مصروف دوري');
  await page.click('#expTab-all'); await page.click('#expTab-recurring'); await page.waitForFunction(() => document.querySelectorAll('#gxRecurringTable tr[data-rec]').length === 2);
  await page.click('#btnGxrGen'); await page.waitForFunction((m) => [...document.querySelectorAll('#gxRecurringTable tr[data-rec]')].some((r) => /اشتراك الإنترنت/.test(r.textContent) && r.textContent.includes(m)), shown.split('/').slice(1).join('/'));
  await page.click('#expTab-all'); await page.waitForFunction(() => [...document.querySelectorAll('#gxTable tr[data-gx]')].some((r) => /اشتراك الإنترنت/.test(r.textContent) && /الإدارة العامة/.test(r.cells[4].textContent)));
  ok(true, 'مسودة الشهر اتولّدت على الإدارة العامة');

  console.log('[التكاليف] العُهد');
  await page.goto(url + '/app/costs'); await page.waitForSelector('#expTab-custody', { timeout: 20000 });
  await page.click('#expTab-custody'); await page.waitForSelector('[data-custody="1212"]');
  ok((await page.textContent('[data-custody="1212"]')).includes('عُهدة موقع الشروق'), 'العُهدة ظاهرة');
  ok((await page.textContent('[data-custody="1212"] .gx-cust-avail')).includes('5,000.00'), 'الرصيد المتاح');
  eq(await page.$$eval('.toast.show, .err', (x) => x.filter((e) => e.textContent.includes('المصروف غير موجود')).length), 0, 'من غير رسالة خطأ');
  await page.click('.gx-cust-spend'); await page.waitForSelector('#gxModal');
  eq(await page.inputValue('#gxPay'), 'sites', 'الدفع من العُهدة');
  ok((await page.textContent('#gxTreasury')).includes('عُهدة موقع الشروق'), 'العُهدة مختارة');
  await pickItem('5151');
  await page.selectOption('#gxCc', { index: 1 }); await page.fill('#gxDesc', 'نقل من العُهدة'); await page.fill('#gxAmount', '120');
  const [spent] = await Promise.all([page.waitForResponse((x) => /\/api\/v1\/general-expenses$/.test(x.url()) && x.request().method() === 'POST'), page.click('#btnGxSaveSend')]);
  const sp = bodyOf(spent);
  eq([spent.status(), sp.payMethod, sp.payAccountId], [201, 'sites', a1212.id], 'المصروف اتسجّل على العُهدة');
  await page.waitForSelector('#gxDetail'); await page.click('#gxDetail .modal-close');
  const okd = await asFm('/api/v1/general-expenses/' + sp.id + '/approve', { rev: (await api('GET', '/api/v1/general-expenses/' + sp.id)).body.rev });
  eq([okd.status, okd.body.status], [200, 'معتمد'], 'المدير المالي اعتمده');
  await page.click('#expTab-projects'); await page.click('#expTab-custody');
  await page.waitForFunction(() => /4,880/.test(document.querySelector('.gx-cust-avail')?.textContent || ''));
  ok((await page.textContent('[data-custody="1212"]')).includes('120.00'), 'المتاح في العُهدة نقص بالمعتمد (5000 − 120)');

  console.log('[التكاليف] إضافة تكلفة موقع');
  await page.click('#btnAddGx'); await page.waitForSelector('#gxModal');
  c = await codes();
  ok(c.every((x) => x.startsWith('5')) && ['5111', '5132', '5141', '5151', '5217'].every((x) => c.includes(x)), 'كل فروع المجموعة 5', c);
  const kinds = () => page.$$eval('#gxCc optgroup', (x) => x.map((g) => g.label));
  await pickItem('5133'); await page.waitForSelector('#gxEquipment');
  eq(await kinds(), ['مشروع مقاولة', 'أسطول المعدات والورشة'], 'فرع 513: مشروع أو أسطول المعدات، والمعدة ظهرت');
  await pickItem('5172'); eq(await kinds(), ['مشروع مقاولة', 'عقد توريد / توريدات'], 'فرع 517: مشروع أو توريدات');
  await pickItem('5156'); eq(await kinds(), ['مشروع مقاولة', 'التشغيل المشترك'], '5156: مشروع أو المخزن المركزي');
  await pickItem('5211'); eq(await page.$eval('#gxCc', (x) => x.selectedOptions[0].textContent.includes('التشغيل المشترك والمخزن المركزي')), true, 'فرع 521: المشترك لوحده');
  await pickItem('5151'); eq([await kinds(), await page.inputValue('#gxCc')], [['مشروع مقاولة'], ''], 'فرع 515: مشروع بس');
  for (const [code, to] of [['5111', '/app/warehouses'], ['5141', '/app/subcontractor-certificates'], ['5121', '/app/receivables?tab=payable&type=people'], ['5136', '/app/accounting/assets']]) { await pickItem(code); await soon(() => goes('#gxLocked a').catch(() => ''), to, 'بند ' + code + ' بيتسجّل من شاشته'); }
  await pickItem('5132'); await page.waitForSelector('#gxAutoNote'); eq([await goes('#gxAutoNote a'), await saves()], ['/app/fuel-logs', [false, false]], 'الوقود مفتوح بتنبيه');
  await pickItem('5133'); eq(await page.$$eval('#gxLocked, #gxAutoNote', (x) => x.length), 0, 'والصيانة من غير تنبيه');
  await pickItem('5151');
  eq(await page.$$eval('#gxPrepaid', (x) => x.length), 0, 'من غير مدفوع مقدماً في التكاليف');
  await page.click('#btnGxDetail'); await page.waitForSelector('#gxModal .gx-line'); await page.click('#btnGxDetail'); await page.waitForSelector('#gxAmount');
  await page.fill('#gxDesc', 'نقل ومشال'); await page.fill('#gxAmount', '300');
  await page.click('#btnGxSave');
  ok(await page.$('#gxModal'), 'المشروع إلزامي');
  await page.selectOption('#gxCc', { index: 1 });
  const [cost] = await Promise.all([page.waitForResponse((x) => /\/api\/v1\/general-expenses$/.test(x.url()) && x.request().method() === 'POST'), page.click('#btnGxSave')]);
  eq([cost.status(), bodyOf(cost).accountCode], [201, '5151'], 'اتحفظت التكلفة');
  await page.waitForSelector('#gxDetail'); await page.click('#gxDetail .modal-close');
  await page.click('#expTab-gx'); await page.waitForFunction(() => document.querySelectorAll('#gxTable tr[data-gx]').length >= 2);
  eq(await page.$$eval('#gxTable tbody tr[data-gx]', (x) => x.map((r) => r.cells[2].textContent.trim()[0]).join('')), '55', 'سندات التكاليف فيها المجموعة 5 بس');
  await page.click('#btnGxBatch'); await page.waitForSelector('#gxbModal .gxb-project');
  await page.selectOption('#gxbModal .gxb-item >> nth=0', idOf('5151'));
  await page.fill('#gxbModal .gxb-desc >> nth=0', 'تكلفة مجمّعة'); await page.fill('#gxbModal .gxb-amount >> nth=0', '60');
  await page.click('#btnGxbSave');
  ok(await page.$('#gxbModal'), 'المشروع إلزامي في المجمّع');
  await page.selectOption('#gxbModal .gxb-project >> nth=0', { index: 1 });
  const [bc] = await Promise.all([page.waitForResponse((x) => /general-expenses\/batch$/.test(x.url())), page.click('#btnGxbSave')]);
  eq([bc.status(), bodyOf(bc).created], [201, 1], 'اتحفظت التكلفة المجمّعة على المشروع');
  await page.click('#expTab-projects'); await page.waitForSelector('#costGrand');
  ok(true, 'تكلفة المشاريع في تبويبها');

  console.log('[الذمم] سداد تكلفة آجلة من العُهدة');
  const due = (await api('POST', '/api/v1/general-expenses', { expenseDate: day, description: 'إيجار سقالات', accountId: idOf('5151'), projectId: 'pA', partyName: 'مؤسسة السقالات', payMethod: 'credit', creditAccountId: idOf('2242'), dueDate: day, docType: 'none', lines: [{ description: 'إيجار سقالات', quantity: '1', unitPrice: '200' }] })).body;
  const sent = (await api('POST', '/api/v1/general-expenses/' + due.id + '/submit', { rev: due.rev })).body;
  eq((await asFm('/api/v1/general-expenses/' + due.id + '/approve', { rev: sent.rev })).status, 200, 'الآجل اتعتمد');
  await page.goto(url + '/app/receivables'); await page.waitForSelector('#oiTable'); await page.click('#oiOut');
  await page.click('#oiTable .oi-pay'); await page.waitForSelector('#pwDueLine');
  await page.waitForSelector('#pwTreasury option[value="' + a1212.id + '"]', { state: 'attached' }); await page.selectOption('#pwTreasury', a1212.id);
  const [paid] = await Promise.all([page.waitForResponse((x) => /\/payments$/.test(x.url()) && x.request().method() === 'POST'), page.click('#pwSave:not([disabled])')]);
  eq([paid.status(), paid.request().postDataJSON().payMethod, paid.request().postDataJSON().payAccountId], [201, 'sites', a1212.id], 'اتسدد من العُهدة');

  console.log('[التكاليف من الأستاذ] مصدر كل رقم، والرد المتأخر');
  await page.goto(url + '/app/costs'); await page.click('#btnCostDetail'); await page.click('#btnLedger'); await page.waitForSelector('#ledgerPanel #ledgerTable'); await page.waitForTimeout(500);
  // القيد اليدوي، والتكلفتين المعتمدتين (قيدهم بيترحّل لوحده مع الاعتماد)
  eq(await sources('#ledgerSources'), [['', 'true', 'الكل'], ['manual', 'false', 'قيد يدوي (1)900.00 ج.م'], ['expense-item', 'false', 'مصروف عام ببند من الدليل (2)320.00 ج.م']], 'إجمالي التكاليف متقسّم بمصدره');
  eq([await page.innerText('#ledgerTable .lg-src'), await goes('#ledgerTable .lg-src')], ['مصروف عام ببند من الدليل', '/app/expenses?open=ID'], 'سطر التكلفة بيفتح مصدره');
  const [lines] = await Promise.all([page.waitForResponse((x) => /cost-ledger\/lines/.test(x.url())), page.click('#ledgerSources [data-src="manual"]')]);
  eq([new URL(lines.url()).searchParams.get('source'), (await sources('#ledgerSources')).map((x) => x[1])], ['manual', ['false', 'true', 'false']], 'والضغط على المصدر بيعرض سطوره');
  await soon(() => page.innerText('#ledgerTable .lg-src'), 'قيد يدوي', 'السطور اللي فضلت'); eq(await goes('#ledgerTable .lg-src'), '/app/accounting/journals?open=ID', 'والقيد اليدوي بيفتح القيود');
  await page.click('#exClear'); await soon(async () => (await sources('#ledgerSources')).map((x) => x[1]), ['true', 'false', 'false'], 'ومسح الفلتر بيرجّع الكل');
  await staleReply(page, { name: 'تكاليف الأستاذ: رد فترة قديمة مايكتبش فوق الأحدث', match: '/api/v1/gl/cost-ledger/summary', read: '#ledgerPanel', older: () => page.fill('#ccFrom', '2099-01-01'), newer: () => page.fill('#ccFrom', '') });

  console.log('[عرض فقط]');
  eq((await api('POST', '/api/users', { username: 'ex_v', password: 'Data#User#2026', name: 'مشاهد', role: 'viewer' })).status, 201, 'مستخدم «عرض فقط»');
  const ctx2 = await browser.newContext({ viewport: { width: 1400, height: 900 }, locale: 'ar-EG' });
  const p2 = await ctx2.newPage();
  const p2err = []; p2.on('console', (m) => { if (m.type() === 'error') p2err.push(m.text()); });
  await p2.goto(url + '/app/login'); await p2.waitForSelector('input[type="password"]');
  await p2.fill('#username', 'ex_v'); await p2.fill('#password', 'Data#User#2026'); await p2.click('#loginBtn');
  await p2.waitForURL((u) => !u.pathname.includes('login'), { timeout: 30000 });
  await p2.goto(url + '/app/expenses'); await p2.waitForSelector('#gxStats', { timeout: 20000 });
  ok(await p2.$('#btnAddGx:disabled'), 'مفيش إضافة');
  ok(!p2err.some((x) => /40[0-9]/.test(x)), 'مفيش أخطاء طلبات في الكونسول', p2err);
  await ctx2.close();

  await browser.close();
  summary(errors);
})().catch((e) => { console.error(e); process.exit(1); });
