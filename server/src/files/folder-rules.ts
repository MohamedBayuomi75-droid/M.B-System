import { DocPrefix } from './doc-prefix';

/** مجلدات الأرشيف المركزي: الأقسام وأنواع المجلدات والتقسيم جوه المجلد (بيانات ثابتة ودوال نقية) */
export const COMPANY_FOLDERS = [
  { id: 'register', label: 'السجل التجاري' }, { id: 'tax-card', label: 'البطاقة الضريبية' }, { id: 'union', label: 'اتحاد المقاولين' },
  { id: 'vat', label: 'القيمة المضافة' }, { id: 'leases', label: 'عقود الإيجار' }, { id: 'licences', label: 'التراخيص' }, { id: 'other', label: 'مستندات أخرى' },
] as const;
export const SAFETY_FOLDERS = [{ id: 'permits', label: 'التصاريح' }, { id: 'reports', label: 'التقارير' }, { id: 'violations', label: 'المخالفات' }] as const;
/** بند السلامة ← التقسيم بتاعه: الحوادث وعدم المطابقة والإجراءات التصحيحية مخالفات، والباقي تقارير */
export const safetySubOf = (kind: string) => (['incident', 'ncr', 'car'].includes(kind) ? 'violations' : 'reports');

export const FOLDER_KINDS = ['company', 'project', 'supplier', 'warehouse', 'equipment', 'driver', 'subcontractor', 'safety',
  'item', 'wh-moves', 'wh-docs', 'customer', 'employee', 'supervisor', 'worker', 'acc-exp', 'acc-rev', 'acc-tax', 'acc-docs'] as const;
export type FolderKind = (typeof FOLDER_KINDS)[number];
/** الصفحات اللي أي واحدة منها تفتح نوع المجلد (المستندات جواه بتتفلتر كمان بصلاحية سجلها) */
export const KIND_PAGES: Record<FolderKind, readonly string[]> = {
  company: ['company.docs'], project: ['projects'], supplier: ['ledger.suppliers', 'ledger.archive'], warehouse: ['warehouses.home', 'warehouses.archive', 'warehouses.reports'],
  equipment: ['equipment'], driver: ['drivers', 'archive'], subcontractor: ['subcontractors.home'], safety: ['safety.items'],
  item: ['warehouses.archive'], 'wh-moves': ['warehouses.archive'], 'wh-docs': ['warehouses.archive'], customer: ['clients.archive'], employee: ['archive'], supervisor: ['archive'], worker: ['archive'],
  'acc-exp': ['accounts.archive'], 'acc-rev': ['accounts.archive'], 'acc-tax': ['accounts.archive'], 'acc-docs': ['accounts.archive'],
};
export const KIND_COLLECTION: Partial<Record<FolderKind, string>> = {
  project: 'projects', safety: 'projects', supplier: 'ledger.suppliers', warehouse: 'warehouses.locations', equipment: 'equipment', driver: 'drivers',
  item: 'warehouses.items', customer: 'clients.customers', employee: 'employees', supervisor: 'supervisors', worker: 'workers',
};
/** المجلدات اليدوية: لوحتها في `archive-hub` (الإنشاء وإعادة التسمية والسلة هناك) */
export const HUB_BOARD: Partial<Record<FolderKind, { hub: 'warehouses' | 'accounts'; board: string }>> = {
  'wh-moves': { hub: 'warehouses', board: 'moves' }, 'wh-docs': { hub: 'warehouses', board: 'docs' },
  'acc-exp': { hub: 'accounts', board: 'exp' }, 'acc-rev': { hub: 'accounts', board: 'rev' }, 'acc-tax': { hub: 'accounts', board: 'tax' }, 'acc-docs': { hub: 'accounts', board: 'docs' },
};
/** نوع المجلد اليدوي من لوحته */
export const hubKind = (hub: string, board: string) => (Object.keys(HUB_BOARD) as FolderKind[]).find((k) => HUB_BOARD[k]!.hub === hub && HUB_BOARD[k]!.board === board);
/** مجلدات الأفراد: ليها قسم (إدارة) ومستندات `personDocuments` */
export const PERSON_KINDS: readonly string[] = ['employee', 'supervisor', 'worker', 'driver'];

export const SECTION_IDS = ['company', 'projects', 'supply', 'equipment', 'subcontractors', 'safety', 'clients', 'hr', 'accounts'] as const;
export type SectionId = (typeof SECTION_IDS)[number];
/** الأقسام وأنواع مجلداتها. العدد = مستندات البادئة ومعاها اللي في المجلدات */
export const SECTIONS: readonly { id: SectionId; prefix: DocPrefix; kinds: readonly FolderKind[] }[] = [
  { id: 'company', prefix: 'CO', kinds: ['company'] }, { id: 'projects', prefix: 'PRJ', kinds: ['project'] }, { id: 'supply', prefix: 'SUP', kinds: ['supplier', 'warehouse', 'item', 'wh-moves', 'wh-docs'] },
  { id: 'equipment', prefix: 'EQP', kinds: ['equipment', 'driver'] }, { id: 'subcontractors', prefix: 'SUB', kinds: ['subcontractor'] }, { id: 'safety', prefix: 'HSE', kinds: ['safety'] },
  { id: 'clients', prefix: 'CLI', kinds: ['customer'] }, { id: 'hr', prefix: 'HR', kinds: ['employee', 'supervisor', 'worker'] }, { id: 'accounts', prefix: 'ACC', kinds: ['acc-exp', 'acc-rev', 'acc-tax', 'acc-docs'] },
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

/** مستندات العميل: اسم المجموعة ← تقسيمها في مجلده (ومنها أماكن الرفع) */
export const CUSTOMER_DOCS: Readonly<Record<string, { table: string; one: string; many: string; title?: string }>> = {
  'client-contracts': { table: 'client_contracts', one: 'عقد', many: 'العقود', title: 'title' }, 'client-certificates': { table: 'client_certificates', one: 'مستخلص', many: 'المستخلصات' },
  'client-collections': { table: 'client_collections', one: 'تحصيل', many: 'التحصيلات' }, 'client-guarantees': { table: 'client_guarantees', one: 'ضمان', many: 'خطابات الضمان', title: 'letter_no' },
  'client-boqs': { table: 'client_boqs', one: 'مقايسة', many: 'المقايسات', title: 'title' }, 'client-surveys': { table: 'client_surveys', one: 'حصر', many: 'الحصر' },
};
/** نوع ورقة المورد المسجّل في نسخة سطح المكتب */
const PAPER_TYPES: Record<string, string> = {
  tax_card: 'بطاقة ضريبية', commercial_reg: 'سجل تجاري', national_id: 'بطاقة شخصية', authorization: 'تفويض', contract: 'عقد', registration_cert: 'شهادة تسجيل', bank_letter: 'خطاب بنكي',
};
export const PAPER_TYPE_NAMES: readonly string[] = Object.values(PAPER_TYPES);
export function paperLabel(a: Record<string, unknown>): string {
  const s = (v: unknown) => (v == null ? '' : String(v));
  return s(a.docTypeLabel) || (a.docType ? PAPER_TYPES[s(a.docType)] ?? s(a.docType) : '') || s(a.subject) || 'مستند';
}

/** تقسيم مستندات المورد والمخزن والمعدة والأفراد: أوراقه نفسها أو حركاته */
const OWN = new Set(['ledger.suppliers', 'warehouses.locations', 'warehouses.archiveFolders', 'equipment', 'drivers', 'personDocuments', 'subcontractors', 'employees', 'supervisors', 'workers', 'warehouses.items', 'clients.customers']);
const SUPPLIER_SUBS: Record<string, string> = { 'ledger.invoices': 'invoices', 'ledger.payments': 'payments' };
export function partySubOf(kind: FolderKind, collection: string): string {
  if (OWN.has(collection)) return 'papers';
  if (kind === 'customer') return CUSTOMER_DOCS[collection] ? collection : 'other';
  return (kind === 'supplier' && SUPPLIER_SUBS[collection]) || 'moves';
}
export const PARTY_SUBS: Partial<Record<FolderKind, readonly { id: string; label: string }[]>> = {
  supplier: [{ id: 'papers', label: 'أوراق المورد' }, { id: 'invoices', label: 'الفواتير' }, { id: 'payments', label: 'الدفعات' }, { id: 'moves', label: 'مستندات تانية' }],
  warehouse: [{ id: 'papers', label: 'أوراق المخزن' }, { id: 'moves', label: 'الحركات والتسويات' }],
  equipment: [{ id: 'papers', label: 'أوراق المعدة' }, { id: 'moves', label: 'التشغيل والمصروفات' }],
  driver: [{ id: 'papers', label: 'أوراق السائق' }, { id: 'moves', label: 'التشغيل والوقود' }],
  item: [{ id: 'papers', label: 'أوراق الصنف' }, { id: 'moves', label: 'الحركات والتسويات' }],
  customer: [{ id: 'papers', label: 'أوراق العميل' }, ...Object.entries(CUSTOMER_DOCS).map(([id, x]) => ({ id, label: x.many })), { id: 'other', label: 'مستندات تانية' }],
  employee: [{ id: 'papers', label: 'أوراق الموظف' }, { id: 'moves', label: 'الإجازات والمرتبات والتقييم' }],
  supervisor: [{ id: 'papers', label: 'أوراق المشرف' }, { id: 'moves', label: 'الإجازات والمدفوعات' }],
  worker: [{ id: 'papers', label: 'أوراق العامل' }, { id: 'moves', label: 'الإجازات والمدفوعات' }],
};
