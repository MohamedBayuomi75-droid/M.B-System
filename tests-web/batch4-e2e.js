// الدفعة 4 من الشاشات على برنامج شغّال بالقيود: تقسيط السلفة على دفعتين، والشيك لموظف ولأصل (2216)، وعمولة التحويل ومطابقتها مع البنك،
// وإقفال فرق التحصيل، واسترداد السلف والدفعات المقدمة، وحساب المشرفين والسائقين (5122). بعد كل عملية وبعد عكسها المطابقة لازم تبقى 0.00. بيانات تجريبية بس.
// التشغيل: node tests-web/batch4-e2e.js   (محتاج build للسيرفر والواجهة + PostgreSQL للاختبار)
'use strict';
const path = require('path');
const { openWebApp } = require(path.join(__dirname, 'lib/harness'));
const { baseUser, eq, ok, soon, summary } = require(path.join(__dirname, 'lib/lib'));
const PW = 'Data#User#2026', DAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(new Date());
const NOW = DAY.slice(0, 7), n = Number(NOW.slice(0, 4)) * 12 + Number(NOW.slice(5)) - 2, PREV = `${Math.floor(n / 12)}-${String((n % 12) + 1).padStart(2, '0')}`;
const day = (id, kind, pid, dayWage) => ({ id, personKind: kind, personType: kind, personId: pid, workerId: kind === 'worker' ? pid : '', date: `${PREV}-10`, status: 'present', days: 1, dayWage, deduction: 0, notes: '' });
const dmy = (d) => d.split('-').reverse().map((x, i) => (i < 2 ? String(Number(x)) : x)).join('/');
const CASH = 'نقدي', TRANSFER = 'تحويل بنكي', CHEQUE = 'شيك';

(async () => {
  const seed = { users: [baseUser], schemaVersion: 9, projects: [{ id: 'pA', code: 'PRJ-001', name: 'برج النيل', status: 'active' }], departments: [{ id: 'dep-e', kind: 'employees', name: 'الإدارة' }],
    supervisors: [{ id: 's1', code: 'SUP-1', name: 'سامي المشرف', status: 'active', dailyWage: 400 }], drivers: [{ id: 'd1', code: 'DRV-1', name: 'أحمد السواق', status: 'active', dailyWage: 250 }],
    workers: [{ id: 'w1', code: 'WRK-1', name: 'عامل أول', status: 'active', dailyWage: 200, supervisorId: 's1' }],
    employees: [{ id: 'e1', code: 'EMP-1', name: 'منى المحاسبة', status: 'active', salary: 6000, hireDate: `${PREV}-01`, departmentId: 'dep-e' }, { id: 'e2', code: 'EMP-2', name: 'هاني المهندس', status: 'active', salary: 5000, hireDate: `${PREV}-01`, departmentId: 'dep-e' }],
    workerAttendance: [day('a1', 'worker', 'w1', 200), day('b1', 'supervisor', 's1', 400), day('c1', 'driver', 'd1', 250)],
    clients: { customers: [{ id: 'cu1', name: 'عميل الأبراج' }] }, ledger: { suppliers: [{ id: 'sp1', name: 'مورد المعدات' }] } };
  const { browser, page, base: url, errors } = await openWebApp(seed);
  const api = (m, u, body) => page.evaluate(async ([m, u, body]) => {
    const r = await fetch(u, { method: m, headers: { 'Content-Type': 'application/json', authorization: 'Bearer ' + window.__adminToken, 'x-e2e': '1', 'Idempotency-Key': 'b4-' + Math.random().toString(36).slice(2) + Date.now() }, body: body ? JSON.stringify(body) : undefined });
    let j = null; try { j = await r.json(); } catch (e) { /* */ } return { status: r.status, body: j };
  }, [m, u, body || null]);
  const must = async (name, r) => { const x = await r; if (x.status >= 300) ok(false, name, x); return x.body; };
  const clean = (t) => t.replace(/[\u2066-\u2069]/g, '').trim().replace(/\s+/g, ' ');
  const text = async (sel) => ((await page.locator(sel).count()) ? clean(await page.locator(sel).first().innerText()) : '');
  const texts = async (sel) => (await page.$$eval(sel, (x) => x.map((e) => e.textContent))).map(clean);
  const shot = async (name, full = false) => { if (!process.env.OUT) return; await page.waitForTimeout(700); await page.screenshot({ path: path.join(process.env.OUT, name + '.png'), fullPage: full }); };
  const G = '/api/v1/gl';
  try {
    console.log('[تجهيز] كل القوالب معتمدة، والأرصدة الافتتاحية مترحّلة، ومستند لكل حالة');
    for (const u of ['accounts/load-template', 'expense-items/sync', 'cost-centers/sync-projects']) await must('تجهيز ' + u, api('POST', `${G}/${u}`));
    for (const y of new Set([PREV.slice(0, 4), DAY.slice(0, 4)])) await must('سنة ' + y, api('POST', `${G}/fiscal-years`, { year: Number(y) }));
    const acc = (await api('GET', `${G}/accounts`)).body.rows, id = (c) => acc.find((a) => a.code === c).id;
    const cash = (await must('خزنة', api('POST', `${G}/treasuries`, { code: 'C1', name: 'الخزنة الرئيسية', kind: 'cash', accountId: id('1211') }))).id;
    const bank = (await must('بنك', api('POST', `${G}/treasuries`, { code: 'B1', name: 'البنك التجريبي', kind: 'bank', accountId: id('1213') }))).id;
    const second = await must('مستخدم تاني للاعتماد', api('POST', '/api/users', { username: 'b4_admin2', password: PW, name: 'المعتمد', role: 'admin' }));
    const ctx2 = await require('playwright').request.newContext({ baseURL: url }), login = await (await ctx2.post('/api/auth/login', { data: { username: 'b4_admin2', password: PW } })).json();
    let seq = 0; const as2 = async (name, u, data = {}) => { const r = await ctx2.post(u, { headers: { Authorization: 'Bearer ' + login.accessToken, 'Idempotency-Key': `b4-second-${++seq}` }, data }); if (!r.ok()) ok(false, name, await r.text()); return r.json(); };
    const templates = (await api('GET', `${G}/posting/templates`)).body.rows; for (const t of templates) await as2('قالب ' + t.docType, `${G}/posting/templates/${t.docType}/approve`);
    for (const [code, name, module] of [['gl-opening', 'الأرصدة الافتتاحية', 'gl.journals'], ['client-certificate', 'مستخلص عميل', 'clients.invoices']]) {
      await must('نوع ' + name, api('POST', '/api/v1/approvals/config/document-types', { code, name, module }));
      await must('دورة ' + name, api('POST', '/api/v1/approvals/config/workflows', { documentType: code, levels: [{ mode: 'ANY', approvers: [{ type: 'USER', ref: second.id }] }] }));
    }
    const O = `${G}/opening`, set = await must('افتتاحي', api('POST', O, { asOf: `${PREV}-01` })), rev = async () => (await api('GET', `${O}/${set.id}`)).body.rev;
    await must('سطور الافتتاحي', api('PUT', `${O}/${set.id}/lines`, { rev: await rev(), lines: [['1211', '100000', '0'], ['1213', '100000', '0'], ['3151', '0', '200000']].map(([accountCode, debit, credit]) => ({ accountCode, debit, credit })) }));
    const sent = await must('إرسال الافتتاحي', api('POST', `${O}/${set.id}/submit`, { rev: await rev(), acceptDifferences: true, reason: 'أرصدة تجريبية' }));
    await as2('اعتماد الافتتاحي', `/api/v1/approvals/requests/${sent.approvalRequestId}/approve`); eq((await as2('ترحيل الافتتاحي', `${O}/${set.id}/post`, { rev: await rev() })).status, 'posted', 'الأرصدة الافتتاحية اترحّلت، وكل القوالب معتمدة');
    const eqp = (await api('GET', `${G}/cost-centers`)).body.rows.find((r) => r.code === 'EQP').id;
    const asset = await must('أصل بالأجل', api('POST', '/api/v1/fixed-assets', { name: 'حفار 220', category: 'equipment', acquireDate: `${PREV}-05`, cost: '3000', lifeMonths: 60, costCenterId: eqp, fund: 'credit', supplierId: 'sp1' })); await as2('اعتماد الأصل', `/api/v1/fixed-assets/${asset.id}/approve`, { rev: asset.rev });
    /** مستخلص معتمد على عقد لوحده */
    const certificate = async (withholdingPct) => {
      const c = await must('عقد', api('POST', '/api/v1/client-contracts', { customerId: 'cu1', projectId: 'pA', title: 'عقد تشطيبات', originalValue: '1000000', retentionPct: '0' }));
      const v = await must('مستخلص', api('POST', '/api/v1/client-certificates', { contractId: c.id, certDate: `${PREV}-20`, currentWorks: '10000', withholdingPct })), s = await must('إرسال', api('POST', `/api/v1/client-certificates/${v.id}/submit`));
      await as2('اعتماد المستخلص', `/api/v1/approvals/requests/${s.approvalRequestId}/approve`); return v;
    };
    const plain = await certificate('0'), taxed = await certificate('1');
    await as2('استحقاق الشهر', `${G}/posting/accruals/approve`, { month: PREV });

    /** رصيد كل حساب في الأستاذ على طبيعته (اللي علينا بالموجب)، و«كود:موظف» لموظف واحد */
    const books = async (...codes) => { const out = []; for (const x of codes) { const [c, who] = x.split(':'); out.push(Number((await api('GET', `${G}/reports/ledger?accountId=${id(c)}${who ? '&partyType=employee&partyId=' + who : ''}`)).body.closing)); } return out; };
    /** المطابقة من السيرفر: مفيش طرف فرقه مش مفسّر، والموردين والعملاء والمقاولين مفيش عليهم حاجة مش مترحّلة كمان */
    const settled = async (name) => {
      const r = (await api('GET', `${G}/posting/reconciliation?asOf=${DAY}`)).body;
      const off = ['suppliers', 'people', 'customers', 'subcontractors'].flatMap((g) => r[g].rows.filter((x) => x.unexplained !== '0.00' || (g !== 'people' && x.unposted !== '0.00')).map((x) => [g, x.name, x.subledger, x.ledger, x.unposted, x.unexplained]));
      ok(r.reconciled === true && !off.length, 'المطابقة 0.00 — ' + name, off);
    };
    const open = async (kind, party) => {
      await page.goto(url + '/app/receivables'); await page.click('#btnNewPay'); await page.waitForSelector('#pwModal'); await page.selectOption('#pwKind', kind);
      await page.waitForFunction(() => { const s = document.querySelector('#pwParty'); return s && !s.disabled && s.options.length > 1; }); await page.selectOption('#pwParty', party); await page.waitForSelector('#pwDueLine');
    };
    const save = async (name, want) => { await page.waitForSelector('#pwSave:not([disabled])'); await page.click('#pwSave'); await page.waitForSelector('#payDone, #pwError'); eq([await text('#payDone'), await text('#pwError')], [want, ''], name); };
    /** «علينا»: الطرف=المبلغ */
    const owed = async () => { await page.goto(url + '/app/receivables'); await page.waitForSelector('#oiTable tbody tr .oi-left'); return page.$$eval('#oiTable tbody tr', (x) => x.filter((r) => r.querySelector('.oi-left')).map((r) => `${r.querySelector('.pay-top').textContent.trim()}=${r.querySelector('.oi-left').firstChild.textContent.trim()}`)); };
    /** إشعار بنك على الشيك الصادر الوحيد */
    const notice = async (outcome, who) => {
      await page.goto(url + '/app/accounting/treasury?tab=cheques'); await page.waitForSelector('#chqPending-out .chq-pick'); const row = await text('#chqPending-out tbody tr'); ok(row.includes(who), 'الشيك في حافظة الشيكات باسم ' + who, row); await shot('b4-cheques-' + outcome);
      await page.locator('#chqPending-out .chq-pick').first().check(); await page.waitForSelector('#chqSave'); await page.selectOption('#chqOutcome', outcome); if (outcome === 'cleared') await page.selectOption('#chqTreasury', bank); await page.fill('#chqDate', DAY);
      await page.click('#chqSave'); await page.waitForSelector('#chqDone:has-text("CHQ-")'); await soon(() => page.locator('#chqPending-out .chq-pick').count(), 0, outcome === 'cleared' ? 'البنك صرفه وخرج من الحافظة' : 'ارتد وخرج من الحافظة');
    };
    /** السجل الموحّد: «إلغاء» على السطر، واللي هيحصل مكتوب قبل التأكيد */
    const undo = async (part, row, reason) => {
      await page.goto(url + '/app/receivables?tab=log&part=' + part); await page.locator('#plTable tbody tr', { hasText: row }).locator('.pl-cancel').click(); await page.waitForSelector('#pvCancelText'); const t = await text('#pvCancelText');
      await page.fill('#pvReason', reason); await page.click('#pvCancelSave'); await page.waitForSelector('#plDone, #pvError'); eq(await text('#pvError'), '', 'الإلغاء من السجل: ' + row); return t;
    };
    const cheque = async (no) => { await page.selectOption('#pwMethod', CHEQUE); await page.selectOption('#pwTreasury', bank); await page.fill('#pwRef', no); await page.fill('#pwBank', 'البنك التجريبي'); await page.fill('#pwDue', DAY); };
    await settled('بعد التجهيز');

    console.log('[5122] رواتب المشرفين والسائقين على حسابهم، والعمال على حسابهم');
    eq(await books('5121', '5122'), [200, 650], 'العمال 200 على 5121، والمشرف 400 والسواق 250 على 5122');
    await page.goto(`${url}/app/accounting/reports?account=${id('5122')}`); await page.waitForSelector('#glStClosing'); ok((await text('#glStClosing')).includes('650.00'), 'ونفس الرقم في دفتر الأستاذ على الشاشة', await text('#glStClosing')); await shot('b4-5122');

    console.log('[تقسيط السلفة] سلفة 1,000 بتتخصم على دفعتين');
    await open('employee', 'e1'); await page.selectOption('#pwMove', 'advance'); await page.selectOption('#pwMonth', PREV); await page.fill('#pwAmount', '1000'); await page.selectOption('#pwTreasury', cash); await save('سلفة من الخزنة', 'اتسجّل دفع منى المحاسبة (EMP-1): 1,000.00 ج.م من الخزنة الرئيسية');
    eq(await books('1242', '1211'), [1000, 99000], 'السلفة على حساب السلف، والفلوس خرجت من الخزنة'); await settled('بعد السلفة');
    await open('employee', 'e1'); await page.selectOption('#pwMonth', PREV); await page.selectOption('#pwTreasury', cash);
    await soon(async () => [await text('#pwGross'), await text('#pwOpen'), await page.inputValue('#pwDeduct'), await text('#pwNet')], ['6,000.00', '1,000.00', '1000.00', '5,000.00'], 'الأربع خانات: قبل السلفة، السلفة، الخصم المقترح، الصافي'); await shot('b4-advance');
    await page.fill('#pwDeduct', '1000.01'); await page.waitForSelector('#pwDeductBad'); ok(await page.isDisabled('#pwSave'), 'أكتر من السلفة ممنوع'); await page.fill('#pwDeduct', '400');
    await soon(async () => [await text('#pwNet'), await page.locator('#pwDeductBad').count()], ['5,600.00', 0], 'قسط أول 400'); await save('الدفعة الأولى', 'اتسجّل دفع منى المحاسبة (EMP-1): 5,600.00 ج.م من الخزنة الرئيسية، واتخصم 400.00 من سلفته');
    eq(await books('1242', '2222:e1', '1211'), [600, 0, 93400], 'السلفة نقصت 400 بس، والمستحق اتقفل، والصافي 5,600 خرج من الخزنة'); await settled('بعد القسط الأول');

    console.log('[عمولة التحويل] القسط التاني من كشف الشهر بتحويل بنكي عليه عمولة');
    const bulk = async (method) => {
      await page.goto(url + '/app/receivables?tab=payable&type=people'); await page.waitForSelector('#dmTable tr[data-id="employee:e1"]'); await page.check('#dmTable tr[data-id="employee:e1"] [data-ck]'); await page.click('#dmPay'); await page.waitForSelector('#ppModal'); await page.selectOption('#ppMethod', method);
      await soon(async () => [await page.inputValue('#ppRows .pay-cut'), await page.inputValue('#ppRows .pay-net'), await text('#ppCut')], ['600.00', '5400.00', '600.00'], 'باقي السلفة 600 مقترح، والصافي 5,400');
    };
    await bulk(TRANSFER); await page.fill('#ppFee', '15.50'); await page.fill('#ppRef', 'TR-88'); await soon(() => text('#ppFeeNote'), 'هيخرج من البنك 5,415.50: 5,400.00 للأشخاص، و15.50 عمولة في حركة لوحدها.', 'المجموع اللي هيخرج'); await shot('b4-bulk-fee');
    await page.click('#ppSave'); await page.waitForSelector('#dmDone'); eq(await text('#dmDone'), `اتدفع لـ شخص واحد: 5,400.00 ج.م وعمولة 15.50 من البنك التجريبي يوم ${dmy(DAY)}، واتخصم 600.00 من السلف`, 'اتدفع');
    eq(await books('1242', '6124', '1213'), [0, 15.5, 94584.5], 'السلفة اتقفلت، والعمولة على حسابها، والبنك نقص المبلغ والعمولة'); await settled('بعد التحويل بعمولة');
    const bankTab = async () => { await page.goto(url + '/app/accounting/treasury?tab=bankrec'); await page.waitForSelector('#brBank option:nth-child(2)', { state: 'attached' }); await page.selectOption('#brBank', bank); await page.waitForSelector('#brLines .br-tick'); return page.$$eval('#brLines tbody tr', (x) => x.map((r) => [...r.children].slice(5, 7).map((c) => c.textContent.trim()).join('|'))); };
    eq((await bankTab()).sort(), ['|15.50', '|5,400.00'], 'سطرين منفصلين في المطابقة البنكية: المبلغ والعمولة');
    await page.fill('#brStmt', '94584.50'); await soon(() => text('#brVerdict'), 'مطابق ✔ — رصيد الكشف يساوي رصيد الدفاتر.', 'رصيد الكشف = الدفاتر'); await page.check('#brAll'); await soon(async () => [await text('#brExpected'), (await text('#brSeen')).includes('قد رصيد الكشف ✔')], ['94,584.50', true], 'وكل سطر اتعلّم عليه'); await shot('b4-bankrec', true);
    console.log('[المطابقة محفوظة] بعد إعادة الفتح، وفك سطر بسبب اختياري، ورصيد الكشف');
    const states = () => page.$$eval('#brLines .br-state', (x) => x.map((c) => c.firstChild.textContent.trim())), booked = await books('1213');
    await page.click('#brSave'); await soon(async () => (await text('#brSaved')).includes('94,584.50'), true, 'رصيد الكشف اتحفظ بصاحبه وتاريخه');
    await bankTab(); await soon(async () => [[...new Set(await states())], await page.inputValue('#brStmt')], [['مطابَق'], '94584.50'], 'العلامات والرصيد رجعوا بعد إعادة الفتح'); await shot('b4-bankrec-saved', true);
    await page.click('#brLines tbody .br-tick >> nth=0'); await page.waitForSelector('#askBox'); ok((await text('#askBox label')).includes('اختياري'), 'سبب الفك اختياري'); await shot('b4-bankrec-undo'); await page.click('#askBox .modal-close'); await page.waitForSelector('#askBox', { state: 'detached' });
    eq([await page.isChecked('#brLines tbody .br-tick >> nth=0'), new Set(await states()).size], [true, 1], 'رجوع من السؤال: السطر لسه مطابَق');
    await page.click('#brLines tbody .br-tick >> nth=0'); await page.click('#askYes'); await soon(async () => (await states()).filter((x) => x === 'غير مطابق').length, 1, 'سطر واحد اتفك'); await page.selectOption('#brShow', 'no'); await soon(async () => (await states()).length, 1, 'فلتر غير مطابق');
    eq(await books('1213'), booked, 'القيود زي ما هي');

    const warn = await undo('dues', '5,400.00', 'تحويل غلط'); ok(warn.includes('والـ 600.00 اللي اتخصمت من سلفته هترجع سلفة مفتوحة عليه') && warn.includes('عمولة البنك 15.50'), 'قبل الإلغاء بيقول السلفة هترجع مفتوحة والعمولة هترجع', warn); await shot('b4-log', true);
    eq(await books('1242', '6124', '1213'), [600, 0, 100000], 'الإلغاء عكس المبلغ والعمولة، والسلفة رجعت 600'); await settled('بعد عكس التحويل'); eq((await bankTab()).sort(), ['15.50|', '5,400.00|', '|15.50', '|5,400.00'], 'والعكس سطرين كمان في حركة البنك');
    await bulk(CASH); eq(await page.locator('#ppFee').count(), 0, 'النقدي من غير عمولة'); await page.click('#ppSave'); await page.waitForSelector('#dmDone'); eq(await books('1242', '1211'), [0, 88000], 'القسط التاني نقدي: السلفة خلصت'); await settled('بعد القسط التاني');

    console.log('[شيك لموظف] إصدار، ارتداد، وشيك بديل اتصرف');
    await open('employee', 'e2'); await page.selectOption('#pwMonth', PREV); await cheque('CH-501'); await shot('b4-cheque'); await save('شيك للموظف', 'اتسجّل دفع هاني المهندس (EMP-2): 5,000.00 ج.م من البنك التجريبي');
    eq(await books('2222:e2', '2214', '1213'), [0, 5000, 100000], 'المستحق اتقفل على شيكات تحت الصرف، والبنك زي ما هو'); await settled('بعد إصدار الشيك');
    await notice('bounced', 'هاني المهندس'); eq(await books('2222:e2', '2214', '1213'), [5000, 0, 100000], 'الارتداد رجّع المستحق'); await settled('بعد الارتداد'); ok((await owed()).includes('هاني المهندس=10,000.00'), 'ورجع في «علينا» مع مرتب الشهر الحالي', await owed());
    await open('employee', 'e2'); await page.selectOption('#pwMonth', PREV); await cheque('CH-502'); await save('شيك بديل', 'اتسجّل دفع هاني المهندس (EMP-2): 5,000.00 ج.م من البنك التجريبي'); await notice('cleared', 'هاني المهندس');
    eq(await books('2222:e2', '2214', '1213'), [0, 0, 95000], 'البنك نقص يوم صرف الشيك بس'); await settled('بعد صرف الشيك');

    console.log('[شيك لمورد أصل 2216] إصدار، ارتداد، وصرف');
    await page.goto(url + '/app/accounting/treasury?tab=cheques'); await page.click('#chqAddOut'); await page.waitForSelector('#pwModal'); eq([await page.inputValue('#pwMethod'), await page.$$eval('#pwKind option', (x) => x.length)], [CHEQUE, 10], 'زرار «شيك صادر» في الحافظة بيفتح سند الصرف لكل الأطراف'); await page.click('#pwModal .modal-close');
    /** دفعة الأصل بتستنى اعتماد مستخدم تاني، وقيدها بينزل بعده */
    const payAsset = async (no, name) => {
      await open('asset', asset.id); await cheque(no); await save(name, 'اتسجّل سداد مورد المعدات — FA-00001 حفار 220: 3,000.00 ج.م، وبانتظار الاعتماد من مستخدم تاني'); eq(await books('2216', '2214'), [3000, 0], 'لسه مفيش قيد قبل الاعتماد');
      const p = (await api('GET', '/api/v1/fixed-assets/payments')).body.rows.find((x) => x.reference === no); await as2('اعتماد دفعة الأصل', `/api/v1/fixed-assets/payments/${p.id}/approve`, { rev: p.rev });
    };
    await payAsset('CH-601', 'شيك لمورد الأصل'); eq(await books('2216', '2214'), [0, 3000], 'دائنو شراء الأصول اتقفل على شيكات تحت الصرف'); await settled('بعد شيك الأصل');
    await notice('bounced', 'مورد المعدات'); eq(await books('2216', '2214'), [3000, 0], 'الارتداد رجّع المستحق للمورد'); await settled('بعد ارتداد شيك الأصل'); ok((await owed()).includes('مورد المعدات=3,000.00'), 'ورجع في «علينا»', await owed());
    await payAsset('CH-602', 'شيك بديل لمورد الأصل'); await notice('cleared', 'مورد المعدات'); eq(await books('2216', '2214', '1213'), [0, 0, 92000], 'اتصرف من البنك'); await settled('بعد صرف شيك الأصل');

    console.log('[فرق التحصيل] إقفال على الدمغات، وعكسه، ومنع تكرار ضريبة الخصم');
    const collect = async (ref) => { await page.goto(url + '/app/receivables?tab=receivable'); await page.click('#oiByDoc'); await page.click(`#oiDocs tr:has-text("${ref}") .oi-pay`); await page.waitForSelector('#cwParty:not([disabled])'); await page.selectOption('#cwMethod', TRANSFER); await page.selectOption('#cwTreasury', bank); };
    const saveIn = async () => { await page.click('#cwSave:not([disabled])'); await page.waitForSelector('#payDone, #cwError'); eq(await text('#cwError'), '', 'سند القبض اتسجّل'); };
    await collect(plain.code); eq([await page.inputValue('#cwAmount'), await page.locator('#cdBox').count()], ['10000.00', 0], 'المبلغ كامل: مفيش فرق'); await page.fill('#cwAmount', '9950'); await page.waitForSelector('#cdMode'); eq(await page.inputValue('#cdMode'), 'part', 'الأصل تحصيل جزئي');
    await page.selectOption('#cdMode', 'close'); await page.selectOption('#cdKind', 'stamps'); await soon(() => text('#cdHint'), `${plain.code} هيتقفل بالكامل: 9,950.00 محصّل، و50.00 على حساب «دمغات ورسوم».`, 'بيقول هيحصل إيه'); eq(await page.locator('#cdWithheld').count(), 0, 'مفيش ضريبة في المستخلص ده'); await shot('b4-difference');
    await saveIn(); eq(await books('5164', '1221', '1213'), [50, 9900, 101950], 'الدمغات 50، والعميل اتقفل عليه المستخلص كامل'); await settled('بعد إقفال الفرق');
    await page.goto(url + '/app/receivables?tab=log&part=collections'); await page.click('#plTable tbody .pl-view'); await page.waitForSelector('#pvDocs'); eq(await texts('#pvDocs tbody td'), [`مستخلص ${plain.code}`, '9,950.00', 'فرق الإقفال: دمغات ورسوم', '50.00'], 'الفرق ظاهر في ورقة التحصيل'); await shot('b4-paper');
    await undo('collections', '9,950.00', 'اتقفل بالغلط'); await soon(() => books('5164', '1221', '1213'), [0, 19900, 92000], 'الإلغاء رجّع المبلغ والفرق'); await settled('بعد عكس التحصيل');
    await collect(plain.code); await page.fill('#cwAmount', '9950'); await page.waitForSelector('#cdMode'); await saveIn(); eq(await books('5164', '1221'), [0, 9950], 'من غير اختيار: تحصيل جزئي، والـ 50 لسه على العميل'); await settled('بعد التحصيل الجزئي');
    await page.click('#btnNewReceipt'); await page.waitForSelector('#cwParty:not([disabled])'); await page.selectOption('#cwParty', 'cu1'); await page.selectOption('#cwDoc', taxed.id); await soon(() => page.inputValue('#cwAmount'), '9900.00', 'المتبقي بعد ضريبة الخصم'); await page.selectOption('#cwMethod', TRANSFER); await page.selectOption('#cwTreasury', bank); await page.fill('#cwAmount', '9800'); await page.waitForSelector('#cdMode'); await page.selectOption('#cdMode', 'close');
    ok((await text('#cdWithheld')).includes('100.00'), 'تنبيه بالضريبة المخصومة في المستخلص', await text('#cdWithheld')); eq(await page.$$eval('#cdKind option', (x) => x.filter((o) => o.disabled).map((o) => o.value)), ['withholding'], 'وحسابها مقفول'); await shot('b4-withheld');
    await page.selectOption('#cdKind', 'bank'); await saveIn(); eq(await books('6124', '1221'), [100, 50], 'اتقفل على العمولات البنكية'); await settled('بعد إقفال فرق المستخلص التاني');

    console.log('[استرداد] جزء من سلفة موظف ومن دفعة مقدمة لمورد رجع للخزنة، وعكسه');
    const [had] = await books('1211'), held = async () => { const [a, s, c] = await books('1242', '2211', '1211'); return [a, s, c - had]; };
    await open('employee', 'e2'); await page.selectOption('#pwMove', 'advance'); await page.fill('#pwAmount', '800'); await page.selectOption('#pwTreasury', cash); await save('سلفة لموظف', 'اتسجّل دفع هاني المهندس (EMP-2): 800.00 ج.م من الخزنة الرئيسية');
    await open('supplier', 'sp1'); await page.fill('#pwAmount', '1000'); await page.selectOption('#pwTreasury', cash); await page.check('#pwAdvance'); await save('دفعة مقدمة لمورد مالوش فواتير', 'اتسجّل دفع مورد المعدات: 1,000.00 ج.م من الخزنة الرئيسية');
    eq(await held(), [800, -1000, -1800], 'السلفة على حساب السلف، والدفعة المقدمة مدينة على المورد'); await settled('بعد السلفة والدفعة المقدمة');
    const back = async (type, row, amount, want) => {
      await page.goto(url + '/app/receivables?tab=receivable&type=' + type); await page.click(row + ' .oi-pay'); await page.waitForSelector('#cwParty:not([disabled])'); await page.fill('#cwAmount', amount); await page.selectOption('#cwTreasury', cash); await shot('b4-back-' + type); await saveIn(); eq(await text('#payDone'), want, 'استرداد من «لنا»');
    };
    await back('advances', '#oiLent tr[data-party="employee:e2"]', '300', 'اتسجّل استرداد 300.00 ج.م من هاني المهندس في الخزنة الرئيسية'); await back('prepaid', '#oiTable tr[data-party="supplierBack:sp1"]', '400', 'اتسجّل استرداد 400.00 ج.م من مورد المعدات في الخزنة الرئيسية');
    eq(await held(), [500, -600, -1100], 'السلفة والدفعة المقدمة نقصوا، والفلوس دخلت الخزنة'); await settled('بعد الاستردادين');
    await undo('dues', '300.00', 'رجعت بالغلط'); await undo('suppliers', '400.00', 'رجعت بالغلط'); eq(await held(), [800, -1000, -1800], 'الإلغاء رجّع كل حاجة زي ما كانت'); await settled('بعد عكس الاستردادين');

    console.log('[شرائح الضرائب] شريحة معفاة 0% وشريحة خصم بأسمائهم في الفاتورة والمستخلصين');
    const T = '/api/v1/finance/taxes', slice = async (code, name, category, rate) => {
      await must('كود ' + name, api('POST', `${T}/codes`, { code, name, category })); const v = await must('نسبة ' + name, api('POST', `${T}/codes/${code}/versions`, { method: 'PERCENT', rate, base: 'NET_OF_DISCOUNT', appliesTo: ['supplier-invoice', 'client-certificate', 'subcontractor-certificate'], bearer: 'COUNTERPARTY', collector: 'COUNTERPARTY_CHARGES', effectiveFrom: '2019-01-01', legalRef: 'مرجع اختباري', changeReason: 'اختبار' }));
      await must('إرسال ' + name, api('POST', `${T}/versions/${v.id}/submit`)); await as2('اعتماد ' + name, `${T}/versions/${v.id}/approve`, { note: 'ok' });
    };
    await slice('T-EXEMPT', 'معفي من الضريبة', 'VAT', '0'); await slice('T-WHT-A', 'خصم اختباري أ', 'WHT', '2'); await slice('T-WHT-B', 'خصم اختباري ب', 'WHT', '4');
    const opts = (sel) => page.$$eval(sel + ' option', (x) => x.map((o) => o.textContent.trim()).slice(1));
    await page.goto(url + '/app/supplier-invoices'); await page.waitForSelector('#invTable'); await page.click('#openAddInvoiceModalBtnGlobal'); await page.waitForSelector('#inv_vatPick'); await page.fill('#inv_date', DAY); await soon(() => opts('#inv_whPick'), ['خصم اختباري أ (2%)', 'خصم اختباري ب (4%)'], 'الفاتورة: شرائح الخصم بأسمائها'); eq(await opts('#inv_vatPick'), ['معفي من الضريبة (0%)'], 'والمعفي 0% ظاهر');
    await page.fill('#inv_baseValue', '1000'); await page.selectOption('#inv_vatPick', 'T-EXEMPT'); await soon(() => page.inputValue('#inv_vat'), '0', 'الـ 0% كتبت صفر'); await page.selectOption('#inv_whPick', 'T-WHT-B'); await soon(() => page.inputValue('#inv_withheld'), '40', 'الخصم اتحسب 4%'); await page.locator('#inv_vatPick').scrollIntoViewIfNeeded(); await shot('b4-slices-invoice');
    await page.goto(url + '/app/client-certificates'); await page.click('#btnNewCert'); await page.waitForSelector('#crfContract'); await page.selectOption('#crfContract', { index: 1 }); await soon(() => opts('#crfVatPick'), ['معفي من الضريبة (0%)'], 'مستخلص العميل: المعفي ظاهر');
    await page.selectOption('#crfWhtPick', 'T-WHT-A'); await page.selectOption('#crfVatPick', 'T-EXEMPT'); eq([await page.inputValue('#crfWht'), await page.inputValue('#crfVat')], ['2', '0'], 'الاختيار ملا النسبتين'); await page.fill('#crfWht', '3'); await soon(() => page.inputValue('#crfWhtPick'), '', 'نسبة يدوي برا المعتمد: القايمة رجعت «يدوي»'); await page.fill('#crfWht', '4'); await soon(() => page.inputValue('#crfWhtPick'), 'T-WHT-B', 'ونسبة من المعتمد بتبان باسمها'); await page.locator('#crfVatPick').scrollIntoViewIfNeeded(); await shot('b4-slices-cert');

    console.log('[شاشة المطابقة] كل الأطراف 0.00');
    await page.goto(url + '/app/accounting/reconciliation'); await page.waitForSelector('#glRecStatus'); eq([await text('#glRecStatus'), [...new Set(await texts('#glRecCards [data-count]'))]], ['متطابق', ['0']], 'متطابق، ومفيش طرف بفرق');
    eq([...new Set(await texts('.data-table tr[data-id] td:last-child'))], ['0.00'], 'كل طرف فرقه 0.00'); await shot('b4-recon', true);
    ok(errors.length === 0, 'مفيش أخطاء في الصفحة', errors.slice(0, 5));
  } finally { await browser.close(); }
  summary(errors);
})().catch((e) => { console.error('ERROR', e); process.exit(1); });
