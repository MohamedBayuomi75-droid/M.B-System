/** أقسام الأرشيف المركزي ومجلداتها. المعرّفات والمجلدات نفس السيرفر (files/folder-rules.ts)، والصلاحية بتتفرض هناك */
export type FolderKind = 'company' | 'project' | 'supplier' | 'warehouse' | 'equipment' | 'driver' | 'subcontractor' | 'safety'
  | 'item' | 'wh-moves' | 'wh-docs' | 'customer' | 'employee' | 'supervisor' | 'worker' | 'acc-exp' | 'acc-rev' | 'acc-tax' | 'acc-docs';
export interface ArchiveSection { id: string; /** مفتاح الصفحة في القايمة */ key: string; label: string; icon: string; sub: string; kinds: readonly FolderKind[]; /** صلاحية واحدة من دول تكفي للدخول */ pages: readonly string[] }

export const ARCHIVE_SECTIONS: readonly ArchiveSection[] = [
  { id: 'company', key: 'company.docs', label: 'أرشيف الشركة', icon: '🏛️', sub: 'السجل التجاري والبطاقة الضريبية والتراخيص والعقود', kinds: ['company'], pages: ['company.docs'] },
  { id: 'projects', key: 'archive.projects', label: 'أرشيف المشاريع', icon: '🏗️', sub: 'مجلد لكل مشروع يجمع مستنداته من كل الأقسام', kinds: ['project'], pages: ['projects'] },
  { id: 'supply', key: 'archive.supply', label: 'أرشيف المخازن والموردين', icon: '🏬', sub: 'مجلد لكل مورد ومخزن وصنف، ومجلدات تنشئها بنفسك', kinds: ['supplier', 'warehouse', 'item', 'wh-moves', 'wh-docs'], pages: ['ledger.suppliers', 'ledger.archive', 'warehouses.home', 'warehouses.archive', 'warehouses.reports'] },
  { id: 'equipment', key: 'archive.equipment', label: 'أرشيف المعدات والحركة', icon: '🚜', sub: 'مجلد لكل معدة ولكل سائق', kinds: ['equipment', 'driver'], pages: ['equipment', 'drivers', 'archive'] },
  { id: 'subcontractors', key: 'archive.subcontractors', label: 'أرشيف مقاولي الباطن', icon: '👷', sub: 'مجلد لكل مقاول، وجواه مشاريعه', kinds: ['subcontractor'], pages: ['subcontractors.home'] },
  { id: 'safety', key: 'archive.safety', label: 'أرشيف السلامة والجودة', icon: '🦺', sub: 'تصاريح وتقارير ومخالفات كل مشروع', kinds: ['safety'], pages: ['safety.items'] },
  { id: 'clients', key: 'clients.archive', label: 'أرشيف العملاء', icon: '🤝', sub: 'مجلد لكل عميل بعقوده ومستخلصاته وضماناته', kinds: ['customer'], pages: ['clients.archive'] },
  { id: 'hr', key: 'archive', label: 'أرشيف الموارد البشرية', icon: '👥', sub: 'مجلد لكل موظف ومشرف وعامل', kinds: ['employee', 'supervisor', 'worker'], pages: ['archive'] },
  { id: 'accounts', key: 'accounts.archive', label: 'أرشيف الحسابات', icon: '🧮', sub: 'مجلدات تنشئها للمصروفات والإيرادات والضرائب', kinds: ['acc-exp', 'acc-rev', 'acc-tax', 'acc-docs'], pages: ['accounts.archive'] },
];
/** نوع المجلد: اسمه في التبويب، وأيقونته، والصلاحيات اللي بتفتحه */
export const FOLDER_KIND: Record<FolderKind, { label: string; icon: string; pages: readonly string[] }> = {
  company: { label: 'مستندات الشركة', icon: '📁', pages: ['company.docs'] },
  project: { label: 'المشاريع', icon: '🏗️', pages: ['projects'] },
  supplier: { label: 'الموردون', icon: '🚚', pages: ['ledger.suppliers', 'ledger.archive'] },
  warehouse: { label: 'المخازن', icon: '🏬', pages: ['warehouses.home', 'warehouses.archive', 'warehouses.reports'] },
  equipment: { label: 'المعدات والمركبات', icon: '🚜', pages: ['equipment'] },
  driver: { label: 'السائقون', icon: '🚗', pages: ['drivers', 'archive'] },
  subcontractor: { label: 'مقاولو الباطن', icon: '👷', pages: ['subcontractors.home'] },
  safety: { label: 'السلامة والجودة', icon: '🦺', pages: ['safety.items'] },
  item: { label: 'الأصناف', icon: '📦', pages: ['warehouses.archive'] }, 'wh-moves': { label: 'حركات وفواتير المخازن', icon: '🔄', pages: ['warehouses.archive'] }, 'wh-docs': { label: 'مستندات عامة', icon: '🗂️', pages: ['warehouses.archive'] },
  customer: { label: 'العملاء', icon: '🤝', pages: ['clients.archive'] },
  employee: { label: 'الموظفون', icon: '👔', pages: ['archive'] }, supervisor: { label: 'المشرفون', icon: '👷', pages: ['archive'] }, worker: { label: 'العمال', icon: '🧑‍🔧', pages: ['archive'] },
  'acc-exp': { label: 'المصروفات والتكاليف', icon: '🧮', pages: ['accounts.archive'] }, 'acc-rev': { label: 'الإيرادات والتحصيلات', icon: '💰', pages: ['accounts.archive'] },
  'acc-tax': { label: 'الضرائب والإقرارات', icon: '🏛️', pages: ['accounts.archive'] }, 'acc-docs': { label: 'مستندات عامة', icon: '🗂️', pages: ['accounts.archive'] },
};
/** كل أقسام السجل المركزي بالاسم (للفلتر) */
export const REGISTER_SECTIONS: readonly { id: string; key: string; label: string }[] =
  ARCHIVE_SECTIONS.map((s) => ({ id: s.id, key: s.key, label: s.label.replace('أرشيف ', '').replace('والموردين', 'والموردون').replace('مقاولي', 'مقاولو') }));
export const sectionOfFolder = (key: string): ArchiveSection | undefined => ARCHIVE_SECTIONS.find((s) => (s.kinds as readonly string[]).includes(key.split(':')[0]));
