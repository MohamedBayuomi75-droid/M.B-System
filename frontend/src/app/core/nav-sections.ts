import { ARCHIVE_SECTIONS } from './archive-sections';
import { LEGACY_NAV, LegacyNavSection } from './legacy-nav';

/**
 * ترتيب أقسام الويب (طلب المستخدم 2026-12-13) فوق القايمة المولَّدة من الديسكتوب (legacy-nav ماتتعدّلش باليد).
 * الترتيب والأسماء بس: مفاتيح الصفحات (والصلاحيات) زي ما هي.
 */
/** أسماء معتمدة بدل أسماء القايمة المولَّدة (2026-12-27): الكارت والشاشة وتبويب المتصفح بنفس الاسم */
const RENAMED: Record<string, string> = {
  employees: 'الموظفون', equipment: 'المعدات والمركبات', transfers: 'حركة ونقل الموارد', expenses: 'المصروفات', workerDues: 'مستحقات الأفراد والمعدات',
  'ledger.suppliers': 'الموردون', 'ledger.invoices': 'فواتير الموردين', 'clients.guarantees': 'خطابات الضمان', 'clients.comparison': 'مقارنة المقايسة بالمنفّذ', 'clients.crm': 'متابعة فرص العملاء', 'clients.archive': 'أرشيف العملاء',
  'gl.periods': 'الفترات المالية والإقفال', 'gl.treasury': 'أرصدة الخزائن والبنوك',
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
  // صفحات رئيسية (hubs) في المحاسبة والحسابات
  ['hub.revenue', 'الإيرادات'],
  ['hub.payments', 'المستحقات'],
  ['hub.banks', 'الخزائن والبنوك'],
  ['hub.assets', 'الأصول الثابتة وخطابات الضمان'],
  ['gl.cheques', 'الشيكات'],
  ['gl.transfers', 'التحويلات البنكية'],
  ['gl.pay', 'دفع جديد'],
  ['gl.bankrec', 'المطابقة البنكية'],
  ['hub.ledger', 'الدفتر العام'],
  // الأرشيف المركزي: صفحة مجلدات لكل قسم
  ...ARCHIVE_SECTIONS.map((s) => [s.key, s.label] as [string, string]),
];
/** «المخازن والموردين» (طلب المستخدم 2026-12-22): بترتيب خط سير الشغل — المورد ثم الفاتورة ثم المخزن ثم المرتجع */
const SUPPLY_PAGES = ['ledger.suppliers', 'ledger.invoices', 'warehouses.home', 'ledger.returns', 'ledger.quarterly'];
/** قسم «المحاسبة والحسابات»: الدفتر العام ثم الحسابات الفرعية (المستحقات والدفعات والمصاريف والتكاليف والإيرادات). التقارير المالية في قسم التقارير */
const ACCOUNTING_PAGES = ['expenses', 'costs', 'hub.revenue', 'hub.payments', 'hub.banks', 'hub.assets', 'gl.journals', 'hub.ledger'];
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
  // مجلدات الأقسام الأول، وبعدها صفحات الأرشيف اللي ليها شاشتها
  { ...keep('archive'), pages: [...ARCHIVE_SECTIONS.map((s) => page(s.key)), ...['clients.archive', 'archive', 'accounts.archive', 'ledger.archive', 'warehouses.archive'].map(page)] },
  // قوالب الترحيل ومعالجة المستندات المتخطّاة: إعدادات متقدمة، مش شغل يومي
  { ...keep('settings'), pages: [...keep('settings').pages, page('gl.posting')] },
];
