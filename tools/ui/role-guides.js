#!/usr/bin/env node
// 12.8 (د-8) — أدلة الأدوار بالصور: بيشغّل النظام على قاعدة اختبار فاضية ببيانات **تجريبية بس**، ويدخل بمستخدم لكل دور،
// ويصوّر الشاشات اللي الدور ده بيستخدمها، ويكتب docs/training/<دور>.md + docs/training/img/*.jpg + docs/training/README.md.
// الملفات دي **متولّدة** — أي تعديل في الشرح بيتعمل هنا (GUIDES) وبعدين: node tools/ui/role-guides.js
// والسكربت نفسه اختبار: لو أي شاشة ودّت المستخدم لـ «مالكش صلاحية»، أو فيها خطأ JS، أو عنصر مستنيه مش ظاهر، بيقف ومابيكتبش حاجة.
// محتاج: build للسيرفر والواجهة الجديدة + PostgreSQL للاختبار (زي tests-web).
'use strict';
const fs = require('fs');
const path = require('path');
const { openWebApp } = require(path.join(__dirname, '../../tests-web/lib/harness'));
const { baseUser } = require(path.join(__dirname, '../../tests-web/lib/lib'));

const ROOT = path.resolve(__dirname, '../..');
// GUIDES_OUT: مجلد تاني (الـ CI بيشغّله كاختبار في مجلد مؤقت، من غير ما يلمس docs/training)
const OUT = process.env.GUIDES_OUT ? path.resolve(process.env.GUIDES_OUT) : path.join(ROOT, 'docs/training');
const IMG = path.join(OUT, 'img');
const PW = 'Guide#User#2026';

/**
 * لكل دور: المستخدم (role و projectScope)، ومقدمة، وخطوات. كل خطوة: الشاشة، وعنصر لازم يظهر، وضغطة اختيارية (يفتح فورم مثلًا)،
 * وعنوان، وشرح (نقط). mobile = تتصور بمقاس الموبايل (390).
 */
const GUIDES = [
  { role: 'admin', title: 'مدير النظام', intro: ['بيشوف كل الشاشات، وبيدير المستخدمين والصلاحيات، وبيتابع التنبيهات وسجل التدقيق.', 'بيستلم إشعار في الجرس 🔔 لو النسخ الاحتياطي فشل (D-0005).'],
    steps: [
      { route: '/app/dashboard', wait: '.shell-body router-outlet + *', title: 'لوحة الإدارة', text: ['أول شاشة بعد الدخول: مؤشرات المشاريع، والموردين، والعمالة، والمعدات، والمخازن.', 'اضغط على أي مؤشر يفتح التقرير اللي تحته بنفس الفترة.'] },
      { route: '/app/alerts', wait: '.shell-body router-outlet + *', title: 'مركز التنبيهات', text: ['كل اللي محتاج متابعة في مكان واحد: فواتير متأخرة، وأصناف تحت حد الطلب، وبنود سلامة متأخرة.'] },
      { route: '/app/users', wait: '.shell-body router-outlet + *', title: 'المستخدمين والصلاحيات', text: ['إضافة مستخدم: اختار الدور (القالب)، وبعدين عدّل الصلاحيات لو محتاج.', 'مدير المشروع ومسؤول السلامة بيتحدد لهم المشاريع اللي يشوفوها بس.', 'أول دخول لأي مستخدم بيطلب منه يغيّر كلمة السر.'] },
      { route: '/app/reports/audit', wait: '.shell-body router-outlet + *', title: 'سجل التدقيق', text: ['مين عمل إيه وإمتى، على أي مستند. مايتعدّلش ولا يتمسح.'] },
    ] },
  { role: 'hr', title: 'الموارد البشرية', intro: ['بيسجّل الموظفين والعمال والمشرفين والسائقين، والإجازات وحضور الموظفين.'],
    steps: [
      { route: '/app/employees', wait: '.entity-dept-board, #btnAddEmployee', title: 'الموظفون', text: ['الموظفين متقسّمين بالإدارات. اضغط على الإدارة تشوف موظفيها.', '«+ إضافة موظف» بيفتح الفورم: الكود بيتولّد لوحده.'] },
      { route: '/app/workers', wait: '#wkBoards, #btnAddWorker', title: 'العمال', text: ['العمال متقسّمين بالمشاريع، ولكل عامل أجره اليومي ومشروعه.', 'تغيير الأجر بيأثر على اليوميات الجديدة بس، والقديمة بتفضل بأجرها.'] },
      { route: '/app/leaves', wait: '.shell-body router-outlet + *', title: 'الإجازات', text: ['طلب الإجازة بيتسجّل هنا، والرصيد بيتحسب لوحده.'] },
      { route: '/app/attendance', wait: '.shell-body router-outlet + *', title: 'حضور الموظفين', text: ['تسجيل الحضور والغياب للموظفين يوم بيوم.'] },
    ] },
  { role: 'payroll', title: 'الرواتب والمستحقات', intro: ['بيتابع مستحقات العمال وبيصرفها، وبيسجّل التكاليف على المشاريع.', 'بيسجّل اليوميات كمان (عرض وإضافة وتعديل، من غير حذف). ده اتضاف للدور بقرارك في 12.8 (DEC-0154).'],
    steps: [
      { route: '/app/worker-attendance', wait: '#dlGrid, .shell-body router-outlet + *', title: 'اليوميات', text: ['اختار الفئة (العمال، أو المشرفين، أو السائقين)، وبعدين المشروع والفترة، وسجّل حالة كل واحد في كل يوم.', 'اليومية بتتحسب بأجر العامل في يومها، فتغيير الأجر بعد كده مابيغيّرش القديم.', 'المسح مش متاح للدور ده. أي تصحيح يبقى بالتعديل.'] },
      { route: '/app/receivables?tab=payable&type=people', wait: '#dmTable', title: 'المستحقات والصرف', text: ['كشف الشهر لكل الموظفين والعمال والمشرفين والسائقين والمعدات المؤجرة: الباقي السابق، ومستحق الشهر، والبدلات، والسلف، والمدفوع، والباقي.', 'علّم على اللي هتدفع لهم واضغط «دفع المحدد»، أو «+ بدل / خصم / سلفة» في السطر. الرصيد بيتحدّث على طول.'] },
      { route: '/app/costs', wait: '#costGrand', title: 'التكاليف', text: ['أي مصروف على مشروع (خامات، ومواصلات، …) بيتسجّل هنا، وبيظهر في تكلفة المشروع.'] },
    ] },
  { role: 'warehouse', title: 'أمين المخازن', intro: ['بيسجّل الأصناف والوارد والصرف والنقل بين المخازن، وبيتابع حد الطلب.'],
    steps: [
      { route: '/app/warehouses', wait: '#whTabs', click: '#whTabs [data-tab="stock"]', title: 'الأصناف والأرصدة', text: ['كل صنف برصيده في كل مخزن. الأحمر = تحت حد الطلب.'] },
      { route: '/app/warehouses', wait: '#whTabs', click: '#whTabs [data-tab="moves"]', title: 'الحركات', text: ['وارد، وصرف، ونقل لمخزن موقع. الحركة مابتتمسحش: الغلط بيتصلّح بحركة عكسية.'] },
      { route: '/app/reports/warehouses', wait: '.shell-body router-outlet + *', title: 'تقرير المخازن', text: ['الأرصدة والحركات لفترة، وينفع يتصدّر Excel أو يتطبع.'] },
    ] },
  { role: 'ledgerAccountant', title: 'محاسب دفتر الموردين', intro: ['بيسجّل فواتير الموردين ومرتجعاتهم والدفعات، وبيطلّع كشف حساب المورد.'],
    steps: [
      { route: '/app/suppliers', wait: '#supNew', title: 'الموردون', text: ['قايمة الموردين برصيد كل واحد.'] },
      { route: '/app/supplier-invoices', wait: '#openAddInvoiceModalBtnGlobal', title: 'الفواتير', text: ['الكروت فوق: الإجماليات. والفلاتر: المورد، والسنة، والشهر، والحالة، و«متأخرة فقط».'] },
      { route: '/app/supplier-invoices', wait: '#openAddInvoiceModalBtnGlobal', click: '#openAddInvoiceModalBtnGlobal', title: 'إضافة فاتورة', text: ['اختار المورد، واكتب رقم فاتورته، والتاريخ، والأصناف.', 'نفس رقم الفاتورة لنفس المورد مش هيتقبل مرتين.', 'الفاتورة بتاخد رقم داخلي `PI-<السنة>-00001`.'] },
      { route: '/app/receivables?tab=payable&type=suppliers', wait: '#oiTable', title: 'الدفع للموردين', text: ['سطر لكل مورد بصافي المستحق له بعد الدفعات اللي على حسابه. «دفع» بيفتح سند الصرف بالصافي، والدفعة بتتربط بفواتير أو تبقى على الحساب.', 'كل الدفعات في تبويب «سجل المدفوعات والمقبوضات»: «عرض» فيه المرفقات والطباعة، والتصحيح بإلغاء بسبب.'] },
      { route: '/app/reports/suppliers', wait: '.shell-body router-outlet + *', title: 'تقرير الموردين', text: ['أرصدة كل الموردين وأعمار المديونية.'] },
    ] },
  { role: 'projectManager', scope: true, title: 'مدير المشروع', intro: ['بيشوف **مشاريعه بس**: التكلفة، والعمالة، وبنود السلامة والجودة، والاعتمادات المطلوبة منه.'],
    steps: [
      { route: '/app/projects', wait: '.shell-body router-outlet + *', title: 'المشاريع', text: ['مشاريعك بس، بقيمة كل مشروع وتكلفته لحد النهارده.'] },
      { route: '/app/reports/projects', wait: '.shell-body router-outlet + *', title: 'تقرير المشاريع', text: ['التكلفة لكل مشروع: عمالة، ومعدات، وموردين، وتكاليف تانية.'] },
      { route: '/app/field-items', wait: '#fiTable', title: 'بنود السلامة والجودة', text: ['البنود المفتوحة على مشاريعك، والمتأخر منها.'] },
      { route: '/app/approvals', wait: '.shell-body router-outlet + *', title: 'بانتظار اعتمادي', text: ['الطلبات اللي مستنية قرارك: اعتماد، أو رفض، أو ترجيع للتعديل بتعليق.', 'اللي عمل المستند مايقدرش يعتمده بنفسه.'] },
    ] },
  { role: 'safetyQuality', scope: true, title: 'السلامة والجودة', intro: ['بيسجّل الملاحظات والحوادث والفحوصات والإجراءات التصحيحية على مشاريعه، **ومن الموبايل كمان**.'],
    steps: [
      { route: '/app/field-items', wait: '#fiTable', title: 'سجل البنود', text: ['الكروت: مفتوح، ومستني تحقق، ومتأخر، ومقفول.'] },
      { route: '/app/field-items', wait: '#btnAddItem', click: '#btnAddItem', title: 'تسجيل بند', text: ['النوع، والمشروع، والعنوان، والأولوية، والموعد. البند بياخد رقم `OBS-<السنة>-00001`.', 'صوّر وارفع الصورة كمرفق.'] },
      { route: '/app/field-items', wait: '#fiTable', mobile: true, title: 'من الموبايل', text: ['نفس الشاشة على الموبايل. الجدول بيتسحب بالعرض لوحده.', '**الإغلاق:** لازم دليل (صورة أو ملف)، ولازم حد **تاني** غير اللي سجّل البند هو اللي يقفله.'] },
    ] },
  { role: 'glAccountant', title: 'محاسب المحاسبة العامة', intro: ['قيد المستند بيترحّل لوحده فور اعتماده، وبيتعكس لوحده لو المستند اتلغى. القيد اليدوي بس هو اللي بيتعمل ويتعتمد ويترحّل بإيدك.'],
    steps: [
      { route: '/app/accounting/accounts', wait: '.shell-body router-outlet + *', title: 'دليل الحسابات', text: ['شجرة الحسابات. الحساب اللي عليه حركة مايتمسحش.'] },
      { route: '/app/accounting/journals', wait: '.shell-body router-outlet + *', title: 'القيود اليومية', text: ['قيد يدوي: لازم مدين = دائن. القيد المرحّل مايتعدّلش: التصحيح بقيد عكسي.'] },
      { route: '/app/accounting/posting', wait: '.shell-body router-outlet + *', title: 'قوالب الترحيل', text: ['القيد اللي بيتعمل لكل مستند وسجل تعديله وعلامة «راجعه المحاسب»، ومعالجة أي مستند اتخطّى الترحيل التلقائي.'] },
      { route: '/app/accounting/reports', wait: '.shell-body router-outlet + *', title: 'ميزان المراجعة ودفتر الأستاذ', text: ['الميزان لازم يكون متوازن.'] },
    ] },
  { role: 'financeManager', title: 'المدير المالي', intro: ['بيراجع القوائم المالية والمطابقة، وبيعتمد الطلبات.'],
    steps: [
      { route: '/app/accounting/statements', wait: '.shell-body router-outlet + *', title: 'القوائم المالية', text: ['الدخل، والميزانية، والربحية لكل مركز تكلفة.'] },
      { route: '/app/accounting/reconciliation', wait: '.shell-body router-outlet + *', title: 'مطابقة الحسابات الفرعية', text: ['رصيد كل مورد وعامل في الدفتر مقابل الحساب العام. أي فرق مش مفسّر بيظهر هنا.'] },
      { route: '/app/accounting/activation', wait: '.shell-body router-outlet + *', title: 'بوابة التفعيل', text: ['الفحوصات اللي لازم تعدّي قبل تفعيل المحاسبة. التفعيل نفسه في المرحلة 13 وبقرار منفصل.'] },
      { route: '/app/approvals', wait: '.shell-body router-outlet + *', title: 'بانتظار اعتمادي', text: ['طلبات الاعتماد اللي مستنية قرارك.', 'شاشة القواعد المالية والضرائب لمدير النظام، أو لأي حد معاه صلاحية «اعتماد» في الأفعال.'] },
    ] },
  { role: 'viewer', title: 'عرض فقط', intro: ['بيشوف ومايعدّلش: مفيش أزرار إضافة ولا تعديل ولا حذف.'],
    steps: [
      { route: '/app/dashboard', wait: '.shell-body router-outlet + *', title: 'لوحة الإدارة', text: ['نفس اللوحة، للقراية بس.'] },
      { route: '/app/projects', wait: '.shell-body router-outlet + *', title: 'المشاريع', text: ['مفيش زرار «إضافة»، ولا تعديل في الجدول.'] },
    ] },
];

(async () => {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const shift = (d) => new Date(Date.parse(`${today}T12:00:00Z`) + d * 86400000).toISOString().slice(0, 10);
  const P = (id, o) => Object.assign({ id, extraFields: [], attachments: [] }, o);
  const seed = {
    users: [baseUser], schemaVersion: 9,
    projects: [{ id: 'pA', code: 'PRJ-001', name: 'مشروع تجريبي أ', status: 'active', value: 1500000, budget: 900000 }, { id: 'pB', code: 'PRJ-002', name: 'مشروع تجريبي ب', status: 'active', value: 800000, budget: 500000 }],
    workers: [P('w1', { code: 'WRK-001', name: 'عامل تجريبي 1', status: 'active', dailyWage: 300, project: 'مشروع تجريبي أ', projectId: 'pA' }), P('w2', { code: 'WRK-002', name: 'عامل تجريبي 2', status: 'active', dailyWage: 350, project: 'مشروع تجريبي ب', projectId: 'pB' })],
    employees: [P('e1', { code: 'EMP-001', name: 'موظف تجريبي 1', status: 'active', salary: 6000 }), P('e2', { code: 'EMP-002', name: 'موظف تجريبي 2', status: 'active', salary: 7500 })],
    workerAttendance: [{ id: 'a1', personType: 'worker', personKind: 'worker', personId: 'w1', workerId: 'w1', date: today, status: 'present', days: 1, dayWage: 300, deduction: 0, notes: '', project: 'مشروع تجريبي أ' }],
    costs: [{ id: 'c1', personKind: 'worker', personId: 'w1', date: today, amount: 120, item: 'خامات', project: 'مشروع تجريبي أ', projectId: 'pA', extraFields: [] }],
    ledger: {
      suppliers: [P('sp1', { name: 'مورد تجريبي 1' }), P('sp2', { name: 'مورد تجريبي 2' })],
      invoices: [
        { id: 'i1', supplierId: 'sp1', invoiceNo: 'T-1', date: shift(-10), project: 'مشروع تجريبي أ', baseValue: 10000, vat: 1400, stampDuty: 0, withheld: 0, totalInvoice: 11400, netInvoice: 11400, isReturn: false, attachments: [] },
        { id: 'i2', supplierId: 'sp2', invoiceNo: 'T-2', date: shift(-60), project: 'مشروع تجريبي ب', baseValue: 5000, vat: 0, stampDuty: 0, withheld: 0, totalInvoice: 5000, netInvoice: 5000, isReturn: false, attachments: [] },
      ],
      payments: [{ id: 'y1', supplierId: 'sp1', date: shift(-3), amount: 4000, direction: 'pay', invoiceId: 'i1', method: 'نقدي' }],
    },
    warehouses: {
      items: [{ id: 'it1', code: 'ITM-0001', name: 'أسمنت', unit: 'شكارة', minQty: 50 }, { id: 'it2', code: 'ITM-0002', name: 'رمل', unit: 'م3', minQty: 0 }],
      locations: [{ id: 'l1', name: 'المخزن الرئيسي' }, { id: 'l2', name: 'مخزن الموقع' }],
      movements: [{ id: 'MV-0001', type: 'in', itemId: 'it1', locationId: 'l1', qty: 20, date: shift(-2) }, { id: 'MV-0002', type: 'transfer', itemId: 'it1', locationId: 'l1', toLocationId: 'l2', qty: 5, date: shift(-1) }],
    },
  };
  const { browser, page, base, errors } = await openWebApp(seed);
  let failed = null;
  const shots = [];
  try {
    const adminTok = await page.evaluate(() => WebSession.token());
    const api = (m, u, body, tok = adminTok) => page.evaluate(async ([m, u, body, tok]) => {
      const r = await fetch(u, { method: m, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tok, 'Idempotency-Key': 'guide-' + Math.random().toString(36).slice(2) }, body: body ? JSON.stringify(body) : undefined });
      let j = null; try { j = await r.json(); } catch (e) { /* */ } return { status: r.status, body: j };
    }, [m, u, body || null, tok]);
    for (const [kind, title, priority, due] of [['obs', 'سقالة من غير حماية', 'high', shift(3)], ['obs', 'كابل كهربا مكشوف', 'critical', shift(-1)], ['obs', 'مخلفات في ممر الطوارئ', 'medium', shift(7)]]) {
      const r = await api('POST', '/api/v1/field-items', { kind, projectId: 'pA', date: shift(-2), title, priority, dueDate: due });
      if (r.status !== 201) throw new Error(`field item ${r.status} ${JSON.stringify(r.body)}`);
    }
    fs.rmSync(IMG, { recursive: true, force: true });
    fs.mkdirSync(IMG, { recursive: true });
    for (const g of GUIDES) {
      const username = `guide_${g.role}`;
      if (g.role !== 'admin') {
        const r = await api('POST', '/api/users', { username, password: PW, name: `مستخدم ${g.title}`, role: g.role, ...(g.scope ? { projectScope: ['pA'] } : {}) });
        if (r.status !== 201) throw new Error(`user ${g.role}: ${r.status} ${JSON.stringify(r.body)}`);
      }
      const ctx = await browser.newContext({ viewport: { width: 1300, height: 820 }, locale: 'ar-EG' });
      const login = async () => {
        if (g.role === 'admin') return ctx.request.post(base + '/api/auth/login', { data: { username: 'admin', password: require(path.join(ROOT, 'tests-web/lib/harness')).ADMIN_PW } });
        const r = await ctx.request.post(base + '/api/auth/login', { data: { username, password: PW } });
        const j = await r.json();
        if (j.mustChangePassword) await ctx.request.post(base + '/api/auth/change-password', { data: { newPassword: PW + '!x' }, headers: { authorization: 'Bearer ' + j.accessToken } }).then(() => ctx.request.post(base + '/api/auth/login', { data: { username, password: PW + '!x' } }));
        return r;
      };
      await login();
      const p = await ctx.newPage();
      const errs = [];
      p.on('pageerror', (e) => errs.push(e.message));
      let n = 0;
      for (const s of g.steps) {
        n++;
        await p.setViewportSize(s.mobile ? { width: 390, height: 844 } : { width: 1300, height: 820 });
        await p.goto(base + s.route);
        await p.waitForLoadState('networkidle');
        if (/\/forbidden|\/login/.test(p.url())) throw new Error(`${g.role} ${s.route}: اتحوّل لـ ${p.url()}`);
        await p.waitForSelector(s.wait, { timeout: 15000 }).catch((e) => { throw new Error(`${g.role} ${s.route}: «${s.wait}» مش ظاهر (${e.message.split('\n')[0]})`); });
        if (s.click) { await p.click(s.click); await p.waitForLoadState('networkidle'); }
        await p.waitForTimeout(900);
        if (await p.$('app-forbidden, .forbidden-page')) throw new Error(`${g.role} ${s.route}: «مالكش صلاحية»`);
        const file = `${g.role}-${String(n).padStart(2, '0')}.jpg`;
        await p.screenshot({ path: path.join(IMG, file), type: 'jpeg', quality: 62 });
        shots.push(file);
      }
      if (errs.length) throw new Error(`${g.role}: أخطاء JS: ${errs.slice(0, 3).join(' | ')}`);
      await ctx.close();
      console.log(`✓ ${g.role}: ${g.steps.length} صورة`);
    }
    if (errors.length) throw new Error('أخطاء في جلسة الأدمن: ' + errors.slice(0, 3).join(' | '));
  } catch (e) { failed = e; } finally { await browser.close(); }
  if (failed) { console.error('✗', failed.message); process.exit(1); }

  const HEAD = '<!-- متولّد بـ node tools/ui/role-guides.js — ماتعدّلش هنا، عدّل GUIDES في السكربت -->';
  for (const g of GUIDES) {
    const L = [HEAD, `# دليل «${g.title}»`, '', '> **الصور من بيانات تجريبية.** خطة v1.4.5، المرحلة 12، الحزمة 12.8 (د-8). السيناريوهات اللي بتتجرّب: `docs/uat/SYSTEM_UAT.md`.', '', ...g.intro.map((x) => `- ${x}`), ''];
    g.steps.forEach((s, i) => {
      L.push(`## ${i + 1}. ${s.title}${s.mobile ? ' (موبايل)' : ''}`, '', `الشاشة: \`${s.route}\``, '', ...s.text.map((x) => `- ${x}`), '', `![${s.title}](img/${g.role}-${String(i + 1).padStart(2, '0')}.jpg)`, '');
    });
    L.push('## لو حاجة مش شغّالة', '', '- خد صورة للشاشة (من غير بيانات حساسة)، واكتب كنت بتعمل إيه، وابعتها لمسؤول الـ IT.', '- **ماتعيدش الحفظ أكتر من مرة** لو الشاشة علّقت: النظام بيمنع التكرار، بس راجع الأول إن العملية اتسجّلت.', '');
    fs.writeFileSync(path.join(OUT, `${g.role}.md`), L.join('\n'));
  }
  const idx = [HEAD, '# أدلة الأدوار (التدريب)', '', '> خطة v1.4.5، المرحلة 12، الحزمة 12.8 (د-8). **دليل مختصر لكل دور، بالصور، من بيانات تجريبية.**', '> الأدوار بتوع العملاء (`clientsSales`، و`clientsAccounts`، و`clientsProjects`) شاشاتهم لسه في الواجهة القديمة، والموديول ده استثناء (DEC-0120).', '',
    '| الدور | الدليل | عدد الخطوات |', '|---|---|---|', ...GUIDES.map((g) => `| ${g.title} (\`${g.role}\`) | [${g.role}.md](${g.role}.md) | ${g.steps.length} |`), '',
    '**التحديث:** `node tools/ui/role-guides.js` (محتاج build للسيرفر والواجهة الجديدة + PostgreSQL للاختبار). السكربت بيقف لو أي دور مالوش صلاحية على شاشة في دليله.', ''];
  fs.writeFileSync(path.join(OUT, 'README.md'), idx.join('\n'));
  console.log(`✓ ${GUIDES.length} دليل، ${shots.length} صورة في ${path.relative(ROOT, OUT) || OUT}`);
})().catch((e) => { console.error('✗', e); process.exit(1); });
