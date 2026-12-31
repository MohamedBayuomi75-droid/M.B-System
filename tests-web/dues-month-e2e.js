// «مستحقات الشهر»: كشف كل اللي ليهم فلوس عن شهر واحد، والدفع لأكتر من شخص مرة واحدة (نقدي أو تحويل)، والبدل والخصم والسلفة، والسجل والإلغاء بسبب. بيانات تجريبية بس.
// التشغيل: node tests-web/dues-month-e2e.js   (محتاج build للسيرفر والواجهة + PostgreSQL للاختبار)
'use strict';
const path = require('path');
const { openWebApp } = require(path.join(__dirname, 'lib/harness'));
const { baseUser, eq, ok, soon, summary } = require(path.join(__dirname, 'lib/lib'));
const PW = 'Data#User#2026', DAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(new Date());
const MONTHS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
const shift = (ym, by) => { const n = Number(ym.slice(0, 4)) * 12 + Number(ym.slice(5, 7)) - 1 + by; return `${Math.floor(n / 12)}-${String((n % 12) + 1).padStart(2, '0')}`; };
const label = (ym) => `${MONTHS[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}`;
const dmy = (d) => d.split('-').reverse().map((x, i) => (i < 2 ? String(Number(x)) : x)).join('/');
const NOW = DAY.slice(0, 7), PREV = shift(NOW, -1);
const day = (id, kind, pid, date, dayWage) => ({ id, personKind: kind, personType: kind, personId: pid, workerId: kind === 'worker' ? pid : '', date, status: 'present', days: 1, dayWage, deduction: 0, notes: '' });
const pay = (id, set) => ({ id, type: 'pay', scope: 'self', notes: '', personType: 'worker', personId: 'w1', workerId: 'w1', ...set });

(async () => {
  const seed = { users: [baseUser], schemaVersion: 9,
    departments: [{ id: 'dep-e', kind: 'employees', name: 'الإدارة' }],
    supervisors: [{ id: 's1', code: 'SUP-1', name: 'سامي المشرف', status: 'active', dailyWage: 400 }],
    workers: [{ id: 'w1', code: 'WRK-1', name: 'عامل أول', status: 'active', dailyWage: 200, supervisorId: 's1' }, { id: 'w2', code: 'WRK-2', name: 'بدر العامل', status: 'active', dailyWage: 100, supervisorId: 's1' }],
    drivers: [{ id: 'd1', code: 'DRV-1', name: 'أحمد السواق', status: 'active', dailyWage: 250 }],
    employees: [{ id: 'e1', code: 'EMP-1', name: 'منى المحاسبة', status: 'active', salary: 6000, hireDate: '2025-01-01', departmentId: 'dep-e' }, { id: 'e2', code: 'EMP-2', name: 'هاني المهندس', status: 'active', salary: 5000, hireDate: '2025-01-01', departmentId: 'dep-e' }],
    equipment: [{ id: 'q1', code: 'EQ-1', name: 'لودر مؤجر', status: 'active', supervisorId: 's1', dailyCost: 1000 }],
    workerAttendance: [day('a1', 'worker', 'w1', `${PREV}-10`, 200), day('a2', 'worker', 'w1', `${PREV}-11`, 200), day('a3', 'worker', 'w1', `${PREV}-12`, 200), day('a4', 'worker', 'w2', `${PREV}-10`, 100), day('a5', 'worker', 'w1', `${NOW}-01`, 200),
      day('b1', 'supervisor', 's1', `${PREV}-10`, 400), day('c1', 'driver', 'd1', `${PREV}-10`, 250)],
    attendance: [{ id: 'ea1', employeeId: 'e1', date: `${PREV}-10`, status: 'present' }, { id: 'ea2', employeeId: 'e2', date: `${PREV}-10`, status: 'present' }],
    equipmentDaily: [{ id: 'ed1', equipmentId: 'q1', date: `${PREV}-02`, days: 1, hours: 8 }],
    workerPayments: [pay('p1', { type: 'bonus', date: `${PREV}-20`, amount: 100, payCategory: 'مكافأة', payKind: 'bonus', status: 'accrued' }), pay('p2', { type: 'penalty', date: `${PREV}-21`, amount: 50, payCategory: 'تأخير', payKind: 'penalty' }),
      pay('p3', { date: `${PREV}-25`, amount: 300, payCategory: 'دفع يوميات', payKind: 'daily' })],
    clients: { customers: [{ id: 'cu1', name: 'عميل تجريبي' }] } };
  const { browser, page, base: url, errors } = await openWebApp(seed);
  const api = (m, u, body, p = page) => p.evaluate(async ([m, u, body]) => {
    const r = await fetch(u, { method: m, headers: { 'Content-Type': 'application/json', authorization: 'Bearer ' + window.__adminToken, 'x-e2e': '1', 'Idempotency-Key': 'dm-' + Math.random().toString(36).slice(2) + Date.now() }, body: body ? JSON.stringify(body) : undefined });
    let j = null; try { j = await r.json(); } catch (e) { /* */ } return { status: r.status, body: j };
  }, [m, u, body || null]);
  const clean = (t) => t.replace(/[\u2066-\u2069]/g, '').trim().replace(/\s+/g, ' ');
  const text = async (sel, p = page) => clean(await p.innerText(sel));
  const texts = async (sel, p = page) => (await p.$$eval(sel, (x) => x.map((e) => e.textContent))).map(clean);
  const has = (sel, t, p = page) => p.waitForFunction(([s, x]) => (document.querySelector(s)?.textContent || '').includes(x), [sel, t], { timeout: 15000 });
  const shot = async (name, full = true) => { if (!process.env.OUT) return; await page.waitForTimeout(700); await page.screenshot({ path: path.join(process.env.OUT, name + '.png'), fullPage: full }); };
  try {
    for (const u of ['accounts/load-template', 'expense-items/sync', 'cost-centers/sync-projects']) ok((await api('POST', '/api/v1/gl/' + u)).status < 300, 'تجهيز ' + u);
    await api('POST', '/api/v1/gl/fiscal-years', { year: Number(DAY.slice(0, 4)) });
    const acc = (await api('GET', '/api/v1/gl/accounts')).body.rows, id = (c) => acc.find((a) => a.code === c).id;
    const tr = async (code, name, kind, account) => { const r = await api('POST', '/api/v1/gl/treasuries', { code, name, kind, accountId: id(account) }); eq(r.status, 201, name); return r.body.id; };
    const cash = await tr('C1', 'الخزنة الرئيسية', 'cash', '1211'), bank = await tr('B1', 'البنك التجريبي', 'bank', '1213');
    eq((await api('POST', '/api/users', { username: 'dm_admin2', password: PW, name: 'المعتمد', role: 'admin' })).status, 201, 'مستخدم تاني للاعتماد');
    const ctx2 = await require('playwright').request.newContext({ baseURL: url }), login = await (await ctx2.post('/api/auth/login', { data: { username: 'dm_admin2', password: PW } })).json();
    for (const t of ['client-collection', 'worker-payment']) eq((await ctx2.post(`/api/v1/gl/posting/templates/${t}/approve`, { headers: { Authorization: 'Bearer ' + login.accessToken, 'Idempotency-Key': 'dm-tpl-' + t }, data: { note: 'مراجعة' } })).status(), 201, 'اعتماد قالب ' + t);
    for (const [amount, treasuryId, method] of [['15000', cash, 'نقدي'], ['4000', bank, 'تحويل بنكي']]) eq((await api('POST', '/api/v1/client-collections', { customerId: 'cu1', collectionDate: DAY, amount, method, refNo: 'R', treasuryId })).status, 201, 'رصيد ' + method);

    const tdOf = (key, p = page) => texts(`#dmTable tr[data-id="${key}"] td`, p);
    /** باقي سابق، المستحق، بدلات، سلف، خصم، المدفوع، الباقي */
    const nums = async (key) => (await tdOf(key)).slice(3, 10);
    const cards = async () => (await texts('#dmCards .num')).map((t) => t.replace(' ج.م', ''));
    const pickRow = (key) => page.check(`#dmTable tr[data-id="${key}"] [data-ck]`);
    const amount = async (key, v) => { await page.fill(`[data-amt="${key}"]`, v); await page.locator(`[data-amt="${key}"]`).blur(); };
    const available = async (tid) => (await api('GET', '/api/v1/gl/treasuries/options')).body.rows.find((t) => t.id === tid).available;
    const month = async (ym) => (await api('GET', '/api/v1/dues/month?month=' + ym)).body;

    console.log('[كشف الشهر] الشهر الحالي بيفتح الأول، وكل الفئات في جدول واحد');
    await page.goto(url + '/app/section/accounts'); await page.click('[data-board="parties"] .hrh-chip:has-text("مستحقات الشهر")'); await page.waitForURL(/\/receivables\?tab=month/); await page.waitForSelector('#dmTable tbody tr');
    eq([await text('#dmMonth'), await page.isDisabled('#dmNext'), await page.getAttribute('#oiMonth', 'aria-selected')], [label(NOW), true, 'true'], 'الشهر الحالي هو الآخر');
    eq([await nums('worker:w1'), await nums('employee:e1')], [['350.00', '200.00', '—', '—', '—', '—', '550.00'], ['6,000.00', '6,000.00', '—', '—', '—', '—', '12,000.00']], 'اللي فاضل من الشهر اللي فات في عمود لوحده');
    ok((await text('#dmCards')).includes('منهم 13,100.00 باقي سابق'), 'الكارت بيقول منهم كام من شهور قبل كده');
    await page.click('#dmPrev'); await has('#dmMonth', label(PREV)); await page.waitForSelector('#dmTable tr[data-id="worker:w1"]');
    eq(await cards(), ['13,450.00', '0.00', '50.00', '300.00', '13,100.00'], 'الكروت: المستحق والبدلات، السلف، الخصومات، المدفوع، الباقي عليك');
    eq((await tdOf('worker:w1')).slice(1, 10), ['عامل أولWRK-1 · عامل · سامي المشرف', '3 أيام', '—', '600.00', '100.00', '—', '50.00', '300.00', '350.00'], 'سطر العامل');
    eq([await texts('.dm-kinds button'), (await tdOf('equipment:q1'))[2]], [['الكل 7', 'الموظفون 2', 'العمال 2', 'المشرفون 1', 'السائقون 1', 'المعدات المؤجرة 1'], '8 ساعات'], 'الفئات بأعدادها'); await shot('dm-sheet');

    console.log('[الفلاتر] الفئة والبحث والقسم والمشرف والحالة');
    const ids = () => page.$$eval('#dmTable tbody tr', (x) => x.map((r) => r.dataset.id));
    await page.click('[data-kind="worker"]'); await soon(async () => [await ids(), (await cards())[4]], [['worker:w1', 'worker:w2'], '450.00'], 'العمال بس، والكروت ماشية معاهم'); await page.click('[data-kind="all"]');
    await page.fill('#dmQ', 'هاني'); await soon(ids, ['employee:e2'], 'بحث بالاسم'); await page.fill('#dmQ', 'WRK-2'); await soon(ids, ['worker:w2'], 'بحث بالكود'); await page.fill('#dmQ', '');
    await page.selectOption('#dmDept', 'الإدارة'); await soon(ids, ['employee:e1', 'employee:e2'], 'القسم'); await page.selectOption('#dmDept', '');
    await page.selectOption('#dmSup', 'سامي المشرف'); await soon(async () => (await ids()).sort(), ['equipment:q1', 'worker:w1', 'worker:w2'], 'المشرف'); await page.selectOption('#dmSup', '');
    await page.selectOption('#dmState', 'done'); eq(await text('#dmEmpty'), 'مفيش حد بالفلاتر دي.', 'لسه محدش اتدفع له بالكامل'); await page.selectOption('#dmState', 'left');

    console.log('[التحديد] المبلغ بيتكتب لوحده، وبيقول هيفضل كام أو منهم كام سلفة');
    await page.check('#dmAll'); await soon(async () => [await text('#dmPicked').catch(() => ''), await page.locator('#dmTable tr.dm-on').count()], ['13,100.00', 7], 'علّم على الكل'); await shot('dm-picked');
    eq(await page.locator('.bulk-bar:visible, #bulkBar:visible').count(), 0, 'شريط واحد بس'); await page.click('#dmClear'); await soon(() => page.locator('#dmBar').count(), 0, 'مسح التحديد');
    await pickRow('worker:w1'); await pickRow('driver:d1'); await pickRow('employee:e2');
    eq(await page.inputValue('[data-amt="worker:w1"]'), '350.00', 'المبلغ المقترح هو الباقي');
    await amount('worker:w1', '٢٠٠'); await soon(async () => [await page.inputValue('[data-amt="worker:w1"]'), await text('#dmTable tr[data-id="worker:w1"] .dm-pay small')], ['200.00', 'هيفضل 150.00'], 'أرقام عربي، وجزء من الباقي');
    await amount('driver:d1', '300'); await soon(() => text('#dmTable tr[data-id="driver:d1"] .dm-pay small'), 'منهم 50.00 سلفة', 'أكتر من الباقي'); await soon(() => text('#dmPicked'), '5,500.00', 'الإجمالي');

    console.log('[الدفع] خزنة واحدة لكل المتعلّم عليهم، والزيادة سلفة بموافقة');
    await page.click('#dmPay'); await page.waitForSelector('#ppModal');
    await soon(async () => [await text('#ppTitle'), await page.locator('#ppRows tbody tr').count(), await page.isDisabled('#ppSave'), await text('#ppWhy').catch(() => '')], ['دفع مستحقات ' + label(PREV), 3, true, 'وافق على تسجيل الزيادة سلفة أو قلّل المبلغ'], 'النافذة بالمتعلّم عليهم، والخزنة الوحيدة اتختارت، والزيادة محتاجة موافقة');
    eq((await texts('#ppRows .pay-after')).sort(), ['باقي 150.00', 'سلفة 50.00', '✓ خالص'].sort(), 'بعد الدفع لكل واحد');
    await page.selectOption('#ppMethod', 'تحويل بنكي'); await page.waitForSelector('#ppShort'); eq([await page.inputValue('#ppTreasury'), await page.locator('#ppFee').count()], [bank, 1], 'التحويل من البنك بس، ومعاه خانة العمولة'); eq([await text('#ppShort'), await text('#ppWhy')], ['المتاح في البنك التجريبي 4,000.00، أقل من المطلوب بـ 1,500.00. اختار خزنة تانية أو قلّل المبالغ.', 'المتاح مش كفاية'], 'البنك مش مكفّي');
    await page.selectOption('#ppMethod', 'نقدي'); await soon(async () => [await page.inputValue('#ppTreasury'), await page.locator('#ppShort, #ppFee').count(), await text('#ppWhy')], [cash, 0, 'وافق على تسجيل الزيادة سلفة أو قلّل المبلغ'], 'والنقدي من الخزنة، من غير عمولة');
    await page.fill('#ppRows tr[data-key="driver:d1"] .pay-amt', '0'); await page.waitForSelector('#ppZero'); ok(true, 'الصفر مرفوض'); await page.fill('#ppRows tr[data-key="driver:d1"] .pay-amt', '300');
    await page.check('#ppAdvance'); await soon(async () => [await text('#ppSum'), await text('#ppSave'), await page.isDisabled('#ppSave')], ['عدد الأشخاص 3 إجمالي الدفع 5,500.00 المتاح في الخزنة الرئيسية بعد الدفع 9,500.00', 'دفع 5,500.00 ج.م', false], 'الملخص والزر'); await shot('dm-pay', false);
    await page.fill('#ppRef', 'CASH-77'); await page.fill('#ppNotes', 'قبض تجريبي'); await page.setInputFiles('#ppFile', { name: 'إيصال.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF') });
    // النافذة مابتتقفلش وهي بتحفظ: الدفع كان هيتسجّل والجدول مايتحدّثش
    let go; const held = new Promise((r) => { go = r; }); await page.context().route('**/api/v1/dues/pay-many', async (route) => { const response = await route.fetch(); await held; await route.fulfill({ response }); });
    await page.click('#ppSave'); await soon(async () => [await page.isDisabled('#ppModal .modal-close'), await text('#ppSave')], [true, 'جاري الحفظ…'], 'مقفولة لحد ما الحفظ يخلص'); go(); await page.waitForSelector('#dmDone'); await page.context().unroute('**/api/v1/dues/pay-many'); eq([await text('#dmDone'), await page.locator('#ppModal').count(), await page.locator('#dmBar').count()], [`اتدفع لـ 3 أشخاص: 5,500.00 ج.م من الخزنة الرئيسية يوم ${dmy(DAY)}`, 0, 0], 'اتدفع');
    await soon(async () => [await nums('worker:w1'), Number(await available(cash))], [['—', '600.00', '100.00', '—', '50.00', '500.00', '150.00'], 9500], 'الباقي قلّ، والفلوس خرجت من الخزنة');
    await soon(ids, ['employee:e1', 'worker:w1', 'worker:w2', 'supervisor:s1', 'equipment:q1'], 'اللي اتدفع له بالكامل بيخرج من «ليهم باقي»');
    await page.selectOption('#dmState', 'done'); await soon(async () => [await ids(), await nums('driver:d1'), (await tdOf('employee:e2'))[9]].map((x) => (Array.isArray(x) ? x : x ?? '')), [['employee:e2', 'driver:d1'], ['—', '250.00', '—', '50.00', '—', '250.00', '-50.00'], '✓ اتدفع'], 'والزيادة سلفة على السواق لوحده');
    ok((await text('#dmCards')).includes('غير 50.00 سلف مقدّمة'), 'السلف المقدّمة مش مخصومة من الباقي عليك');

    console.log('[سجل الصرف] مرفقات العملية، والإلغاء بسبب');
    await page.click('#dmTabLog'); await soon(async () => [await page.locator('#dmLog tbody tr').count(), await text('#dmLogTotal').catch(() => ''), await text('#dmTabLog')], [5, '5,800.00', 'سجل الصرف 5'], 'كل اللي اتصرف عن الشهر');
    const logRow = (name, amt) => page.locator('#dmLog tbody tr', { hasText: name }).filter({ hasText: amt });
    eq((await logRow('أحمد السواق', '50.00').filter({ hasText: 'سلفة' }).count()), 1, 'السلفة بسطر لوحدها'); await shot('dm-log');
    eq(clean(await logRow('هاني المهندس', '5,000.00').innerText()).includes('الخزنة الرئيسية CASH-77 📎 1'), true, 'الخزنة ورقم الإيصال والمرفق');
    await logRow('هاني المهندس', '5,000.00').locator('.dm-files').click(); await page.waitForSelector('#dmFiles #attList li[data-id]'); ok((await text('#dmFiles')).includes('اتدفع فيها لـ 3 أشخاص'), 'نفس المرفق لكل اللي في العملية'); await page.click('#dmFiles .modal-close');
    await logRow('هاني المهندس', '5,000.00').locator('.dm-cancel').click(); ok((await text('#dmCancel')).includes('المبلغ 5,000.00 هيرجع لـ الخزنة الرئيسية'), 'بيقول هيحصل إيه');
    await page.fill('#dmReason', 'لا'); await page.click('#dmCancelSave'); eq(await text('#dmCancelError'), 'اكتب سبب الإلغاء.', 'السبب إلزامي'); await page.fill('#dmReason', 'اتدفع بالغلط'); await page.click('#dmCancelSave');
    await page.waitForSelector('#dmLog tr.dm-off'); eq([await text('#dmLog tr.dm-off .dm-why'), await text('#dmLogTotal'), await page.locator('#dmLog tbody tr').count(), Number(await available(cash))], ['ملغي: اتدفع بالغلط', '800.00', 5, 14500], 'السطر فضل ظاهر، والفلوس رجعت للخزنة');
    await logRow('عامل أول', '200.00').locator('.dm-files').click(); await page.waitForSelector('#dmFiles #attList li[data-id]'); ok((await text('#dmFiles')).includes('اتدفع فيها لـ شخصين'), 'المرفقات فضلت مع الباقيين', await text('#dmFiles')); await page.click('#dmFiles .modal-close');
    await page.click('#dmTabSheet'); await page.selectOption('#dmState', 'left'); await soon(async () => (await nums('employee:e2'))[6], '5,000.00', 'والباقي رجع للموظف');

    console.log('[＋ بدل / خصم / سلفة] على حساب الشخص في نفس الشهر');
    const add = async (key, type, amt, item, treasury) => { await page.click(`#dmTable tr[data-id="${key}"] .dm-add`); await page.selectOption('#daType', type); await page.fill('#daAmount', amt); await page.fill('#daItem', item); if (treasury) await page.selectOption('#daTreasury', treasury); await page.click('#daSave'); await page.waitForSelector('#daModal', { state: 'detached' }); };
    await page.click('#dmTable tr[data-id="worker:w2"] .dm-add'); await page.click('#daSave'); await soon(() => text('#daError'), 'اكتب المبلغ.', 'المبلغ إلزامي'); await page.fill('#daAmount', '75'); await page.click('#daSave'); await soon(() => text('#daError'), 'اكتب البيان.', 'البيان إلزامي');
    await page.fill('#daDate', `${NOW}-01`); await page.fill('#daItem', 'بدل انتقال'); await page.click('#daSave'); await soon(async () => (await text('#daError')).includes('جوه ' + label(PREV)), true, 'البدل لازم تاريخه جوه الشهر'); await page.fill('#daDate', `${PREV}-28`); await page.click('#daSave'); await page.waitForSelector('#daModal', { state: 'detached' });
    await soon(async () => [await text('#dmDone').catch(() => ''), await nums('worker:w2')], ['اتسجّل على حساب بدر العامل: بدل 75.00 ج.م', ['—', '100.00', '75.00', '—', '—', '—', '175.00']], 'بدل');
    await add('employee:e1', 'penalty', '100', 'تأخير'); await soon(() => nums('employee:e1'), ['—', '6,000.00', '—', '—', '100.00', '—', '5,900.00'], 'خصم موظف');
    await add('worker:w2', 'advance', '40', 'سلفة عيد', cash); await soon(async () => [await nums('worker:w2'), Number(await available(cash))], [['—', '100.00', '75.00', '40.00', '—', '—', '135.00'], 14460], 'سلفة من الخزنة');

    console.log('[إزاي اتحسب الباقي] كل رقم ومعاه حركاته');
    await page.click('#dmTable tr[data-id="worker:w2"] .dm-link'); await page.waitForSelector('#dmWho');
    eq(await texts('#dmWhy tbody td:last-child, #dmWhy tfoot td:last-child'), ['0.00', '+ 100.00', '+ 75.00', '− 40.00', '− 0.00', '− 0.00', '135.00'], 'الحسبة');
    eq((await texts('#dmMoves tbody tr')).map((t) => t.replace(/إلغاء$/, '')).sort(), [`${dmy(DAY)}سلفةسلفة عيد40.00الخزنة الرئيسية`, `${dmy(PREV + '-28')}بدلبدل انتقال75.00—`].sort(), 'الحركات'); await shot('dm-who', false);
    await page.locator('#dmMoves tbody tr', { hasText: 'بدل انتقال' }).locator('.dm-cancel').click(); await page.fill('#dmReason', 'مش مستحق'); await page.click('#dmCancelSave'); await page.waitForSelector('#dmCancel', { state: 'detached' });
    await soon(async () => (await texts('#dmWhy tfoot td:last-child'))[0], '60.00', 'إلغاء البدل بيقلل الباقي على طول'); await page.click('#dmWho .modal-close');

    console.log('[تاريخ الدفع في شهر، والحساب على شهر] والتصدير');
    const rec = (await month(PREV)).log.rows.filter((x) => x.type === 'pay' && x.personId === 'w1' && !x.cancelled).map((x) => [x.date, x.amount]); eq(rec.sort(), [[DAY, '200'], [`${PREV}-25`, '300']].sort(), 'اتدفع النهارده واتحسب على الشهر اللي فات');
    await page.click('#dmNext'); await has('#dmMonth', label(NOW)); await page.waitForSelector('#dmTable tr[data-id="worker:w1"]'); await soon(() => nums('worker:w1'), ['150.00', '200.00', '—', '—', '—', '—', '350.00'], 'الشهر الحالي بياخد الباقي بس');
    const [file] = await Promise.all([page.waitForEvent('download'), page.click('#partiesHeader .pt-xlsx')]); eq(file.suggestedFilename(), `كشف-مستحقات-${label(NOW).replace(' ', '-')}.xlsx`, 'تصدير الكشف'); await file.delete();

    console.log('[باقي شهر قديم اتسوّى بعده] بيبان كده في الكشف القديم، ومابيتدفعش مرتين');
    eq((await api('POST', '/api/v1/dues/pay-many', { month: NOW, date: DAY, treasuryId: cash, items: [{ personType: 'worker', personId: 'w1', amount: '350' }, { personType: 'supervisor', personId: 's1', amount: '250' }] })).status, 201, 'دفع كل باقي العامل وجزء من باقي المشرف في الشهر الحالي');
    await page.click('#dmPrev'); await has('#dmMonth', label(PREV)); await page.waitForSelector('#dmTable tr[data-id="worker:w2"]'); eq([(await ids()).includes('worker:w1'), await text('#dmTable tr[data-id="supervisor:s1"] .dm-left')], [false, '400.00 اتسوّى منه 250.00 بعد الشهر ده'], 'اللي اتسوّى كله مابيظهرش في «ليهم باقي»'); await shot('dm-later');
    ok((await text('#dmCards')).includes('غير 400.00 اتسوّت بعد الشهر ده'), 'والكارت بيقولها', await text('#dmCards')); const owed = (await cards())[4]; await page.check('#dmAll'); await soon(() => text('#dmPicked').catch(() => ''), owed, '«الباقي عليك» هو اللي ينفع يتدفع'); await page.click('#dmClear');
    await page.selectOption('#dmState', 'done'); await page.waitForSelector('#dmTable tr[data-id="worker:w1"]'); eq([await text('#dmTable tr[data-id="worker:w1"] .dm-left'), await page.locator('[data-ck="worker:w1"]').count()], ['150.00 اتسوّى بعد الشهر ده', 0], 'وبيظهر في «اتدفع بالكامل» من غير علامة');
    await page.click('#dmTable tr[data-id="worker:w1"] .dm-link'); await soon(async () => (await text('#dmSettled')).endsWith('فمفيش حاجة تتدفع عنه دلوقتي.'), true, 'والسبب في كشف الشخص'); await page.click('#dmWho .modal-close'); await page.click('#dmNext'); await has('#dmMonth', label(NOW));

    console.log('[الموبايل] الكشف كروت، والشريط والنافذة في عرض الشاشة');
    await page.setViewportSize({ width: 390, height: 844 }); await page.click('#dmPrev'); await has('#dmMonth', label(PREV)); await page.waitForSelector('#dmTable tr[data-id="worker:w2"]');
    await page.check('#dmAllCards'); await soon(async () => [await page.locator('#dmTable tr.dm-on').count(), await page.locator('#dmAll').isVisible()], [await page.locator('#dmTable tbody tr').count(), false], 'علّم على الكل فوق الكروت'); await page.click('#dmClear'); await soon(() => page.locator('#dmTable tr.dm-on').count(), 0, 'ومسحها'); await pickRow('worker:w2');
    const wide = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    ok((await wide()) <= 1, 'مفيش سحب بالعرض'); await shot('dm-m-sheet'); await page.click('#dmPay'); await page.waitForSelector('#ppModal'); ok((await wide()) <= 1, 'ولا في نافذة الدفع'); await shot('dm-m-pay', false);
    await page.click('#ppModal .modal-close'); await page.setViewportSize({ width: 1400, height: 900 });

    console.log('[الصلاحيات] العرض من غير دفع، ومن غير الصلاحية مفيش تبويب');
    const open = async (username, list) => {
      const u = await api('POST', '/api/users', { username, password: PW, name: username, role: 'custom', pages: list.map((p) => ({ page: p, view: true, add: false, edit: false, delete: false })) }); eq([u.status, u.body?.message], [201, undefined], 'مستخدم ' + username);
      const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 }, locale: 'ar-EG' }); ok((await ctx.request.post(url + '/api/auth/login', { data: { username, password: PW } })).ok(), 'دخول ' + username);
      const p = await ctx.newPage(); p.on('pageerror', (e) => errors.push(`${username}: ${e.message}`)); return { ctx, p };
    };
    const view = await open('dm_viewer', ['workerDues']); await view.p.goto(url + '/app/receivables?tab=month'); await view.p.waitForSelector('#dmTable tbody tr');
    eq([await view.p.locator('[data-ck], #dmAll, .dm-add, #btnNewPay').count(), (await tdOf('worker:w2', view.p)).length], [0, 9], 'عرض بس'); await view.p.click('#dmPrev'); await has('#dmMonth', label(PREV), view.p); await view.p.click('#dmTabLog'); await view.p.waitForSelector('#dmLog tbody tr'); eq(await view.p.locator('.dm-cancel').count(), 0, 'من غير إلغاء'); await view.ctx.close();
    const sup = await open('dm_supplier', ['ledger.payments']); await sup.p.goto(url + '/app/receivables?tab=month'); await sup.p.waitForSelector('#oiTable'); eq(await texts('#partiesHub [role="tab"]', sup.p), ['علينا', 'سجل المدفوعات والمقبوضات'], 'مدفوعات الموردين: من غير مستحقات الأشخاص'); await sup.ctx.close();

    eq(errors, [], 'مفيش أخطاء في الصفحة');
  } finally { await browser.close(); }
  summary();
})().catch((e) => { console.error(e); process.exit(1); });
