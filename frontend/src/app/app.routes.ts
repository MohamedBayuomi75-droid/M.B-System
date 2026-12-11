import { Routes } from '@angular/router';
import { authGuard, financeRulesGuard, legacyRedirect, manageUsersGuard, pageGuard } from './core/guards';
import { ChangePasswordPage } from './features/change-password.page';
import { ForbiddenPage, NotFoundPage } from './features/home.page';
import { LoginPage } from './features/login.page';
import { ShellComponent } from './features/shell.component';
import { TwoFactorPage } from './features/two-factor.page';

export const routes: Routes = [
  { path: 'login', component: LoginPage, title: 'تسجيل الدخول — النظام الموحد' },
  { path: 'change-password', component: ChangePasswordPage, title: 'تغيير كلمة المرور' },
  { path: 'two-factor', component: TwoFactorPage, title: 'التحقق بخطوتين' },
  {
    path: '', component: ShellComponent, canActivate: [authGuard], children: [
      // 11.2 (DEC-0150 د-1): اللوحة التنفيذية هي الصفحة الرئيسية. كل كارت بصلاحية مصدره (من السيرفر)، فمفيش حارس صفحة هنا
      { path: '', pathMatch: 'full', redirectTo: 'dashboard' },
      { path: 'dashboard', loadComponent: () => import('./features/dashboard.page').then((m) => m.DashboardPage), title: 'لوحة الإدارة' },
      // 13م.4أ (DEC-0156 م-2): صفحة الشخص، ولوحات الموارد البشرية، والأسامي القديمة اللي كانت بتحوّل لصفحات تانية (ق-5)
      { path: 'person/:kind/:id', data: { skin: 'legacy', page: 'personDetail' }, loadComponent: () => import('./features/person.page').then((m) => m.PersonPage), title: 'صفحة الشخص' },
      { path: 'expenses', data: { skin: 'legacy', page: 'expenses' }, loadComponent: () => import('./features/expenses.page').then((m) => m.ExpensesPage), title: 'المصاريف' },
      { path: 'transfers', data: { skin: 'legacy', page: 'transfers' }, loadComponent: () => import('./features/transfers.page').then((m) => m.TransfersPage), title: 'حركة ونقل الموارد' },
      { path: 'performance', data: { skin: 'legacy', page: 'performance' }, loadComponent: () => import('./features/performance.page').then((m) => m.PerformancePage), title: 'تقييم الأداء' },
      { path: 'hr-home', data: { skin: 'legacy', page: 'hrHome' }, loadComponent: () => import('./features/hr-home.page').then((m) => m.HrHomePage), title: 'لوحات الموارد البشرية' },
      // 13م.4د (DEC-0156 م-2): صرف الوقود، وأرشيف الموارد البشرية (والاسم القديم documents)، والأقسام (= لوحات الموارد البشرية)
      { path: 'fuel-logs', data: { skin: 'legacy', page: 'equipment' }, loadComponent: () => import('./features/fuel-logs.page').then((m) => m.FuelLogsPage), title: 'صرف الوقود' },
      { path: 'hr-archive', data: { skin: 'legacy', page: 'archive' }, loadComponent: () => import('./features/hr-archive.page').then((m) => m.HrArchivePage), title: 'الأرشيف' },
      // 13م.4هـ (DEC-0156 م-2، ق-4): تقارير الموارد البشرية (التقارير التشغيلية)
      { path: 'hr-reports', canActivate: [pageGuard], data: { skin: 'legacy', page: 'reports' }, loadComponent: () => import('./features/hr-reports.page').then((m) => m.HrReportsPage), title: 'التقارير' },
      { path: 'reports', pathMatch: 'full', redirectTo: 'hr-reports' },
      { path: 'fuel', pathMatch: 'full', redirectTo: 'fuel-logs' },
      { path: 'departments', pathMatch: 'full', redirectTo: 'hr-home' },
      { path: 'payroll', pathMatch: 'full', redirectTo: 'worker-dues' },
      { path: 'assistant', pathMatch: 'full', redirectTo: 'dashboard' },
      { path: 'documents', pathMatch: 'full', redirectTo: 'hr-archive' },
      { path: 'workers', canActivate: [pageGuard], data: { page: 'workers', skin: 'legacy' }, loadComponent: () => import('./features/workers.page').then((m) => m.WorkersPage), title: 'العمال' },
      { path: 'supervisors', canActivate: [pageGuard], data: { page: 'supervisors', skin: 'legacy', kind: 'supervisor' }, loadComponent: () => import('./features/people.page').then((m) => m.PeoplePage), title: 'المشرفون' },
      { path: 'drivers', canActivate: [pageGuard], data: { page: 'drivers', skin: 'legacy', kind: 'driver' }, loadComponent: () => import('./features/people.page').then((m) => m.PeoplePage), title: 'السائقون' },
      { path: 'employees', canActivate: [pageGuard], data: { page: 'employees', skin: 'legacy', kind: 'employee' }, loadComponent: () => import('./features/people.page').then((m) => m.PeoplePage), title: 'الموظفين' },
      { path: 'leaves', canActivate: [pageGuard], data: { page: 'leaves', skin: 'legacy' }, loadComponent: () => import('./features/leaves.page').then((m) => m.LeavesPage), title: 'الإجازات' },
      { path: 'worker-attendance', canActivate: [pageGuard], data: { page: 'workerAttendance', skin: 'legacy' }, loadComponent: () => import('./features/worker-attendance.page').then((m) => m.WorkerAttendancePage), title: 'اليوميات' },
      { path: 'attendance', canActivate: [pageGuard], data: { page: 'attendance', skin: 'legacy' }, loadComponent: () => import('./features/attendance.page').then((m) => m.AttendancePage), title: 'حضور الموظفين' },
      { path: 'worker-dues', canActivate: [pageGuard], data: { page: 'workerDues', skin: 'legacy' }, loadComponent: () => import('./features/worker-dues.page').then((m) => m.WorkerDuesPage), title: 'المستحقات' },
      { path: 'equipment', canActivate: [pageGuard], data: { page: 'equipment', skin: 'legacy' }, loadComponent: () => import('./features/equipment.page').then((m) => m.EquipmentPage), title: 'المعدات والمركبات' },
      { path: 'costs', canActivate: [pageGuard], data: { page: 'costs', skin: 'legacy' }, loadComponent: () => import('./features/costs.page').then((m) => m.CostsPage), title: 'التكاليف' },
      { path: 'field-items', canActivate: [pageGuard], data: { page: 'safety.items', skin: 'legacy' }, loadComponent: () => import('./features/field-items.page').then((m) => m.FieldItemsPage), title: 'سجل البنود — السلامة والجودة' },
      { path: 'accounting/accounts', canActivate: [pageGuard], data: { page: 'gl.accounts', skin: 'legacy', tab: 'accounts' }, loadComponent: () => import('./features/accounting.page').then((m) => m.AccountingPage), title: 'دليل الحسابات — المحاسبة العامة' },
      { path: 'accounting/cost-centers', canActivate: [pageGuard], data: { page: 'gl.costCenters', skin: 'legacy', tab: 'costCenters' }, loadComponent: () => import('./features/accounting.page').then((m) => m.AccountingPage), title: 'مراكز التكلفة — المحاسبة العامة' },
      { path: 'accounting/periods', canActivate: [pageGuard], data: { page: 'gl.periods', skin: 'legacy', tab: 'periods' }, loadComponent: () => import('./features/accounting.page').then((m) => m.AccountingPage), title: 'السنة المالية والفترات — المحاسبة العامة' },
      { path: 'accounting/journals', canActivate: [pageGuard], data: { page: 'gl.journals', skin: 'legacy', tab: 'journals' }, loadComponent: () => import('./features/accounting.page').then((m) => m.AccountingPage), title: 'القيود اليومية — المحاسبة العامة' },
      { path: 'accounting/reports', canActivate: [pageGuard], data: { page: 'gl.reports', skin: 'legacy', tab: 'reports' }, loadComponent: () => import('./features/accounting.page').then((m) => m.AccountingPage), title: 'ميزان المراجعة وكشف الحساب — المحاسبة العامة' },
      { path: 'accounting/statements', canActivate: [pageGuard], data: { page: 'gl.reports', skin: 'legacy', tab: 'statements' }, loadComponent: () => import('./features/accounting.page').then((m) => m.AccountingPage), title: 'القوائم المالية — المحاسبة العامة' },
      { path: 'accounting/activation', canActivate: [pageGuard], data: { page: 'gl.periods', skin: 'legacy', tab: 'activation' }, loadComponent: () => import('./features/accounting.page').then((m) => m.AccountingPage), title: 'بوابة التفعيل — المحاسبة العامة' },
      { path: 'accounting/treasury', canActivate: [pageGuard], data: { page: 'gl.treasury', skin: 'legacy', tab: 'treasury' }, loadComponent: () => import('./features/accounting.page').then((m) => m.AccountingPage), title: 'الخزاين والبنوك — المحاسبة العامة' },
      { path: 'accounting/posting', canActivate: [pageGuard], data: { page: 'gl.journals', skin: 'legacy', tab: 'posting' }, loadComponent: () => import('./features/accounting.page').then((m) => m.AccountingPage), title: 'الترحيل من المستندات — المحاسبة العامة' },
      { path: 'accounting/reconciliation', canActivate: [pageGuard], data: { page: 'gl.reports', skin: 'legacy', tab: 'recon' }, loadComponent: () => import('./features/accounting.page').then((m) => m.AccountingPage), title: 'مطابقة الحسابات الفرعية — المحاسبة العامة' },
      { path: 'accounting/opening', canActivate: [pageGuard], data: { page: 'gl.journals', skin: 'legacy', tab: 'opening' }, loadComponent: () => import('./features/accounting.page').then((m) => m.AccountingPage), title: 'الأرصدة الافتتاحية — المحاسبة العامة' },
      { path: 'reports/projects', canActivate: [pageGuard], data: { page: 'projects', skin: 'legacy' }, loadComponent: () => import('./features/project-report.page').then((m) => m.ProjectReportPage), title: 'تقرير المشاريع' },
      { path: 'reports/suppliers', data: { skin: 'legacy' }, loadComponent: () => import('./features/suppliers-report.page').then((m) => m.SuppliersReportPage), title: 'تقرير الموردين' },
      { path: 'reports/warehouses', canActivate: [pageGuard], data: { page: 'warehouses.reports', skin: 'legacy' }, loadComponent: () => import('./features/warehouses-report.page').then((m) => m.WarehousesReportPage), title: 'تقرير المخازن' },
      { path: 'reports/labor', data: { skin: 'legacy' }, loadComponent: () => import('./features/labor-report.page').then((m) => m.LaborReportPage), title: 'تقرير العمالة' },
      { path: 'reports/equipment', data: { skin: 'legacy' }, loadComponent: () => import('./features/equipment-report.page').then((m) => m.EquipmentReportPage), title: 'تقرير المعدات' },
      { path: 'reports/audit', data: { skin: 'legacy' }, loadComponent: () => import('./features/audit-report.page').then((m) => m.AuditReportPage), title: 'سجل التدقيق' },
      { path: 'my-tasks', data: { skin: 'legacy', page: 'tasks.my' }, loadComponent: () => import('./features/my-tasks.page').then((m) => m.MyTasksPage), title: 'مهامي' },
      { path: 'alerts', data: { skin: 'legacy' }, loadComponent: () => import('./features/alerts.page').then((m) => m.AlertsPage), title: 'مركز التنبيهات' },
      { path: 'projects', canActivate: [pageGuard], data: { page: 'projects', skin: 'legacy' }, loadComponent: () => import('./features/projects.page').then((m) => m.ProjectsPage), title: 'المشاريع' },
      { path: 'suppliers', canActivate: [pageGuard], data: { page: 'ledger.suppliers', skin: 'legacy', bodyClass: 'module-ledger' }, loadComponent: () => import('./features/suppliers.page').then((m) => m.SuppliersPage), title: 'الموردين' },
      // 13م.6أ (DEC-0156 م-4): عقود العملاء وأوامر التغيير
      // 13م.6ب (DEC-0156 م-4): المقايسات وأعمال الحصر
      { path: 'client-boqs', canActivate: [pageGuard], data: { page: 'clients.boqs', skin: 'legacy' }, loadComponent: () => import('./features/client-boqs.page').then((m) => m.ClientBoqsPage), title: 'المقايسات' },
      { path: 'client-surveys', canActivate: [pageGuard], data: { page: 'clients.workSurveys', skin: 'legacy' }, loadComponent: () => import('./features/client-surveys.page').then((m) => m.ClientSurveysPage), title: 'أعمال الحصر' },
      { path: 'client-certificates', canActivate: [pageGuard], data: { page: 'clients.invoices', skin: 'legacy' }, loadComponent: () => import('./features/client-certificates.page').then((m) => m.ClientCertificatesPage), title: 'مستخلصات العملاء' },
      { path: 'client-collections', canActivate: [pageGuard], data: { page: 'clients.collections', skin: 'legacy' }, loadComponent: () => import('./features/client-collections.page').then((m) => m.ClientCollectionsPage), title: 'تحصيلات العملاء' },
      { path: 'client-crm', canActivate: [pageGuard], data: { page: 'clients.crm', skin: 'legacy' }, loadComponent: () => import('./features/client-crm.page').then((m) => m.ClientCrmPage), title: 'CRM العملاء' },
      { path: 'client-comparison', canActivate: [pageGuard], data: { page: 'clients.comparison', skin: 'legacy' }, loadComponent: () => import('./features/client-comparison.page').then((m) => m.ClientComparisonPage), title: 'المقارنة وربط السلسلة' },
      { path: 'client-archive', canActivate: [pageGuard], data: { page: 'clients.archive', skin: 'legacy' }, loadComponent: () => import('./features/client-archive.page').then((m) => m.ClientArchivePage), title: 'أرشيف العملاء' },
      { path: 'accounts-reports', canActivate: [pageGuard], data: { page: 'accounts.reports', skin: 'legacy' }, loadComponent: () => import('./features/accounts-reports.page').then((m) => m.AccountsReportsPage), title: 'تقارير الحسابات' },
      { path: 'client-guarantees', canActivate: [pageGuard], data: { page: 'clients.guarantees', skin: 'legacy' }, loadComponent: () => import('./features/client-guarantees.page').then((m) => m.ClientGuaranteesPage), title: 'خطابات الضمان' },
      { path: 'client-accounts', canActivate: [pageGuard], data: { page: 'clients.accounts', skin: 'legacy' }, loadComponent: () => import('./features/client-accounts.page').then((m) => m.ClientAccountsPage), title: 'حسابات العملاء' },
      { path: 'client-reports', canActivate: [pageGuard], data: { page: 'clients.reports', skin: 'legacy' }, loadComponent: () => import('./features/client-reports.page').then((m) => m.ClientReportsPage), title: 'تقارير العملاء' },
      { path: 'client-contracts', canActivate: [pageGuard], data: { page: 'clients.contracts', skin: 'legacy' }, loadComponent: () => import('./features/client-contracts.page').then((m) => m.ClientContractsPage), title: 'عقود العملاء' },
      { path: 'customers', canActivate: [pageGuard], data: { page: 'clients.customers', skin: 'legacy' }, loadComponent: () => import('./features/customers.page').then((m) => m.CustomersPage), title: 'العملاء' },
      // 7.2: فواتير ومرتجعات الموردين — التوجيه من القايمة اتقلب بموافقة البوابة (2026-11-22، page-routes)
      { path: 'withholding-notices', canActivate: [pageGuard], data: { page: 'ledger.quarterly', skin: 'legacy', bodyClass: 'module-ledger', kind: 'withholding' }, loadComponent: () => import('./features/invoice-period-report.page').then((m) => m.InvoicePeriodReportPage), title: 'إشعارات الخصم' },
      { path: 'supplier-reports', canActivate: [pageGuard], data: { page: 'ledger.reports', skin: 'legacy', bodyClass: 'module-ledger', kind: 'periodic' }, loadComponent: () => import('./features/invoice-period-report.page').then((m) => m.InvoicePeriodReportPage), title: 'تقارير الموردين' },
      { path: 'supplier-archive', canActivate: [pageGuard], data: { page: 'ledger.archive', skin: 'legacy', bodyClass: 'module-ledger' }, loadComponent: () => import('./features/supplier-archive.page').then((m) => m.SupplierArchivePage), title: 'أرشيف الموردين' },
      { path: 'suggestions', canActivate: [pageGuard], data: { page: 'ledger.categories', skin: 'legacy', bodyClass: 'module-ledger' }, loadComponent: () => import('./features/suggestions.page').then((m) => m.SuggestionsPage), title: 'الاقتراحات' },
      { path: 'supplier-invoices', canActivate: [pageGuard], data: { page: 'ledger.invoices', skin: 'legacy', bodyClass: 'module-ledger', mode: 'invoices' }, loadComponent: () => import('./features/supplier-invoices.page').then((m) => m.SupplierInvoicesPage), title: 'كل الفواتير' },
      { path: 'supplier-returns', canActivate: [pageGuard], data: { page: 'ledger.returns', skin: 'legacy', bodyClass: 'module-ledger', mode: 'returns' }, loadComponent: () => import('./features/supplier-invoices.page').then((m) => m.SupplierInvoicesPage), title: 'المرتجعات' },
      // 7.3: الدفعات وكشف الحساب — التوجيه من القايمة اتقلب بموافقة البوابة (2026-11-22، page-routes)
      { path: 'supplier-payments', canActivate: [pageGuard], data: { page: 'ledger.payments', skin: 'legacy', bodyClass: 'module-ledger' }, loadComponent: () => import('./features/supplier-payments.page').then((m) => m.SupplierPaymentsPage), title: 'الدفعات' },
      { path: 'supplier-statement', canActivate: [pageGuard], data: { page: 'ledger.suppliers', skin: 'legacy', bodyClass: 'module-ledger' }, loadComponent: () => import('./features/supplier-statement.page').then((m) => m.SupplierStatementPage), title: 'كشف حساب المورد' },
      { path: 'warehouses/inventory', canActivate: [pageGuard], data: { page: 'warehouses.home', skin: 'legacy' }, loadComponent: () => import('./features/inventory.page').then((m) => m.InventoryPage), title: 'استلام وصرف وتقييم وجرد' },
      { path: 'warehouses', canActivate: [pageGuard], data: { page: 'warehouses.home', skin: 'legacy' }, loadComponent: () => import('./features/warehouses.page').then((m) => m.WarehousesPage), title: 'المخازن' },
      { path: 'formulas', canActivate: [financeRulesGuard], loadComponent: () => import('./features/formulas.page').then((m) => m.FormulasPage), title: 'إدارة القواعد المالية' },
      { path: 'taxes', canActivate: [financeRulesGuard], loadComponent: () => import('./features/taxes.page').then((m) => m.TaxesPage), title: 'الضرائب والاستقطاعات' },
      { path: 'users', canActivate: [manageUsersGuard], data: { skin: 'legacy' }, loadComponent: () => import('./features/users.page').then((m) => m.UsersPage), title: 'المستخدمون والصلاحيات' },
      { path: 'settings', canActivate: [manageUsersGuard], data: { skin: 'legacy' }, loadComponent: () => import('./features/settings.page').then((m) => m.SettingsPage), title: 'الإعدادات العامة' },
      { path: 'approvals', loadComponent: () => import('./features/approvals.page').then((m) => m.ApprovalsPage), title: 'بانتظار اعتمادي' },
      { path: 'forbidden', component: ForbiddenPage },
      { path: '**', component: NotFoundPage },
    ],
  },
];
