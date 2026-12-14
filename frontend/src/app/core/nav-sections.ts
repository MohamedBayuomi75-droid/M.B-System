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
];
/** صفحات اتجمعت في قسم «الفواتير» (طلب المستخدم 2026-12-14) */
const INVOICE_PAGES = ['ledger.invoices', 'ledger.returns', 'ledger.quarterly'];
const made = (id: string, label: string, keys: readonly string[]): LegacyNavSection => ({ id, label, pages: keys.map(page) });

export const NAV_SECTIONS: readonly LegacyNavSection[] = [
  keep('general'),
  keep('tasks', 'الاعتمادات والمهام'),
  keep('hr', undefined, ['equipment']),
  made('equipment', 'المعدات والحركة', ['equipment', 'transfers']),
  keep('clients', 'العملاء والعقود', ['projects']),
  made('projects', 'المشاريع', ['projects']),
  made('invoices', 'الفواتير', [...INVOICE_PAGES, 'subcontractors.certificates']),
  { id: 'suppliers', label: 'الموردين ومقاولي الباطن', pages: ['ledger.suppliers', 'subcontractors.home'].map(page) },
  keep('warehouses'),
  keep('safety'),
  keep('accounts'),
  keep('gl'),
  keep('reports'),
  keep('archive'),
  keep('settings'),
];
