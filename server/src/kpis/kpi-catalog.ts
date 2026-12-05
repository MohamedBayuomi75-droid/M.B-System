/**
 * كتالوج المؤشرات (11.1، DEC-0150 د-3) — البطاقة الكاملة لكل مؤشر في docs/modules/KPI_CATALOG.md.
 * مفيش مؤشر يتعرض من غير بطاقة هنا وهناك (اختبار kpis.e2e بيقارن الاتنين).
 */
export interface KpiDef {
  id: string;
  name: string;
  owner: string;
  /** صفحات المصدر (الصلاحية بتتبعها — د-4) */
  source: string;
  period: boolean;
  project: boolean;
  shadow?: boolean;
  deferred?: string;
}

export const KPI_CATALOG: KpiDef[] = [
  { id: 'K-01', name: 'المشاريع الجارية', owner: 'مدير المشاريع', source: 'projects', period: false, project: true },
  { id: 'K-02', name: 'نسبة التنفيذ', owner: 'مدير المشاريع', source: 'projects', period: false, project: true },
  { id: 'K-03', name: 'الخطوات المتأخرة', owner: 'مدير المشاريع', source: 'projects', period: false, project: true },
  { id: 'K-04', name: 'المشاريع المتأخرة', owner: 'مدير المشاريع', source: 'projects', period: false, project: true },
  { id: 'K-05', name: 'تكلفة المشاريع', owner: 'المدير المالي', source: 'projects / costs', period: true, project: true },
  { id: 'K-06', name: 'استهلاك الميزانية', owner: 'المدير المالي', source: 'projects / costs', period: false, project: true },
  { id: 'K-07', name: 'الربحية التقديرية', owner: 'المدير المالي', source: 'projects + projects / costs', period: false, project: true },
  { id: 'K-08', name: 'الربحية المحاسبية', owner: 'المدير المالي', source: 'gl.reports', period: true, project: true, shadow: true },
  { id: 'K-09', name: 'المستحق للموردين', owner: 'المدير المالي', source: 'ledger.payments / ledger.suppliers', period: false, project: false },
  { id: 'K-10', name: 'أعمار مستحقات الموردين', owner: 'المدير المالي', source: 'ledger.invoices / ledger.returns', period: false, project: false },
  { id: 'K-11', name: 'فواتير ودفعات الموردين في الفترة', owner: 'المدير المالي', source: 'ledger.invoices + ledger.payments', period: true, project: false },
  { id: 'K-12', name: 'المخزون', owner: 'أمين المخزن', source: 'warehouses', period: true, project: false },
  { id: 'K-13', name: 'العمالة', owner: 'شؤون العاملين', source: 'workers + workerAttendance', period: true, project: true },
  { id: 'K-14', name: 'المستحق للعمالة', owner: 'شؤون العاملين', source: 'dues', period: false, project: false },
  { id: 'K-15', name: 'المعدات', owner: 'مسؤول المعدات', source: 'equipment + equipmentDaily', period: true, project: true },
  { id: 'K-16', name: 'الإجازات', owner: 'شؤون العاملين', source: 'leaves', period: false, project: false },
  { id: 'K-17', name: 'السلامة والجودة', owner: 'مسؤول السلامة والجودة', source: 'field-items', period: true, project: true },
  { id: 'K-18', name: 'الخزاين والبنوك', owner: 'المدير المالي', source: 'gl.treasury', period: false, project: false, shadow: true },
  { id: 'K-19', name: 'صحة المحاسبة', owner: 'المدير المالي', source: 'gl.reports', period: false, project: false, shadow: true },
  { id: 'K-20', name: 'الاعتمادات المعلّقة', owner: 'كل معتمد', source: 'approvals (صندوقي)', period: false, project: false },
  { id: 'K-21', name: 'العقود والمستخلصات والتحصيلات والضمانات', owner: '—', source: '—', period: false, project: false, deferred: 'مستني موديول العقود (د-6)' },
  { id: 'K-22', name: 'المشتريات ومقاولين الباطن', owner: '—', source: '—', period: false, project: false, deferred: 'مستني موديول المشتريات (د-7)' },
];

/** حدود ثابتة في التعريف (حدود التنبيهات بتتضبط من الإعدادات في 11.7) */
/**
 * 11.7 (د-9): حدود التنبيهات — بتتضبط من الإعدادات (مستند settings)، والافتراضي ده لحد ما تتضبط.
 * نفس الحدود بتتطبق على المؤشرات (K-06، وK-20) وعلى التنبيهات، فالعدد في اللوحة = التنبيهات.
 */
export interface Thresholds { budgetWarnPct: number; supplierAgeDays: number; approvalDays: number; docSoonDays: number }
export const THRESHOLD_DEFAULTS: Thresholds = { budgetWarnPct: 90, supplierAgeDays: 90, approvalDays: 3, docSoonDays: 30 };
/** مفتاح كل حد في مستند الإعدادات، وحدوده المسموحة (docSoonDays = alertSoonDays بتاع البرنامج القديم) */
export const THRESHOLD_KEYS: Record<keyof Thresholds, { key: string; min: number; max: number; label: string }> = {
  budgetWarnPct: { key: 'alertBudgetWarnPct', min: 50, max: 100, label: 'تحذير الميزانية (% من الميزانية)' },
  supplierAgeDays: { key: 'alertSupplierAgeDays', min: 1, max: 3650, label: 'عمر مستحق المورد (يوم)' },
  approvalDays: { key: 'alertApprovalDays', min: 1, max: 365, label: 'تأخير طلب الاعتماد (يوم)' },
  docSoonDays: { key: 'alertSoonDays', min: 1, max: 365, label: 'قرب انتهاء المستندات (يوم)' },
};
export function thresholdsOf(settings: Record<string, unknown>): Thresholds {
  const out = { ...THRESHOLD_DEFAULTS };
  for (const [k, d] of Object.entries(THRESHOLD_KEYS) as [keyof Thresholds, (typeof THRESHOLD_KEYS)[keyof Thresholds]][]) {
    const n = Number(settings[d.key]);
    if (Number.isFinite(n) && n >= d.min && n <= d.max) out[k] = Math.round(n);
  }
  return out;
}
export const AGING_BUCKETS: [string, number, number][] = [['d0_30', 0, 30], ['d31_60', 31, 60], ['d61_90', 61, 90], ['d90p', 91, Infinity]];
