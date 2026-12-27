import { ARCHIVE_SECTIONS } from './archive-sections';

/**
 * جدول توجيه الصفحات (TARGET_ARCHITECTURE §7): لكل صفحة «legacy» (الواجهة الحالية /legacy/) أو «angular» (/app/).
 * نقل صفحة = تغيير سطر هنا بعد اعتماد المستخدم، والرجوع فوري بنفس الطريقة.
 * المرحلة 6.1 (قلب التوجيه بموافقة 2026-11-17): «الموردين» و«العملاء» → Angular. الشاشة الكاملة القديمة متاحة
 *   للأرصدة والفواتير وكشف الحساب والحذف (موديولاتها 6.3/6.4). الرجوع: تغيير السطرين دول.
 * المرحلة 6.2-ب: «المخازن» → Angular (الأصناف والأرصدة والتحويل والتسويات). الشاشة الكاملة للاستلام/الصرف بتكلفتهم والجرد والتقارير لحد B-20.
 * المرحلة 7.2 (قلب التوجيه بموافقة 2026-11-22): «الفواتير» و«المرتجعات» → Angular. الشاشة الكاملة القديمة متاحة للحذف والتصدير
 *   وإشعارات الخصم والمرفقات (DEC-0108). الرجوع: تغيير السطرين دول.
 * المرحلة 7.3 (قلب التوجيه بموافقة 2026-11-22): «الدفعات» → Angular. الشاشة الكاملة للحذف والتصدير وطباعة الكشف والمرفقات. الرجوع: السطرين دول.
 * المرحلة 7.4 (قلب التوجيه بموافقة 2026-11-23، DEC-0119): «المشاريع» → Angular. الشاشة الكاملة لعرض المشروع والتكلفة والمسار والحذف
 *   والتصدير (DEC-0117). الرجوع: السطرين دول.
 * المرحلة 8.1 (قلب التوجيه بموافقة 2026-11-23، DEC-0122): «العمال» → Angular، بتخطيط الأعمدة المحفوظ زي القديمة. الشاشة الكاملة
 *   لصفحة العامل وكشف المستحقات والحذف والإجراءات الجماعية والتصدير وتعديل التخطيط (DEC-0121). الرجوع: السطرين دول.
 * المرحلة 8.2 (قلب التوجيه بموافقة 2026-11-24، DEC-0124): «المشرفون» و«السائقون» → Angular. الشاشة الكاملة لكشف الحساب وصفحة الشخص
 *   والحذف والإجراءات الجماعية والتصدير وتعديل التخطيط (DEC-0123). الرجوع: الأربع سطور دول.
 * المرحلة 8.3 (قلب التوجيه بموافقة 2026-11-24، DEC-0126): «الموظفين» → Angular. الشاشة الكاملة لصفحة الموظف والحضور والحذف والإجراءات
 *   الجماعية والتصدير و«إضافة مستقيل» وتعديل التخطيط (DEC-0125). الرجوع: السطرين دول.
 * المرحلة 8.4 (قلب التوجيه بموافقة 2026-11-24، DEC-0128): «الإجازات» → Angular. الشاشة الكاملة للطباعة والتقارير والتصدير (DEC-0127). الرجوع: السطرين دول.
 * بوابة المرحلة 8 (قلب التوجيه مرة واحدة بموافقة 2026-11-28، DEC-0145): «اليوميات» و«حضور الموظفين» و«المستحقات» و«المعدات» و«التكاليف» → Angular
 *   بعد البروفة المجمّعة (DEC-0136). الشاشة الكاملة لكشوف الحساب وصفحة المعدة والتصدير والطباعة. الرجوع: العشر سطور دول.
 * 13م.1 (قلب التوجيه بموافقة 2026-12-06، DEC-0156): «المستخدمون» → /users و«الإعدادات العامة» → /settings. مفيش شاشة كاملة:
 *   باقي تبويبات الإعدادات للديسكتوب بس أو مع موديولاتها (PHASE_13M_1_AFTER_REPORT). الرجوع: السطرين دول.
 * 13م.2 (قلب التوجيه بموافقة 2026-12-07، DEC-0156 م-6): «مركز المتابعة» → /dashboard و«مهامي» → /my-tasks. الرجوع: السطرين دول.
 * 13م.3 (قلب التوجيه بموافقة 2026-12-07، DEC-0156 م-3): «إشعارات الخصم» → /withholding-notices و«تقارير الموردين» → /supplier-reports
 *   و«أرشيف الموردين» → /supplier-archive و«الاقتراحات» → /suggestions. الرجوع: الأربع سطور دول.
 * 13م.4أ (قلب التوجيه بموافقة 2026-12-07، DEC-0156 م-2): «🏠 لوحات الموارد البشرية» → /hr-home (زرار القسم كمان)، وصفحة الشخص (personDetail
 *   وemployeeDetail) → /person/:kind/:id من زرار 👁، والأسامي القديمة fuel/payroll/assistant → صفحاتها. «documents» لسه على الأرشيف القديم
 *   لحد 13م.4د. الطباعة من الشاشة الكاملة لحد 13م.5. الرجوع: الست سطور دول.
 * 13م.4ب (قلب التوجيه بموافقة 2026-12-07، DEC-0156 م-2): «حركة ونقل الموارد» → /transfers و«تقييم الأداء» → /performance. الرجوع: السطرين دول.
 * 13م.4ج (قلب التوجيه بموافقة 2026-12-07، DEC-0156 م-2): «المصاريف» → /expenses. «صرف وقود» وPDF من الشاشة الكاملة. الرجوع: السطر ده.
 * 13م.5أ (قلب التوجيه بموافقة المستخدم 2026-12-10 — قرار الخطة الموحّدة، DEC-0156 م-5): «warehouses.reports» → /reports/warehouses (تقرير المخازن 11.4: الأرصدة وحركة الفترة والحد الأدنى). التقييم (قيمة المخزون) مؤجّل لـ B-20 (E-03) زي ما كان. الرجوع: السطرين.
 * 13م.4هـ (قلب التوجيه بموافقة المستخدم 2026-12-10 — قرار الخطة الموحّدة): «reports» → /hr-reports (التقارير التشغيلية؛ النظرة العامة والتنبيهات والتقرير الفردي في الشاشة الكاملة). الرجوع: السطرين.
 * 13م.4د (قلب التوجيه بموافقة المستخدم 2026-12-10 — قرار الخطة الموحّدة): «archive» (والاسم القديم documents) → /hr-archive، و«fuel» → /fuel-logs، و«departments» → /hr-home. الرجوع: الأربع سطور دول.
 */
/** `manageUsers`: الرابط بيظهر لمدير النظام بس (نفس حماية الشاشة — manageUsersGuard) */
/** اللي بيشوفوا «لينا» و«علينا» في الذمم — نفس قايمة السيرفر (gl/open-items.service.ts) */
export const RECEIVABLE_PAGES = ['gl.reports', 'clients.collections', 'clients.accounts'];
export const PAYABLE_PAGES = ['gl.reports', 'ledger.payments', 'ledger.suppliers', 'subcontractors.home', 'expenses', 'gl.assets', 'workerDues'];
const OPEN_ITEMS_PAGES = [...new Set([...RECEIVABLE_PAGES, ...PAYABLE_PAGES])];
export interface PageRoute { key: string; label: string; icon: string; target: 'angular'; path?: string; pilot?: boolean; manageUsers?: boolean; permission?: string; /** صفحة رئيسية: بتظهر لو المستخدم يقدر يعرض أي صفحة من دول */ anyOf?: readonly string[] }

/** مجلدات الأرشيف المركزي: كل قسم بيتفتح بصلاحية أي صفحة من صفحاته */
const ARCHIVE_ROUTES: readonly PageRoute[] = ARCHIVE_SECTIONS.map((s) => ({ key: s.key, label: s.label, icon: 'folder_open', target: 'angular', path: '/archive/' + s.id, anyOf: s.pages }));

export const PAGE_ROUTES: readonly PageRoute[] = [
  { key: 'dashboard', label: 'مركز المتابعة', icon: 'dashboard', target: 'angular', path: '/dashboard' },
  { key: 'projects', label: 'المشاريع', icon: 'apartment', target: 'angular', path: '/projects' },
  { key: 'ledger.suppliers', label: 'الموردون', icon: 'local_shipping', target: 'angular', path: '/suppliers' },
  { key: 'ledger.invoices', label: 'فواتير الموردين', icon: 'receipt_long', target: 'angular', path: '/supplier-invoices' },
  { key: 'ledger.returns', label: 'المرتجعات', icon: 'assignment_return', target: 'angular', path: '/supplier-returns' },
  { key: 'ledger.payments', label: 'الدفعات', icon: 'payments', target: 'angular', path: '/supplier-payments' },
  { key: 'ledger.quarterly', label: 'إشعارات الخصم', icon: 'request_quote', target: 'angular', path: '/withholding-notices' },
  { key: 'ledger.reports', label: 'تقارير الموردين', icon: 'summarize', target: 'angular', path: '/supplier-reports' },
  { key: 'ledger.archive', label: 'أرشيف الموردين', icon: 'folder_open', target: 'angular', path: '/supplier-archive' },
  { key: 'ledger.categories', label: 'الاقتراحات', icon: 'category', target: 'angular', path: '/suggestions' },
  { key: 'employees', label: 'الموظفون', icon: 'badge', target: 'angular', path: '/employees' },
  { key: 'workers', label: 'العمال', icon: 'engineering', target: 'angular', path: '/workers' },
  { key: 'supervisors', label: 'المشرفون', icon: 'engineering', target: 'angular', path: '/supervisors' },
  { key: 'drivers', label: 'السائقون', icon: 'local_shipping', target: 'angular', path: '/drivers' },
  { key: 'hrHome', label: 'لوحات الموارد البشرية', icon: 'dashboard', target: 'angular', path: '/hr-home' },
  { key: 'personDetail', label: 'صفحة الشخص', icon: 'person', target: 'angular', path: '/person' },
  { key: 'employeeDetail', label: 'صفحة الموظف', icon: 'badge', target: 'angular', path: '/person' },
  { key: 'fuel', label: 'صرف الوقود', icon: 'local_gas_station', target: 'angular', path: '/fuel-logs' },
  { key: 'archive', label: 'أرشيف الموارد البشرية', icon: 'folder_open', target: 'angular', path: '/hr-archive' },
  { key: 'documents', label: 'المستندات (اسم قديم)', icon: 'folder_open', target: 'angular', path: '/hr-archive' },
  { key: 'departments', label: 'الأقسام (اسم قديم)', icon: 'dashboard', target: 'angular', path: '/hr-home' },
  { key: 'payroll', label: 'المستحقات (اسم قديم)', icon: 'payments', target: 'angular', path: '/payroll' },
  { key: 'assistant', label: 'مركز المتابعة (اسم قديم)', icon: 'dashboard', target: 'angular', path: '/assistant' },
  { key: 'transfers', label: 'حركة ونقل الموارد', icon: 'swap_horiz', target: 'angular', path: '/transfers' },
  { key: 'performance', label: 'تقييم الأداء', icon: 'star', target: 'angular', path: '/performance' },
  { key: 'expenses', label: 'المصروفات', icon: 'receipt_long', target: 'angular', path: '/expenses' },
  { key: 'leaves', label: 'الإجازات', icon: 'event_busy', target: 'angular', path: '/leaves' },
  { key: 'workerAttendance', label: 'اليوميات', icon: 'calendar_month', target: 'angular', path: '/worker-attendance' },
  { key: 'attendance', label: 'حضور الموظفين', icon: 'how_to_reg', target: 'angular', path: '/attendance' },
  { key: 'workerDues', label: 'مستحقات الأفراد والمعدات', icon: 'payments', target: 'angular', path: '/worker-dues' },
  { key: 'equipment', label: 'المعدات والمركبات', icon: 'agriculture', target: 'angular', path: '/equipment' },
  { key: 'reports', label: 'تقارير الموارد البشرية', icon: 'assessment', target: 'angular', path: '/hr-reports' },
  { key: 'costs', label: 'التكاليف', icon: 'request_quote', target: 'angular', path: '/costs' },
  { key: 'subcontractors.home', label: 'مقاولو الباطن', icon: 'engineering', target: 'angular', path: '/subcontractors' },
  { key: 'subcontractors.certificates', label: 'مستخلصات مقاولي الباطن', icon: 'receipt_long', target: 'angular', path: '/subcontractor-certificates', permission: 'subcontractors.home' },
  { key: 'safety.items', label: 'سجل البنود — السلامة والجودة', icon: 'health_and_safety', target: 'angular', path: '/field-items' },
  // المحاسبة العامة (المرحلة 10، DEC-0148) — شاشات جديدة؛ القيود والخزائن والتقارير بتتفتح مع حزمها (10.2/10.3/10.7)
  { key: 'gl.accounts', label: 'دليل الحسابات', icon: 'account_tree', target: 'angular', path: '/accounting/accounts' },
  { key: 'gl.costCenters', label: 'مراكز التكلفة', icon: 'hub', target: 'angular', path: '/accounting/cost-centers' },
  { key: 'gl.periods', label: 'الفترات المالية والإقفال', icon: 'event', target: 'angular', path: '/accounting/periods' },
  { key: 'gl.journals', label: 'القيود اليومية', icon: 'receipt_long', target: 'angular', path: '/accounting/journals' },
  { key: 'gl.treasury', label: 'أرصدة الخزائن والبنوك', icon: 'account_balance', target: 'angular', path: '/accounting/treasury' },
  { key: 'gl.reports', label: 'دفتر الأستاذ وميزان المراجعة', icon: 'assessment', target: 'angular', path: '/accounting/reports' },
  { key: 'gl.openItems', label: 'الذمم وأعمارها', icon: 'balance', target: 'angular', path: '/receivables', anyOf: OPEN_ITEMS_PAGES },
  { key: 'hub.revenue', label: 'الإيرادات', icon: 'trending_up', target: 'angular', path: '/revenue', anyOf: RECEIVABLE_PAGES },
  { key: 'hub.payments', label: 'المستحقات', icon: 'payments', target: 'angular', path: '/hub/payments', anyOf: ['workerDues', 'subcontractors.home'] },
  { key: 'hub.banks', label: 'الخزائن والبنوك', icon: 'account_balance', target: 'angular', path: '/hub/banks', anyOf: ['gl.treasury', 'ledger.payments'] },
  { key: 'hub.assets', label: 'الأصول الثابتة وخطابات الضمان', icon: 'domain', target: 'angular', path: '/accounting/assets', anyOf: ['gl.assets', 'clients.guarantees'] },
  { key: 'gl.cheques', label: 'الشيكات', icon: 'request_quote', target: 'angular', path: '/accounting/cheques', permission: 'gl.treasury' },
  { key: 'gl.transfers', label: 'التحويلات البنكية', icon: 'swap_horiz', target: 'angular', path: '/accounting/transfers', permission: 'gl.treasury' },
  { key: 'gl.pay', label: 'دفع جديد', icon: 'payments', target: 'angular', path: '/accounting/pay', permission: 'ledger.payments' },
  { key: 'gl.bankrec', label: 'المطابقة البنكية', icon: 'balance', target: 'angular', path: '/accounting/bank-rec', permission: 'gl.treasury' },
  { key: 'hub.ledger', label: 'الدفتر العام', icon: 'menu_book', target: 'angular', path: '/hub/ledger', anyOf: ['gl.accounts', 'gl.costCenters', 'gl.periods', 'gl.opening', 'gl.reconciliation'] },
  { key: 'gl.posting', label: 'قوالب الترحيل', icon: 'sync_alt', target: 'angular', path: '/accounting/posting' },
  { key: 'gl.opening', label: 'الأرصدة الافتتاحية', icon: 'flag', target: 'angular', path: '/accounting/opening' },
  { key: 'gl.statements', label: 'القوائم المالية والمركز المالي', icon: 'summarize', target: 'angular', path: '/accounting/statements' },
  { key: 'gl.reconciliation', label: 'مطابقة الحسابات الفرعية', icon: 'balance', target: 'angular', path: '/accounting/reconciliation' },
  { key: 'clients.customers', label: 'العملاء', icon: 'groups', target: 'angular', path: '/customers' },
  { key: 'clients.boqs', label: 'المقايسات', icon: 'straighten', target: 'angular', path: '/client-boqs' },
  { key: 'clients.workSurveys', label: 'أعمال الحصر', icon: 'square_foot', target: 'angular', path: '/client-surveys' },
  { key: 'clients.accounts', label: 'حسابات العملاء', icon: 'account_balance_wallet', target: 'angular', path: '/client-accounts' },
  { key: 'clients.reports', label: 'تقارير العملاء', icon: 'assessment', target: 'angular', path: '/client-reports' },
  { key: 'clients.crm', label: 'متابعة فرص العملاء', icon: 'handshake', target: 'angular', path: '/client-crm' },
  { key: 'clients.comparison', label: 'مقارنة المقايسة بالمنفّذ', icon: 'compare_arrows', target: 'angular', path: '/client-comparison' },
  { key: 'clients.archive', label: 'أرشيف العملاء', icon: 'folder_open', target: 'angular', path: '/client-archive' },
  { key: 'warehouses.archive', label: 'أرشيف المخازن', icon: 'folder_open', target: 'angular', path: '/warehouse-archive' },
  { key: 'accounts.archive', label: 'أرشيف الحسابات', icon: 'folder_open', target: 'angular', path: '/accounts-archive' },
  ...ARCHIVE_ROUTES,
  { key: 'reports.all', label: 'التقارير الشاملة', icon: 'dashboard', target: 'angular', path: '/all-reports' },
  { key: 'reports.statements', label: 'كشوف الحسابات', icon: 'description', target: 'angular', path: '/account-statements' },
  { key: 'costs.all', label: 'تكاليف المشروعات والتشغيل', icon: 'request_quote', target: 'angular', path: '/all-costs', permission: 'costs' },
  { key: 'accounts.reports', label: 'تقارير الحسابات', icon: 'query_stats', target: 'angular', path: '/accounts-reports' },
  { key: 'clients.guarantees', label: 'خطابات الضمان', icon: 'verified_user', target: 'angular', path: '/client-guarantees' },
  { key: 'clients.collections', label: 'التحصيلات', icon: 'payments', target: 'angular', path: '/client-collections' },
  { key: 'clients.invoices', label: 'المستخلصات', icon: 'receipt_long', target: 'angular', path: '/client-certificates' },
  { key: 'clients.contracts', label: 'عقود العملاء', icon: 'description', target: 'angular', path: '/client-contracts' },
  { key: 'warehouses.home', label: 'المخازن', icon: 'inventory_2', target: 'angular', path: '/warehouses' },
  { key: 'warehouses.reports', label: 'تقارير المخازن', icon: 'assessment', target: 'angular', path: '/reports/warehouses' },
  { key: 'tasks.my', label: 'مهامي', icon: 'task_alt', target: 'angular', path: '/my-tasks' },
  { key: 'users', label: 'المستخدمون', icon: 'manage_accounts', target: 'angular', path: '/users', manageUsers: true },
  { key: 'backup', label: 'الإعدادات العامة', icon: 'settings', target: 'angular', path: '/settings', manageUsers: true },
];

