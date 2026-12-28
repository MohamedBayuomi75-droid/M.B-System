import { DocPrefix } from './doc-prefix';

/** مجلدات الأرشيف المركزي: الأقسام وأنواع المجلدات والتقسيم جوه المجلد (بيانات ثابتة ودوال نقية) */
export const COMPANY_FOLDERS = [
  { id: 'register', label: 'السجل التجاري' }, { id: 'tax-card', label: 'البطاقة الضريبية' }, { id: 'union', label: 'اتحاد المقاولين' },
  { id: 'vat', label: 'القيمة المضافة' }, { id: 'leases', label: 'عقود الإيجار' }, { id: 'licences', label: 'التراخيص' }, { id: 'other', label: 'مستندات أخرى' },
] as const;
export const SAFETY_FOLDERS = [{ id: 'permits', label: 'التصاريح' }, { id: 'reports', label: 'التقارير' }, { id: 'violations', label: 'المخالفات' }] as const;
/** بند السلامة ← التقسيم بتاعه: الحوادث وعدم المطابقة والإجراءات التصحيحية مخالفات، والباقي تقارير */
export const safetySubOf = (kind: string) => (['incident', 'ncr', 'car'].includes(kind) ? 'violations' : 'reports');

export const FOLDER_KINDS = ['company', 'project', 'supplier', 'warehouse', 'equipment', 'driver', 'subcontractor', 'safety'] as const;
export type FolderKind = (typeof FOLDER_KINDS)[number];
/** الصفحات اللي أي واحدة منها تفتح نوع المجلد (المستندات جواه بتتفلتر كمان بصلاحية سجلها) */
export const KIND_PAGES: Record<FolderKind, readonly string[]> = {
  company: ['company.docs'], project: ['projects'], supplier: ['ledger.suppliers', 'ledger.archive'], warehouse: ['warehouses.home', 'warehouses.archive', 'warehouses.reports'],
  equipment: ['equipment'], driver: ['drivers', 'archive'], subcontractor: ['subcontractors.home'], safety: ['safety.items'],
};
export const KIND_COLLECTION: Partial<Record<FolderKind, string>> = {
  project: 'projects', safety: 'projects', supplier: 'ledger.suppliers', warehouse: 'warehouses.locations', equipment: 'equipment', driver: 'drivers',
};

export const SECTION_IDS = ['company', 'projects', 'supply', 'equipment', 'subcontractors', 'safety', 'clients', 'hr', 'accounts'] as const;
export type SectionId = (typeof SECTION_IDS)[number];
/** الأقسام: مجلدات تلقائية (`kinds`) أو صفحة أرشيف موجودة (`page`). العدد = مستندات البادئة ومعاها اللي في المجلدات */
export const SECTIONS: readonly { id: SectionId; prefix: DocPrefix; kinds: readonly FolderKind[]; page?: string }[] = [
  { id: 'company', prefix: 'CO', kinds: ['company'] }, { id: 'projects', prefix: 'PRJ', kinds: ['project'] }, { id: 'supply', prefix: 'SUP', kinds: ['supplier', 'warehouse'] },
  { id: 'equipment', prefix: 'EQP', kinds: ['equipment', 'driver'] }, { id: 'subcontractors', prefix: 'SUB', kinds: ['subcontractor'] }, { id: 'safety', prefix: 'HSE', kinds: ['safety'] },
  { id: 'clients', prefix: 'CLI', kinds: [], page: 'clients.archive' }, { id: 'hr', prefix: 'HR', kinds: [], page: 'archive' }, { id: 'accounts', prefix: 'ACC', kinds: [], page: 'accounts.archive' },
];
export const PREFIX_LABEL: Record<DocPrefix, string> = {
  CO: 'الشركة', PRJ: 'المشروع', ACC: 'الحسابات', SUP: 'المخازن والموردون', SUB: 'مقاولو الباطن', EQP: 'المعدات والحركة', HR: 'الموارد البشرية', CLI: 'العملاء', HSE: 'السلامة والجودة',
};

/** نوع السجل الأصلي بالعربي */
const SOURCE: Record<string, string> = {
  'company.docs': 'مستند شركة', 'safety.docs': 'مستند سلامة', 'safety.items': 'بند سلامة وجودة', 'project-steps': 'خطوة مشروع', projects: 'مشروع', projectDaily: 'يومية مشروع', projectPlans: 'خطة مشروع',
  sites: 'موقع', transfers: 'نقل موارد', resourceTransfers: 'نقل موارد', customCards: 'كارت', 'gl-journals': 'قيد يومية', 'general-expenses': 'مصروف', expenses: 'مصروف', supervisorExpenses: 'مصروف مشرف', costs: 'تكلفة',
  'fixed-assets': 'أصل ثابت', payments: 'دفعة', workerPayments: 'دفعة عامل', supervisorPayments: 'دفعة مشرف', 'ledger.suppliers': 'مورد', 'ledger.invoices': 'فاتورة مورد', 'ledger.payments': 'دفعة مورد', 'ledger.archiveFolders': 'مجلد أرشيف',
  'warehouses.locations': 'مخزن', 'warehouses.items': 'صنف', 'warehouses.movements': 'حركة مخزن', 'warehouses.stocktakes': 'جرد', 'warehouses.archiveFolders': 'مجلد أرشيف المخازن', 'stock.adjustments': 'تسوية مخزن', 'accounts.archiveFolders': 'مجلد أرشيف الحسابات',
  equipment: 'معدة', equipmentDaily: 'تشغيل معدة', equipmentLogs: 'تشغيل معدة', fuelLogs: 'وقود', licenseExpenses: 'مصروف ترخيص', employees: 'موظف', supervisors: 'مشرف', workers: 'عامل', drivers: 'سائق', personDocuments: 'مستند شخص',
  leaves: 'إجازة', payroll: 'مرتبات', performanceReviews: 'تقييم أداء', employeePenalties: 'جزاء', workerPenalties: 'جزاء', resignedArchive: 'ملف مستقيل', dailyTasks: 'مهمة', followUps: 'متابعة',
  subcontractors: 'مقاول باطن', 'subcontractor-contracts': 'عقد مقاول باطن', 'subcontractor-certificates': 'مستخلص مقاول باطن', 'subcontractor-payments': 'دفعة مقاول باطن', 'clients.customers': 'عميل',
  'client-contracts': 'عقد عميل', 'client-certificates': 'مستخلص عميل', 'client-collections': 'تحصيل', 'client-guarantees': 'خطاب ضمان صادر', 'received-guarantees': 'خطاب ضمان وارد', 'client-boqs': 'مقايسة', 'client-surveys': 'حصر أعمال',
};
export const sourceLabel = (collection: string) => SOURCE[collection] ?? 'سجل';

/** تقسيم مستندات المورد والمخزن والمعدة والسائق: أوراقه نفسها أو حركاته */
const OWN = new Set(['ledger.suppliers', 'warehouses.locations', 'warehouses.archiveFolders', 'equipment', 'drivers', 'personDocuments', 'subcontractors']);
const SUPPLIER_SUBS: Record<string, string> = { 'ledger.invoices': 'invoices', 'ledger.payments': 'payments' };
export function partySubOf(kind: FolderKind, collection: string): string {
  if (OWN.has(collection)) return 'papers';
  return (kind === 'supplier' && SUPPLIER_SUBS[collection]) || 'moves';
}
export const PARTY_SUBS: Partial<Record<FolderKind, readonly { id: string; label: string }[]>> = {
  supplier: [{ id: 'papers', label: 'أوراق المورد' }, { id: 'invoices', label: 'الفواتير' }, { id: 'payments', label: 'الدفعات' }, { id: 'moves', label: 'مستندات تانية' }],
  warehouse: [{ id: 'papers', label: 'أوراق المخزن' }, { id: 'moves', label: 'الحركات والتسويات' }],
  equipment: [{ id: 'papers', label: 'أوراق المعدة' }, { id: 'moves', label: 'التشغيل والمصروفات' }],
  driver: [{ id: 'papers', label: 'أوراق السائق' }, { id: 'moves', label: 'التشغيل والوقود' }],
};
