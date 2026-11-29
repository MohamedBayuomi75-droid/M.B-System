// المحاسبة العامة — الأساس (10.1، DEC-0148): قسم «المحاسبة العامة» في القايمة، ودليل الحسابات (تحميل الدليل المقترح، والإضافة تحت أب، والتعديل)،
// ومراكز التكلفة (مزامنة المشاريع)، والسنة المالية (12 فترة، والقفل بالترتيب، والفتح تاني بسبب)، وصلاحيات المحاسب (مايقفلش الفترات).
// التشغيل: node tests-web/accounting-e2e.js   (محتاج build للسيرفر والواجهة الجديدة + PostgreSQL للاختبار)
'use strict';
const path = require('path');
const { openWebApp } = require(path.join(__dirname, '../tests-merge/harness'));
const { baseUser, eq, ok, summary } = require(path.join(__dirname, '../tests-merge/lib'));
(async () => {
  const seed = { users: [baseUser], schemaVersion: 9, projects: [{ id: 'pA', code: 'PRJ-001', name: 'مشروع الشروق', status: 'active' }, { id: 'pB', code: 'PRJ-002', name: 'برج النيل', status: 'active' }] };
  const { browser, page, base: url, errors } = await openWebApp(seed);
  const settle = (ms = 400) => page.waitForTimeout(ms);
  let adminTok = await page.evaluate(() => WebSession.token());
  page.on('request', (r) => { const h = r.headers().authorization; if (h && /\/api\//.test(r.url()) && h.startsWith('Bearer ')) adminTok = h.slice(7); });
  const api = (m, u, body) => page.evaluate(async ([m, u, body, tok]) => {
    const res = await fetch(u, { method: m, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tok, 'Idempotency-Key': 'gl-e2e-' + Math.random().toString(36).slice(2) }, body: body ? JSON.stringify(body) : undefined });
    let j = null; try { j = await res.json(); } catch (e) { /* */ } return { status: res.status, body: j };
  }, [m, u, body || null, adminTok]);
  const rowText = (code) => page.evaluate((c) => { const tr = document.querySelector(`#glAccTable tr[data-code="${c}"]`); return tr ? tr.innerText.replace(/\s+/g, ' ').trim() : ''; }, code);

  console.log('[القسم والدليل الفاضي]');
  await page.goto(url + '/app/accounting/accounts'); await page.waitForSelector('#glEmpty'); await settle(400);
  ok(await page.evaluate(() => [...document.querySelectorAll('.nav-sections a, .nav-sections button')].some((b) => /المحاسبة العامة/.test(b.textContent))), 'قسم «المحاسبة العامة» في القايمة');
  ok(/وضع ظل/.test(await page.innerText('.page-sub')), 'الشاشة بتقول إنها وضع ظل');

  console.log('[الدليل المقترح]');
  const [l] = await Promise.all([page.waitForResponse((x) => /load-template$/.test(x.url())), page.click('#btnLoadTemplate')]);
  eq(l.status(), 201, 'اتحمّل الدليل المقترح'); await page.waitForSelector('#glAccTable'); await settle(400);
  const total = (await l.json()).loaded;
  eq(await page.evaluate(() => document.querySelector('#glAccCards .stat-card .num').innerText.trim()), String(total), 'كارت عدد الحسابات');
  ok(/1211 الخزينة الرئيسية قالب أصول مدين 4/.test(await rowText('1211')), 'الخزينة الرئيسية: أصول، مدين، المستوى 4، مربوطة بقالب');
  ok(/4111 إيرادات المستخلصات قالب إيرادات دائن 4 إلزامي/.test(await rowText('4111')), 'إيرادات المستخلصات: دائن، ومركز التكلفة إلزامي');
  await page.fill('#glAccSearch', '52'); await settle(200);
  ok(await page.evaluate(() => [...document.querySelectorAll('#glAccTable tbody tr[data-code]')].every((tr) => tr.getAttribute('data-code').startsWith('52'))), 'البحث بالكود');
  await page.fill('#glAccSearch', ''); await page.check('#glPostableOnly'); await settle(200);
  ok(await page.evaluate(() => [...document.querySelectorAll('#glAccTable tbody tr[data-code]')].every((tr) => tr.getAttribute('data-code').length === 4)), 'فلتر التحليلي بس');
  await page.uncheck('#glPostableOnly'); await settle(200);

  console.log('[إضافة وتعديل]');
  await page.click('.btn-add-child[data-code="121"]'); await page.waitForSelector('#appModal #btnSaveAcc');
  eq(await page.inputValue('#glFCode'), '121', 'الكود بيبدأ بكود الأب');
  await page.fill('#glFCode', '1311'); await page.fill('#glFName', 'خزينة موقع الشروق');
  const [a1] = await Promise.all([page.waitForResponse((x) => /\/api\/v1\/gl\/accounts$/.test(x.url()) && x.request().method() === 'POST'), page.click('#btnSaveAcc')]);
  eq([a1.status(), (await a1.json()).message], [400, 'كود الحساب لازم يبدأ بكود الحساب الأب (121) ويبقى أطول منه'], 'كود مش تحت الأب: مرفوض'); await settle(200);
  await page.fill('#glFCode', '1215');
  const [a2] = await Promise.all([page.waitForResponse((x) => /\/api\/v1\/gl\/accounts$/.test(x.url()) && x.request().method() === 'POST'), page.click('#btnSaveAcc')]);
  eq(a2.status(), 201, 'الحساب الفرعي اتضاف'); await settle(500);
  ok(/1215 خزينة موقع الشروق أصول مدين 4/.test(await rowText('1215')), 'الحساب الجديد ورث النوع والطبيعة');
  await page.click('.btn-edit-acc[data-code="1215"]'); await page.waitForSelector('#appModal #btnSaveAcc');
  await page.fill('#glFName', 'عهدة موقع الشروق'); await page.uncheck('#glFActive');
  const [a3] = await Promise.all([page.waitForResponse((x) => /\/api\/v1\/gl\/accounts\//.test(x.url()) && x.request().method() === 'PATCH'), page.click('#btnSaveAcc')]);
  eq(a3.status(), 200, 'التعديل والإيقاف'); await settle(400);
  ok(/عهدة موقع الشروق .* موقوف/.test(await rowText('1215')), 'الاسم الجديد والحالة «موقوف»');

  console.log('[مراكز التكلفة]');
  await page.click('#glTabs [data-tab="costCenters"]'); await page.waitForSelector('#btnSyncProjects'); await settle(300);
  ok(/2 من غير مركز/.test(await page.innerText('#btnSyncProjects')), 'المشاريع اللي مالهاش مركز');
  await Promise.all([page.waitForResponse((x) => /sync-projects$/.test(x.url())), page.click('#btnSyncProjects')]); await settle(500);
  eq(await page.evaluate(() => [...document.querySelectorAll('#glCcTable tbody tr[data-code]')].map((tr) => tr.getAttribute('data-code'))), ['ADM', 'EQP', 'PRJ-001', 'PRJ-002'], 'مركز لكل مشروع + الإدارة العامة والمعدات');

  console.log('[السنة المالية والفترات]');
  await page.click('#glTabs [data-tab="periods"]'); await page.waitForSelector('#glNoYears'); await settle(300);
  await Promise.all([page.waitForResponse((x) => /fiscal-years$/.test(x.url()) && x.request().method() === 'POST'), page.click('#btnAddYear')]); await page.waitForSelector('.glPeriods[data-year="2027"]'); await settle(300);
  eq(await page.evaluate(() => document.querySelectorAll('.glPeriods[data-year="2027"] tbody tr').length), 12, '12 فترة شهرية');
  const [c1] = await Promise.all([page.waitForResponse((x) => /\/close$/.test(x.url())), page.click('.btn-close-period[data-id="2027-02"]')]);
  eq([c1.status(), (await c1.json()).message], [400, 'اقفل الفترات اللي قبلها الأول (يناير)'], 'القفل بالترتيب'); await settle(200);
  await Promise.all([page.waitForResponse((x) => /\/close$/.test(x.url())), page.click('.btn-close-period[data-id="2027-01"]')]); await settle(400);
  ok(/يناير 2027 .* مقفولة/.test(await page.evaluate(() => document.querySelector('.glPeriods tr[data-id="2027-01"]').innerText.replace(/\s+/g, ' '))), 'يناير اتقفلت');
  await page.click('.btn-reopen-period[data-id="2027-01"]'); await page.waitForSelector('#appModal #btnReopen');
  const [r1] = await Promise.all([page.waitForResponse((x) => /\/reopen$/.test(x.url())), page.click('#btnReopen')]);
  eq([r1.status(), (await r1.json()).message], [400, 'اكتب سبب فتح الفترة تاني'], 'الفتح تاني من غير سبب: مرفوض');
  await page.fill('#glReopenReason', 'فاتورة اتسجلت متأخر');
  await Promise.all([page.waitForResponse((x) => /\/reopen$/.test(x.url())), page.click('#btnReopen')]); await settle(400);
  ok(await page.isVisible('.btn-close-period[data-id="2027-01"]'), 'يناير اتفتحت تاني');
  ok(/فاتورة اتسجلت متأخر/.test(await page.evaluate(() => document.querySelector('.glHistory').textContent)), 'السبب في سجل القفل والفتح');

  console.log('[صلاحيات المحاسب]');
  eq((await api('POST', '/api/users', { username: 'acc_ui', password: 'Data#User#2026', name: 'المحاسب', role: 'glAccountant' })).status, 201, 'مستخدم «محاسب» اتعمل');
  const { request } = require('playwright');
  const accCtx = await request.newContext({ baseURL: url, ignoreHTTPSErrors: true });
  const accTok = (await (await accCtx.post('/api/auth/login', { data: { username: 'acc_ui', password: 'Data#User#2026' } })).json()).accessToken;
  const accApi = async (m, u, body) => { const r = await accCtx.fetch(u, { method: m, headers: { Authorization: 'Bearer ' + accTok, 'Idempotency-Key': 'gl-acc-' + Math.random().toString(36).slice(2) }, data: body || undefined }); return r.status(); };
  eq(await accApi('GET', '/api/v1/gl/accounts'), 200, 'المحاسب بيشوف الدليل');
  eq(await accApi('POST', '/api/v1/gl/periods/2027-01/close', { rev: 3 }), 403, 'المحاسب مايقفلش الفترات');
  eq(await accApi('DELETE', `/api/v1/gl/accounts/${(await a2.json()).id}`), 403, 'المحاسب مايمسحش حسابات');
  await accCtx.dispose();

  eq(errors.filter((e) => !/status of 400/.test(e)), [], 'من غير أخطاء (غير الرفض المقصود)');
  await browser.close();
  summary();
})().catch((e) => { console.error(e); process.exit(1); });
