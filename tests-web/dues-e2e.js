// مستحقات الأفراد من برّه كشف الشهر (الكشف نفسه في dues-month-e2e): الروابط القديمة لصفحة المستحقات بتفتح مكانها في «الذمم والمدفوعات»،
// وكشف حساب المشرف، ورصيد أول المدة من الافتتاحي في كشف الشهر وكشف المشرف وصفحة الشخص. بيانات مصطنعة بس.
// التشغيل: node tests-web/dues-e2e.js   (محتاج build للسيرفر والواجهة + PostgreSQL للاختبار)
'use strict';
const path = require('path');
const { openWebApp } = require(path.join(__dirname, 'lib/harness'));
const { baseUser, eq, ok, soon, summary } = require(path.join(__dirname, 'lib/lib'));
(async () => {
  const P = (id, o) => Object.assign({ id, extraFields: [], attachments: [] }, o);
  const A = (id, o) => Object.assign({ id, status: 'present', days: 1, deduction: 0, notes: '' }, o);
  const W = (id, pid, o) => A(id, Object.assign({ personType: 'worker', personKind: 'worker', personId: pid, workerId: pid }, o));
  const PAY = (id, o) => Object.assign({ id, type: 'pay', scope: 'self', notes: '' }, o);
  const seed = {
    users: [baseUser], schemaVersion: 9,
    projects: [{ id: 'pA', code: 'PRJ-001', name: 'مشروع الشروق', status: 'active' }, { id: 'pB', code: 'PRJ-002', name: 'برج النيل', status: 'active' }],
    supervisors: [P('s1', { code: 'SUP-001', name: 'سامي المشرف', status: 'active', dailyWage: 400, departmentId: '__core_supervisors__', categoryId: '__core_supervisors__' })],
    workers: [
      P('w1', { code: 'WRK-001', name: 'عامل أول', status: 'active', workerType: 'temporary', dailyWage: 300, supervisorId: 's1', departmentId: '__core_workers_temp__', categoryId: '__core_workers_temp__' }),
      P('w2', { code: 'WRK-002', name: 'بدر الشركة', status: 'active', workerType: 'company', dailyWage: 250, supervisorId: 's1', departmentId: '__core_workers_perm__', categoryId: '__core_workers_perm__' }),
      P('w3', { code: 'WRK-003', name: 'من غير قسم', status: 'active', dailyWage: 200 }),
    ],
    drivers: [P('d1', { code: 'DRV-001', name: 'أحمد السواق', status: 'active', dailyWage: 280, departmentId: '__core_drivers__', categoryId: '__core_drivers__' })],
    employees: [P('e1', { code: 'EMP-001', name: 'أحمد المحاسب', status: 'active', salary: 6000, hireDate: '2025-01-01', departmentId: '__core_employees__', categoryId: '__core_employees__' }),
      P('e2', { code: 'EMP-002', name: 'منى', status: 'active', salary: 0, departmentId: 'dX', categoryId: 'dX' })],
    departments: [{ id: 'dX', name: 'الحسابات', kind: 'employees' }],
    equipment: [P('q1', { code: 'EQ-001', name: 'لودر', status: 'active', supervisorId: 's1', dailyCost: 1000 })],
    equipmentDaily: [{ id: 'ed1', equipmentId: 'q1', date: '2026-03-02', days: 1, project: 'برج النيل' }],
    workerAttendance: [
      W('a1', 'w1', { date: '2026-03-01', dayWage: 300, days: 1.5, project: 'مشروع الشروق' }),
      W('a7', 'w1', { date: '2026-03-01', dayWage: 300, days: 0.5, project: 'برج النيل' }),
      W('a2', 'w1', { date: '2026-03-02', status: 'half', dayWage: 300, project: 'مشروع الشروق' }),
      W('a3', 'w1', { date: '2026-03-03', status: 'late', dayWage: 300, deduction: 50, project: 'برج النيل' }),
      W('a4', 'w1', { date: '2026-03-04', status: 'absent', dayWage: 300, project: 'مشروع الشروق' }),
      W('a5', 'w2', { date: '2026-03-01', dayWage: 250, days: 2, project: 'برج النيل' }),
      W('a6', 'w2', { date: '2026-04-02', dayWage: 250, project: 'برج النيل' }),
      A('b1', { personType: 'supervisor', personKind: 'supervisor', personId: 's1', supervisorId: 's1', workerId: '', date: '2026-03-01', dayWage: 400, project: 'مشروع الشروق' }),
      A('c1', { personType: 'driver', personKind: 'driver', personId: 'd1', driverId: 'd1', workerId: '', date: '2026-03-02', dayWage: 280, project: 'برج النيل' }),
    ],
    workerPayments: [
      PAY('p1', { personType: 'worker', personId: 'w1', workerId: 'w1', date: '2026-03-05', amount: 300, payCategory: 'دفع يوميات', payKind: 'daily' }),
      PAY('p2', { personType: 'worker', personId: 'w1', workerId: 'w1', type: 'penalty', date: '2026-03-06', amount: 40, payCategory: 'تأخير', payKind: 'penalty' }),
      PAY('p3', { personType: 'worker', personId: 'w2', workerId: 'w2', type: 'bonus', date: '2026-03-06', amount: 100, payCategory: 'مكافأة', payKind: 'bonus', isExtra: true, extrasAmount: 100, salaryAmount: 0, status: 'accrued' }),
      PAY('p4', { personType: 'supervisor', personId: 's1', workerId: '', date: '2026-03-07', amount: 200, payCategory: 'دفع يوميات', payKind: 'daily' }),
      PAY('p5', { personType: 'employee', personId: 'e1', workerId: '', date: '2026-03-10', amount: 2500, payCategory: 'راتب', payKind: 'salary', salaryAmount: 2500, extrasAmount: 0 }),
      PAY('p6', { personType: 'driver', personId: 'd1', workerId: '', date: '2026-04-01', amount: 50, payCategory: 'دفع يوميات', payKind: 'daily' }),
      { id: 'p7', workerId: 'w2', date: '2026-03-08', amount: 60, notes: 'سجل قديم من غير نوع' },
    ],
    employeePenalties: [{ id: 'k1', employeeId: 'e1', date: '2026-03-11', amount: 150, reason: 'غياب', notes: '', type: 'penalty' }],
    costs: [{ id: 'cs1', personKind: 'worker', personId: 'w1', date: '2026-03-03', amount: 75, item: 'مواصلات', project: 'برج النيل', notes: '' }],
    expenses: [{ id: 'ex1', personKind: 'driver', personId: 'd1', date: '2026-03-02', amount: 30, type: 'وقود', notes: '' }],
  };
  const { browser, page, base: url, errors } = await openWebApp(seed);
  const cells = (id) => page.$$eval(`#dmTable tr[data-id="${id}"] td`, (x) => x.map((e) => e.textContent.replace(/\s+/g, ' ').trim()));

  console.log('[الروابط القديمة] كل لينك محفوظ لصفحة المستحقات بيفتح مكانه');
  for (const [old, want] of [['worker-dues', { tab: 'payable', type: 'people' }], ['payroll', { tab: 'payable', type: 'people' }], ['worker-dues?kind=supervisors', { tab: 'payable', type: 'people', only: 'supervisor' }], ['worker-dues?kind=workers&focus=w1', { tab: 'payable', type: 'people', only: 'worker', person: 'worker:w1' }]]) {
    await page.goto(url + '/app/' + old); await page.waitForURL(/\/app\/receivables\?/); await page.waitForSelector('#dmTable');
    const at = Object.fromEntries(new URL(page.url()).searchParams); eq(Object.fromEntries(Object.keys(want).map((k) => [k, at[k]])), want, old);
    await soon(() => page.getAttribute('.dm-kinds [aria-pressed="true"]', 'data-kind'), want.only ?? 'all', 'والفئة متعلّمة');
  }
  await page.waitForSelector('#dmWho'); ok((await page.innerText('#dmWhoTitle')).includes('عامل أول'), 'وكشف الشخص نفسه مفتوح');

  console.log('[كشف حساب المشرف]');
  await page.goto(url + '/app/supervisors'); await page.waitForSelector('.board-card');
  await page.locator('.board-card').first().click(); await page.waitForSelector('.btn-stmt-sup');
  await page.click('.btn-stmt-sup'); await page.waitForSelector('#supStmtCards .stat-card');
  ok(/\/app\/supervisor-statement\/s1$/.test(page.url()), 'زرار «كشف حساب» بيفتح صفحة الكشف');
  const secs = () => page.$$eval('table[data-sec]', (ts) => ts.map((t) => t.getAttribute('data-sec')));
  const cards = () => page.$$eval('#supStmtCards .stat-card', (cs) => cs.map((c) => c.innerText.replace(/\s+/g, ' ').trim()));
  eq([...new Set(await secs())], ['summary', 'costs', 'equipment', 'own', 'workers', 'multiSite'], 'أقسام الكشف');
  ok(/عامل أول.*برج النيل.*مشروع الشروق/.test((await page.innerText('table[data-sec=multiSite]')).replace(/\s+/g, ' ')), 'تنبيه أكتر من موقع');
  eq((await cards())[0], '2 عمال تابعين', 'عدد العمال');
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT, fullPage: true });
  await page.selectOption('#supStmtShow', 'equipment');
  eq(await secs(), ['equipment'], 'عرض المعدات بس');
  await page.selectOption('#supStmtShow', '');
  const filtered = page.waitForResponse((r) => /supervisor-statement\/s1\?project=/.test(r.url()));
  await page.selectOption('#supStmtProject', 'برج النيل'); eq((await filtered).status(), 200, 'فلتر المشروع');
  await soon(async () => (await page.innerText('.page-sub')).includes('برج النيل'), true, 'العنوان بيقول المشروع');
  for (const [btn, title] of [['#btnPrintSupStmt', 'كشف حساب مشرف'], ['#btnPrintSupDays', 'كشف أيام مشرف']]) {
    await page.click(btn);
    const doc = await page.waitForSelector('iframe[aria-hidden="true"]', { state: 'attached' });
    ok((await doc.getAttribute('srcdoc')).includes(title), 'طباعة: ' + title);
    await page.waitForSelector('iframe[aria-hidden="true"]', { state: 'detached' });
  }
  console.log('[رصيد أول المدة من الافتتاحي]');
  const { request } = require('playwright');
  const call = async (ctx, tok, m, u, data) => { const r = await ctx.fetch(u, { method: m, headers: { ...(tok ? { Authorization: 'Bearer ' + tok } : {}), 'Idempotency-Key': 'dues-op-' + Math.random().toString(36).slice(2) }, data }); let body = null; try { body = await r.json(); } catch (e) { /* */ } return { status: r.status(), body }; };
  const [first] = await Promise.all([page.waitForRequest((r) => /\/api\/v1\//.test(r.url()) && !!r.headers().authorization), page.goto(url + '/app/receivables?tab=payable&type=people')]);
  const admTok = first.headers().authorization.slice(7);
  const ctx = await request.newContext({ baseURL: url, ignoreHTTPSErrors: true });
  const adm = (m, u, b) => call(ctx, admTok, m, u, b);
  const fmId = (await adm('POST', '/api/users', { username: 'fm_dues', password: 'Data#User#2026', name: 'المدير المالي', role: 'financeManager' })).body.id;
  const fmTok = (await call(ctx, '', 'POST', '/api/auth/login', { username: 'fm_dues', password: 'Data#User#2026' })).body.accessToken;
  const G = '/api/v1/gl', YEAR = Number(new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(new Date()).slice(0, 4)); // الافتتاحي أول السنة دي، وكل البيانات اللي فوق قبله
  await adm('POST', G + '/accounts/load-template'); await adm('POST', G + '/fiscal-years', { year: YEAR });
  await adm('POST', '/api/v1/approvals/config/document-types', { code: 'gl-opening', name: 'الأرصدة الافتتاحية', module: 'gl.journals' });
  await adm('POST', '/api/v1/approvals/config/workflows', { documentType: 'gl-opening', levels: [{ mode: 'ANY', approvers: [{ type: 'USER', ref: fmId }] }] });
  let op = (await adm('POST', G + '/opening', { asOf: `${YEAR}-01-01` })).body;
  op = (await adm('PUT', `${G}/opening/${op.id}/lines`, { rev: op.rev, lines: [{ accountCode: '2221', debit: '0', credit: '650.5', partyType: 'worker', partyRef: 'w1' }, { accountCode: '2221', debit: '0', credit: '300', partyType: 'supervisor', partyRef: 's1' }, { accountCode: '1211', debit: '950.5', credit: '0' }] })).body;
  op = (await adm('POST', `${G}/opening/${op.id}/submit`, { rev: op.rev, acceptDifferences: true, reason: 'أرصدة الأشخاص من الكشف' })).body;
  await call(ctx, fmTok, 'POST', `/api/v1/approvals/requests/${op.approvalRequestId}/approve`, {});
  op = (await adm('GET', `${G}/opening/${op.id}`)).body;
  eq((await call(ctx, fmTok, 'POST', `${G}/opening/${op.id}/post`, { rev: op.rev })).body.status, 'posted', 'الافتتاحي اترحّل');
  await page.goto(url + '/app/receivables?tab=payable&type=people'); await page.waitForSelector('#dmTable tr[data-id="worker:w1"]');
  const w1 = await cells('worker:w1'); eq([w1[3], w1[9].startsWith('650.50'), await page.locator('#dmTable tr[data-id="worker:w2"]').count()], ['650.50', true, 0], 'رصيد أول المدة هو الباقي السابق والباقي، واللي قبله مش بيتحسب تاني');
  await page.click('#dmTable tr[data-id="worker:w1"] .dm-link'); await page.waitForSelector('#dmWhy'); ok((await page.innerText('#dmWhy')).includes('650.50'), 'ونفس الرقم في كشف الشخص'); await page.click('#dmWho .modal-close');
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT.replace('.png', '-opening.png'), fullPage: true });
  await page.goto(url + '/app/supervisor-statement/s1'); await page.waitForSelector('table[data-sec=summary]');
  ok(/رصيد أول المدة/.test(await page.innerText('table[data-sec=summary]')) && (await page.innerText('table[data-sec=workers]')).includes('أول المدة'), 'رصيد أول المدة في كشف المشرف');
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT.replace('.png', '-stmt.png'), fullPage: true });
  await page.goto(url + '/app/person/worker/w1'); await page.waitForSelector('.pf-per[data-per="all"]'); await page.click('.pf-per[data-per="all"]'); await page.waitForSelector('text=رصيد أول المدة');
  ok(true, 'رصيد أول المدة في صفحة الشخص (كل المدة)');
  eq(errors, [], 'من غير أخطاء');
  await browser.close();
  summary();
})().catch((e) => { console.error(e); process.exit(1); });
