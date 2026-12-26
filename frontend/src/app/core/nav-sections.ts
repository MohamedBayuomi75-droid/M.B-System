import { LEGACY_NAV, LegacyNavSection } from './legacy-nav';

/**
 * ترتيب أقسام الويب (طلب المستخدم 2026-12-13) فوق القايمة المولَّدة من الديسكتوب (legacy-nav ماتتعدّلش باليد).
 * الترتيب والأسماء بس: مفاتيح الصفحات (والصلاحيات) زي ما هي.
 */
const byId = new Map(LEGACY_NAV.map((s) => [s.id, s]));
const page = (key: string) => [...LEGACY_NAV.flatMap((s) => s.pages), ...WEB_ONLY_PAGES].find(([k]) => k === key)!;
const keep = (id: string, label?: string, drop: readonly string[] = []): LegacyNavSection => {
  const s = byId.get(id)!;
  return { id, label: label ?? s.label, pages: s.pages.filter(([k]) => !drop.includes(k)) };
};
/** صفحات ويب جديدة مالهاش مقابل في القايمة المولَّدة */
export const WEB_ONLY_PAGES: readonly [string, string][] = [
  ['subcontractors.home', 'مقاولي الباطن'],
  ['subcontractors.certificates', 'مستخلصات مقاولي الباطن'],
  // المحاسبة: كل تبويب بقى صفحة بمفتاحها
  ['gl.posting', 'قوالب الترحيل'],
  ['gl.opening', 'الأرصدة الافتتاحية'],
  ['gl.statements', 'القوائم المالية والمركز المالي'],
  ['gl.reconciliation', 'مطابقة الحسابات الفرعية'],
  ['reports.statements', 'كشوف الحسابات'],
  ['costs.all', 'التكاليف الشاملة'],
  // صفحات رئيسية (hubs) في المحاسبة والحسابات
  ['hub.revenue', 'الإيرادات'],
  ['hub.payments', 'المستحقات'],
  ['hub.banks', 'الخزاين والبنوك'],
  ['hub.assets', 'الأصول الثابتة وخطابات الضمان'],
  ['gl.cheques', 'الشيكات'],
  ['gl.transfers', 'التحويلات البنكية'],
  ['gl.pay', 'دفع جديد'],
  ['gl.bankrec', 'المطابقة البنكية'],
  ['hub.ledger', 'الدفتر العام'],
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
  made('warehouses', 'المخازن والموردين', SUPPLY_PAGES),
  made('subcontractors', 'مقاولي الباطن', ['subcontractors.home', 'subcontractors.certificates']),
  keep('safety'),
  { ...made('accounts', 'المحاسبة والحسابات', ACCOUNTING_PAGES), pages: ACCOUNTING_PAGES.map((k) => (k === 'expenses' ? ['expenses', 'المصاريف'] : k === 'costs' ? ['costs', 'التكاليف'] : page(k)) as [string, string]) },
  { ...keep('reports'), pages: [page('gl.statements'), ['gl.reports', 'دفتر الأستاذ وميزان المراجعة'], ...keep('reports').pages, page('reports.statements'), page('costs.all'), page('warehouses.reports')] },
  keep('archive'),
  // قوالب الترحيل ومعالجة المستندات المتخطّاة: إعدادات متقدمة، مش شغل يومي
  { ...keep('settings'), pages: [...keep('settings').pages, page('gl.posting')] },
];
