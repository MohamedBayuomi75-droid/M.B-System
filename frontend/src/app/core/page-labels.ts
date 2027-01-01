import { LEGACY_NAV } from './legacy-nav';

/** أسماء الصفحات بنفس الواجهة القديمة (pages-users.js userPermsMatrixHtml)، والباقي من قايمة الأقسام */
const LABELS: Record<string, string> = {
  dashboard: 'لوحة المتابعة', employees: 'الموظفون', workers: 'العمال', supervisors: 'المشرفون', drivers: 'السائقون',
  equipment: 'المعدات والمركبات', projects: 'المشاريع', attendance: 'حضور الموظفين', workerAttendance: 'اليوميات',
  workerDues: 'الذمم والمدفوعات: الأفراد والمعدات', expenses: 'المصروفات', leaves: 'الإجازات', payroll: 'الرواتب', reports: 'تقارير الموارد البشرية',
  archive: 'أرشيف الموارد البشرية', backup: 'إعدادات الشركة', users: 'المستخدمون والصلاحيات', departments: 'الأقسام', permits: 'التصاريح',
  'ledger.dashboard': 'الموردون: لوحة المتابعة', 'ledger.suppliers': 'الموردون: الموردون', 'ledger.invoices': 'الموردون: الفواتير',
  'ledger.payments': 'الذمم والمدفوعات: الموردون', 'ledger.categories': 'الموردون: الاقتراحات', 'ledger.quarterly': 'الموردون: إشعارات الخصم',
  'ledger.reports': 'الموردون: التقارير', 'ledger.archive': 'الموردون: الأرشيف', 'ledger.returns': 'الموردون: المرتجعات',
  'general.overview': 'نظرة عامة', 'tasks.my': 'مهامي', 'clients.dashboard': 'العملاء: لوحة المتابعة', 'clients.customers': 'العملاء',
  'clients.workSurveys': 'أعمال الحصر', 'clients.boqs': 'المقايسات', 'clients.contracts': 'العقود', 'clients.invoices': 'المستخلصات', 'clients.guarantees': 'خطابات الضمان', 'clients.comparison': 'مقارنة المقايسة بالمنفّذ',
  'clients.crm': 'متابعة فرص العملاء', 'clients.collections': 'الإيرادات', 'clients.accounts': 'حسابات العملاء', 'clients.reports': 'تقارير العملاء والمشاريع',
  'clients.archive': 'أرشيف العملاء', 'warehouses.home': 'المخازن', 'warehouses.reports': 'تقارير المخازن', 'reports.all': 'التقارير الشاملة', 'warehouses.archive': 'أرشيف المخازن', 'accounts.archive': 'أرشيف الحسابات', 'company.docs': 'أرشيف الشركة', 'accounts.reports': 'تقارير الحسابات', 'subcontractors.home': 'مقاولو الباطن', 'safety.items': 'السلامة والجودة',
  'gl.accounts': 'المحاسبة — دليل الحسابات', 'gl.costCenters': 'المحاسبة — مراكز التكلفة', 'gl.periods': 'المحاسبة — الفترات المالية والإقفال', 'gl.journals': 'المحاسبة — القيود اليومية', 'gl.treasury': 'المحاسبة — الخزائن والبنوك', 'gl.assets': 'المحاسبة — الأصول الثابتة والإهلاك', 'gl.reports': 'المحاسبة — التقارير المالية', 'gl.posting': 'المحاسبة — قوالب الترحيل', 'gl.opening': 'المحاسبة — الأرصدة الافتتاحية', 'gl.statements': 'المحاسبة — القوائم المالية', 'gl.reconciliation': 'المحاسبة — مطابقة الحسابات الفرعية', 'gl.activation': 'المحاسبة — بوابة التفعيل', 'reports.statements': 'التقارير — كشوف الحسابات',
};
const NAV_LABEL = new Map(LEGACY_NAV.flatMap((s) => s.pages.map(([k, l]) => [k, l] as const)));
export const pageLabel = (k: string): string => LABELS[k] ?? NAV_LABEL.get(k) ?? k;
