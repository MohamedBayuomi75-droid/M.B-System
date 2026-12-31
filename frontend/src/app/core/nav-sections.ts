import { ARCHIVE_SECTIONS } from './archive-sections';
import { LEGACY_NAV, LegacyNavSection } from './legacy-nav';

/**
 * ترتيب أقسام الويب (طلب المستخدم 2026-12-13) فوق القايمة المولَّدة من الديسكتوب (legacy-nav ماتتعدّلش باليد).
 * الترتيب والأسماء بس: مفاتيح الصفحات (والصلاحيات) زي ما هي.
 */
/** أسماء معتمدة بدل أسماء القايمة المولَّدة (2026-12-27): الكارت والشاشة وتبويب المتصفح بنفس الاسم */
const RENAMED: Record<string, string> = {
  backup: 'إعدادات الشركة', users: 'المستخدمون والصلاحيات', 'ledger.categories': 'الاقتراحات',
  employees: 'الموظفون', equipment: 'المعدات والمركبات', transfers: 'حركة ونقل الموارد', expenses: 'المصروفات', workerDues: 'مستحقات الأفراد والمعدات',
  'ledger.suppliers': 'الموردون', 'ledger.invoices': 'فواتير الموردين', 'clients.guarantees': 'خطابات الضمان', 'clients.comparison': 'مقارنة المقايسة بالمنفّذ', 'clients.crm': 'متابعة فرص العملاء', 'clients.archive': 'أرشيف العملاء',
  'gl.periods': 'الفترات المالية والإقفال', 'gl.treasury': 'الخزائن والبنوك والشيكات',
};
const NAMED: readonly LegacyNavSection[] = LEGACY_NAV.map((s) => ({ ...s, pages: s.pages.map(([k, l]) => [k, RENAMED[k] ?? l] as const) }));
const byId = new Map(NAMED.map((s) => [s.id, s]));
const page = (key: string) => [...NAMED.flatMap((s) => s.pages), ...WEB_ONLY_PAGES].find(([k]) => k === key)!;
const keep = (id: string, label?: string, drop: readonly string[] = []): LegacyNavSection => {
  const s = byId.get(id)!;
  return { id, label: label ?? s.label, pages: s.pages.filter(([k]) => !drop.includes(k)) };
};
/** صفحات ويب جديدة مالهاش مقابل في القايمة المولَّدة */
export const WEB_ONLY_PAGES: readonly [string, string][] = [
  ['subcontractors.home', 'مقاولو الباطن'],
  ['subcontractors.certificates', 'مستخلصات مقاولي الباطن'],
  // المحاسبة: كل تبويب بقى صفحة بمفتاحها
  ['gl.posting', 'قوالب الترحيل'],
  ['gl.opening', 'الأرصدة الافتتاحية'],
  ['gl.statements', 'القوائم المالية والمركز المالي'],
  ['gl.reconciliation', 'مطابقة الحسابات الفرعية'],
  ['reports.statements', 'كشوف الحسابات'],
  ['costs.all', 'تكاليف المشروعات والتشغيل'],
  // شاشات مجمّعة بتبويبات في المحاسبة والحسابات
  ['hub.revenue', 'الإيرادات'],
  ['hub.assets', 'الأصول الثابتة وخطابات الضمان'],
  ['gl.openItems', 'الذمم والمدفوعات (لنا وعلينا)'],
  // الأرشيف المركزي: صفحة مجلدات لكل قسم (اللي ليه مفتاح في القايمة الأصلية بيفضل بمفتاحه)
  ...ARCHIVE_SECTIONS.filter((s) => !LEGACY_NAV.some((n) => n.pages.some(([k]) => k === s.key))).map((s) => [s.key, s.label] as [string, string]),
];
/** «المخازن والموردين» (طلب المستخدم 2026-12-22): بترتيب خط سير الشغل — المورد ثم الفاتورة ثم المخزن ثم المرتجع */
const SUPPLY_PAGES = ['ledger.suppliers', 'ledger.invoices', 'warehouses.home', 'ledger.returns', 'ledger.quarterly', 'ledger.categories'];
/** قسم «المحاسبة والحسابات»: شاشات الشغل اليومي، وبعدها إعدادات الدفتر (شريط فوق الكروت). التقارير المالية في قسم التقارير */
const ACCOUNTING_PAGES = ['expenses', 'costs', 'hub.revenue', 'gl.openItems', 'workerDues', 'gl.treasury', 'hub.assets', 'gl.journals', 'gl.accounts', 'gl.costCenters', 'gl.periods', 'gl.opening', 'gl.reconciliation', 'gl.posting'];
const made = (id: string, label: string, keys: readonly string[]): LegacyNavSection => ({ id, label, pages: keys.map(page) });

export const NAV_SECTIONS: readonly LegacyNavSection[] = [
  keep('general'),
  keep('tasks', 'الاعتمادات والمهام'),
  keep('hr', undefined, ['equipment']),
  made('equipment', 'المعدات والحركة', ['equipment', 'transfers']),
  keep('clients', 'العملاء والعقود', ['projects']),
  made('projects', 'المشاريع', ['projects']),
  made('warehouses', 'المخازن والموردون', SUPPLY_PAGES),
  made('subcontractors', 'مقاولو الباطن', ['subcontractors.home', 'subcontractors.certificates']),
  keep('safety'),
  { ...made('accounts', 'المحاسبة والحسابات', ACCOUNTING_PAGES), pages: ACCOUNTING_PAGES.map((k) => (k === 'costs' ? ['costs', 'التكاليف'] : page(k)) as [string, string]) },
  { ...keep('reports'), pages: [page('gl.statements'), ['gl.reports', 'دفتر الأستاذ وميزان المراجعة'], ...keep('reports').pages, page('reports.statements'), page('costs.all'), page('warehouses.reports')] },
  { ...keep('archive'), pages: ARCHIVE_SECTIONS.map((s) => page(s.key)) },
  // 3 صفحات بس: «إعدادات الشركة» و«المستخدمون والصلاحيات» هنا، و«الضوابط والنظام» من EXTRA_PAGES
  { ...keep('settings'), pages: [page('backup'), page('users')] },
];
