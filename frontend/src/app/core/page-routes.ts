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
export interface PageRoute { key: string; label: string; icon: string; target: 'legacy' | 'angular'; path?: string; pilot?: boolean; manageUsers?: boolean }

export const PAGE_ROUTES: readonly PageRoute[] = [
  { key: 'dashboard', label: 'مركز المتابعة', icon: 'dashboard', target: 'angular', path: '/dashboard' },
  { key: 'projects', label: 'المشاريع', icon: 'apartment', target: 'angular', path: '/projects' },
  { key: 'projects', label: 'المشاريع — الشاشة الكاملة', icon: 'domain', target: 'legacy' },
  { key: 'ledger.suppliers', label: 'الموردين', icon: 'local_shipping', target: 'angular', path: '/suppliers' },
  { key: 'ledger.suppliers', label: 'الموردين — الشاشة الكاملة', icon: 'account_balance_wallet', target: 'legacy' },
  { key: 'ledger.invoices', label: 'فواتير الموردين', icon: 'receipt_long', target: 'angular', path: '/supplier-invoices' },
  { key: 'ledger.invoices', label: 'فواتير الموردين — الشاشة الكاملة', icon: 'receipt_long', target: 'legacy' },
  { key: 'ledger.returns', label: 'المرتجعات', icon: 'assignment_return', target: 'angular', path: '/supplier-returns' },
  { key: 'ledger.returns', label: 'المرتجعات — الشاشة الكاملة', icon: 'assignment_return', target: 'legacy' },
  { key: 'ledger.payments', label: 'الدفعات', icon: 'payments', target: 'angular', path: '/supplier-payments' },
  { key: 'ledger.payments', label: 'الدفعات — الشاشة الكاملة', icon: 'payments', target: 'legacy' },
  { key: 'ledger.quarterly', label: 'إشعارات الخصم', icon: 'request_quote', target: 'angular', path: '/withholding-notices' },
  { key: 'ledger.reports', label: 'تقارير الموردين', icon: 'summarize', target: 'angular', path: '/supplier-reports' },
  { key: 'ledger.archive', label: 'أرشيف الموردين', icon: 'folder_open', target: 'angular', path: '/supplier-archive' },
  { key: 'ledger.categories', label: 'الاقتراحات', icon: 'category', target: 'angular', path: '/suggestions' },
  { key: 'employees', label: 'الموظفين', icon: 'badge', target: 'angular', path: '/employees' },
  { key: 'employees', label: 'الموظفين — الشاشة الكاملة', icon: 'contact_page', target: 'legacy' },
  { key: 'workers', label: 'العمال', icon: 'engineering', target: 'angular', path: '/workers' },
  { key: 'workers', label: 'العمال — الشاشة الكاملة', icon: 'badge', target: 'legacy' },
  { key: 'supervisors', label: 'المشرفون', icon: 'engineering', target: 'angular', path: '/supervisors' },
  { key: 'supervisors', label: 'المشرفون — الشاشة الكاملة', icon: 'badge', target: 'legacy' },
  { key: 'drivers', label: 'السائقون', icon: 'local_shipping', target: 'angular', path: '/drivers' },
  { key: 'drivers', label: 'السائقون — الشاشة الكاملة', icon: 'local_shipping', target: 'legacy' },
  { key: 'hrHome', label: 'لوحات الموارد البشرية', icon: 'dashboard', target: 'angular', path: '/hr-home' },
  { key: 'personDetail', label: 'صفحة الشخص', icon: 'person', target: 'angular', path: '/person' },
  { key: 'employeeDetail', label: 'صفحة الموظف', icon: 'badge', target: 'angular', path: '/person' },
  { key: 'fuel', label: 'صرف الوقود', icon: 'local_gas_station', target: 'angular', path: '/fuel-logs' },
  { key: 'archive', label: 'الأرشيف', icon: 'folder_open', target: 'angular', path: '/hr-archive' },
  { key: 'documents', label: 'المستندات (اسم قديم)', icon: 'folder_open', target: 'angular', path: '/hr-archive' },
  { key: 'departments', label: 'الأقسام (اسم قديم)', icon: 'dashboard', target: 'angular', path: '/hr-home' },
  { key: 'payroll', label: 'المستحقات (اسم قديم)', icon: 'payments', target: 'angular', path: '/payroll' },
  { key: 'assistant', label: 'مركز المتابعة (اسم قديم)', icon: 'dashboard', target: 'angular', path: '/assistant' },
  { key: 'transfers', label: 'حركة ونقل الموارد', icon: 'swap_horiz', target: 'angular', path: '/transfers' },
  { key: 'performance', label: 'تقييم الأداء', icon: 'star', target: 'angular', path: '/performance' },
  { key: 'expenses', label: 'المصاريف', icon: 'receipt_long', target: 'angular', path: '/expenses' },
  { key: 'leaves', label: 'الإجازات', icon: 'event_busy', target: 'angular', path: '/leaves' },
  { key: 'leaves', label: 'الإجازات — الشاشة الكاملة', icon: 'event_note', target: 'legacy' },
  { key: 'workerAttendance', label: 'اليوميات', icon: 'calendar_month', target: 'angular', path: '/worker-attendance' },
  { key: 'workerAttendance', label: 'اليوميات — الشاشة الكاملة', icon: 'calendar_month', target: 'legacy' },
  { key: 'attendance', label: 'حضور الموظفين', icon: 'how_to_reg', target: 'angular', path: '/attendance' },
  { key: 'attendance', label: 'حضور الموظفين — الشاشة الكاملة', icon: 'how_to_reg', target: 'legacy' },
  { key: 'workerDues', label: 'المستحقات', icon: 'payments', target: 'angular', path: '/worker-dues' },
  { key: 'workerDues', label: 'المستحقات — الشاشة الكاملة', icon: 'payments', target: 'legacy' },
  { key: 'equipment', label: 'المعدات والمركبات', icon: 'agriculture', target: 'angular', path: '/equipment' },
  { key: 'equipment', label: 'المعدات والمركبات — الشاشة الكاملة', icon: 'agriculture', target: 'legacy' },
  { key: 'reports', label: 'التقارير', icon: 'assessment', target: 'angular', path: '/hr-reports' },
  { key: 'reports', label: 'التقارير — الشاشة الكاملة', icon: 'assessment', target: 'legacy' },
  { key: 'costs', label: 'التكاليف', icon: 'request_quote', target: 'angular', path: '/costs' },
  { key: 'costs', label: 'التكاليف — الشاشة الكاملة', icon: 'request_quote', target: 'legacy' },
  { key: 'safety.items', label: 'سجل البنود — السلامة والجودة', icon: 'health_and_safety', target: 'angular', path: '/field-items' },
  // المحاسبة العامة (المرحلة 10، DEC-0148) — شاشات جديدة؛ القيود والخزاين والتقارير بتتفتح مع حزمها (10.2/10.3/10.7)
  { key: 'gl.accounts', label: 'دليل الحسابات', icon: 'account_tree', target: 'angular', path: '/accounting/accounts' },
  { key: 'gl.costCenters', label: 'مراكز التكلفة', icon: 'hub', target: 'angular', path: '/accounting/cost-centers' },
  { key: 'gl.periods', label: 'السنة المالية والفترات', icon: 'event', target: 'angular', path: '/accounting/periods' },
  { key: 'gl.journals', label: 'القيود اليومية', icon: 'receipt_long', target: 'angular', path: '/accounting/journals' },
  { key: 'gl.treasury', label: 'الخزاين والبنوك', icon: 'account_balance', target: 'angular', path: '/accounting/treasury' },
  { key: 'gl.reports', label: 'التقارير المالية', icon: 'assessment', target: 'angular', path: '/accounting/reports' },
  { key: 'clients.customers', label: 'العملاء', icon: 'groups', target: 'angular', path: '/customers' },
  { key: 'clients.customers', label: 'العملاء — الشاشة الكاملة', icon: 'contact_page', target: 'legacy' },
  { key: 'clients.boqs', label: 'المقايسات', icon: 'straighten', target: 'angular', path: '/client-boqs' },
  { key: 'clients.boqs', label: 'المقايسات — الشاشة الكاملة', icon: 'straighten', target: 'legacy' },
  { key: 'clients.workSurveys', label: 'أعمال الحصر', icon: 'square_foot', target: 'angular', path: '/client-surveys' },
  { key: 'clients.workSurveys', label: 'أعمال الحصر — الشاشة الكاملة', icon: 'square_foot', target: 'legacy' },
  { key: 'clients.accounts', label: 'حسابات العملاء', icon: 'account_balance_wallet', target: 'angular', path: '/client-accounts' },
  { key: 'clients.accounts', label: 'حسابات العملاء — الشاشة الكاملة', icon: 'account_balance_wallet', target: 'legacy' },
  { key: 'clients.reports', label: 'تقارير العملاء', icon: 'assessment', target: 'angular', path: '/client-reports' },
  { key: 'clients.reports', label: 'تقارير العملاء — الشاشة الكاملة', icon: 'assessment', target: 'legacy' },
  { key: 'clients.crm', label: 'CRM العملاء', icon: 'handshake', target: 'angular', path: '/client-crm' },
  { key: 'clients.crm', label: 'CRM العملاء — الشاشة الكاملة', icon: 'handshake', target: 'legacy' },
  { key: 'clients.comparison', label: 'المقارنة وربط السلسلة', icon: 'compare_arrows', target: 'angular', path: '/client-comparison' },
  { key: 'clients.comparison', label: 'المقارنة — الشاشة الكاملة', icon: 'compare_arrows', target: 'legacy' },
  { key: 'clients.archive', label: 'أرشيف العملاء', icon: 'folder_open', target: 'angular', path: '/client-archive' },
  { key: 'clients.archive', label: 'أرشيف العملاء — الشاشة الكاملة', icon: 'folder_open', target: 'legacy' },
  { key: 'accounts.reports', label: 'تقارير الحسابات', icon: 'query_stats', target: 'angular', path: '/accounts-reports' },
  { key: 'accounts.reports', label: 'تقارير الحسابات — الشاشة الكاملة', icon: 'query_stats', target: 'legacy' },
  { key: 'clients.guarantees', label: 'خطابات الضمان', icon: 'verified_user', target: 'angular', path: '/client-guarantees' },
  { key: 'clients.guarantees', label: 'خطابات الضمان — الشاشة الكاملة', icon: 'verified_user', target: 'legacy' },
  { key: 'clients.collections', label: 'التحصيلات', icon: 'payments', target: 'angular', path: '/client-collections' },
  { key: 'clients.collections', label: 'التحصيلات — الشاشة الكاملة', icon: 'payments', target: 'legacy' },
  { key: 'clients.invoices', label: 'المستخلصات', icon: 'receipt_long', target: 'angular', path: '/client-certificates' },
  { key: 'clients.invoices', label: 'المستخلصات — الشاشة الكاملة', icon: 'receipt_long', target: 'legacy' },
  { key: 'clients.contracts', label: 'عقود العملاء', icon: 'description', target: 'angular', path: '/client-contracts' },
  { key: 'clients.contracts', label: 'عقود العملاء — الشاشة الكاملة', icon: 'description', target: 'legacy' },
  { key: 'warehouses.home', label: 'المخازن', icon: 'inventory_2', target: 'angular', path: '/warehouses' },
  { key: 'warehouses.reports', label: 'تقارير المخازن', icon: 'assessment', target: 'angular', path: '/reports/warehouses' },
  { key: 'warehouses.reports', label: 'تقارير المخازن — الشاشة الكاملة', icon: 'assessment', target: 'legacy' },
  { key: 'warehouses.home', label: 'المخازن — الشاشة الكاملة', icon: 'warehouse', target: 'legacy' },
  { key: 'tasks.my', label: 'مهامي', icon: 'task_alt', target: 'angular', path: '/my-tasks' },
  { key: 'users', label: 'المستخدمون', icon: 'manage_accounts', target: 'angular', path: '/users', manageUsers: true },
  { key: 'backup', label: 'الإعدادات العامة', icon: 'settings', target: 'angular', path: '/settings', manageUsers: true },
];

/** رابط الصفحة القديمة: نفس الجلسة، والواجهة القديمة بتفتح الصفحة من hash */
export const legacyUrl = (key: string) => `/legacy/#${encodeURIComponent(key)}`;
