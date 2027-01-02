// المحاسبة العامة — الأساس (10.1، DEC-0148): قسم «المحاسبة العامة» في القايمة، ودليل الحسابات (تحميل الدليل المقترح، والإضافة تحت أب، والتعديل)،
// ومراكز التكلفة (مزامنة المشاريع)، والسنة المالية (12 فترة، والقفل بالترتيب، والفتح تاني بسبب)، وصلاحيات المحاسب (مايقفلش الفترات).
// التشغيل: node tests-web/accounting-e2e.js   (محتاج build للسيرفر والواجهة الجديدة + PostgreSQL للاختبار)
'use strict';
const path = require('path');
const { openWebApp } = require(path.join(__dirname, 'lib/harness'));
const { baseUser, eq, ok, summary, staleReply } = require(path.join(__dirname, 'lib/lib'));
(async () => {
  const seed = { users: [baseUser], schemaVersion: 9, projects: [{ id: 'pA', code: 'PRJ-001', name: 'مشروع الشروق', status: 'active' }, { id: 'pB', code: 'PRJ-002', name: 'برج النيل', status: 'active' }],
    costs: [{ id: 'gl-c1', date: '2027-01-25', projectId: 'pA', project: 'مشروع الشروق', amount: 0, lines: [{ item: 'وقود', amount: 300 }] }, { id: 'gl-c2', date: '2027-01-27', projectId: 'pA', project: 'مشروع الشروق', amount: 120, item: 'نثريات' }] };
  const { browser, page, base: url, errors } = await openWebApp(seed);
  // جسم رد الكتابة بيتحفظ في Node قبل ما يوصل للصفحة (نفس تصليح D-0001 في app-e2e): Playwright أحيانًا بيضيّعه في CI
  const bodies = [];
  await page.context().route(/\/api\//, async (route) => {
    const rq = route.request();
    if (rq.method() === 'GET' || /\/auth\//.test(rq.url())) return route.continue();
    const resp = await route.fetch({ maxRetries: 2 }); const text = await resp.text(); // اتصال خامل السيرفر قفله في نفس اللحظة: الطلب ماوصلش فبيتعاد
    bodies.push({ rq, m: rq.method(), u: new URL(rq.url()).pathname, s: resp.status(), t: text }); if (bodies.length > 300) bodies.shift();
    return route.fulfill({ response: resp, body: text });
  });
  const waitRes = (pred) => page.waitForResponse(pred).then(async (r) => {
    const m = r.request().method(), u = new URL(r.url()).pathname;
    const net = bodies.find((y) => y.rq === r.request()) || bodies.filter((y) => y.m === m && y.u === u && y.s === r.status()).pop();
    let body; let err = null;
    if (net) { try { body = net.t ? JSON.parse(net.t) : null; } catch (e) { err = e; } } else { try { body = await r.json(); } catch (e) { err = e; } }
    return { status: () => r.status(), url: () => r.url(), request: () => r.request(), json: async () => { if (err) throw err; return body; } };
  });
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
  ok(await page.evaluate(() => [...document.querySelectorAll('.nav-sections a, .nav-sections button')].some((b) => /المحاسبة والحسابات/.test(b.textContent))), 'قسم «المحاسبة والحسابات» في القايمة');
  ok(!/وضع ظل/.test(await page.innerText('.shell-body')), 'الدفتر مفعّل: مفيش كلام عن وضع الظل');

  console.log('[الدليل المقترح]');
  const [l] = await Promise.all([waitRes((x) => /load-template$/.test(x.url())), page.click('#btnLoadTemplate')]);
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
  ok(/تكاليف المشروعات والتشغيل تكاليف مدين/.test(await rowText('5')) && /أصول دائن/.test(await rowText('1121')) && /أصول دائن/.test(await rowText('1229')), 'المجموعة 5 تكاليف، والحسابات المقابلة للأصول دائنة');
  const [xl] = await Promise.all([page.waitForEvent('download'), page.click('#btnExportChart')]);
  const sheet = await page.evaluate(async (b64) => { const w = window.XLSX.read(b64, { type: 'base64' }); return window.XLSX.utils.sheet_to_json(w.Sheets[w.SheetNames[0]], { header: 1 }); }, require('fs').readFileSync(await xl.path()).toString('base64'));
  const xr = (code) => { const r = sheet.find((x) => String(x[0]) === code); return [r[3], r[5], r[8]]; };
  eq([xr('5'), xr('1121'), xr('1229'), xr('4214')], [['تكاليف', 'مدين', 'لا'], ['أصول', 'دائن', 'لا'], ['أصول', 'دائن', 'لا'], ['إيرادات', 'دائن', 'لا']], 'التصدير بنفس التصنيف والطبيعة');

  console.log('[إضافة وتعديل]');
  await page.click('.btn-add-child[data-code="121"]'); await page.waitForSelector('#appModal #btnSaveAcc');
  eq(await page.inputValue('#glFCode'), '121', 'الكود بيبدأ بكود الأب');
  await page.fill('#glFCode', '1311'); await page.fill('#glFName', 'خزينة موقع الشروق');
  const [a1] = await Promise.all([waitRes((x) => /\/api\/v1\/gl\/accounts$/.test(x.url()) && x.request().method() === 'POST'), page.click('#btnSaveAcc')]);
  eq([a1.status(), (await a1.json()).message], [400, 'كود الحساب لازم يبدأ بكود الحساب الأب (121) ويبقى أطول منه'], 'كود مش تحت الأب: مرفوض'); await settle(200);
  await page.fill('#glFCode', '1215');
  const [a2] = await Promise.all([waitRes((x) => /\/api\/v1\/gl\/accounts$/.test(x.url()) && x.request().method() === 'POST'), page.click('#btnSaveAcc')]);
  eq(a2.status(), 201, 'الحساب الفرعي اتضاف'); await settle(500);
  ok(/1215 خزينة موقع الشروق أصول مدين 4/.test(await rowText('1215')), 'الحساب الجديد ورث النوع والطبيعة');
  await page.click('.btn-edit-acc[data-code="1215"]'); await page.waitForSelector('#appModal #btnSaveAcc');
  await page.fill('#glFName', 'عهدة موقع الشروق'); await page.uncheck('#glFActive');
  const [a3] = await Promise.all([waitRes((x) => /\/api\/v1\/gl\/accounts\//.test(x.url()) && x.request().method() === 'PATCH'), page.click('#btnSaveAcc')]);
  eq(a3.status(), 200, 'التعديل والإيقاف'); await settle(400);
  ok(/عهدة موقع الشروق .* موقوف/.test(await rowText('1215')), 'الاسم الجديد والحالة «موقوف»');

  console.log('[مراكز التكلفة]');
  await page.goto(url + '/app/accounting/cost-centers'); await page.waitForSelector('#btnSyncProjects'); await settle(300);
  ok(/2 من غير مركز/.test(await page.innerText('#btnSyncProjects')), 'المشاريع اللي مالهاش مركز');
  await Promise.all([waitRes((x) => /sync-projects$/.test(x.url())), page.click('#btnSyncProjects')]); await settle(500);
  eq(await page.evaluate(() => [...document.querySelectorAll('#glCcTable tbody tr[data-code]')].map((tr) => tr.getAttribute('data-code'))), ['ADM', 'EQP', 'OPS', 'TRD', 'PRJ-001', 'PRJ-002'], 'مركز لكل مشروع + الإدارة العامة والمعدات');

  console.log('[السنة المالية والفترات]');
  await page.goto(url + '/app/accounting/periods'); await page.waitForSelector('#glNoYears'); await settle(300);
  await Promise.all([waitRes((x) => /fiscal-years$/.test(x.url()) && x.request().method() === 'POST'), page.click('#btnAddYear')]); await page.waitForSelector('.glPeriods[data-year="2027"]'); await settle(300);
  eq(await page.evaluate(() => document.querySelectorAll('.glPeriods[data-year="2027"] tbody tr').length), 12, '12 فترة شهرية');
  const [c1] = await Promise.all([waitRes((x) => /\/close$/.test(x.url())), page.click('.btn-close-period[data-id="2027-02"]')]);
  eq([c1.status(), (await c1.json()).message], [400, 'اقفل الفترات اللي قبلها الأول (يناير)'], 'القفل بالترتيب'); await settle(200);
  await Promise.all([waitRes((x) => /\/close$/.test(x.url())), page.click('.btn-close-period[data-id="2027-01"]')]); await settle(400);
  ok(/يناير 2027 .* مقفولة/.test(await page.evaluate(() => document.querySelector('.glPeriods tr[data-id="2027-01"]').innerText.replace(/\s+/g, ' '))), 'يناير اتقفلت');
  await page.click('.btn-reopen-period[data-id="2027-01"]'); await page.waitForSelector('#appModal #btnReopen');
  const [r1] = await Promise.all([waitRes((x) => /\/reopen$/.test(x.url())), page.click('#btnReopen')]);
  eq([r1.status(), (await r1.json()).message], [400, 'اكتب سبب فتح الفترة تاني'], 'الفتح تاني من غير سبب: مرفوض');
  await page.fill('#glReopenReason', 'فاتورة اتسجلت متأخر');
  await Promise.all([waitRes((x) => /\/reopen$/.test(x.url())), page.click('#btnReopen')]); await settle(400);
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

  console.log('[10.2] القيود: مسودة ← اعتماد ← ترحيل، وفصل المهام، والقيد العكسي');
  // مسار الاعتماد من الإعداد (مفيش افتراضي): مستوى واحد — المدير المالي
  eq((await api('POST', '/api/users', { username: 'fm_ui', password: 'Data#User#2026', name: 'المدير المالي', role: 'financeManager' })).status, 201, 'مستخدم «مدير مالي» اتعمل');
  const fmCtx = await request.newContext({ baseURL: url, ignoreHTTPSErrors: true });
  const fmLogin = await (await fmCtx.post('/api/auth/login', { data: { username: 'fm_ui', password: 'Data#User#2026' } })).json();
  const fmTok = fmLogin.accessToken, fmId = fmLogin.user && fmLogin.user.id;
  const fmApi = async (m, u, body) => { const r = await fmCtx.fetch(u, { method: m, headers: { Authorization: 'Bearer ' + fmTok, 'Idempotency-Key': 'gl-fm-' + Math.random().toString(36).slice(2) }, data: body || undefined }); let j = null; try { j = await r.json(); } catch (e) { /* */ } return { status: r.status(), body: j }; };
  const accApiJ = async (m, u, body) => { const r = await accCtx.fetch(u, { method: m, headers: { Authorization: 'Bearer ' + accTok, 'Idempotency-Key': 'gl-acc-' + Math.random().toString(36).slice(2) }, data: body || undefined }); let j = null; try { j = await r.json(); } catch (e) { /* */ } return { status: r.status(), body: j }; };
  eq((await api('POST', '/api/v1/approvals/config/document-types', { code: 'gl-journal', name: 'قيد يومية', module: 'gl.journals' })).status, 201, 'نوع المستند «قيد يومية»');
  const ul = (await api('GET', '/api/users')).body; const fmUser = (Array.isArray(ul) ? ul : (ul.users || ul.rows || [])).find((x) => x.username === 'fm_ui') || {};
  eq((await api('POST', '/api/v1/approvals/config/workflows', { documentType: 'gl-journal', levels: [{ mode: 'ANY', approvers: [{ type: 'USER', ref: fmId || fmUser.id }] }] })).status, 201, 'مسار اعتماد القيود');

  await page.goto(url + '/app/accounting/journals'); await page.waitForSelector('#btnAddJournal'); await settle(300);
  eq(await page.$$eval('#glJCards .stat-card', (x) => x.filter((c) => getComputedStyle(c).backgroundImage !== 'none').map((c) => c.querySelector('.lbl').textContent.trim())), ['مرحّل'], 'الكارت الداكن على «مرحّل»');
  await page.click('#btnAddJournal'); await page.waitForSelector('#appModal #glJLines');
  await page.locator('.gl-line-acc').nth(0).selectOption(await page.evaluate(() => [...document.querySelector('.gl-line-acc').options].find((o) => o.text.startsWith('1221 ')).value)); await page.waitForSelector('.gl-line-party', { state: 'attached' }); await settle(600);
  eq(await page.$$eval('#glJLines tbody tr:first-child :is(input, button.mbx)', (x) => { const s = x.filter((e) => e.offsetWidth > 4).map((e) => { const c = getComputedStyle(e); return [c.borderTopWidth, c.borderTopStyle, c.borderTopColor, c.borderTopLeftRadius, e.offsetHeight].join(' '); }); return [s.length, new Set(s).size, s[0].split(' ').at(-2)]; }), [6, 1, '6px'], 'سطر القيد: الحساب والطرف والمركز ومدين ودائن والبيان بنفس الإطار');
  await page.fill('#glJDate', '2027-01-20'); await page.fill('#glJDesc', 'إيداع رأس المال');
  const accOpt = (code) => page.evaluate((c) => [...document.querySelector('.gl-line-acc').options].find((o) => o.text.startsWith(c + ' ')).value, code);
  await page.locator('.gl-line-acc').nth(0).selectOption(await accOpt('1213')); await page.locator('.gl-line-dr').nth(0).fill('50000');
  await page.locator('.gl-line-acc').nth(1).selectOption(await accOpt('3111')); await page.locator('.gl-line-cr').nth(1).fill('40000'); await settle(150);
  ok(/الفرق 10,000.00/.test(await page.innerText('#glJDiff')), 'الفرق بيظهر وانت بتكتب');
  await page.locator('.gl-line-cr').nth(1).fill('50000'); await settle(150);
  eq(await page.innerText('#glJDiff'), 'متوازن', 'متوازن');
  const [j1] = await Promise.all([waitRes((x) => /\/api\/v1\/gl\/journals$/.test(x.url()) && x.request().method() === 'POST'), page.click('#btnSaveJournal')]);
  eq(j1.status(), 201, 'القيد اتحفظ (مسودة)'); await page.waitForSelector('#btnJSubmit'); await settle(200);
  const jid = (await j1.json()).id;
  await Promise.all([waitRes((x) => /\/submit$/.test(x.url())), page.click('#btnJSubmit')]); await settle(400);
  eq(await page.innerText('#glJStatusNow'), 'في الاعتماد', 'اتبعت للاعتماد');
  const reqId = (await api('GET', `/api/v1/gl/journals/${jid}`)).body.approvalRequestId;
  eq((await fmApi('POST', `/api/v1/approvals/requests/${reqId}/approve`, {})).status, 200, 'المدير المالي اعتمده');
  await page.click('#appModal .modal-close'); await settle(200);
  await page.click(`.btn-view-j[data-id="${jid}"]`); await page.waitForSelector('#btnJPost'); await settle(200);
  const [p1] = await Promise.all([waitRes((x) => /\/post$/.test(x.url())), page.click('#btnJPost')]);
  eq([p1.status(), (await p1.json()).message], [400, 'الترحيل لازم يكون من شخص غير اللي عمل القيد'], 'اللي عمل القيد مايرحّلوش (فصل المهام)'); await settle(200);
  await page.click('#appModal .modal-close'); await settle(200);
  // قيد من المحاسب ← المدير المالي يعتمده ← الأدمن يرحّله من الشاشة
  const L = async (c, d, cr) => ({ accountId: (await api('GET', '/api/v1/gl/accounts')).body.rows.find((r) => r.code === c).id, debit: d, credit: cr });
  let aj = (await accApiJ('POST', '/api/v1/gl/journals', { date: '2027-01-21', description: 'سحب للخزينة', lines: [await L('1211', '8000', '0'), await L('3111', '0', '8000')] })).body;
  aj = (await accApiJ('POST', `/api/v1/gl/journals/${aj.id}/submit`, { rev: aj.rev })).body;
  eq((await fmApi('POST', `/api/v1/approvals/requests/${aj.approvalRequestId}/approve`, {})).status, 200, 'قيد المحاسب اتعتمد');
  await page.fill('#glJSearch', 'سحب'); await settle(500);
  await page.click(`.btn-view-j[data-id="${aj.id}"]`); await page.waitForSelector('#btnJPost'); await settle(200);
  const [p2] = await Promise.all([waitRes((x) => /\/post$/.test(x.url())), page.click('#btnJPost')]);
  eq([p2.status(), (await p2.json()).number], [201, 'JV-2027-00001'], 'اترحّل والرقم طلع وقت الترحيل'); await settle(300);
  eq(await page.innerText('#glJStatusNow'), 'مرحّل', 'الحالة «مرحّل»');
  ok(!(await page.isVisible('#btnJEdit')) && (await page.isVisible('#btnJReverse')), 'المرحّل مايتعدّلش — التصحيح بقيد عكسي');
  await page.fill('#glJRevReason', 'اتسحب بالغلط');
  const [rv] = await Promise.all([waitRes((x) => /\/reverse$/.test(x.url())), page.click('#btnJReverse')]);
  eq(rv.status(), 201, 'القيد العكسي اتعمل (مسودة)'); await settle(300);
  ok(/عكس القيد: JV-2027-00001/.test(await page.innerText('#glJInfo')), 'العكسي مربوط بالأصل');
  await page.waitForSelector('#glJAttachments app-attachments'); ok(await page.isVisible('#btnJPrint') && await page.isVisible('#btnJExcel'), 'القيد عليه مرفقات وطباعة وExcel');
  const [jx] = await Promise.all([page.waitForEvent('download'), page.click('#btnJExcel')]); ok(/\.xlsx$/.test(jx.suggestedFilename()), 'القيد اتصدّر Excel');
  await page.click('#appModal .modal-close'); await settle(200);
  ok((await page.locator('app-page-tools').count()) > 0, 'قايمة القيود بتتطبع وبتتصدّر');
  ok(await page.evaluate(() => { const edge = (e) => { const g = document.createRange(); g.selectNodeContents(e); return g.getBoundingClientRect().right; }; const t = document.querySelector('#glJTable'), i = [...t.tHead.rows[0].cells].findIndex((c) => c.textContent.includes('الإجمالي')); return Math.abs(edge(t.tHead.rows[0].cells[i]) - edge(t.tBodies[0].rows[0].cells[i])) <= 2; }), 'رقم الإجمالي تحت عنوانه بالظبط');
  // حساب مراقبة: لازم طرف
  await page.click('#btnAddJournal'); await page.waitForSelector('#appModal #glJLines'); await page.fill('#glJDate', '2027-01-22'); await page.fill('#glJDesc', 'تسوية مورد');
  await page.locator('.gl-line-acc').nth(0).selectOption(await accOpt('3111')); await page.locator('.gl-line-dr').nth(0).fill('0.000001');
  await page.locator('.gl-line-acc').nth(1).selectOption(await accOpt('2211')); await page.locator('.gl-line-cr').nth(1).fill('0.000001'); await settle(200);
  eq(await page.innerText('#glJDiff'), 'متوازن', 'المجموع بست خانات بالظبط');
  await page.locator('.gl-line-party').first().waitFor();
  const [np] = await Promise.all([waitRes((x) => /\/api\/v1\/gl\/journals$/.test(x.url()) && x.request().method() === 'POST'), page.click('#btnSaveJournal')]);
  eq(np.status(), 400, 'حساب الموردين من غير طرف: مرفوض'); await page.click('#appModal .modal-close'); await settle(200);
  await staleReply(page, { name: 'القيود: رد بحث قديم مايكتبش فوق الأحدث', match: '/api/v1/gl/journals', read: '#glJTable',
    older: () => page.fill('#glJSearch', 'مفيش كده'), newer: () => page.fill('#glJSearch', 'سحب') });

  console.log('[10.2] ميزان المراجعة وكشف الحساب');
  await page.goto(url + '/app/accounting/reports'); await page.waitForSelector('#glTbTable'); await settle(400);
  eq(await page.innerText('#glTbBalanced'), 'متوازن', 'الميزان متوازن');
  ok(/16,?000.00|8,000.00/.test(await page.innerText('#glTbTotals')), 'الإجماليات');
  await page.fill('#glTbSearch', '1211'); await page.waitForSelector('#glTbShown'); await settle(300);
  eq(await page.evaluate(() => [...document.querySelectorAll('#glTbTable tbody tr')].map((r) => r.dataset.code)), ['1211'], 'بحث الميزان بالكود');
  await page.fill('#glTbSearch', ''); await page.selectOption('#glTbLevel', '1'); await page.waitForFunction(() => [...document.querySelectorAll('#glTbTable tbody tr')].every((r) => r.dataset.code?.length === 1));
  eq(await page.innerText('#glTbBalanced'), 'متوازن', 'الميزان بالمستوى الأول'); await page.selectOption('#glTbLevel', ''); await page.waitForSelector('.tb-acc[data-code="1211"]');
  await page.click('.tb-acc[data-code="1211"]'); await page.waitForSelector('#glStTable'); await settle(300);
  eq(await page.innerText('#glStClosing'), '8,000.00', 'كشف حساب الخزينة: الرصيد الختامي');
  await page.locator('.gl-led-row').first().click(); await page.waitForSelector('#appModal #glJInfo'); ok(true, 'سطر الدفتر بيفتح القيد'); await page.click('#appModal .modal-close'); await settle(200);
  const ledOpt = (code) => page.evaluate((c) => [...document.querySelector('#glLedAccount').options].find((o) => o.text.startsWith(c + ' ')).value, code);
  await page.selectOption('#glLedAccount', await ledOpt('3111')); await settle(400);
  await staleReply(page, { name: 'كشف الحساب: رد حساب قديم مايكتبش فوق الأحدث', match: '/api/v1/gl/reports/ledger', read: '#glStTitle',
    older: async () => page.selectOption('#glLedAccount', await ledOpt('1211')), newer: async () => page.selectOption('#glLedAccount', await ledOpt('3111')) });
  await page.click('#glRepTabs [data-tab="tb"]'); await page.waitForSelector('#glTbTable'); await settle(300);
  await staleReply(page, { name: 'ميزان المراجعة: رد فترة قديمة مايكتبش فوق الأحدث', match: '/api/v1/gl/reports/trial-balance', read: '#glTbTotals',
    older: () => page.fill('#glRepFrom', '2099-01-01'), newer: () => page.fill('#glRepFrom', '2027-01-01') });

  console.log('[10.3] الخزائن والبنوك، والخزنة في شاشة الدفعات');
  await page.goto(url + '/app/accounting/treasury'); await page.waitForSelector('#btnAddTreasury'); await settle(300);
  await page.click('#btnAddTreasury'); await page.waitForSelector('#appModal #btnSaveTreasury');
  await page.fill('#glTrCode', 'CASH-1'); await page.fill('#glTrName', 'الخزينة الرئيسية');
  await page.selectOption('#glTrAccount', { label: '1211 — الخزينة الرئيسية' });
  const [t1] = await Promise.all([waitRes((x) => /\/api\/v1\/gl\/treasuries$/.test(x.url()) && x.request().method() === 'POST'), page.click('#btnSaveTreasury')]);
  eq(t1.status(), 201, 'الخزنة اتضافت'); await settle(500);
  ok(/CASH-1 الخزينة الرئيسية خزنة 1211 — الخزينة الرئيسية .* 8,000.00 8,000.00 شغّالة/.test(await page.evaluate(() => document.querySelector('#glTrTable tr[data-code="CASH-1"]').innerText.replace(/\s+/g, ' '))), 'الرصيد من القيود المرحّلة (8,000)');
  // سند صرف أكبر من الرصيد بيترفض، وسند قبض بيتحفظ برقم RV
  await page.click('.btn-voucher-out[data-code="CASH-1"]'); await page.waitForSelector('#vAccount');
  await page.selectOption('#vAccount', { label: '3111 — ' + (await api('GET', '/api/v1/gl/accounts')).body.rows.find((a) => a.code === '3111').name });
  await page.fill('#vAmt', '999999');
  const [v1] = await Promise.all([waitRes((x) => /\/gl\/vouchers$/.test(x.url())), page.click('#btnSaveVoucher')]);
  eq(v1.status(), 409, 'الصرف أكبر من المتاح مرفوض'); await page.waitForSelector('#glModalError');
  await page.goto(url + '/app/accounting/treasury'); await page.waitForSelector('.btn-voucher-in[data-code="CASH-1"]');
  await page.click('.btn-voucher-in[data-code="CASH-1"]'); await page.waitForSelector('#vAccount');
  await page.selectOption('#vAccount', { index: 1 }); await page.fill('#vAmt', '10');
  await page.selectOption('#vAccount', { label: '3111 — ' + (await api('GET', '/api/v1/gl/accounts')).body.rows.find((a) => a.code === '3111').name });
  const [v2] = await Promise.all([waitRes((x) => /\/gl\/vouchers$/.test(x.url())), page.click('#btnSaveVoucher')]);
  eq(v2.status(), 201, 'سند القبض اتحفظ'); ok(/^RV-/.test((await v2.json()).voucherNo), 'رقم السند RV');
  await page.goto(url + '/app/accounting/treasury'); await page.waitForSelector('#glTrTable tr[data-code="CASH-1"] a');
  await page.click('#glTrTable tr[data-code="CASH-1"] a'); await page.waitForSelector('#glStTable'); await settle(300);
  ok(/1211/.test(await page.innerText('#glStTitle')) && (await page.innerText('#glStClosing')) === '8,000.00', 'زرار «كشف» بيفتح كشف حساب الخزنة');
  eq((await api('POST', '/api/sync', { changes: [{ collection: 'ledger.suppliers', id: 'sup-gl', op: 'upsert', baseRev: 0, set: { id: 'sup-gl', name: 'مورد تجريبي', openingBalance: 0, extraFields: [], attachments: [] } }] })).status, 200, 'مورد تجريبي');
  await page.goto(url + '/app/receivables'); await page.click('#btnNewPay'); await page.selectOption('#pwKind', 'supplier'); await page.waitForSelector('#pwTreasury'); await settle(200);
  eq(await page.evaluate(() => [...document.querySelectorAll('#pwTreasury option')].map((o) => o.textContent.trim())), ['اختار…', 'الخزينة الرئيسية — المتاح 8,000.00'], 'نافذة الدفعة بتطلب الخزنة وبتعرض المتاح');
  await page.click('#pwModal .modal-close'); await settle(200);

  console.log('[3.7] الفاتورة المرتبطة جوه البرنامج، وإلغاء الدفعة بسبب، وخزنة التحصيل، وبنك التحويل');
  eq((await api('POST', '/api/sync', { changes: [
    { collection: 'ledger.invoices', id: 'inv-37', op: 'upsert', baseRev: 0, set: { id: 'inv-37', supplierId: 'sup-gl', invoiceNo: 'F-37', date: '2027-01-10', netInvoice: 500, totalInvoice: 500, attachments: [] } },
    { collection: 'clients.customers', id: 'cu-37', op: 'upsert', baseRev: 0, set: { id: 'cu-37', name: 'عميل تجريبي' } },
  ] })).status, 200, 'فاتورة وعميل تجريبيين');
  await page.goto(url + '/app/accounting/posting'); await page.waitForSelector('#glNoSkipped, #glSkippedDocs, #glStartsOn');
  ok((await page.locator('#glActGates, #btnDeactivate, #btnActivate').count()) === 0, 'بوابة التفعيل والرجوع لوضع الظل مش في الشاشة');
  const cashId = (await api('GET', '/api/v1/gl/treasuries/options')).body.rows[0].id;
  const pay37 = await api('POST', '/api/v1/supplier-payments', { supplierId: 'sup-gl', date: '2027-01-11', direction: 'pay', method: 'تحويل بنكي', transferRef: 'TR-37', amount: '500', treasuryId: cashId, allocations: [{ invoiceId: 'inv-37', amount: '500' }] });
  eq(pay37.status, 201, 'دفعة على الفاتورة');
  await page.goto(url + '/app/accounting/transfers'); await page.waitForSelector('#plTable tbody tr[data-src]');
  const trf = await page.innerText('#plTable tbody tr'); eq([await page.locator('#plTable tbody tr').count(), trf.includes('الخزينة الرئيسية'), trf.includes('11/1/2027'), trf.includes('TR-37')], [1, true, true, true], 'التحويلات البنكية في السجل: البنك وصيغة التاريخ والمرجع');
  await page.evaluate(() => { window.__sameApp = true; });
  await page.click('#plTable tbody .pl-view'); await page.waitForSelector('#pvDocs a'); await page.click('#pvDocs a');
  await page.waitForFunction(() => /supplier-invoices/.test(location.pathname) && document.body.innerText.includes('F-37') && document.querySelector('.modal-overlay'), null, { timeout: 15000 });
  eq(await page.evaluate(() => window.__sameApp === true), true, 'الفاتورة المرتبطة اتفتحت من غير إعادة تحميل');
  await page.goto(url + '/app/receivables?tab=log'); await page.click('#plTable tbody tr[data-src="supplier-payment"] .pl-cancel'); await page.fill('#pvReason', 'مبلغ غلط');
  const [void37] = await Promise.all([waitRes((x) => /\/supplier-payments\/.+\/cancel$/.test(x.url())), page.click('#pvCancelSave')]);
  eq(void37.status(), 200, 'الدفعة اتلغت بسبب'); await page.waitForFunction(() => !document.querySelector('#plTable tr[data-src="supplier-payment"]'), null, { timeout: 15000 });
  await page.click('#btnNewReceipt'); await page.waitForSelector('#cwParty:not([disabled])');
  eq(await page.evaluate(() => [...document.querySelectorAll('#cwMethod option')].map((o) => o.textContent)), ['نقدي', 'تحويل بنكي', 'شيك'], 'مفيش طريقة تحصيل من غير أثر في الدفتر');
  ok((await page.innerText('#cwTreasury')).includes('المتاح 8,000.00'), 'خزنة التحصيل بالمتاح، ورجع بعد إلغاء الدفعة');
  await page.selectOption('#cwParty', 'cu-37'); await page.selectOption('#cwDoc', 'advance'); await page.fill('#cwAmount', '250'); await page.selectOption('#cwTreasury', cashId);
  const [col37] = await Promise.all([waitRes((x) => /\/client-collections$/.test(x.url()) && x.request().method() === 'POST'), page.click('#cwSave:not([disabled])')]);
  eq([col37.status(), (await col37.json()).treasuryId], [201, cashId], 'الدفعة المقدمة اتحفظت على الخزنة المختارة'); await page.waitForSelector('#plTable tr[data-src="client-collection"]');
  eq((await api('POST', `/api/v1/client-collections/${(await col37.json()).id}/cancel`, { reason: 'تجربة' })).status, 200, 'إلغاء التحصيل التجريبي');

  console.log('[10.4] قوالب الترحيل ودفعات الترحيل');
  eq((await api('POST', '/api/v1/approvals/config/document-types', { code: 'gl-posting-batch', name: 'دفعة ترحيل', module: 'gl.journals' })).status, 201, 'نوع المستند «دفعة ترحيل»');
  eq((await api('POST', '/api/v1/approvals/config/workflows', { documentType: 'gl-posting-batch', levels: [{ mode: 'ANY', approvers: [{ type: 'USER', ref: fmId || fmUser.id }] }] })).status, 201, 'مسار اعتماد الدفعات');
  await page.goto(url + '/app/accounting/posting'); await page.waitForSelector('#glTplTable'); await settle(300);
  ok(!/اعتماد القالب|مستني اعتماد|مش معتمد/.test(await page.innerText('.shell-body')), 'مفيش قالب مستني اعتماد');
  const tpl = (doc) => page.innerText(`#glTplTable tr[data-doc="${doc}"]`);
  ok(/23\/12\/2026[^]*19\/12\/2026[^]*29\/11\/2026/.test(await page.innerText('#glTplTable tr[data-doc="cost"] .gl-tpl-log')), 'سجل تعديل القالب: الأحدث الأول');
  await Promise.all([waitRes((x) => /\/templates\/cost\/review$/.test(x.url())), page.click('.btn-review-tpl[data-doc="cost"]')]); await page.waitForSelector('#glTplTable tr[data-doc="cost"] .badge-ok');
  ok(/راجعه المحاسب/.test(await tpl('cost')) && /راجعه المحاسب/.test(await tpl('supplier-payment')) && !(await page.$('#glTplTable tr[data-doc="supplier-payment"] .badge-ok')), 'علامة «راجعه المحاسب» على القالب اللي اتراجع بس');
  await Promise.all([waitRes((x) => /\/templates\/cost\/review$/.test(x.url())), page.click('.btn-unreview-tpl[data-doc="cost"]')]); await page.waitForSelector('.btn-review-tpl[data-doc="cost"]'); ok(true, 'العلامة بتتشال');
  ok(/تكلفة \/ مصروف: 2 \(25\/1\/2027 ← 27\/1\/2027\)/.test((await page.innerText('#glSkippedDocs li[data-doc="cost"]')).replace(/[\u2066-\u2069]/g, '').replace(/\s+/g, ' ')), 'المتخطّى بعدده وتواريخه', await page.innerText('#glSkippedDocs'));
  await page.click('.btn-fill-gen[data-doc="cost"]'); await settle(200);
  eq([await page.inputValue('#glGenDoc'), await page.inputValue('#glGenFrom'), await page.inputValue('#glGenTo')], ['cost', '2027-01-25', '2027-01-27'], '«جهّز دفعته» بيملا النوع والفترة');
  eq(await page.$$eval('#glGenDoc option', (x) => [x.length, x.filter((o) => o.disabled).length]), [await page.locator('#glTplTable tbody tr').count(), 0], 'كل الأنواع متاحة للدفعة');
  await page.fill('#glGenTo', '2027-01-25');
  const [g1] = await Promise.all([waitRes((x) => /\/posting\/batches$/.test(x.url()) && x.request().method() === 'POST'), page.click('#btnGenerate')]);
  eq(g1.status(), 201, 'اتولّدت دفعة'); await page.waitForSelector('#glBJournals'); await settle(300);
  eq(await page.evaluate(() => document.querySelectorAll('#glBJournals tbody tr').length), 1, 'قيد واحد للمستند');
  await Promise.all([waitRes((x) => /\/submit$/.test(x.url())), page.click('#btnBSubmit')]); await settle(400);
  eq(await page.innerText('#glBStatus'), 'في الاعتماد', 'الدفعة اتبعتت للاعتماد');
  const b1 = await g1.json();
  const b1now = (await api('GET', `/api/v1/gl/posting/batches/${b1.id}`)).body;
  eq((await fmApi('POST', `/api/v1/approvals/requests/${b1now.approvalRequestId}/approve`, {})).status, 200, 'المدير المالي اعتمد الدفعة');
  await page.click('#appModal .modal-close'); await settle(200); await page.goto(url + '/app/accounting/posting'); await page.waitForSelector('#glBatchTable'); await settle(300);
  await page.click(`.btn-view-batch[data-id="${b1.id}"]`); await page.waitForSelector('#btnBPost'); await settle(200);
  const [bp1] = await Promise.all([waitRes((x) => /\/post$/.test(x.url())), page.click('#btnBPost')]);
  eq([bp1.status(), (await bp1.json()).message], [400, 'الترحيل لازم يكون من شخص غير اللي ولّد الدفعة'], 'اللي ولّد الدفعة مايرحّلهاش'); await settle(200);
  await page.click('#appModal .modal-close'); await settle(200);
  // دفعة من المحاسب ← اعتماد ← الأدمن يرحّلها من الشاشة
  let b2 = (await accApiJ('POST', '/api/v1/gl/posting/batches', { docType: 'cost', dateFrom: '2027-01-26', dateTo: '2027-01-31' })).body;
  b2 = (await accApiJ('POST', `/api/v1/gl/posting/batches/${b2.id}/submit`, { rev: b2.rev })).body;
  eq((await fmApi('POST', `/api/v1/approvals/requests/${b2.approvalRequestId}/approve`, {})).status, 200, 'دفعة المحاسب اتعتمدت');
  await page.goto(url + '/app/accounting/posting'); await page.waitForSelector('#glBatchTable'); await settle(300);
  await page.click(`.btn-view-batch[data-id="${b2.id}"]`); await page.waitForSelector('#btnBPost'); await settle(200);
  const [bp2] = await Promise.all([waitRes((x) => /\/post$/.test(x.url())), page.click('#btnBPost')]);
  eq(bp2.status(), 201, 'الدفعة اترحّلت'); await settle(300);
  eq(await page.innerText('#glBStatus'), 'مرحّل', 'حالة الدفعة «مرحّل»');
  ok(/^JV-2027-\d{5}$/.test(await page.evaluate(() => document.querySelector('#glBJournals tbody tr a').textContent.trim())), 'القيد اخد رقم JV');
  await page.click('#appModal .modal-close'); await settle(200);
  // التكلفة الجديدة قيدها بيترحّل مع الحفظ، والنزول من الدفتر للمستند
  const ac = await api('POST', '/api/sync', { changes: [{ collection: 'costs', id: 'gl-c3', op: 'upsert', baseRev: 0, set: { id: 'gl-c3', date: '2027-01-28', projectId: 'pA', project: 'مشروع الشروق', amount: 0, lines: [{ item: 'وقود', amount: 77 }] } }] });
  eq(ac.status, 200, 'تكلفة جديدة');
  const aj3 = (await api('GET', '/api/v1/gl/journals')).body.rows.find((r) => r.sourceId === 'gl-c3');
  eq(aj3 && aj3.status, 'posted', 'قيدها اترحّل لوحده');
  await page.goto(url + '/app/accounting/journals?open=' + aj3.id); await page.waitForSelector('#appModal #glJSource'); await settle(200);
  await page.click('#glJSource'); await page.waitForFunction(() => location.pathname.endsWith('/costs')); await page.waitForSelector('#appModal #btnSaveCost, #appModal .cst-line');
  ok(true, 'القيد بيفتح المستند الأصلي');

  console.log('[10.5] مطابقة الحسابات الفرعية، وقوالب الاستحقاق');
  await page.goto(url + '/app/accounting/posting'); await page.waitForSelector('#glTplTable'); await settle(300);
  ok(await page.isVisible('#glTplTable tr[data-doc="labor-accrual"]') && await page.isVisible('#glTplTable tr[data-doc="equipment-accrual"]'), 'قالبا استحقاق العمالة والمعدات ظاهرين');
  await page.goto(url + '/app/accounting/reconciliation'); await page.waitForSelector('#glRecFilters'); await settle(300);
  await page.fill('#glRecAsOf', '2027-01-31'); await page.waitForSelector('#glRecSup'); await settle(600);
  const recApi = (await api('GET', '/api/v1/gl/posting/reconciliation?asOf=2027-01-31')).body;
  eq(await page.innerText('#glRecStatus'), recApi.reconciled ? 'متطابق' : 'فيه فروق', 'حالة المطابقة = السيرفر');
  ok(/مورد تجريبي/.test(await page.innerText('#glRecSup')), 'المورد في جدول المطابقة');
  const recRows = (id) => page.evaluate((i) => document.querySelectorAll(i + ' tbody tr[data-id]').length, id);
  eq([await recRows('#glRecCust'), await recRows('#glRecSubs'), await page.isVisible('#glRecCust'), await page.isVisible('#glRecSubs')], [recApi.customers.rows.length, recApi.subcontractors.rows.length, true, true], 'العملاء ومقاولين الباطن في المطابقة');
  ok(!!recApi.stock, 'المخزون في المطابقة');
  await staleReply(page, { name: 'المطابقة: رد تاريخ قديم مايكتبش فوق الأحدث', match: '/api/v1/gl/posting/reconciliation', read: '#glRecCards',
    older: () => page.fill('#glRecAsOf', '2020-01-01'), newer: () => page.fill('#glRecAsOf', '2027-01-31') });
  await page.check('#glRecOnly'); await settle(500);
  eq(await page.evaluate(() => document.querySelectorAll('#glRecSup tbody tr[data-id]').length), recApi.suppliers.rows.filter((r) => !r.ok).length, 'فلتر «مش مفسّر بس»');
  // قيد يدوي على المورد من غير مستند: سبب الفرق مكتوب جنبه
  const glAcc = (await api('GET', '/api/v1/gl/accounts')).body.rows, accId = (c) => glAcc.find((a) => a.code === c).id;
  const postByTwo = async (j, name) => { // المحاسب يبعته، والمدير المالي يعتمده ويرحّله
    const sent = (await accApiJ('POST', `/api/v1/gl/journals/${j.id}/submit`, { rev: j.rev })).body;
    await fmApi('POST', `/api/v1/approvals/requests/${sent.approvalRequestId}/approve`, {});
    const r = await fmApi('POST', `/api/v1/gl/journals/${j.id}/post`, { rev: (await api('GET', `/api/v1/gl/journals/${j.id}`)).body.rev }); eq([r.status, r.body.message], [201, undefined], name);
  };
  const mj = (await accApiJ('POST', '/api/v1/gl/journals', { date: '2027-01-20', description: 'تسوية يدوي', lines: [{ accountId: accId('1211'), debit: '50', credit: '0' }, { accountId: accId('2211'), partyType: 'supplier', partyId: 'sup-gl', debit: '0', credit: '50' }] })).body;
  await postByTwo(mj, 'قيد يدوي على المورد اترحّل');
  await page.uncheck('#glRecOnly'); await settle(500);
  const whyOf = (id) => page.innerText(`#glRecSup tr[data-id="${id}"] .gl-why`);
  ok(/50\.00 قيود يدوية على حسابه مالهاش مستند/.test(await whyOf('sup-gl')), 'سبب فرق المورد مكتوب جنبه', await whyOf('sup-gl'));
  await postByTwo((await accApiJ('POST', `/api/v1/gl/journals/${mj.id}/reverse`, { date: '2027-01-20', reason: 'تجربة' })).body, 'عكس القيد اليدوي اترحّل');
  await page.reload(); await page.waitForSelector('#glRecSup'); await page.fill('#glRecAsOf', '2027-01-31'); await settle(600); ok(!/يدوية/.test(await whyOf('sup-gl')), 'بعد العكس: مفيش سبب يدوي');

  console.log('[10.6] الأرصدة الافتتاحية: النموذج Excel، والرفع، والمطابقة، والاعتماد، والترحيل');
  eq((await api('POST', '/api/v1/approvals/config/document-types', { code: 'gl-opening', name: 'الأرصدة الافتتاحية', module: 'gl.journals' })).status, 201, 'نوع المستند «الأرصدة الافتتاحية»');
  eq((await api('POST', '/api/v1/approvals/config/workflows', { documentType: 'gl-opening', levels: [{ mode: 'ANY', approvers: [{ type: 'USER', ref: fmId || fmUser.id }] }] })).status, 201, 'مسار اعتماد الأرصدة الافتتاحية');
  await page.goto(url + '/app/accounting/opening'); await page.waitForSelector('#btnNewOpening'); await settle(300);
  await Promise.all([waitRes((x) => /\/api\/v1\/gl\/opening$/.test(x.url()) && x.request().method() === 'POST'), page.click('#btnNewOpening')]); await page.waitForSelector('#glOpCards'); await settle(300);
  ok(/مسودة/.test(await page.innerText('#glOpStatus')), 'المجموعة اتعملت (مسودة)');
  const XLSX = require(path.join(__dirname, '../frontend/public/vendor/xlsx.full.min.js'));
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#btnOpTemplate')]);
  const tplPath = path.join(require('os').tmpdir(), `opening-tpl-${Date.now()}.xlsx`); await dl.saveAs(tplPath);
  const tplWb = XLSX.read(require('fs').readFileSync(tplPath), { type: 'buffer' });
  const tplRows = XLSX.utils.sheet_to_json(tplWb.Sheets[tplWb.SheetNames[0]], { header: 1, defval: '' });
  eq(tplRows[0], ['كود الحساب', 'كود مركز التكلفة', 'نوع الطرف', 'الطرف (معرّف / كود / اسم)', 'اسم الطرف', 'مدين', 'دائن', 'البيان', 'المستند المؤيد'], 'النموذج Excel بعناوين الأعمدة');
  ok(tplRows.some((r) => String(r[0]) === '1211'), 'النموذج فيه سطر الخزنة للجرد');
  const wb = XLSX.utils.book_new();
  const opSheet = XLSX.utils.aoa_to_sheet([tplRows[0], ['1211', '', '', '', '', '1,000', '', 'جرد الخزينة', 'محضر جرد 1'], ['3151', '', '', '', '', '', 999.875, 'وسيط', ''], ['3151', '', '', '', '', '', 0.125, 'وسيط', '']]);
  opSheet.G3.z = opSheet.G4.z = '#,##0.00'; // خلايا متنسّقة بخانتين: القيمة بتتقري كاملة
  XLSX.utils.book_append_sheet(wb, opSheet, 'x');
  await page.setInputFiles('#glOpUpload', { name: 'opening.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: Buffer.from(XLSX.write(wb, { type: 'array', bookType: 'xlsx' })) });
  await page.waitForSelector('#glOpLines'); await settle(400);
  eq([await page.evaluate(() => document.querySelectorAll('#glOpLines tbody tr').length), await page.innerText('#glOpBalanced')], [3, 'متوازن'], 'الملف اترفع (3 سطور، متوازن، والفاصلة في المبلغ اتقرت، والكسور من غير تقريب)');
  await Promise.all([waitRes((x) => /\/opening\/[^/]+\/submit$/.test(x.url())), page.click('#btnOpSubmit')]); await settle(400);
  ok(/في الاعتماد/.test(await page.innerText('#glOpStatus')), 'اتبعتت للاعتماد');
  const opSet = (await api('GET', '/api/v1/gl/opening')).body.rows[0];
  const opNow = (await api('GET', `/api/v1/gl/opening/${opSet.id}`)).body;
  eq((await fmApi('POST', `/api/v1/approvals/requests/${opNow.approvalRequestId}/approve`, {})).status, 200, 'المدير المالي اعتمدها');
  const opApproved = (await api('GET', `/api/v1/gl/opening/${opSet.id}`)).body;
  eq((await fmApi('POST', `/api/v1/gl/opening/${opSet.id}/post`, { rev: opApproved.rev })).status, 201, 'المدير المالي رحّل القيد الافتتاحي');
  await page.reload(); await page.waitForSelector('#glOpJournal'); await settle(300);
  ok(/مرحّل/.test(await page.innerText('#glOpStatus')), 'الحالة «مرحّل» ورابط القيد');
  await page.goto(url + '/app/accounting/reports'); await page.waitForSelector('#glTbTable'); await settle(300);
  eq(await page.inputValue('#glRepFrom'), new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(new Date()).slice(0, 4) + '-01-01', 'الميزان بيفتح من أول السنة');
  await page.fill('#glRepFrom', '2027-01-01'); await settle(500);
  ok(/3151 — [^:]* عليه 1,000\.00 دائن، والمفروض 0\.00/.test(await page.innerText('#glTbOpening')), 'تنبيه الحساب الوسيط 3151 فوق الميزان', await page.innerText('.shell-body'));
  const tbRow = (code) => page.$$eval(`#glTbTable tr[data-code="${code}"] td`, (x) => x.slice(2).map((c) => c.textContent.trim()));
  eq((await tbRow('3151')), ['0.00', '1,000.00', '0.00', '0.00', '0.00', '1,000.00'], 'القيد الافتتاحي في عمود الافتتاحي مش في الحركة');

  console.log('[10.7] القوائم المالية، وقفل الفترة بشروط، وقيد إقفال السنة');
  const num = (t) => Number(String(t).replace(/[^\d.-]/g, ''));
  await page.goto(url + '/app/accounting/statements'); await page.waitForSelector('#glFsFilters'); await settle(300);
  await page.fill('#glFsFrom', '2027-01-01'); await page.fill('#glFsTo', '2027-12-31'); await page.waitForSelector('#glIsTable'); await settle(700);
  const fs1 = (await api('GET', '/api/v1/gl/reports/statements?from=2027-01-01&to=2027-12-31')).body;
  eq([num(await page.innerText('#glIsRevenue')), num(await page.innerText('#glIsCosts')), num(await page.innerText('#glIsGross')), num(await page.innerText('#glIsExpenses')), num(await page.innerText('#glIsNet'))],
    [fs1.income.revenue.total, fs1.income.companyLayout.costs.total, fs1.income.companyLayout.grossProfit, fs1.income.companyLayout.expenses.total, fs1.income.netProfit].map(Number), 'قايمة الدخل = السيرفر (4 − 5 ثم 6)');
  await page.check('#glFsCompare'); await page.waitForSelector('#glFsCmpFrom'); await settle(500);
  eq([await page.inputValue('#glFsCmpFrom'), await page.locator('#glIsTable thead th').count()], ['2026-01-01', 4], 'مقارنة بنفس الفترة من السنة اللي فاتت'); await page.uncheck('#glFsCompare'); await settle(300);
  await page.click('#glFsTabs [data-tab="cash"]'); await page.waitForSelector('#glCfTable'); await settle(300);
  const cf1 = (await api('GET', '/api/v1/gl/reports/cash-flow?from=2027-01-01&to=2027-12-31')).body;
  eq([await page.innerText('#glCfBalanced'), num(await page.innerText('#glCfClosing'))], ['مطابقة لرصيد الخزائن', Number(cf1.closing)], 'التدفقات النقدية مطابقة لرصيد الخزائن');
  await page.click('#glFsTabs [data-tab="balance"]'); await page.waitForSelector('#glBsTable'); await settle(300);
  eq([await page.innerText('#glBsBalanced'), num(await page.innerText('#glBsAssets')), num(await page.innerText('#glBsRight'))], ['متوازنة', Number(fs1.balanceSheet.assets.total), Number(fs1.balanceSheet.totalLiabilitiesAndEquity)], 'الميزانية متوازنة = السيرفر');
  ok(Number(fs1.income.expenses.total) > 0, 'فيه مصروفات مرحّلة (فاتورة المورد)');
  await page.click('#glFsTabs [data-tab="income"]'); await page.waitForSelector('#glCcProfit'); await settle(300);
  eq(await page.evaluate(() => document.querySelectorAll('#glCcProfit tbody tr[data-code]').length), fs1.byCostCenter.length, 'الربحية حسب مركز التكلفة');
  const ccId = (await api('GET', '/api/v1/gl/cost-centers')).body.rows.find((c) => c.code === 'PRJ-001').id;
  await page.selectOption('#glFsCc', ccId); await settle(700);
  ok(!(await page.isVisible('#glBsTable')) && await page.isVisible('#glPlTable'), 'قايمة دخل المشروع لوحدها');
  await staleReply(page, { name: 'القوائم المالية: رد الشركة كلها مايكتبش فوق قايمة المشروع', match: '/api/v1/gl/reports/statements', read: () => page.evaluate(() => document.querySelector('#glFsFilters').parentElement.innerText),
    older: () => page.selectOption('#glFsCc', ''), newer: () => page.selectOption('#glFsCc', ccId) });

  await page.goto(url + '/app/accounting/periods'); await page.waitForSelector('.glPeriods[data-year="2027"]'); await settle(300);
  const rec1 = (await api('GET', '/api/v1/gl/posting/reconciliation?asOf=2027-01-31')).body;
  const [cj] = await Promise.all([waitRes((x) => /\/periods\/2027-01\/close$/.test(x.url())), page.click('.btn-close-period[data-id="2027-01"]')]);
  const cjBody = await cj.json(); console.log('   close Jan:', cj.status(), cjBody.code || '', cjBody.message || '', 'reconciled=', rec1.reconciled);
  eq([cj.status(), cjBody.code], [400, 'PENDING'], 'فيه قيود / دفعات في الاعتماد في يناير: القفل اترفض');
  ok(/مستنية ترحيل/.test(await page.innerText('.err, [role=alert]').catch(() => '')), 'السبب ظاهر في الشاشة');
  // تسوية المعلّق: المعتمد يترحّل والمستني اعتماد يتعتمد ويترحّل (المدير المالي)
  for (const kind of ['posting/batches', 'journals']) { // الدفعة الأول (قيودها بتترحّل معاها)
    const rows = ((await api('GET', `/api/v1/gl/${kind}`)).body.rows || []).filter((x) => ['submitted', 'approved'].includes(x.status));
    for (const r0 of rows) {
      let d = (await api('GET', `/api/v1/gl/${kind}/${r0.id}`)).body;
      if (d.status === 'submitted') { await fmApi('POST', `/api/v1/approvals/requests/${d.approvalRequestId}/approve`, {}); d = (await api('GET', `/api/v1/gl/${kind}/${r0.id}`)).body; }
      const pr = await fmApi('POST', `/api/v1/gl/${kind}/${r0.id}/post`, { rev: d.rev });
      eq(pr.status, 201, `ترحيل المعلّق (${kind} ${d.number || r0.id.slice(0, 8)})`);
    }
  }
  const fsMid = (await api('GET', '/api/v1/gl/reports/statements?from=2027-01-01&to=2027-12-31')).body;
  await page.reload(); await page.waitForSelector('.glPeriods[data-year="2027"]'); await settle(300);
  const [cj2] = await Promise.all([waitRes((x) => /\/periods\/2027-01\/close$/.test(x.url())), page.click('.btn-close-period[data-id="2027-01"]')]);
  const cj2Body = await cj2.json();
  if (!rec1.reconciled) {
    eq([cj2.status(), cj2Body.code], [400, 'RECON'], 'المطابقة فيها فروق: القفل اترفض');
    await page.waitForSelector('#appModal #btnCloseAccept'); await settle(200);
    ok(/فروق مش مفسّرة/.test(await page.innerText('#glCloseRecon')), 'نافذة القفل بقبول الفروق بتعرض الفروق');
    ok(await page.isDisabled('#btnCloseAccept'), 'من غير سبب: الزرار مقفول');
    await page.fill('#glCloseReason', 'فرق توقيت — هيتسوّى الشهر الجاي');
    const [ca] = await Promise.all([waitRes((x) => /\/periods\/2027-01\/close$/.test(x.url())), page.click('#btnCloseAccept')]);
    eq(ca.status(), 201, 'اتقفلت بقبول الفروق'); await settle(400);
    ok(/قبول فروق: .*فرق توقيت/.test(await page.evaluate(() => document.querySelector('.glHistory').textContent)), 'سبب قبول الفروق في سجل القفل');
  } else eq(cj2.status(), 201, 'مفيش معلّق والمطابقة نظيفة: يناير اتقفلت');

  const [yc] = await Promise.all([waitRes((x) => /\/fiscal-years\/2027\/closing-entry$/.test(x.url())), page.click('.btn-year-closing[data-year="2027"]')]);
  const ycBody = await yc.json();
  eq([yc.status(), ycBody.status, ycBody.date, ycBody.sourceType], [201, 'draft', '2027-12-31', 'year-closing'], 'قيد إقفال السنة اتعمل مسودة');
  await page.waitForSelector('#appModal #btnJSubmit'); await settle(200);
  ok(ycBody.lines.some((x) => x.accountCode === '3131'), 'الفرق رايح للأرباح المرحّلة');
  const [ys] = await Promise.all([waitRes((x) => /\/submit$/.test(x.url())), page.click('#btnJSubmit')]);
  eq(ys.status(), 201, 'قيد الإقفال اتبعت للاعتماد');
  eq((await fmApi('POST', `/api/v1/approvals/requests/${(await ys.json()).approvalRequestId}/approve`, {})).status, 200, 'المدير المالي اعتمده');
  const ycNow = (await api('GET', `/api/v1/gl/journals/${ycBody.id}`)).body;
  eq((await fmApi('POST', `/api/v1/gl/journals/${ycBody.id}/post`, { rev: ycNow.rev })).status, 201, 'اترحّل');
  const fs2 = (await api('GET', '/api/v1/gl/reports/statements?from=2027-01-01&to=2027-12-31')).body;
  eq([fs2.income.netProfit, fs2.balanceSheet.unclosedProfit, fs2.balanceSheet.balanced], [fsMid.income.netProfit, '0.00', true], 'بعد الإقفال: قايمة الدخل زي ما هي، والربح اتنقل لحقوق الملكية');
  await page.click('#appModal .modal-close'); await settle(200);
  const [yc2] = await Promise.all([waitRes((x) => /closing-entry$/.test(x.url())), page.click('.btn-year-closing[data-year="2027"]')]);
  // Playwright أحيانًا بيضيّع جسم الرد لو الصفحة اتحركت (زي D-0001): لو ضاع، نفس الطلب تاني من الـ API (مرفوض برضه فمفيش أثر)
  const yc2Code = (await yc2.json().catch(() => null))?.code ?? (await api('POST', new URL(yc2.url()).pathname, JSON.parse(yc2.request().postData() || '{}'))).body?.code;
  eq([yc2.status(), yc2Code], [400, 'EXISTS'], 'قيد إقفال واحد شغّال للسنة');

  console.log('[10.8] فحوصات الدفتر (من السيرفر) وتقرير البروفة');
  let actApi = (await api('GET', '/api/v1/gl/activation')).body;
  // تقرير البروفة (بيقرا بس): برّه المستودع بيتكتب، وجوه المستودع مرفوض
  const { spawnSync } = require('child_process');
  const repTool = path.join(__dirname, '../tools/ops/gl-rehearsal-report.js');
  const repOut = path.join(require('os').tmpdir(), `gl-rehearsal-${Date.now()}.md`);
  const env = { ...process.env, MB_URL: url, MB_TOKEN: adminTok };
  const run1 = spawnSync(process.execPath, [repTool, repOut, '--as-of=2027-12-31'], { env, encoding: 'utf8' });
  eq(run1.status, 0, 'أداة تقرير البروفة اشتغلت' + (run1.status ? ` (${run1.stderr})` : ''));
  const rep = require('fs').readFileSync(repOut, 'utf8');
  ok(/# تقرير بروفة المحاسبة/.test(rep) && /## 1\. فحوصات البوابة/.test(rep) && /## 4\. المطابقة/.test(rep), 'التقرير فيه الفحوصات والمطابقة');
  const run2 = spawnSync(process.execPath, [repTool, path.join(__dirname, '../docs/rehearsal-report.md')], { env, encoding: 'utf8' });
  ok(run2.status === 1 && /ممنوع يتكتب جوه المستودع/.test(run2.stderr) && !require('fs').existsSync(path.join(__dirname, '../docs/rehearsal-report.md')), 'التقرير جوه المستودع: مرفوض');
  for (const [kind, reference] of [['rehearsal', 'تقرير البروفة R-1'], ['professional', 'خطاب المستشار الضريبي 7']]) eq((await api('POST', '/api/v1/gl/activation/records', { kind, reference, notes: '' })).status, 201, 'سجل: ' + reference);
  eq((await fmApi('POST', '/api/v1/gl/activation/records', { kind: 'cfo-signoff', reference: 'إقرار التفعيل الموقّع 1' })).status, 201, 'المدير المالي سجّل توقيعه');
  // باقي الفحوصات: أنواع الاعتماد
  for (const [c, n] of [['gl-journal', 'قيد يومية'], ['gl-posting-batch', 'دفعة ترحيل'], ['gl-opening', 'الأرصدة الافتتاحية']]) {
    const types = (await api('GET', '/api/v1/approvals/config/document-types')).body;
    if (!(types.rows || types || []).some((x) => x.code === c)) {
      await api('POST', '/api/v1/approvals/config/document-types', { code: c, name: n, module: 'gl.journals' });
      await api('POST', '/api/v1/approvals/config/workflows', { documentType: c, levels: [{ mode: 'ANY', approvers: [{ type: 'USER', ref: fmId || fmUser.id }] }] });
    }
  }
  actApi = (await api('GET', '/api/v1/gl/activation')).body;
  eq(actApi.gates.filter((g) => !g.ok).map((g) => `${g.code}: ${g.detail}`), [], 'كل الفحوصات عدّت');
  await fmCtx.dispose();
  await accCtx.dispose();

  eq(errors.filter((e) => !/status of 400/.test(e)), [], 'من غير أخطاء (غير الرفض المقصود)');
  await browser.close();
  summary();
})().catch((e) => { console.error(e); process.exit(1); });
