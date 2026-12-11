#!/usr/bin/env node
/* eslint-disable no-console */
// حصر الصفحات القديمة — خطة v1.4.5، الحزمة 13م.0 (DEC-0156).
//
// بيقرا الصفحات من renderer/core/modules.js (NAV_SECTIONS + HR_HIDDEN_PAGES)، والتوجيه من frontend/src/app/core/page-routes.ts،
// وأعداد السجلات الحقيقية (مجاميع بس) من docs/discovery/DATA_DICTIONARY.md، ويكتب docs/reports/v1.4.5/LEGACY_INVENTORY.md.
// التصنيف (م-1…م-6) و«الشاشة الكاملة» من القرارات (PHASE_13M_BEFORE_REPORT.md وتعليقات page-routes.ts) ومتسجّلين هنا.
//
//   node tools/audit/legacy-inventory.js          ← يكتب الملف
//   node tools/audit/legacy-inventory.js --check  ← يفشل لو الملف قديم، أو فيه صفحة قديمة مالهاش تصنيف (بوابة 13م.7)
'use strict';
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '../..');
const OUT = path.join(ROOT, 'docs/reports/v1.4.5/LEGACY_INVENTORY.md');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

/** المجموعات (PHASE_13M_BEFORE_REPORT.md §ب، والترتيب ق-2) */
const GROUPS = {
  'م-1': { pkg: '13م.1', title: 'الإدارة والإعدادات' },
  'م-6': { pkg: '13م.2', title: 'اللوحة و«مهامي»' },
  'م-3': { pkg: '13م.3', title: 'بقية الموردين' },
  'م-2': { pkg: '13م.4', title: 'بقية الموارد البشرية' },
  'م-5': { pkg: '13م.5', title: '«الشاشة الكاملة» والتقارير' },
  'م-4': { pkg: '13م.6', title: 'العملاء والعقود' },
};

/**
 * لكل صفحة قديمة: المجموعة اللي هتتبني فيها (لو لسه قديمة أو ليها شاشة كاملة)، ومجموعات البيانات، وإيه اللي لسه بيفتح القديمة.
 * full: الحاجات اللي الشاشة الجديدة لسه بتفتح «الشاشة الكاملة» عشانها (من قرارات قلب التوجيه).
 */
const PAGES = {
  dashboard: { group: 'م-6', data: [], note: '`/app/dashboard` (المرحلة 11) + كارت «مهامي» و«آخر العمليات» (13م.2)، والقايمة اتقلبت 2026-12-07' },
  'tasks.my': { group: 'م-6', data: ['dailyTasks'], note: 'شاشة `/app/my-tasks` جاهزة (13م.2): المهام اليومية في نفس dailyTasks، والمشاريع المعيّنة، والاعتمادات، والتنبيهات. القايمة اتقلبت 2026-12-07' },
  hrHome: { group: 'م-2', data: ['departments'], note: 'شاشة `/app/hr-home` جاهزة (13م.4أ): نفس الكروت بعددها، وأقسام كل نوع بعددها، والقسم بيفتح الصفحة عليه. القايمة اتقلبت 2026-12-07 بموافقة المستخدم' },
  employees: { group: 'م-5', data: ['employees', 'resignedArchive', 'employeePenalties'], full: ['صفحة الموظف', 'الحضور', 'الحذف', 'الإجراءات الجماعية', '«إضافة مستقيل»', 'تعديل التخطيط'], dec: 'DEC-0125' },
  supervisors: { group: 'م-5', data: ['supervisors', 'supervisorExpenses', 'supervisorPayments'], full: ['كشف الحساب', 'صفحة الشخص', 'الحذف', 'الإجراءات الجماعية', 'تعديل التخطيط'], dec: 'DEC-0123' },
  workers: { group: 'م-5', data: ['workers', 'workerPenalties'], full: ['صفحة العامل', 'كشف المستحقات', 'الحذف', 'الإجراءات الجماعية', 'تعديل التخطيط'], dec: 'DEC-0121' },
  drivers: { group: 'م-5', data: ['drivers'], full: ['كشف الحساب', 'صفحة الشخص', 'الحذف', 'الإجراءات الجماعية', 'تعديل التخطيط'], dec: 'DEC-0123' },
  equipment: { group: 'م-5', data: ['equipment', 'equipmentDaily', 'equipmentLogs', 'fuelLogs'], full: ['صفحة المعدة', 'كشف الحساب'], dec: 'DEC-0145' },
  attendance: { group: 'م-5', data: ['attendance'], full: [], dec: 'DEC-0145' },
  workerAttendance: { group: 'م-5', data: ['workerAttendance'], full: ['التصدير', 'الطباعة'], dec: 'DEC-0145' },
  leaves: { group: 'م-5', data: ['leaves'], full: ['التقارير'], dec: 'DEC-0127' },
  performance: { group: 'م-2', data: ['performanceReviews'], note: 'شاشة `/app/performance` جاهزة (13م.4ب): الأقسام الأربعة بالمجموع، والإضافة والحذف على نفس السجلات. القايمة اتقلبت 2026-12-07 بموافقة المستخدم' },
  'clients.customers': { group: 'م-4', data: ['clients.customers'], full: ['الحذف'], dec: '6.1', note: '13م.7ج: الأرصدة وكشف الحساب (من /app/client-accounts) والمرفقات والتصدير بقوا داخل /app/.' },
  projects: { group: 'م-5', data: ['projects', 'projectDaily', 'projectPlans'], full: ['عرض المشروع', 'التكلفة', 'المسار', 'الحذف'], dec: 'DEC-0117' },
  'clients.workSurveys': { group: 'م-4', data: ['clients.workSurveys'], full: ['الحقول المخصصة'], note: '13م.7أ: الطباعة والتصدير والمرفقات متاحة من الصفحة (أدوات مشتركة). شاشة `/app/client-surveys` جاهزة (13م.6ب): حصر بطرق (يدوي/حجم/مساحة/طول/عدد) والكمية والإجمالي بـ Money في السيرفر، وعناوين فرعية، وإلغاء بسبب، في جداول مستقلة (client_surveys). القايمة اتقلبت 2026-12-11 بالخطة الموحّدة' },
  'clients.boqs': { group: 'م-4', data: ['clients.boqs'], full: ['كتالوج البنود'], note: '13م.7أ: الطباعة والتصدير والمرفقات متاحة من الصفحة (أدوات مشتركة). شاشة `/app/client-boqs` جاهزة (13م.6ب): بنود كمية × سعر والإجمالي بـ Money في السيرفر، وربط بأعمال الحصر، وإلغاء بسبب، في جداول مستقلة (client_boqs). القايمة اتقلبت 2026-12-11 بالخطة الموحّدة' },
  'clients.contracts': { group: 'م-4', data: ['clients.contracts'], full: [], note: '13م.7أ: الطباعة والتصدير والمرفقات متاحة من الصفحة (أدوات مشتركة)؛ «الحذف» بديله الإلغاء بسبب بالتصميم (ممنوع حذف التاريخ). شاشة `/app/client-contracts` جاهزة (13م.6أ): عقود بترقيم CT وأوامر تغيير VO بالاعتماد وفصل المهام والقيمة الحالية بـ Money، في جداول مستقلة (client_contracts / client_change_orders). المستخلصات والتحصيل والضمانات في 13م.6ب–د. القايمة اتقلبت 2026-12-10 بالخطة الموحّدة' },
  'clients.invoices': { group: 'م-4', data: ['clients.invoices'], full: ['التحصيل (13م.6د)'], note: '13م.7أ: الطباعة والتصدير والمرفقات متاحة من الصفحة (أدوات مشتركة). شاشة `/app/client-certificates` جاهزة (13م.6ج): مستخلصات تراكمية F-03 بـ Money (6 خانات) بترقيم CC وربط بالعقد واعتماد بفصل مهام وأحداث integration_events، والضرايب يدوية بعلامة «غير معتمدة». التحصيل في 13م.6د. القايمة اتقلبت 2026-12-11 بالخطة الموحّدة' },
  'clients.guarantees': { group: 'م-4', data: ['clients.guarantees'], full: ['الحقول المخصصة', 'عرض الضمانات داخل صفحة العقد/العميل'], note: '13م.7أ: الطباعة والتصدير والمرفقات متاحة من الصفحة (أدوات مشتركة). شاشة `/app/client-guarantees` جاهزة (13م.6هـ): ضمانات بترقيم GR وسجل تجديدات وتحرير ومصادرة وإلغاء بسبب بدل الحذف و«منتهي» محسوبة على السيرفر وربط بالعقد، في جداول مستقلة (client_guarantees / client_guarantee_renewals). القايمة اتقلبت 2026-12-11 بالخطة الموحّدة' },
  'clients.comparison': { group: 'م-4', data: [], full: ['الطباعة', 'ربط المقايسة بالعقد تلقائيًا (التحديد يدوي)'], note: 'شاشة `/app/client-comparison` جاهزة (13م.6ز): مقارنة بند بند بين الحصر والمقايسة (بالكود وإلا بالاسم) وسلسلة العقد (مستخلصات معتمدة/تحصيلات/محتجز) بحسابات Money على السيرفر، قراءة بس. القايمة اتقلبت 2026-12-11 بالخطة الموحّدة' },
  'clients.crm': { group: 'م-4', data: ['clients.opportunities', 'clients.activities'], full: ['الطباعة', 'المرفقات', 'نقل بيانات CRM المتداخلة من بطاقة العميل القديمة (البيانات الحقيقية = 0)'], note: 'شاشة `/app/client-crm` جاهزة (13م.6ز): فرص بترقيم OP وأنشطة بترقيم AC ومراحل ومسار بقيم Money ومتابعات مستحقة وتعليم المنجز وإلغاء بسبب بدل الحذف، في جدولين مستقلين (client_opportunities / client_activities). القايمة اتقلبت 2026-12-11 بالخطة الموحّدة' },
  'ledger.suppliers': { group: 'م-5', data: ['ledger.suppliers'], full: ['الحذف', 'تصدير إشعارات الخصم PDF'], dec: '6.1', note: '13م.7ج: الأرصدة (F-05) والفواتير والدفعات وكشف الحساب (طباعة/Excel) والمرفقات والتصدير بقوا داخل /app/.' },
  'ledger.invoices': { group: 'م-5', data: ['ledger.invoices'], full: ['الحذف', 'التصدير', 'المرفقات'], dec: 'DEC-0108' },
  'ledger.quarterly': { group: 'م-3', data: [], note: 'شاشة `/app/withholding-notices` جاهزة (13م.3): نفس الفلاتر والإجماليات، والمبلغ بعد المرتجع المربوط (ق-1). القايمة اتقلبت 2026-12-07 بموافقة المستخدم' },
  'ledger.returns': { group: 'م-5', data: [], full: ['الحذف', 'التصدير', 'المرفقات'], dec: 'DEC-0108' },
  'warehouses.home': { group: 'م-5', data: ['warehouses.items', 'warehouses.locations', 'warehouses.movements', 'warehouses.stocktakes'], full: ['حذف الصنف'], dec: '6.2-ب', note: 'الاستلام والصرف بالتكلفة والتقييم والجرد اتنقلوا لـ `/app/warehouses/inventory` (13م.8أ). باقي حذف الصنف (هيتحوّل لإيقاف بسبب في 13م.8ب)' },
  'warehouses.reports': { group: 'م-5', data: [], full: [], note: 'شاشة `/app/reports/warehouses` (11.4) + تقييم المخزون في `/app/warehouses/inventory` (13م.8أ). القايمة اتقلبت 2026-12-10 بالخطة الموحّدة' },
  transfers: { group: 'م-2', data: ['resourceTransfers', 'transfers'], note: 'شاشة `/app/transfers` جاهزة (13م.4ب): أمر النقل بيغيّر مشروع المورد في نفس المعاملة، والفلتر والبحث والحذف وExcel. القايمة اتقلبت 2026-12-07 بموافقة المستخدم' },
  workerDues: { group: 'م-5', data: ['workerPayments', 'payments'], full: ['كشوف الحساب'], dec: 'DEC-0145' },
  'ledger.payments': { group: 'م-5', data: ['ledger.payments'], full: ['الحذف', 'التصدير', 'طباعة الكشف', 'المرفقات'], dec: '7.3' },
  expenses: { group: 'م-2', data: ['expenses', 'licenseExpenses'], note: 'شاشة `/app/expenses` جاهزة (13م.4ج): لوحات الفئات والأقسام والجدول، والمصروف بالبنود (والمعدة)، والنسخ القديمة (supervisorExpenses/licenseExpenses)، وإدارة البنود والأقسام. «صرف وقود» وطباعة PDF من الشاشة الكاملة. القايمة اتقلبت 2026-12-07 بموافقة المستخدم' },
  costs: { group: 'م-5', data: ['costs'], full: [], dec: 'DEC-0145' },
  'clients.collections': { group: 'م-4', data: ['clients.collections'], full: ['الحقول المخصصة'], note: '13م.7أ: الطباعة والتصدير والمرفقات متاحة من الصفحة (أدوات مشتركة). شاشة `/app/client-collections` جاهزة (13م.6د): تحصيل ثابت بترقيم CR وربط اختياري بمستخلص معتمد (تحديث المحصّل والحالة بقفل على المستخلص) وإلغاء بسبب بدل الحذف وأحداث integration_events، في جدول مستقل (client_collections). القايمة اتقلبت 2026-12-11 بالخطة الموحّدة' },
  'clients.accounts': { group: 'م-4', data: [], full: ['الحركات اليدوية (ledger)', 'السداد المباشر على المستخلص'], note: '13م.7أ: الطباعة والتصدير والمرفقات متاحة من الصفحة (أدوات مشتركة). شاشة `/app/client-accounts` جاهزة (13م.6و): كشف حساب عميل بـ Money (مدين = مستخلصات معتمدة، دائن = تحصيلات مسجّلة) وفلتر تاريخ وملخص كل العملاء والمحتجز كرصيد منفصل (F-06)؛ قراءة بس من مستندات م-4 من غير جداول جديدة. القايمة اتقلبت 2026-12-11 بالخطة الموحّدة' },
  'safety.items': { data: [] },
  'gl.accounts': { data: [] },
  'gl.costCenters': { data: [] },
  'gl.periods': { data: [] },
  'gl.journals': { data: [] },
  'gl.treasury': { data: [] },
  'gl.reports': { data: [] },
  reports: { group: 'م-2', data: [], full: ['النظرة العامة', 'التنبيهات وملخصها', 'مصفوفة الأوراق', 'التقرير الفردي', 'قوائم الأشخاص الكاملة', 'المستحقات'], note: 'شاشة `/app/hr-reports` جاهزة (13م.4هـ): 9 تقارير تشغيلية محسوبة في السيرفر (المصاريف، الإجازات، الأداء، الحركة، الجزاءات، الحضور، اليوميات، المشاريع، الأقسام) بفلتر الفترة والنوع والمشروع والبحث + Excel/CSV/طباعة. الباقي في الشاشة الكاملة. القايمة اتقلبت 2026-12-10 بالخطة الموحّدة' },
  'clients.reports': { group: 'م-4', data: [], full: ['مسار CRM (دفعة CRM)', 'ملخص المشاريع لكل عميل'], note: '13م.7أ: الطباعة والتصدير والمرفقات متاحة من الصفحة (أدوات مشتركة). شاشة `/app/client-reports` جاهزة (13م.6و): ملخص العقود والمستخلصات المعتمدة والتحصيلات والمتبقي والمحتجز لكل عميل، قراءة بس بنطاق المشروع. القايمة اتقلبت 2026-12-11 بالخطة الموحّدة' },
  'ledger.reports': { group: 'م-3', data: [], note: 'شاشة `/app/supplier-reports` جاهزة (13م.3): التقارير الدورية بالسنة والربع والفلاتر والتصدير. القايمة اتقلبت 2026-12-07 بموافقة المستخدم' },
  'accounts.reports': { group: 'م-5', data: [], full: ['المصاريف الإدارية والمخزون وموردين في ملخص واحد (موجودة في تقاريرها المستقلة)', 'الهامش المحاسبي الحقيقي (القوائم المالية)'], note: '13م.7أ: الطباعة والتصدير والمرفقات متاحة من الصفحة (أدوات مشتركة). شاشة `/app/accounts-reports` جاهزة (13م.6ح): ربحية المشاريع من جهة العملاء (عقود/معتمد/محصّل/متبقي/محتجز بـ Money) والتكلفة والهامش بصلاحية التكاليف، وروابط لباقي التقارير. القايمة اتقلبت 2026-12-11 بالخطة الموحّدة' },
  archive: { group: 'م-2', data: ['archiveTrash', 'personDocuments'], note: 'شاشة `/app/hr-archive` جاهزة (13م.4د): لوحات الأنواع ← الأقسام ← المجلدات ← المرفقات + السلة (استرجاع بصلاحية التعديل، حذف نهائي لمدير النظام ومسجّل). إدارة الأقسام ما اتنقلتش (الأقسام ثابتة). القايمة اتقلبت 2026-12-10 بالخطة الموحّدة' },
  'ledger.archive': { group: 'م-3', data: ['ledger.archiveFolders', 'ledger.archiveTrash'], note: 'شاشة `/app/supplier-archive` جاهزة (13م.3): مجلد لكل مورد بالأربع مجلدات. السلة والمجلدات اليدوية ماتنقلتش (ق-3/ق-4، 0 سجل). القايمة اتقلبت 2026-12-07 بموافقة المستخدم' },
  'clients.archive': { group: 'م-4', data: ['clients.docs'], full: ['مرفقات المشاريع (من صفحة المشروع)', 'مرفقات أوامر التغيير', 'نقل مرفقات سطح المكتب (مسار على الجهاز)'], note: 'شاشة `/app/client-archive` جاهزة (13م.6ح): كل مرفقات العقود والمستخلصات والتحصيلات والضمانات والمقايسات والحصر وبطاقة العميل (آخر إصدار) بفلاتر وتنزيل، والرفع على المستند بصلاحية تعديل صفحته عبر لوحة المرفقات بالإصدارات. القايمة اتقلبت 2026-12-11 بالخطة الموحّدة' },
  backup: { group: 'م-1', data: ['settings'], note: 'شاشة `/app/settings` (13م.1، القايمة اتقلبت 2026-12-06): الشركة والأوراق المطلوبة. باقي التبويبات: للديسكتوب، أو مع موديولاتها' },
  users: { group: 'م-1', data: ['users'], note: 'شاشة `/app/users` (13م.1)، والقايمة اتقلبت 2026-12-06' },
  'ledger.categories': { group: 'م-3', data: ['ledger.customCategories', 'ledger.customItemNames', 'ledger.customItemDescriptions', 'ledger.customSupplierItemCodes', 'ledger.hiddenSuggestions'], note: 'شاشة `/app/suggestions` جاهزة (13م.3): نفس المفاتيح، والحذف وتغيير الاسم في القايمة بس (ق-2). القايمة اتقلبت 2026-12-07 بموافقة المستخدم' },
  // صفحات الموارد البشرية الفرعية (HR_HIDDEN_PAGES): مش أزرار، بتتفتح من جوّه الصفحات
  employeeDetail: { group: 'م-2', data: [], note: 'صفحة الموظف: القديمة نفسها بتفتح personDetail. الجديدة `/app/person/employee/:id` (13م.4أ)' },
  personDetail: { group: 'م-2', data: [], note: 'شاشة `/app/person/:kind/:id` جاهزة (13م.4أ)، وزرار 👁 في القوايم الجديدة بيفتحها (اتقلبت 2026-12-07). الطباعة من الشاشة الكاملة لحد 13م.5' },
  fuel: { group: 'م-2', data: ['fuelLogs'], note: 'شاشة `/app/fuel-logs` جاهزة (13م.4د): الفلاتر والإجماليات والإضافة (التكلفة بـMoney 6 خانات) والحذف. القايمة اتقلبت 2026-12-10 بالخطة الموحّدة' },
  documents: { group: 'م-2', data: ['personDocuments'], note: 'اسم قديم: `/app/documents` ← `/app/hr-archive` (اتقلب 2026-12-10)' },
  assistant: { group: 'م-2', data: [], note: 'اسم قديم: `/app/assistant` ← اللوحة (13م.4أ ق-5)' },
  payroll: { group: 'م-2', data: ['payroll'], note: 'اسم قديم: `/app/payroll` ← المستحقات (13م.4أ ق-5)' },
};

function legacyPages() {
  const s = read('renderer/core/modules.js');
  const nav = Function(`return ${s.match(/const NAV_SECTIONS = (\[[\s\S]*?\n\]);/)[1]}`)();
  const hidden = Function(`return ${s.match(/const HR_HIDDEN_PAGES = (\[[^\]]*\]);/)[1]}`)();
  const out = [];
  for (const sec of nav) for (const [key, label] of sec.pages) out.push({ key, label, section: sec.label });
  for (const key of hidden) out.push({ key, label: key, section: 'الموارد البشرية (صفحة فرعية)', hidden: true });
  return out;
}

function routes() {
  const s = read('frontend/src/app/core/page-routes.ts');
  const r = {};
  for (const m of s.matchAll(/\{ key: '([^']+)', label: '([^']+)', icon: '[^']+', target: '(legacy|angular)'(?:, path: '([^']+)')?/g)) {
    (r[m[1]] ??= { angular: null, full: false });
    if (m[3] === 'angular') r[m[1]].angular = `/app${m[4]}`;
    else r[m[1]].full = true;
  }
  return r;
}

function realCounts() {
  const s = read('docs/discovery/DATA_DICTIONARY.md');
  const c = {};
  for (const m of s.matchAll(/^\| `([^`]+)` \| [^|]+ \| [^|]+ \| ([0-9,]+|—) \|/gm)) c[m[1]] = m[2] === '—' ? null : Number(m[2].replace(/,/g, ''));
  return c;
}

function build() {
  const pages = legacyPages();
  const rt = routes();
  const counts = realCounts();
  const problems = [];
  const rows = pages.map((p) => {
    const def = PAGES[p.key];
    if (!def) { problems.push(`صفحة قديمة مالهاش تصنيف: ${p.key}`); return { ...p, status: '❓' }; }
    const r = rt[p.key] || { angular: null, full: false };
    const status = r.angular && !r.full ? 'new' : r.angular ? 'new+full' : 'legacy';
    if (status !== 'new' && !def.group) problems.push(`صفحة لسه بتفتح القديمة ومالهاش مجموعة: ${p.key}`);
    if (status === 'new+full' && !(def.full && def.full.length)) problems.push(`شاشة كاملة من غير بنود: ${p.key}`);
    if (status === 'legacy' && def.full) problems.push(`بنود شاشة كاملة لصفحة مالهاش شاشة جديدة: ${p.key}`);
    const data = def.data.map((d) => ({ d, n: Object.prototype.hasOwnProperty.call(counts, d) ? counts[d] : undefined }));
    for (const x of data) if (x.n === undefined) problems.push(`مجموعة بيانات مش في قاموس البيانات: ${x.d} (${p.key})`);
    return { ...p, ...def, status, angular: r.angular, data };
  });
  for (const k of Object.keys(PAGES)) if (!pages.some((p) => p.key === k)) problems.push(`تصنيف لصفحة مش موجودة في القديم: ${k}`);
  return { rows, problems };
}

const sum = (data) => data.reduce((a, x) => a + (x.n || 0), 0);
const fmtData = (data) => (data.length ? data.map((x) => `\`${x.d}\` ${x.n === null ? '—' : x.n}`).join('، ') : '—');
const ST = { new: '✅ جديدة', 'new+full': '🟡 جديدة + شاشة كاملة', legacy: '⬜ قديمة بس' };

function render({ rows }) {
  const L = [];
  const by = (s) => rows.filter((r) => r.status === s);
  L.push('# حصر الصفحات القديمة — الحزمة 13م.0 (خطة v1.4.5، DEC-0156)', '');
  L.push('> **مولَّد** بـ `node tools/audit/legacy-inventory.js`. ماتعدّلش الملف باليد. CI بيتأكد إنه محدّث، وإن كل صفحة قديمة ليها مكان (بوابة 13م.7).');
  L.push('> **أعداد السجلات** مجاميع بس، من آخر زحف على الملف الحقيقي (`DATA_DICTIONARY.md`). الأعداد النهائية بتطلع من المطابقة النهائية (`final-reconcile`) على البروفة. «—» معناها إن الزحف ماعدّهاش.', '');
  L.push('## 1. الملخص', '');
  L.push('| الحالة | العدد | المعنى |', '|---|---|---|');
  L.push(`| ${ST.new} | ${by('new').length} | ليها شاشة في \`/app/\` ومش بتفتح القديمة |`);
  L.push(`| ${ST['new+full']} | ${by('new+full').length} | ليها شاشة في \`/app/\`، بس لسه فيه حاجات بتفتح «الشاشة الكاملة» القديمة |`);
  L.push(`| ${ST.legacy} | ${by('legacy').length} | مالهاش شاشة جديدة لسه |`);
  L.push(`| **المجموع** | **${rows.length}** | ${rows.filter((r) => !r.hidden).length} في القايمة + ${rows.filter((r) => r.hidden).length} صفحة فرعية |`, '');
  L.push('**الديسكتوب مش محتاج لأي واحدة فيهم:** كلهم شغّالين على الويب (`/legacy/`) على بيانات السيرفر. الحصر ده لقفل `/legacy/` نفسها (ق-7).', '');

  L.push('## 2. حسب المجموعة (بترتيب البناء، ق-2)', '');
  L.push('| المجموعة | الحزمة | قديمة بس | شاشة كاملة | سجلات حقيقية |', '|---|---|---|---|---|');
  for (const [g, info] of Object.entries(GROUPS)) {
    const rs = rows.filter((r) => r.group === g && r.status !== 'new');
    L.push(`| **${g}** ${info.title} | ${info.pkg} | ${rs.filter((r) => r.status === 'legacy').length} | ${rs.filter((r) => r.status === 'new+full').length} | ${rs.reduce((a, r) => a + sum(r.data), 0).toLocaleString('en-US')} |`);
  }
  L.push('');

  for (const [g, info] of Object.entries(GROUPS)) {
    const rs = rows.filter((r) => r.group === g && r.status !== 'new');
    L.push(`### ${g} — ${info.title} (${info.pkg})`, '');
    L.push('| الصفحة | المفتاح | الحالة | البيانات (سجلات) | ملاحظات |', '|---|---|---|---|---|');
    for (const r of rs) L.push(`| ${r.label}${r.hidden ? ' (فرعية)' : ''} | \`${r.key}\` | ${ST[r.status]}${r.angular ? ` \`${r.angular}\`` : ''} | ${fmtData(r.data)} | ${r.note || ''} |`);
    L.push('');
  }

  L.push('## 3. «الشاشة الكاملة»: بند بند (م-5، 13م.5)', '');
  L.push('كل بند هنا لازم يبقى في الشاشة الجديدة قبل ما الرابط «— الشاشة الكاملة» يتشال من `page-routes.ts`.');
  L.push('**البنود من قرارات قلب التوجيه وقتها.** شوية منهم ممكن يكونوا اتعملوا بعدها في تقارير أو شاشات تانية (زي كشف حساب المورد). أول خطوة في 13م.5 إن كل بند يتراجع على الشاشة دلوقتي ويتعلّم.', '');
  L.push('| الشاشة الجديدة | القرار | البنود اللي لسه بتفتح القديمة | العدد |', '|---|---|---|---|');
  let total = 0;
  for (const r of by('new+full')) { total += r.full.length; L.push(`| ${r.label} \`${r.angular}\` | ${r.dec || ''} | ${r.full.join('، ')} | ${r.full.length} |`); }
  L.push(`| **المجموع** | | | **${total}** |`, '');
  const feat = {};
  for (const r of by('new+full')) for (const f of r.full) (feat[f] ??= []).push(r.label);
  L.push('**نفس البند في أكتر من شاشة** (بيتعمل مرة واحدة كمكوّن مشترك):', '');
  for (const [f, ss] of Object.entries(feat).filter(([, ss]) => ss.length > 1).sort((a, b) => b[1].length - a[1].length)) L.push(`- **${f}** (${ss.length}): ${ss.join('، ')}`);
  L.push('');

  L.push('## 4. اللي خلص (مش محتاج حاجة)', '');
  L.push('| الصفحة | الشاشة الجديدة |', '|---|---|');
  for (const r of by('new')) L.push(`| ${r.label} | \`${r.angular}\` |`);
  L.push('');
  return L.join('\n');
}

function main() {
  const res = build();
  const md = render(res);
  if (res.problems.length) { for (const p of res.problems) console.error(`✗ ${p}`); process.exit(1); }
  if (process.argv.includes('--check')) {
    const cur = fs.existsSync(OUT) ? fs.readFileSync(OUT, 'utf8') : '';
    if (cur !== md) { console.error(`stale: ${path.relative(ROOT, OUT)}`); process.exit(1); }
    console.log('✓ legacy inventory up to date');
    return;
  }
  fs.writeFileSync(OUT, md);
  console.log(`✓ ${path.relative(ROOT, OUT)}`);
}

if (require.main === module) main();
module.exports = { build, render };
