// «سند الصرف» الموحّد: نافذة واحدة لكل الأطراف (مورد، مقاول باطن، أشخاص، معدة مؤجرة، مصروف آجل، أصل بالأجل)، و«سداد الآن» بصافي المورد بعد دفعاته على الحساب، وفلاتر «علينا» وعرضيها. بيانات تجريبية بس.
// التشغيل: node tests-web/pay-window-e2e.js   (محتاج build للسيرفر والواجهة + PostgreSQL للاختبار)
'use strict';
const path = require('path');
const { openWebApp } = require(path.join(__dirname, 'lib/harness'));
const { baseUser, eq, ok, soon, summary } = require(path.join(__dirname, 'lib/lib'));
const PW = 'Data#User#2026', DAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(new Date());
const NOW = DAY.slice(0, 7), n = Number(NOW.slice(0, 4)) * 12 + Number(NOW.slice(5)) - 2, PREV = `${Math.floor(n / 12)}-${String((n % 12) + 1).padStart(2, '0')}`;
const day = (id, kind, pid, date, dayWage) => ({ id, personKind: kind, personType: kind, personId: pid, workerId: kind === 'worker' ? pid : '', date, status: 'present', days: 1, dayWage, deduction: 0, notes: '' });

(async () => {
  const seed = { users: [baseUser], schemaVersion: 9, projects: [{ id: 'pA', code: 'PRJ-001', name: 'مشروع الشروق', status: 'active' }], departments: [{ id: 'dep-e', kind: 'employees', name: 'الإدارة' }],
    supervisors: [{ id: 's1', code: 'SUP-1', name: 'سامي المشرف', status: 'active', dailyWage: 400 }],
    workers: [{ id: 'w1', code: 'WRK-1', name: 'عامل أول', status: 'active', dailyWage: 200, supervisorId: 's1' }, { id: 'w2', code: 'WRK-2', name: 'بدر العامل', status: 'active', dailyWage: 100, supervisorId: 's1' }],
    drivers: [{ id: 'd1', code: 'DRV-1', name: 'أحمد السواق', status: 'active', dailyWage: 250 }],
    employees: [{ id: 'e1', code: 'EMP-1', name: 'منى المحاسبة', status: 'active', salary: 6000, hireDate: '2025-01-01', departmentId: 'dep-e' }],
    equipment: [{ id: 'q1', code: 'EQ-1', name: 'لودر مؤجر', status: 'active', supervisorId: 's1', dailyCost: 1000 }],
    workerAttendance: [day('a1', 'worker', 'w1', `${PREV}-10`, 200), day('a2', 'worker', 'w1', `${PREV}-11`, 200), day('a4', 'worker', 'w2', `${PREV}-10`, 100), day('b1', 'supervisor', 's1', `${PREV}-10`, 400), day('c1', 'driver', 'd1', `${PREV}-10`, 250)],
    attendance: [{ id: 'ea1', employeeId: 'e1', date: `${NOW}-01`, status: 'present' }], equipmentDaily: [{ id: 'ed1', equipmentId: 'q1', date: `${PREV}-02`, days: 1, hours: 8 }],
    workerPayments: [{ id: 'p4', type: 'pay', scope: 'self', notes: '', personType: 'driver', personId: 'd1', workerId: '', date: `${NOW}-01`, amount: 400, payCategory: 'سلفة', payKind: 'advance', isAdvance: true }],
    clients: { customers: [{ id: 'cu1', name: 'عميل تجريبي' }] },
    ledger: { suppliers: [{ id: 'sp1', name: 'مورد الأسمنت' }, { id: 'sp2', name: 'مورد المعدات' }, { id: 'sp3', name: 'مورد من غير فواتير' }, { id: 'sp4', name: 'مورد السيراميك' }],
      invoices: [{ id: 'i1', supplierId: 'sp1', invoiceNo: 'F-1', date: `${PREV}-05`, netInvoice: 900, totalInvoice: 900 }, { id: 'i2', supplierId: 'sp1', invoiceNo: 'F-2', date: `${NOW}-01`, netInvoice: 600.5, totalInvoice: 600.5 }, { id: 'i4', supplierId: 'sp4', invoiceNo: 'F-4', date: `${NOW}-01`, netInvoice: 1000, totalInvoice: 1000 }] } };
  const { browser, page, base: url, errors } = await openWebApp(seed);
  const api = (m, u, body, p = page) => p.evaluate(async ([m, u, body]) => {
    const r = await fetch(u, { method: m, headers: { 'Content-Type': 'application/json', authorization: 'Bearer ' + window.__adminToken, 'x-e2e': '1', 'Idempotency-Key': 'pw-' + Math.random().toString(36).slice(2) + Date.now() }, body: body ? JSON.stringify(body) : undefined });
    let j = null; try { j = await r.json(); } catch (e) { /* */ } return { status: r.status, body: j };
  }, [m, u, body || null]);
  const must = async (name, r) => { const x = await r; ok(x.status < 300, name, x); return x.body; };
  const clean = (t) => t.replace(/[\u2066-\u2069]/g, '').trim().replace(/\s+/g, ' ');
  const text = async (sel, p = page) => ((await p.locator(sel).count()) ? clean(await p.locator(sel).first().innerText()) : '');
  const texts = async (sel, p = page) => (await p.$$eval(sel, (x) => x.map((e) => e.textContent))).map(clean);
  const shot = async (name, full = false) => { if (!process.env.OUT) return; await page.waitForTimeout(700); await page.screenshot({ path: path.join(process.env.OUT, name + '.png'), fullPage: full }); };
  const at = () => { const u = new URL(page.url()); return [u.pathname.replace('/app', ''), Object.fromEntries(u.searchParams)]; };
  try {
    console.log('[تجهيز] خزنة وبنك وعهدة، ومستحقات لكل نوع طرف');
    for (const u of ['accounts/load-template', 'expense-items/sync', 'cost-centers/sync-projects']) ok((await api('POST', '/api/v1/gl/' + u)).status < 300, 'تجهيز ' + u);
    await api('POST', '/api/v1/gl/fiscal-years', { year: Number(DAY.slice(0, 4)) });
    const acc = (await api('GET', '/api/v1/gl/accounts')).body.rows, id = (c) => acc.find((a) => a.code === c).id;
    const tr = async (code, name, kind, account, more = {}) => (await must(name, api('POST', '/api/v1/gl/treasuries', { code, name, kind, accountId: id(account), ...more }))).id;
    const cash = await tr('C1', 'الخزنة الرئيسية', 'cash', '1211'), bank = await tr('B1', 'البنك التجريبي', 'bank', '1213'), custody = await tr('K1', 'عهدة موقع الشروق', 'custody', '1212', { custodian: 'سامي المشرف' });
    const second = await must('مستخدم تاني للاعتماد', api('POST', '/api/users', { username: 'pw_admin2', password: PW, name: 'المعتمد', role: 'admin' }));
    const ctx2 = await require('playwright').request.newContext({ baseURL: url }), login = await (await ctx2.post('/api/auth/login', { data: { username: 'pw_admin2', password: PW } })).json();
    let seq = 0; const as2 = async (name, u, data = {}) => { const r = await ctx2.post(u, { headers: { Authorization: 'Bearer ' + login.accessToken, 'Idempotency-Key': `pw-second-${++seq}` }, data }); ok(r.ok(), name, r.ok() ? undefined : await r.text()); };
    for (const t of ['client-collection', 'supplier-payment', 'worker-payment', 'subcontractor-payment', 'expense-payment', 'asset-acquisition', 'asset-payment']) await as2('اعتماد قالب ' + t, `/api/v1/gl/posting/templates/${t}/approve`, { note: 'مراجعة' });
    for (const [amount, treasuryId, method] of [['30300', cash, 'نقدي'], ['4000', bank, 'تحويل بنكي'], ['500', custody, 'نقدي']]) await must('رصيد ' + amount, api('POST', '/api/v1/client-collections', { customerId: 'cu1', collectionDate: `${NOW}-01`, amount, method, refNo: 'R', treasuryId }));
    const B = '/api/v1/subcontractors';
    await must('نوع مستند المستخلص', api('POST', '/api/v1/approvals/config/document-types', { code: 'subcontractor-certificate', name: 'مستخلص مقاول باطن', module: 'subcontractors.home' }));
    await must('دورة اعتماد', api('POST', '/api/v1/approvals/config/workflows', { documentType: 'subcontractor-certificate', levels: [{ mode: 'ANY', approvers: [{ type: 'USER', ref: second.id }] }] }));
    const sub = (await must('مقاول', api('POST', `${B}/parties`, { name: 'مقاول الدهانات' }))).id;
    let c = await must('عقد', api('POST', `${B}/contracts`, { subcontractorId: sub, projectId: 'pA', title: 'عقد دهانات', contractDate: `${NOW}-01`, retentionPct: '10', items: [{ description: 'دهانات', unit: 'م', qty: '50', price: '200' }] }));
    c = await must('العقد ساري', api('POST', `${B}/contracts/${c.id}/status`, { rev: c.rev, status: 'ساري' }));
    const cert = await must('مستخلص', api('POST', `${B}/certificates`, { contractId: c.id, certDate: `${NOW}-01`, lines: [{ itemId: c.items[0].id, qty: '20' }] }));
    const sent = await must('إرسال المستخلص', api('POST', `${B}/certificates/${cert.id}/submit`)); await as2('اعتماد المستخلص', `/api/v1/approvals/requests/${sent.approvalRequestId}/approve`);
    const exp = await must('مصروف آجل', api('POST', '/api/v1/general-expenses', { expenseDate: `${NOW}-01`, description: 'إيجار سقالات', accountId: id('5151'), projectId: 'pA', partyName: 'مؤسسة السقالات', payMethod: 'credit', creditAccountId: id('2242'), dueDate: DAY, docType: 'none', lines: [{ description: 'إيجار سقالات', quantity: '1', unitPrice: '200' }] }));
    const es = await must('إرسال المصروف', api('POST', `/api/v1/general-expenses/${exp.id}/submit`, { rev: exp.rev })); await as2('اعتماد المصروف', `/api/v1/general-expenses/${exp.id}/approve`, { rev: es.rev });
    const eqp = (await api('GET', '/api/v1/gl/cost-centers')).body.rows.find((r) => r.code === 'EQP').id;
    const asset = await must('أصل بالأجل', api('POST', '/api/v1/fixed-assets', { name: 'حفار 220', category: 'equipment', acquireDate: `${NOW}-01`, cost: '1000', lifeMonths: 10, costCenterId: eqp, fund: 'credit', supplierId: 'sp2' })); await as2('اعتماد الأصل', `/api/v1/fixed-assets/${asset.id}/approve`, { rev: asset.rev });

    /** المتاح: الخزنة، البنك، العهدة */
    const funds = async () => { const rows = (await api('GET', '/api/v1/gl/treasuries/options')).body.rows; return [cash, bank, custody].map((t) => Number(rows.find((r) => r.id === t).available)); };
    const owed = () => page.$$eval('#oiTable tbody tr', (x) => x.filter((r) => r.querySelector('.oi-left')).map((r) => `${r.querySelector('.pay-top').textContent.trim()}=${r.querySelector('.oi-left').firstChild.textContent.trim()}`));
    const log = async () => (await api('GET', '/api/v1/gl/payments-log')).body.rows;
    const open = async (kind, party) => {
      await page.click('#btnNewPay'); await page.waitForSelector('#pwModal'); await page.selectOption('#pwKind', kind);
      await page.waitForFunction(() => { const s = document.querySelector('#pwParty'); return s && !s.disabled && s.options.length > 1; }); await page.selectOption('#pwParty', party); await page.waitForSelector('#pwDueLine');
    };
    const save = async (name, want) => { await page.waitForSelector('#pwSave:not([disabled])'); await page.click('#pwSave'); await page.waitForSelector('#payDone, #pwError'); eq([await text('#payDone'), await text('#pwError')], [want, ''], name); };
    const close = async () => { await page.click('#pwModal .modal-close'); await page.waitForSelector('#pwModal', { state: 'detached' }); };

    await must('دفعة على حساب مورد عليه فاتورة', api('POST', '/api/v1/supplier-payments', { supplierId: 'sp4', date: `${NOW}-01`, direction: 'pay', method: 'نقدي', amount: '300', general: true, treasuryId: cash }));

    console.log('[علينا] كل الفئات ظاهرة بأعدادها، وسطر واحد لكل جهة');
    await page.goto(url + '/app/receivables'); await page.waitForSelector('#oiTable tbody tr .oi-left');
    eq(await texts('#oiTypes [data-type]'), ['الكل 11', 'الموردون (2211) 2', 'مقاولو الباطن (2212، 2213) 1', 'أصول ثابتة آجلة (2216) 1', 'مصروفات وتكاليف آجلة 1', 'الأفراد والمعدات المؤجرة 5', 'دفعات مقدمة من العملاء (2241) 1'], 'الفئات بأعدادها');
    await page.click('#oiTypes [data-type="suppliers"]'); await soon(async () => (await owed()).sort(), ['مورد الأسمنت=1,500.50', 'مورد السيراميك=700.00'], 'الموردين بصافي كل واحد');
    await page.click('#oiByDoc'); await soon(async () => (await page.$$eval('#oiDocs tbody tr', (x) => x.map((r) => [...r.children].filter((c, i) => [0, 2, 6].includes(i)).map((c) => c.textContent.trim()).join('|')))).sort(), ['مورد الأسمنت|F-1|900.00', 'مورد الأسمنت|F-2|600.50', 'مورد السيراميك|F-4|700.00'], 'وتفصيل بالمستند: سطر لكل فاتورة بباقيها'); await shot('pw-docs'); await page.click('#oiByParty');
    await page.click('#oiTypes [data-type="all"]'); await page.fill('#oiQ', 'سقالات'); await soon(owed, ['مؤسسة السقالات=200.00'], 'بحث بالاسم'); await page.fill('#oiQ', 'F-2'); await soon(owed, ['مورد الأسمنت=1,500.50'], 'وبرقم المستند'); await page.fill('#oiQ', '');
    await page.selectOption('#oiProject', 'pA'); await soon(async () => [(await owed()).sort(), (await text('#oiLoose')).includes('مالهاش مشروع متسجّل')], [['مؤسسة السقالات=200.00', 'مقاول الدهانات=3,600.00'].sort(), true], 'فلتر المشروع، واللي مالوش مشروع بيتقال عليه'); await page.selectOption('#oiProject', ''); await shot('pw-types');

    console.log('[سداد الآن] مورد عليه فاتورة 1,000 ودفعنا له 300 على الحساب: المقترح الصافي');
    await page.click('#oiTable tr[data-party="supplier:sp4"] .oi-pay'); await page.waitForSelector('#pwInvoices tr[data-invid="i4"]'); eq([await text('#pwDueLine'), await page.inputValue('#pwAmount')], ['المستحق له: 700.00، بعد خصم 300.00 مدفوعة على الحساب.', '700.00'], 'الصافي 700 مش الفاتورة كلها');
    await page.selectOption('#pwTreasury', cash); await page.fill('#pwAmount', '1000'); await soon(async () => [await page.isDisabled('#pwSave'), await text('#pwWhy'), (await text('.pay-adv')).includes('(300.00)')], [true, 'وافق على تسجيل الزيادة دفعة مقدمة أو قلّل المبلغ', true], 'أكتر من الصافي: محتاج موافقة صريحة على دفعة مقدمة'); await shot('pw-net'); await close();

    console.log('[سداد المحدد] كذا شخص من كشف الشهر مرة واحدة');
    await page.click('#oiTypes [data-type="people"]'); for (const k of ['worker:w1', 'worker:w2', 'supervisor:s1', 'employee:e1']) await page.check(`#dmTable [data-ck="${k}"]`); await soon(() => text('#dmPicked'), '6,900.00', 'إجمالي المتعلّم عليهم');
    await page.click('#dmPay'); await page.waitForSelector('#ppTreasury'); eq((await page.$$eval('#ppRows tbody tr', (x) => x.map((r) => r.dataset.key + '=' + r.querySelector('.pay-amt').value))).sort(), ['employee:e1=6000.00', 'supervisor:s1=400.00', 'worker:w1=400.00', 'worker:w2=100.00'], 'نفس المبالغ اللي ظاهرة');
    await page.click('#ppRows tr[data-key="supervisor:s1"] .pay-x'); await page.selectOption('#ppTreasury', cash); await page.click('#ppSave'); await page.waitForSelector('#ppModal', { state: 'detached' });
    await soon(async () => [(await text('#dmDone')).includes('اتدفع لـ 3 أشخاص: 6,500.00 ج.م من الخزنة الرئيسية'), await funds()], [true, [23500, 4000, 500]], 'اتدفع لـ 3 مرة واحدة من خزنة واحدة');
    await page.click('#oiTypes [data-type="all"]'); await soon(async () => (await owed()).filter((x) => /منى|بدر|عامل أول|سامي/.test(x)), ['سامي المشرف=400.00'], 'واللي اتشال من القايمة فضل له مستحقه');

    console.log('[نافذة الصرف] الأنواع والأسماء والحركات');
    await page.click('#btnNewPay'); await page.waitForSelector('#pwModal'); eq(await texts('#pwKind option'), ['الدفع لمين؟', 'مورد', 'مقاول باطن', 'موظف', 'عامل', 'مشرف', 'سائق', 'معدة مؤجرة', 'مورد أصل ثابت (آجل)', 'مصروف آجل'], 'كل الأطراف في نافذة واحدة');
    eq([await text('#pwWhy'), await page.isDisabled('#pwSave'), await page.isDisabled('#pwParty')], ['اختار نوع الطرف', true, true], 'مفيش حفظ قبل الاختيار'); await close();

    console.log('[مورد] فاتورة، ودفعة مقدمة، وشيك على فاتورتين والباقي على الحساب');
    await open('supplier', 'sp1'); await page.waitForSelector('#pwInvoices tr[data-invid="i1"]'); eq([await text('#pwDueLine'), await texts('#pwMove option')], ['المستحق له: 1,500.50', ['سداد مستحق', 'دفعة مقدمة (على الحساب)']], 'المستحق والحركات');
    await page.check('#pwInvoices tr[data-invid="i1"] .pw-inv'); await soon(() => page.inputValue('#pwAmount'), '900.00', 'المبلغ بيمشي مع الفاتورة'); await soon(() => text('#pwWhy'), 'اختار الخزنة', 'الخزنة إلزامية'); await page.selectOption('#pwTreasury', cash); await soon(() => text('#pwSum'), 'المبلغ 900.00 الباقي له بعد الدفع 600.50 المتاح في الخزنة الرئيسية بعد الدفع 22,600.00', 'الملخص'); await shot('pw-supplier');
    await save('دفع فاتورة', 'اتسجّل دفع مورد الأسمنت: 900.00 ج.م من الخزنة الرئيسية'); eq(await funds(), [22600, 4000, 500], 'خرجت من الخزنة'); await soon(async () => (await owed()).filter((x) => x.startsWith('مورد الأسمنت')), ['مورد الأسمنت=600.50'], 'والفاتورة خرجت من «علينا»');
    await open('supplier', 'sp3'); await page.selectOption('#pwMove', 'advance'); await page.fill('#pwAmount', '٢٥٠'); await page.selectOption('#pwTreasury', cash); await save('دفعة مقدمة بأرقام عربي', 'اتسجّل دفع مورد من غير فواتير: 250.00 ج.م من الخزنة الرئيسية');
    await open('supplier', 'sp1'); await page.selectOption('#pwMethod', 'شيك'); await page.fill('#pwAmount', '700'); await page.check('#pwInvoices tr[data-invid="i2"] .pw-inv'); await soon(() => text('#pwHint'), '99.50 من غير فاتورة، وهيتسجّلوا على حساب المورد.', 'الزيادة عن الفواتير على الحساب');
    await soon(() => text('#pwWhy'), 'اكتب رقم الشيك', 'رقم الشيك إلزامي، والبنك الوحيد اتختار لوحده'); await page.fill('#pwRef', 'CH-1'); await soon(() => text('#pwWhy'), 'وافق على تسجيل الزيادة دفعة مقدمة أو قلّل المبلغ', 'والزيادة عن المستحق بموافقة'); await page.check('#pwAdvance'); await page.fill('#pwDue', DAY); await save('شيك', 'اتسجّل دفع مورد الأسمنت: 700.00 ج.م من البنك التجريبي');
    eq([(await log()).filter((x) => x.ref === 'CH-1').map((x) => Number(x.amount)).sort((a, b) => a - b), (await funds())[1]], [[99.5, 600.5], 4000], 'سطر لكل فاتورة وسطر للباقي، والبنك مايقلّش قبل صرف الشيك');

    console.log('[مقاول باطن] تحويل على مشروع، والزيادة مرفوضة، ورد المحتجز');
    await open('subcontractor', sub); eq([await text('#pwDueLine'), await page.inputValue('#pwAmount'), await texts('#pwMove option')], ['المستحق له: 3,600.00 · المحتجز: 400.00', '3600.00', ['سداد مستحق', 'رد محتجز']], 'المستحق والمحتجز');
    await page.fill('#pwAmount', '3700'); await soon(async () => [(await text('.pay-adv')).includes('دفعة مقدمة على حساب مقاول الدهانات (100.00)'), await page.isDisabled('#pwSave')], [true, true], 'أكبر من المستحق: دفعة مقدمة بموافقة'); await page.fill('#pwAmount', '1000'); await page.selectOption('#pwMethod', 'تحويل بنكي'); await page.selectOption('#pwProject', 'pA'); await page.fill('#pwRef', 'TR-5');
    await save('تحويل للمقاول', 'اتسجّل دفع مقاول الدهانات: 1,000.00 ج.م من البنك التجريبي');
    await open('subcontractor', sub); await page.selectOption('#pwMove', 'retention'); await soon(() => page.inputValue('#pwAmount'), '400.00', 'المحتجز كله'); await page.selectOption('#pwTreasury', cash); await save('رد محتجز', 'اتسجّل دفع مقاول الدهانات: 400.00 ج.م من الخزنة الرئيسية'); eq(await funds(), [21950, 3000, 500], 'الأرصدة');

    console.log('[أشخاص ومعدات] جزء، وسلفة، وزيادة بموافقة');
    await open('supervisor', 's1'); eq([await page.inputValue('#pwAmount'), await page.inputValue('#pwMonth')], ['400.00', NOW], 'الباقي كله، على الشهر الحالي'); await page.fill('#pwAmount', '150'); await page.selectOption('#pwTreasury', custody); await save('جزء من العهدة', 'اتسجّل دفع سامي المشرف (SUP-1): 150.00 ج.م من عهدة موقع الشروق');
    // الشهر المختار لسه بيتحمّل: الدفع كان هيتسجّل على الشهر القديم. والرد المتأخر لشهر سابق مابيكتبش فوق الأحدث
    let go; const held = new Promise((r) => { go = r; }), late = (u) => u.pathname === '/api/v1/dues/month' && u.searchParams.get('month') === PREV;
    await page.context().route(late, async (route) => { const response = await route.fetch(); await held; await route.fulfill({ response }); });
    await open('supervisor', 's1'); await page.selectOption('#pwMonth', PREV); await page.fill('#pwAmount', '10'); await page.selectOption('#pwTreasury', cash);
    eq([await page.isDisabled('#pwSave'), await text('#pwWhy'), await page.inputValue('#pwMonth')], [true, 'جاري التحميل…', PREV], 'الدفع مستني الشهر المختار لحد ما يتحمّل');
    await page.selectOption('#pwMonth', NOW); await soon(() => page.isDisabled('#pwSave'), false, 'رجع للشهر الحالي'); const came = page.waitForResponse((r) => late(new URL(r.url()))); go(); await came; await page.waitForTimeout(400);
    eq([await page.inputValue('#pwMonth'), await page.isDisabled('#pwSave'), Number(await page.inputValue('#pwAmount'))], [NOW, false, 10], 'والرد المتأخر مابيغيّرش الشهر المختار ولا المبلغ المكتوب'); await page.context().unroute(late); await close();
    await open('driver', 'd1'); await page.selectOption('#pwMove', 'advance'); await soon(() => text('#pwDueLine'), 'عليه سلفة مفتوحة 400.00، والجديدة بتتضاف عليها، وبتختار تخصم منها كام وقت دفع مستحقاته.', 'اللي عليه سلفة قبل كده'); await page.fill('#pwAmount', '100'); await page.selectOption('#pwTreasury', cash); await save('سلفة', 'اتسجّل دفع أحمد السواق (DRV-1): 100.00 ج.م من الخزنة الرئيسية');
    await open('equipment', 'q1'); await page.fill('#pwAmount', '1100'); await page.selectOption('#pwTreasury', cash); await soon(() => text('#pwWhy'), 'وافق على تسجيل الزيادة سلفة أو قلّل المبلغ', 'الزيادة محتاجة موافقة'); await page.check('#pwAdvance'); await save('إيجار معدة وزيادة', 'اتسجّل دفع لودر مؤجر (EQ-1): 1,100.00 ج.م من الخزنة الرئيسية');
    eq([(await log()).filter((x) => x.partyName === 'لودر مؤجر').map((x) => [x.kind, Number(x.amount)]).sort(), await funds()], [[['advance', 100], ['dues', 1000]], [20750, 3000, 350]], 'الزيادة سطر سلفة لوحدها');
    await page.click('#oiIn'); await page.click('#oiTypes [data-type="advances"]'); await soon(() => page.$$eval('#oiLent tbody tr', (x) => x.map((r) => [...r.children].slice(0, 5).map((c) => c.textContent.trim()).join('|')).sort()), ['أحمد السواق|سائق|500.00|250.00|250.00', 'لودر مؤجر|معدة مؤجرة|100.00|—|100.00'], '«لنا»: سلفة السواق بخصم مستحقاته منها، وزيادة المعدة'); await shot('pw-advances');
    await page.click('#oiTypes [data-type="prepaid"]'); await soon(async () => (await owed()).sort(), ['مورد الأسمنت=99.50', 'مورد من غير فواتير=250.00'].sort(), 'والدفعات المقدمة للموردين'); await page.click('#oiOut'); await page.waitForSelector('#oiTable tbody tr .oi-left');

    console.log('[مصروف آجل وأصل بالأجل] من السطر نفسه في «علينا»');
    const pay = async (name) => { await page.locator('#oiTable tbody tr', { hasText: name }).locator('.oi-pay').click(); await page.waitForSelector('#pwDueLine'); };
    await pay('مؤسسة السقالات'); eq([await page.inputValue('#pwKind'), await page.inputValue('#pwParty'), await page.inputValue('#pwAmount'), await texts('#pwMethod option')], ['expense', exp.id, '200.00', ['نقدي', 'تحويل بنكي', 'شيك']], 'المصروف متختار بباقيه، والشيك متاح زي باقي الأطراف'); await page.selectOption('#pwMethod', 'تحويل بنكي'); await page.fill('#pwAmount', '150'); await page.setInputFiles('#pwFile', { name: 'إيصال.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF') });
    await page.waitForSelector('#pwSave:not([disabled])'); await page.click('#pwSave'); await page.waitForSelector('#payDone, #pwError'); ok(/^اتسجّل دفع .*مؤسسة السقالات: 150\.00 ج\.م من البنك التجريبي$/.test(await text('#payDone')), 'سداد مصروف آجل بتحويل', [await text('#payDone'), await text('#pwError')]);
    await soon(async () => ((await api('GET', `/api/attachments?collection=general-expenses&recordId=${exp.id}`)).body ?? []).length, 1, 'والإيصال اتعلّق على المصروف');
    await pay('حفار 220'); await page.fill('#pwAmount', '400'); await page.selectOption('#pwTreasury', cash); await save('سداد أصل', 'اتسجّل سداد مورد المعدات — FA-00001 حفار 220: 400.00 ج.م، وبانتظار الاعتماد من مستخدم تاني'); await soon(async () => (await text('#oiTable')).includes('منه 400.00 بانتظار الاعتماد'), true, 'مستني الاعتماد'); eq(await funds(), [20750, 2850, 350], 'والخزنة مابتقلّش قبل الاعتماد');
    eq((await owed()).filter((x) => x.startsWith('مورد الأسمنت')), [], 'المورد اتسدد بالكامل، فمالوش سطر');

    console.log('[من رابط] الطرف متختار، والقفل بيشيل الطلب من الرابط');
    await page.goto(`${url}/app/receivables?pay=1&kind=supervisor&party=s1&method=${encodeURIComponent('تحويل بنكي')}`); await page.waitForSelector('#pwDueLine'); await soon(async () => [await page.inputValue('#pwKind'), await page.inputValue('#pwAmount'), await page.inputValue('#pwMethod'), await page.inputValue('#pwTreasury')], ['supervisor', '250.00', 'تحويل بنكي', bank], 'الطرف والمبلغ والطريقة'); await close(); await page.waitForFunction(() => !location.search.includes('pay=')); eq(at(), ['/receivables', { tab: 'payable' }], 'الرابط اتنضّف');
    await page.goto(`${url}/app/receivables?pay=1&kind=worker&party=zzz`); await soon(() => text('#pwError'), 'الطرف ده موقوف، أو مابقاش له رصيد مفتوح. اختار من القايمة.', 'طرف مش موجود'); await page.goto(`${url}/app/receivables?pay=1&kind=nothing`); await soon(() => text('#pwWhy'), 'اختار نوع الطرف', 'نوع غلط في الرابط'); await close();

    console.log('[الرابط القديم] دفعة لمورد من بطاقته بتفتح نفس النافذة والمورد متختار');
    await page.goto(url + '/app/supplier-payments?add=1&supplierId=sp4'); await page.waitForSelector('#pwInvoices tr[data-invid="i4"]'); eq([await text('#pwTitle'), await page.inputValue('#pwKind'), await page.inputValue('#pwParty'), await text('#pwDueLine')], ['سند صرف', 'supplier', 'sp4', 'المستحق له: 700.00، بعد خصم 300.00 مدفوعة على الحساب.'], 'المورد بصافي المستحق له'); await close();

    console.log('[آخر صف] مفيش حاجة راكبة فوقه، والموبايل من غير سحب بالعرض');
    /** كل خانة في آخر صف ظاهرة لوحدها لما الصفحة تنزل لآخرها */
    const covered = (sel) => page.evaluate((sel) => { const tr = [...document.querySelectorAll(sel + ' tbody tr')].pop(); tr.scrollIntoView({ block: 'center' }); return [...tr.children].filter((td) => { const r = td.getBoundingClientRect(); if (!r.width || !r.height) return false; const x = r.left + r.width / 2, y = r.top + r.height / 2; return x > 0 && x < innerWidth && !td.contains(document.elementFromPoint(x, y)); }).map((td) => td.textContent.trim()); }, sel);
    for (const [q, sel] of [['tab=payable', '#oiTable'], ['tab=payable&type=people', '#dmTable'], ['tab=receivable', '#oiTable'], ['tab=log', '#plTable']]) { await page.goto(url + '/app/receivables?' + q); await page.waitForSelector(sel + ' tbody tr td:nth-child(3)'); eq(await covered(sel), [], 'آخر صف مكشوف: ' + q); }
    /** أرقام مكسورة على أكتر من سطر في الكروت الضيقة */
    const broken = (sel) => page.evaluate((sel) => [...document.querySelectorAll(sel + ' tbody td')].flatMap((td) => { const w = document.createTreeWalker(td, NodeFilter.SHOW_TEXT), out = []; while (w.nextNode()) for (const m of w.currentNode.data.matchAll(/\d[\d,]*\.\d\d/g)) { const r = document.createRange(); r.setStart(w.currentNode, m.index); r.setEnd(w.currentNode, m.index + m[0].length); if (new Set([...r.getClientRects()].map((x) => Math.round(x.top))).size > 1) out.push(m[0]); } return out; }), sel);
    await page.setViewportSize({ width: 390, height: 844 }); await page.goto(url + '/app/receivables'); await page.waitForSelector('#oiTable tbody tr .oi-left'); eq(await broken('#oiTable'), [], 'كل مبلغ في سطر واحد على الموبايل'); const wide = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    ok((await wide()) <= 1, '«علينا»'); eq(await covered('#oiTable'), [], 'وآخر كارت مكشوف'); await shot('pw-m-oi', true); await open('supplier', 'sp1'); ok((await wide()) <= 1, 'نافذة الصرف'); await shot('pw-m-window'); await close(); await page.setViewportSize({ width: 1400, height: 900 });

    console.log('[الصلاحيات] كل مستخدم بيشوف الأنواع اللي من صلاحياته بس، وبيقدر يدفع لها فعلًا');
    const user = async (username, list, pay = false) => {
      const u = await must('مستخدم ' + username, api('POST', '/api/users', { username, password: PW, name: username, role: 'custom', pages: list.map(([p, add]) => ({ page: p, view: true, add, edit: false, delete: false })) }));
      if (pay) ok((await api('PUT', `/api/users/${u.id}/doc-actions`, { pay: true })).status < 300, username + ': إجراء «دفع»');
      const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 }, locale: 'ar-EG' }); ok((await ctx.request.post(url + '/api/auth/login', { data: { username, password: PW } })).ok(), 'دخول ' + username);
      const p = await ctx.newPage(); p.on('pageerror', (e) => errors.push(`${username}: ${e.message}`)); return { ctx, p };
    };
    /** مستخدم بصلاحية صفحة واحدة: بيختار أول طرف له مستحق، ويدفع من الخزنة */
    const alone = async (username, pageKey, amount, want, kinds) => {
      const { ctx, p } = await user(username, [[pageKey, true]], pageKey === 'expenses'); await p.goto(url + '/app/receivables'); await p.click('#btnNewPay'); await p.waitForSelector('#pwForm');
      eq(await texts('#pwKind option', p), kinds ? ['الدفع لمين؟', ...kinds] : [], username + (kinds ? ': أنواعه بس' : ': نوع واحد، فمابيظهرش')); if (kinds) await p.selectOption('#pwKind', 'supervisor');
      await p.waitForFunction(() => { const s = document.querySelector('#pwParty'); return s && !s.disabled; }); const due = (await p.$$eval('#pwParty option', (x) => x.map((o) => [o.value, o.textContent]))).find((o) => / — (له|الباقي) /.test(o[1])); eq(await text('#pwError', p), '', 'القايمة اتحمّلت');
      await p.selectOption('#pwParty', due ? due[0] : (await p.$$eval('#pwParty option', (x) => x.map((o) => o.value)))[1]); await p.waitForSelector('#pwDueLine'); await p.fill('#pwAmount', amount); await p.selectOption('#pwTreasury', { index: 1 });
      await p.waitForSelector('#pwSave:not([disabled])'); await p.click('#pwSave'); await p.waitForSelector('#payDone, #pwError'); eq([await text('#payDone', p), await text('#pwError', p)], [want, ''], username + ': دفع'); await ctx.close();
    };
    await alone('pw_hr', 'workerDues', '50', 'اتسجّل دفع سامي المشرف (SUP-1): 50.00 ج.م من الخزنة الرئيسية', ['موظف', 'عامل', 'مشرف', 'سائق', 'معدة مؤجرة']);
    await alone('pw_supplier', 'ledger.payments', '20', 'اتسجّل دفع مورد السيراميك: 20.00 ج.م من الخزنة الرئيسية');
    await alone('pw_sub', 'subcontractors.home', '100', 'اتسجّل دفع مقاول الدهانات: 100.00 ج.م من الخزنة الرئيسية');
    await alone('pw_expense', 'expenses', '10', `اتسجّل دفع GX-${NOW.slice(0, 4)}-00001 — مؤسسة السقالات: 10.00 ج.م من الخزنة الرئيسية`);
    await alone('pw_asset', 'gl.assets', '100', 'اتسجّل سداد مورد المعدات — FA-00001 حفار 220: 100.00 ج.م، وبانتظار الاعتماد من مستخدم تاني');
    const nopay = await user('pw_nopay', [['expenses', true]]); await nopay.p.goto(url + '/app/receivables'); await nopay.p.waitForSelector('#oiTable tbody tr .oi-left'); eq([(await text('#oiTable', nopay.p)).includes('مؤسسة السقالات'), await nopay.p.locator('.oi-pay, #btnNewPay').count()], [true, 0], 'المصروفات من غير إجراء «دفع»: بيشوف ومابيدفعش'); await nopay.ctx.close();
    const view = await user('pw_view', [['ledger.payments', false], ['workerDues', false]]); await view.p.goto(url + '/app/receivables?pay=1'); await view.p.waitForSelector('#oiTable tbody tr .oi-left'); eq(await view.p.locator('#btnNewPay, #pwModal, .oi-pay, [data-ck]').count(), 0, 'عرض بس: من غير صرف حتى من الرابط'); await view.ctx.close();

    eq(errors, [], 'مفيش أخطاء في الصفحة');
  } finally { await browser.close(); }
  summary();
})().catch((e) => { console.error(e); process.exit(1); });
