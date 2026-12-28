/**
 * المصدر الوحيد لمفاتيح الصفحات وقوالب الأدوار (UNIFIED-WEB-PLAN §2.4).
 * منقول من renderer/core/permissions.js (HR_PAGES + roleTemplates). اختبار roles.spec.ts بيتأكد
 * إن الصفحات والأدوار المشتركة مطابقة للديسكتوب حرفيًا لحد ما الواجهة القديمة تقرا من GET /api/me.
 * أي صفحة جديدة في الواجهة لازم تتضاف هنا الأول.
 */

export const PAGES = [
  // HR (بدون بادئة)
  'dashboard', 'employees', 'workers', 'supervisors', 'equipment', 'projects', 'drivers', 'transfers', 'performance', 'departments',
  'attendance', 'workerAttendance', 'workerDues', 'expenses', 'costs', 'leaves', 'payroll', 'reports', 'archive', 'backup', 'users',
  // دفتر الموردين
  'ledger.dashboard', 'ledger.suppliers', 'ledger.invoices', 'ledger.returns', 'ledger.payments', 'ledger.categories', 'ledger.quarterly', 'ledger.reports', 'ledger.archive',
  // عام + العملاء والمشاريع
  'general.overview', 'tasks.my', 'clients.dashboard', 'clients.customers', 'clients.workSurveys', 'clients.boqs', 'clients.contracts', 'clients.invoices',
  'clients.guarantees', 'clients.comparison', 'clients.crm', 'clients.collections', 'clients.accounts', 'clients.reports', 'clients.archive',
  // المخازن + الحسابات
  'warehouses.home', 'warehouses.reports', 'accounts.reports', 'warehouses.archive', 'accounts.archive', 'reports.all',
  // مقاولي الباطن (تصميم 2026-12-14) — شاشة جديدة بس
  'subcontractors.home',
  // السلامة والجودة (المرحلة 9، DEC-0146) — شاشة جديدة بس
  'safety.items',
  // المحاسبة العامة (المرحلة 10، DEC-0148) — شاشات جديدة بس
  'gl.accounts', 'gl.costCenters', 'gl.periods', 'gl.journals', 'gl.treasury', 'gl.reports',
  // المحاسبة 1: كل تبويب بقى صفحة بمفتاحها؛ بيورث صلاحية الصفحة الأم لحد ما المدير يخصّصه (GL_PAGE_PARENT)
  'gl.posting', 'gl.opening', 'gl.statements', 'gl.reconciliation', 'gl.activation', 'gl.assets',
  // كشوف الحسابات الموحّدة (صفحة قراءة بس؛ كل endpoint بيفرض صلاحيته)
  'reports.statements',
  // مستندات الشركة الرسمية والتراخيص (الأرشيف المركزي، المرحلة 2)
  'company.docs',
] as const;
/** مفتاح الصفحة الجديدة ← الصفحة الأم اللي بيورث منها لو مفيش تخصيص للمستخدم (يعني محدش بيفقد وصول ولا بياخد زيادة) */
export const GL_PAGE_PARENT: Record<string, string> = { 'gl.posting': 'gl.journals', 'gl.opening': 'gl.journals', 'gl.assets': 'gl.journals', 'gl.statements': 'gl.reports', 'gl.reconciliation': 'gl.reports', 'reports.statements': 'accounts.reports' };

export type PageKey = (typeof PAGES)[number];
export const PAGE_ACTIONS = ['view', 'add', 'edit', 'delete'] as const;
export type PageAction = (typeof PAGE_ACTIONS)[number];
export type PagePerm = Record<PageAction, boolean>;

export interface Permissions {
  editData: boolean;
  deleteData: boolean;
  manageUsers: boolean;
  pages: Record<string, PagePerm>;
}

export const ROLE_KEYS = ['admin', 'hr', 'viewer', 'payroll', 'clientsSales', 'clientsAccounts', 'clientsProjects', 'warehouse', 'ledgerAccountant', 'projectManager', 'safetyQuality', 'glAccountant', 'financeManager', 'custom'] as const;
export type RoleKey = (typeof ROLE_KEYS)[number];

export const ROLE_LABELS: Record<RoleKey, string> = {
  admin: 'مدير النظام',
  hr: 'موارد بشرية',
  payroll: 'رواتب ومستحقات',
  viewer: 'عرض فقط',
  clientsSales: 'عملاء: مبيعات وعقود',
  clientsAccounts: 'عملاء: محاسب مستخلصات وتحصيل',
  clientsProjects: 'عملاء: مدير مشاريع',
  warehouse: 'أمين مخازن',
  ledgerAccountant: 'محاسب دفتر الموردين',
  projectManager: 'مدير مشروع (مشاريعه بس)',
  safetyQuality: 'سلامة وجودة (مشاريعه بس)',
  glAccountant: 'محاسب (المحاسبة العامة)',
  financeManager: 'مدير مالي',
  custom: 'مخصّص',
};

const perm = (view: boolean, add = false, edit = false, del = false): PagePerm => ({ view, add, edit, delete: del });

function allPages(view: boolean, add: boolean, edit: boolean, del: boolean): Record<string, PagePerm> {
  const o: Record<string, PagePerm> = {};
  for (const p of PAGES) o[p] = perm(view, add, edit, del);
  return o;
}

function clientsRole(full: string[], viewOnly: string[]): Permissions {
  const p = allPages(false, false, false, false);
  for (const k of ['dashboard', 'general.overview', 'tasks.my']) p[k] = perm(true);
  for (const k of PAGES.filter((x) => x.startsWith('clients.'))) {
    const f = full.includes(k);
    p[k] = { view: f || viewOnly.includes(k) || viewOnly.includes('*'), add: f, edit: f, delete: false };
  }
  p.projects = full.includes('projects') ? perm(true, true, true, false) : perm(true);
  return { editData: true, deleteData: false, manageUsers: false, pages: p };
}

/** وحدة كاملة (بدون حذف) + صفحات عامة للعرض — للأدوار الجديدة في الويب */
function unitRole(prefix: string): Permissions {
  const p = allPages(false, false, false, false);
  for (const k of ['dashboard', 'general.overview', 'tasks.my', 'projects']) p[k] = perm(true);
  for (const k of PAGES.filter((x) => x.startsWith(prefix))) p[k] = perm(true, true, true, false);
  return { editData: true, deleteData: false, manageUsers: false, pages: p };
}

/**
 * مدير مشروع (قرار §8): بيشوف ويشغّل مشاريعه بس — النطاق الفعلي من users.project_scope (إجباري للدور ده،
 * والفلترة على مستوى الصفوف في A3). مفيش رواتب ولا بيانات موظفين ولا دفتر موردين ولا مستخدمين ولا حذف.
 */
function projectManagerRole(): Permissions {
  const p = allPages(false, false, false, false);
  const view = ['dashboard', 'general.overview', 'tasks.my', 'projects', 'workers', 'supervisors', 'equipment', 'drivers', 'costs',
    'clients.dashboard', 'clients.contracts', 'clients.invoices', 'clients.reports', 'warehouses.home'];
  const work = ['workerAttendance', 'transfers', 'expenses', 'clients.workSurveys', 'clients.boqs', 'safety.items'];
  for (const k of view) p[k] = perm(true);
  for (const k of work) p[k] = perm(true, true, true, false);
  p.projects = perm(true, false, true, false);
  return { editData: true, deleteData: false, manageUsers: false, pages: p };
}

/** سلامة وجودة (DEC-0146 د-6): بيسجّل ويقفل بنود السلامة والجودة في مشاريعه، وبيشوف المشاريع والعمال والمعدات (للربط) */
function safetyQualityRole(): Permissions {
  const p = allPages(false, false, false, false);
  for (const k of ['dashboard', 'general.overview', 'tasks.my', 'projects', 'workers', 'supervisors', 'equipment', 'drivers']) p[k] = perm(true);
  p['safety.items'] = perm(true, true, true, false);
  return { editData: true, deleteData: false, manageUsers: false, pages: p };
}

/** المحاسبة العامة (DEC-0148 د-14): المحاسب بينشئ ويراجع (الدليل ومراكز التكلفة والقيود والخزاين)، وبيشوف الفترات والتقارير؛
 *  المدير المالي كل صفحات المحاسبة (وقفل الفترات والاعتماد والترحيل). الاتنين بيشوفوا المشاريع والموردين والمستحقات والتكاليف (مصادر القيود). */
const GL_SOURCES = ['dashboard', 'general.overview', 'tasks.my', 'projects', 'costs', 'expenses', 'workerDues', 'ledger.dashboard', 'ledger.suppliers', 'ledger.invoices', 'ledger.returns', 'ledger.payments',
  'clients.customers', 'clients.collections', 'clients.accounts', 'warehouses.home', 'accounts.reports', 'accounts.archive'];
function glRole(manager: boolean): Permissions {
  const p = allPages(false, false, false, false);
  for (const k of GL_SOURCES) if (k in p) p[k] = perm(true);
  for (const k of ['gl.accounts', 'gl.costCenters', 'gl.journals', 'gl.treasury']) p[k] = perm(true, true, true, manager);
  for (const k of ['gl.periods', 'gl.reports']) p[k] = manager ? perm(true, true, true, false) : perm(true);
  for (const [k, parent] of Object.entries(GL_PAGE_PARENT)) p[k] = { ...p[parent] };
  // خطابات الضمان (الدفعة 5.1): الاتنين بيسجّلوا ويعدّلوا؛ والمدير المالي بيعتمد كمان (client-guarantees.guards)، واللي سجّل الحركة مايعتمدهاش
  p['clients.guarantees'] = perm(true, true, true, false);
  // مستندات الشركة الرسمية: المدير المالي بيضيف ويحدّث؛ النقل للسلة للأدمن
  if (manager) p['company.docs'] = perm(true, true, true, false);
  // بوابة التفعيل (في الإعدادات): المدير المالي بس (والأدمن) — مش بتتوارث من الفترات
  p['gl.activation'] = manager ? perm(true, true, true, false) : perm(false);
  return { editData: true, deleteData: manager, manageUsers: false, pages: p };
}

/** الأدوار اللي لازم يكون لها نطاق مشاريع (project_scope) مش فاضي */
export const ROLES_REQUIRING_PROJECT_SCOPE: readonly RoleKey[] = ['projectManager', 'safetyQuality'];

function build(): Record<RoleKey, Permissions> {
  const hrPages = allPages(true, true, true, true);
  hrPages.backup = perm(true);
  hrPages.users = perm(false);
  // قرار المستخدم 2026-12-13 (جدول الأقسام): الموارد البشرية في صفحاتها + تقارير الحسابات للعرض. مفيش موردين ولا عملاء ولا مخازن ولا سلامة ولا محاسبة عامة ولا تكاليف مشاريع
  for (const k of PAGES) if (k === 'costs' || k === 'reports.all' || k === 'accounts.archive' || k === 'company.docs' || ['ledger.', 'clients.', 'warehouses.', 'safety.', 'gl.', 'subcontractors.'].some((x) => k.startsWith(x))) hrPages[k] = perm(false);
  hrPages['accounts.reports'] = perm(true);
  hrPages['reports.statements'] = { ...hrPages['accounts.reports'] }; // بيورث من الأم زي باقي المفاتيح الجديدة

  const payrollPages = allPages(false, false, false, false);
  // 12.8 (قرار المستخدم 2026-12-06): «اليوميات» اتضافت للدور (عرض وإضافة وتعديل، من غير حذف) — المحاسب هو اللي بيسجّلها
  for (const k of ['dashboard', 'employees', 'payroll', 'supervisors', 'reports', 'leaves', 'projects', 'workers', 'workerDues', 'expenses', 'costs', 'workerAttendance']) {
    const w = k === 'payroll' || k === 'leaves' || k === 'workerAttendance';
    payrollPages[k] = perm(true, w, w, false);
  }
  const viewer: Permissions = { editData: false, deleteData: false, manageUsers: false, pages: allPages(true, false, false, false) };
  viewer.pages['gl.activation'] = perm(false); // بوابة التفعيل للمدير المالي والأدمن بس
  viewer.pages['company.docs'] = perm(false); // أوراق الشركة الرسمية للمدير المالي والأدمن بس
  return {
    admin: { editData: true, deleteData: true, manageUsers: true, pages: allPages(true, true, true, true) },
    hr: { editData: true, deleteData: true, manageUsers: false, pages: hrPages },
    viewer,
    payroll: { editData: true, deleteData: false, manageUsers: false, pages: payrollPages },
    clientsSales: clientsRole(['clients.customers', 'clients.crm', 'clients.workSurveys', 'clients.boqs', 'clients.contracts', 'clients.comparison'], ['*']),
    clientsAccounts: clientsRole(['clients.invoices', 'clients.collections', 'clients.accounts', 'clients.guarantees'], ['*']),
    clientsProjects: clientsRole(['projects', 'clients.workSurveys', 'clients.boqs', 'clients.comparison', 'clients.guarantees'], ['*']),
    warehouse: unitRole('warehouses.'),
    ledgerAccountant: unitRole('ledger.'),
    projectManager: projectManagerRole(),
    safetyQuality: safetyQualityRole(),
    glAccountant: glRole(false),
    financeManager: glRole(true),
    // «مخصّص»: الأساس عرض فقط، والصلاحيات الفعلية من user_permissions
    custom: { ...viewer, pages: allPages(false, false, false, false) },
  };
}

/** نسخة جديدة في كل نداء (عشان محدش يعدّل القالب المشترك بالغلط) */
export function roleTemplates(): Record<RoleKey, Permissions> {
  return build();
}

export function isRoleKey(x: unknown): x is RoleKey {
  return typeof x === 'string' && (ROLE_KEYS as readonly string[]).includes(x);
}
export function isPageKey(x: unknown): x is PageKey {
  return typeof x === 'string' && (PAGES as readonly string[]).includes(x);
}
