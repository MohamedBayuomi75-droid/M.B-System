/**
 * بادئة رقم المستند حسب مجموعة السجل المالك. الرقم بيتصرف مرة واحدة ومابيتغيّرش، فتعديل الخريطة دي
 * بيأثر على المستندات الجديدة بس.
 */
export const DOC_PREFIXES = ['CO', 'PRJ', 'ACC', 'SUP', 'SUB', 'EQP', 'HR', 'CLI', 'HSE'] as const;
export type DocPrefix = (typeof DOC_PREFIXES)[number];

const EXACT: Record<string, DocPrefix> = {
  'safety.items': 'HSE', 'safety.docs': 'HSE',
  'stock.adjustments': 'SUP',
  'received-guarantees': 'CLI',
  projects: 'PRJ', 'project-steps': 'PRJ', projectDaily: 'PRJ', projectPlans: 'PRJ', sites: 'PRJ', transfers: 'PRJ', resourceTransfers: 'PRJ', customCards: 'PRJ',
  'gl-journals': 'ACC', 'general-expenses': 'ACC', 'fixed-assets': 'ACC', expenses: 'ACC', costs: 'ACC', payments: 'ACC',
  equipment: 'EQP', equipmentDaily: 'EQP', equipmentLogs: 'EQP', fuelLogs: 'EQP', licenseExpenses: 'EQP',
  employees: 'HR', supervisors: 'HR', workers: 'HR', drivers: 'HR', personDocuments: 'HR', leaves: 'HR', attendance: 'HR', workerAttendance: 'HR', payroll: 'HR',
  employeePenalties: 'HR', workerPenalties: 'HR', performanceReviews: 'HR', resignedArchive: 'HR', departments: 'HR', followDepts: 'HR',
  workerPayments: 'HR', supervisorPayments: 'HR', supervisorExpenses: 'HR', dailyTasks: 'HR', followUps: 'HR', delegations: 'HR',
};
const PATTERNS: [RegExp, DocPrefix][] = [
  [/^(ledger|warehouses)\./, 'SUP'],
  [/^clients?[.-]/, 'CLI'],
  [/^accounts\./, 'ACC'],
  [/^subcontractors?([.-]|$)/, 'SUB'],
  [/^company\./, 'CO'],
];

/** null = مجموعة من غير تصنيف (الاختبار doc-prefix.spec بيمنع ده لأي مجموعة معروفة) */
export function knownPrefix(collection: string): DocPrefix | null {
  return EXACT[collection] ?? PATTERNS.find(([re]) => re.test(collection))?.[1] ?? null;
}
export const documentPrefix = (collection: string): DocPrefix => knownPrefix(collection) ?? 'CO';

/** نطاق العدّاد في خدمة الترقيم NO_GAPS */
export const docScope = (prefix: DocPrefix, year: string) => `archive:${prefix.toLowerCase()}:${year}`;
export const formatDocNo = (prefix: DocPrefix, year: string, n: number) => `${prefix}-${year}-${String(n).padStart(6, '0')}`;
