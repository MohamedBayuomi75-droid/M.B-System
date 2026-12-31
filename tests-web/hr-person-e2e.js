// صفحة الشخص ولوحات الموارد البشرية (13م.4أ، DEC-0156 م-2): الحساب المالي = صفوف المستحقات، والملاحظات والتنبيهات المخفاة في نفس سجل
// الشخص (الواجهة القديمة شايفاها)، وزرار 👁 في القايمة، واللوحات بأقسامها، والأسامي القديمة، والصلاحيات.
// التشغيل: node tests-web/hr-person-e2e.js   (محتاج build للسيرفر والواجهة الجديدة + PostgreSQL للاختبار). بيانات تجريبية بس.
'use strict';
const path = require('path');
const { openWebApp } = require(path.join(__dirname, 'lib/harness'));
const { baseUser, eq, ok, summary, staleReply } = require(path.join(__dirname, 'lib/lib'));
(async () => {
  const seed = { users: [baseUser], schemaVersion: 9 };
  const { browser, page, base: url, errors } = await openWebApp(seed);
  const settle = (ms = 400) => page.waitForTimeout(ms);
  await page.waitForLoadState('networkidle'); // التوكن بيتجدد أول التحميل
  let adminTok = await page.evaluate(() => WebSession.token());
  page.on('request', (r) => { const h = r.headers().authorization; if (h && !r.headers()['x-e2e'] && /\/api\//.test(r.url()) && h.startsWith('Bearer ')) adminTok = h.slice(7); });
  page.on('dialog', (d) => d.accept());
  const api = (m, u, body, tok) => page.evaluate(async ([m, u, body, tok]) => {
    const res = await fetch(u, { method: m, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tok, 'x-e2e': '1' }, body: body ? JSON.stringify(body) : undefined });
    let j = null; try { j = await res.json(); } catch (e) { /* */ } return { status: res.status, body: j };
  }, [m, u, body || null, tok || adminTok]);
  const up = (collection, id, set) => ({ collection, id, op: 'upsert', baseRev: 0, set: { id, ...set } });
  const pageResp = () => page.waitForResponse((x) => /\/api\/v1\/person-page\/[^/]+\/[^/?]+(\?|$)/.test(x.url()) && x.request().method() === 'GET');
  const texts = (sel) => page.evaluate((sel) => [...document.querySelectorAll(sel)].map((x) => x.textContent.trim()), sel);

  eq((await api('POST', '/api/sync', { changes: [
    up('departments', '__core_workers_temp__', { name: 'عمالة مؤقتة', system: true, kind: 'workers' }),
    up('supervisors', 's1', { code: 'SUP-001', name: 'سامي المشرف', status: 'active', dailyWage: 400 }),
    up('workers', 'w1', { code: 'WRK-001', name: 'عامل أول', status: 'active', dailyWage: 300, supervisorId: 's1', departmentId: '__core_workers_temp__', notes: 'ملاحظة قديمة' }),
    up('departments', '__core_workers_perm__', { name: 'عمال الشركة', system: true, kind: 'workers' }),
    up('workers', 'w2', { code: 'WRK-002', name: 'عامل شركة', status: 'active', dailyWage: 250, departmentId: '__core_workers_perm__', nationalId: '29001010101011' }),
    up('employees', 'e1', { code: 'EMP-001', name: 'أحمد المحاسب', status: 'active', salary: 6000, hireDate: '2025-01-01' }),
    up('workerAttendance', 'a1', { personType: 'worker', personKind: 'worker', personId: 'w1', workerId: 'w1', status: 'present', days: 2, deduction: 0, date: '2026-03-01', dayWage: 300 }),
    up('workerPayments', 'p1', { personType: 'worker', personId: 'w1', workerId: 'w1', type: 'pay', scope: 'self', date: '2026-03-05', amount: 200, payCategory: 'دفع يوميات', payKind: 'daily', notes: '' }),
    up('costs', 'cs1', { personKind: 'worker', personId: 'w1', date: '2026-03-03', amount: 50, item: 'مواصلات' }),
  ] })).status, 200, 'بيانات مصطنعة');

  console.log('[13م.4أ] زرار 👁 في قايمة العمال بيفتح صفحة العامل الجديدة');
  await page.goto(url + '/app/workers?dept='); await page.waitForSelector('.btn-view-wrk', { timeout: 20000 }); await settle(300);
  const href = await page.getAttribute('tr:has-text("WRK-001") .btn-view-wrk', 'href');
  ok(/\/app\/person\/worker\/w1$/.test(href || ''), '👁 = /app/person/worker/w1', href);
  await Promise.all([pageResp(), page.click('tr:has-text("WRK-001") .btn-view-wrk')]); await page.waitForSelector('#personPage'); await settle(300);
  eq(await page.innerText('.pd-name'), 'عامل أول', 'الاسم');
  ok((await page.innerText('#pdInfo')).includes('سامي المشرف') && (await page.innerText('#pdInfo')).includes('عمالة مؤقتة'), 'المشرف والقسم');
  ok(await page.$('.pd-info-cols .pd-col:nth-child(3)'), 'نفس الأعمدة التلاتة بتاعة القديمة');

  console.log('[13م.4أ] الحساب المالي = صف المستحقات');
  await Promise.all([pageResp(), page.click('.pf-per[data-per="all"]')]); await settle(300);
  const dues = (await api('GET', '/api/v1/dues/table?tab=workers')).body.rows.find((r) => r.id === 'w1');
  const pp = (await api('GET', '/api/v1/person-page/worker/w1?period=all')).body.finance;
  eq([pp.remaining, pp.paid, pp.extras], [String(dues.bal), dues.paid, dues.extras], 'المتبقي والمدفوع والإضافات = جدول المستحقات');
  ok((await page.innerText('[data-tile="remaining"]')).includes(Number(pp.remaining).toLocaleString('en-US')), 'كارت المتبقي');
  ok((await page.innerText('#pfReceipt')).includes('◐'), 'استلم جزء');
  eq((await texts('#pfCosts tbody tr td:nth-child(2)')), ['مواصلات'], 'التكاليف');
  eq((await texts('#pfPays tbody tr td:nth-child(2)')), ['دفع يوميات'], 'سجل الصرف');
  await page.fill('#pfFrom', '2026-04-01'); await page.fill('#pfTo', '2026-04-30');
  await Promise.all([pageResp(), page.click('#btnPfApply')]); await settle(300);
  ok((await page.innerText('#personFin .section-title')).includes('1/4/2026'), 'فترة مخصّصة');
  ok((await page.innerText('#pfReceipt')).includes('لا مستحقات'), 'مفيش حاجة في أبريل');
  await staleReply(page, { name: 'حساب الشخص: رد فترة قديمة مايكتبش فوق الأحدث', match: '/api/v1/person-page/worker/w1', read: '#personFin', older: () => page.click('.pf-per[data-per="all"]'),
    newer: async () => { await page.fill('#pfFrom', '2026-04-01'); await page.fill('#pfTo', '2026-04-30'); await page.click('#btnPfApply'); } });

  console.log('[13م.4أ] الملاحظات والتنبيهات في نفس السجل');
  eq(await texts('#personDetNotesLog .pn-txt'), ['ملاحظة قديمة'], 'الملاحظة القديمة (notes) ظاهرة');
  await page.fill('#personDetNewNote', 'اتأخر يومين');
  await Promise.all([pageResp(), page.click('#btnPersonDetSaveNote')]); await settle(300);
  eq(await texts('#personDetNotesLog .pn-txt'), ['ملاحظة قديمة', 'اتأخر يومين'], 'الملاحظة اتضافت والقديمة فضلت');
  const issue = (await texts('#pdIssues .pn-txt'))[0];
  ok(!!issue, 'فيه تنبيهات برنامج', issue);
  await Promise.all([pageResp(), page.click('#pdIssues .btn-dismiss-issue >> nth=0')]); await settle(300);
  eq(await texts('#pdDismissed .pn-txt'), [issue], 'التنبيه اتخفى');

  await page.goto(url + '/app/'); 

  await Promise.all([pageResp(), page.goto(url + '/app/person/worker/w1')]); await page.waitForSelector('#personPage'); await settle(300);
  await Promise.all([pageResp(), page.click('#pdDismissed .btn-restore-issue')]); await settle(300);
  ok((await texts('#pdIssues .pn-txt')).includes(issue), 'إظهار التنبيه');
  await Promise.all([pageResp(), page.click('#personDetNotesLog .btn-person-del-note >> nth=1')]); await settle(300);
  eq(await texts('#personDetNotesLog .pn-txt'), ['ملاحظة قديمة'], 'حذف الملاحظة');
  await page.click('#btnPersonDetEdit'); await page.waitForURL(/\/app\/workers\?open=w1/); await settle(800);
  ok(await page.$('.modal, [role="dialog"], #wrkModal, .wk-modal'), '«تعديل البيانات» بيفتح نافذة العامل في القايمة');

  console.log('[13م.4أ] صفحة الموظف (الراتب ورصيد الإجازة)');
  await page.goto(url + '/app/employees?dept='); await page.waitForSelector('.btn-view-emp', { timeout: 20000 });
  await Promise.all([pageResp(), page.click('tr:has-text("EMP-001") .btn-view-emp')]); await page.waitForSelector('#personPage'); await settle(300);
  ok(/\/app\/person\/employee\/e1$/.test(page.url()), 'صفحة الموظف');
  ok(await page.$('[data-f="رصيد الإجازة"]') && await page.$('[data-f="الراتب"]'), 'الراتب ورصيد الإجازة');

  console.log('[13م.4أ] لوحات الموارد البشرية');
  await page.goto(url + '/app/dashboard'); await page.waitForTimeout(1200);
  ok((await page.evaluate(() => [...document.querySelectorAll('a[href]')].map((a) => a.getAttribute('href')))).some((h) => /\/app\/hr-home$/.test(h)), 'زرار «الموارد البشرية» في القايمة بيفتح اللوحات الجديدة');
  await page.goto(url + '/app/hr-home'); await page.waitForSelector('.hrh-card', { timeout: 20000 }); await settle(300);
  ok(!(await page.$$eval('a[href$="/app/employees"]', (as) => as.some((a) => !a.closest('.hrh-card')))), 'مفيش صف صفحات فوق اللوحات (اللوحات نفسها هي التنقل)');
  eq(await page.evaluate(() => [...document.querySelectorAll('.hrh-card')].map((c) => c.getAttribute('data-board'))),
    ['employees', 'supervisors', 'workers', 'drivers', 'attendance', 'workerAttendance', 'leaves', 'performance', 'departments'], 'نفس الكروت بنفس الترتيب');
  eq(await page.innerText('.hrh-card[data-board="workers"] .hrh-num'), '2', 'عدد العمال');
  // الواجهة القديمة لما بتفتح بتحط العامل اللي من غير قسم في «عمال الشركة» (ensureCoreDepartments) — فالأعداد من نفس السجلات بعد كده
  const chips = await page.evaluate(() => [...document.querySelectorAll('.hrh-card[data-board="workers"] [data-chip]')].map((c) => [c.getAttribute('data-chip'), c.querySelector('b').textContent]));
  const hh = (await api('GET', '/api/v1/hr-home')).body.cards.find((c) => c.page === 'workers').depts;
  eq(chips, [...hh.top.map((d) => [d.id, String(d.count)]), ...(hh.none ? [['__none__', String(hh.none)]] : [])], 'الأقسام بعددها = السيرفر', chips);
  ok(chips.some(([id]) => id === '__core_workers_temp__'), 'قسم «عمالة مؤقتة» ظاهر بعدده');
  await page.click('.hrh-card[data-board="workers"] [data-chip="__core_workers_temp__"]'); await page.waitForURL(/\/app\/workers\?dept=__core_workers_temp__/); await settle(800);
  const inDept = (await api('GET', '/api/v1/workers?departmentId=__core_workers_temp__')).body.rows.map((w) => w.code).sort();
  const shown = (await page.evaluate(() => [...document.querySelectorAll('.btn-view-wrk')].map((a) => a.closest('tr').textContent))).map((t) => (t.match(/WRK-\d+/) || [''])[0]).sort();
  eq(shown, inDept, 'القسم بيفتح عمّاله بس', shown);
  ok(inDept.includes('WRK-001'), 'العامل في قسمه');

  await page.goto(url + '/app/supervisors?dept='); await page.waitForSelector('.btn-stmt-sup', { timeout: 20000 });
  ok(!(await page.$('.row-check')) && (await page.$$('.btn-stmt-sup')).length > 0, 'زرار «كشف حساب» لكل مشرف من غير مربعات اختيار');
  await page.click('.btn-stmt-sup'); await page.waitForURL(/\/app\/supervisor-statement\/[^/]+$/); ok(/\/app\/supervisor-statement\/[^/]+$/.test(page.url()), '«كشف حساب» بيفتح صفحة كشف حساب المشرف (للأدمن)', page.url());

  await page.goto(url + '/app/workers?dept='); await page.waitForSelector('.btn-view-wrk', { timeout: 20000 });

  await page.goto(url + '/app/employees'); await page.waitForSelector('#btnDepts', { timeout: 20000 }); await page.click('#btnDepts');
  await page.fill('#deptNew', 'المكتب الفني'); await page.click('#btnDeptAdd'); await page.waitForSelector('#deptModal .dept-row');
  await page.click('#deptModal .modal-close'); await page.waitForSelector('#pplBoards .entity-dept-board:has-text("المكتب الفني")');
  await page.click('#pplBoards .entity-dept-board:has-text("المكتب الفني")'); await page.waitForSelector('#btnAddEmployee'); await page.click('#btnAddEmployee'); await page.waitForSelector('#empDept');
  eq(await page.$$eval('#empDept option', (o) => o.map((x) => x.textContent.trim())), ['الموظفين', 'المكتب الفني', 'المستقيلين', 'المعاشات'], 'قايمة أقسام الموظف فيها القسم المضاف');

  await page.goto(url + '/app/job-titles'); await page.waitForSelector('.job-kind[data-kind=employee] .job-new', { timeout: 20000 });
  await page.fill('.job-kind[data-kind=employee] .job-new', 'مهندس اختبار'); await page.click('.job-kind[data-kind=employee] .job-add'); await page.waitForSelector('.job-kind[data-kind=employee] .job-row:has-text("مهندس اختبار")');
  await page.goto(url + '/app/employees'); await page.waitForSelector('#pplBoards .entity-dept-board', { timeout: 20000 }); await page.click('#pplBoards .entity-dept-board'); await page.waitForSelector('#btnAddEmployee'); await page.click('#btnAddEmployee');
  await page.waitForSelector('#empPos option[value="مهندس اختبار"]', { state: 'attached' }); ok(true, 'الوظيفة المضافة ظاهرة في قايمة نافذة الموظف');

  eq((await api('POST', '/api/users', { username: 'hr_head', password: 'Data#User#2026', name: 'رئيس الموارد', role: 'hr' })).status, 201, 'مستخدم رئيس الموارد البشرية');
  await page.goto(url + '/app/workers?dept='); await page.waitForSelector('.btn-change', { timeout: 20000 }); await page.click('tr:has-text("WRK-001") .btn-change');
  await page.waitForSelector('#changeApprover option[value]:not([value=""])', { state: 'attached' }); await page.selectOption('#changeApprover', { label: 'رئيس الموارد' }); await page.waitForTimeout(800);
  await page.fill('#changeReason', 'اختبار'); await page.selectOption('#changePos', 'مهندس اختبار').catch(() => {}); await page.fill(await page.$('#changeSalary') ? '#changeSalary' : '#changeWage', '999');
  await page.click('#btnSendChange'); await page.waitForSelector('#changeDone, #changeError');
  ok(!!(await page.$('#changeDone')) && /مستني الاعتماد/.test(await page.textContent('#changeModal')), 'طلب التغيير الوظيفي اتبعت للاعتماد وظاهر في السجل', await page.textContent('#changeModal .modal-body'));

  console.log('[13م.4أ] الأسامي القديمة');
  await page.goto(url + '/app/fuel'); await page.waitForURL(/\/app\/fuel-logs/); ok(true, 'fuel ← صرف الوقود (13م.4د)');
  await page.goto(url + '/app/payroll'); await page.waitForURL(/\/app\/worker-dues/); ok(true, 'payroll ← المستحقات');
  await page.goto(url + '/app/assistant'); await page.waitForURL(/\/app\/dashboard/); ok(true, 'assistant ← اللوحة');
  await page.goto(url + '/app/documents'); await page.waitForURL(/\/app\/archive\/hr/); ok(true, 'documents ← أرشيف الموارد البشرية (13م.4د)');

  console.log('[13م.4أ] الصلاحيات: «عرض فقط»');
  await page.goto(url + '/app/'); await page.waitForFunction(() => typeof WebSession !== 'undefined' && WebSession.token(), null, { timeout: 15000 });
  await page.waitForLoadState('networkidle'); adminTok = await page.evaluate(() => WebSession.token()); // التوكن اتجدد بعد التنقل
  eq((await api('POST', '/api/users', { username: 'pp_v', password: 'Data#User#2026', name: 'مشاهد', role: 'viewer' })).status, 201, 'مستخدم «عرض فقط»');
  const ctx2 = await browser.newContext({ viewport: { width: 1400, height: 900 }, locale: 'ar-EG' });
  const p2 = await ctx2.newPage();
  const p2err = []; p2.on('console', (m) => { if (m.type() === 'error') p2err.push(m.text()); });
  await p2.goto(url + '/app/login'); await p2.waitForSelector('input[type="password"]');
  await p2.fill('#username', 'pp_v'); await p2.fill('#password', 'Data#User#2026'); await p2.click('#loginBtn');
  await p2.waitForURL((u) => !u.pathname.endsWith('/login'), { timeout: 30000 });
  await p2.goto(url + '/app/person/worker/w1'); await p2.waitForSelector('#personPage', { timeout: 20000 }); await p2.waitForTimeout(400);
  ok(!(await p2.$('#btnPersonDetEdit')) && await p2.$('#btnPersonDetSaveNote:disabled'), 'مفيش تعديل ولا ملاحظات');
  ok(!p2err.some((x) => /40[0-9]/.test(x)), 'مفيش أخطاء طلبات في الكونسول', p2err);
  await ctx2.close();

  await browser.close();
  summary(errors);
})().catch((e) => { console.error(e); process.exit(1); });
