/** أقسام الأرشيف المركزي اللي ليها مجلدات تلقائية. المعرّفات والمجلدات نفس السيرفر (files/folder-rules.ts)، والصلاحية بتتفرض هناك */
export type FolderKind = 'company' | 'project' | 'supplier' | 'warehouse' | 'equipment' | 'driver' | 'subcontractor' | 'safety';
export interface ArchiveSection { id: string; /** مفتاح الصفحة في القايمة */ key: string; label: string; icon: string; sub: string; kinds: readonly FolderKind[]; /** صلاحية واحدة من دول تكفي للدخول */ pages: readonly string[] }

export const ARCHIVE_SECTIONS: readonly ArchiveSection[] = [
  { id: 'company', key: 'company.docs', label: 'أرشيف الشركة', icon: '🏛️', sub: 'السجل التجاري والبطاقة الضريبية والتراخيص والعقود', kinds: ['company'], pages: ['company.docs'] },
  { id: 'projects', key: 'archive.projects', label: 'أرشيف المشاريع', icon: '🏗️', sub: 'مجلد لكل مشروع يجمع مستنداته من كل الأقسام', kinds: ['project'], pages: ['projects'] },
  { id: 'supply', key: 'archive.supply', label: 'أرشيف المخازن والموردين', icon: '🏬', sub: 'مجلد لكل مورد ولكل مخزن', kinds: ['supplier', 'warehouse'], pages: ['ledger.suppliers', 'ledger.archive', 'warehouses.home', 'warehouses.archive', 'warehouses.reports'] },
  { id: 'equipment', key: 'archive.equipment', label: 'أرشيف المعدات والحركة', icon: '🚜', sub: 'مجلد لكل معدة ولكل سائق', kinds: ['equipment', 'driver'], pages: ['equipment', 'drivers', 'archive'] },
  { id: 'subcontractors', key: 'archive.subcontractors', label: 'أرشيف مقاولي الباطن', icon: '👷', sub: 'مجلد لكل مقاول، وجواه مشاريعه', kinds: ['subcontractor'], pages: ['subcontractors.home'] },
  { id: 'safety', key: 'archive.safety', label: 'أرشيف السلامة والجودة', icon: '🦺', sub: 'تصاريح وتقارير ومخالفات كل مشروع', kinds: ['safety'], pages: ['safety.items'] },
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
};
/** كل أقسام السجل المركزي بالاسم (للفلتر) — الثلاثة الأخيرة ليها صفحات أرشيف موجودة */
export const REGISTER_SECTIONS: readonly { id: string; key: string; label: string }[] = [
  ...ARCHIVE_SECTIONS.map((s) => ({ id: s.id, key: s.key, label: s.label.replace('أرشيف ', '').replace('والموردين', 'والموردون').replace('مقاولي', 'مقاولو') })),
  { id: 'clients', key: 'clients.archive', label: 'العملاء' }, { id: 'hr', key: 'archive', label: 'الموارد البشرية' }, { id: 'accounts', key: 'accounts.archive', label: 'الحسابات' },
];
export const sectionOfFolder = (key: string): ArchiveSection | undefined => ARCHIVE_SECTIONS.find((s) => (s.kinds as readonly string[]).includes(key.split(':')[0]));
