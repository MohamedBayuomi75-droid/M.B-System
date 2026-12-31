/**
 * مدد التنبيه والحدود — **مصدر واحد** لمركز التنبيهات والمؤشرات والأرشيف وخطابات الضمان والشيكات وفواتير الموردين والأشخاص والمعدات.
 * بتتضبط من الإعدادات (مستند settings)، والافتراضي هنا لحد ما تتضبط أو لو القيمة المتخزّنة برّه المسموح.
 */
export interface Thresholds {
  budgetWarnPct: number; supplierAgeDays: number; approvalDays: number; docSoonDays: number;
  archiveSoonDays: number; archiveLaterDays: number; guaranteeSoonDays: number; chequeSoonDays: number; invoiceDueDays: number;
}
export const THRESHOLD_DEFAULTS: Thresholds = {
  budgetWarnPct: 90, supplierAgeDays: 90, approvalDays: 3, docSoonDays: 30, archiveSoonDays: 30, archiveLaterDays: 60, guaranteeSoonDays: 30, chequeSoonDays: 7, invoiceDueDays: 30,
};
/** مفتاح كل حد في مستند الإعدادات، وحدوده المسموحة (docSoonDays = alertSoonDays بتاع البرنامج القديم) */
export const THRESHOLD_KEYS: Record<keyof Thresholds, { key: string; min: number; max: number; label: string }> = {
  budgetWarnPct: { key: 'alertBudgetWarnPct', min: 50, max: 100, label: 'تحذير الميزانية (% من الميزانية)' },
  supplierAgeDays: { key: 'alertSupplierAgeDays', min: 1, max: 3650, label: 'عمر مستحق المورد (يوم)' },
  approvalDays: { key: 'alertApprovalDays', min: 1, max: 365, label: 'تأخير طلب الاعتماد (يوم)' },
  docSoonDays: { key: 'alertSoonDays', min: 1, max: 365, label: 'قرب انتهاء ورق الأشخاص والمعدات (يوم)' },
  archiveSoonDays: { key: 'alertArchiveSoonDays', min: 1, max: 365, label: 'قرب انتهاء مستندات الأرشيف (يوم)' },
  archiveLaterDays: { key: 'alertArchiveLaterDays', min: 1, max: 730, label: 'التنبيه المبكر لمستندات الأرشيف (يوم)' },
  guaranteeSoonDays: { key: 'alertGuaranteeSoonDays', min: 1, max: 365, label: 'قرب انتهاء خطاب الضمان (يوم)' },
  chequeSoonDays: { key: 'alertChequeSoonDays', min: 1, max: 180, label: 'قرب استحقاق الشيك (يوم)' },
  invoiceDueDays: { key: 'alertInvoiceDueDays', min: 1, max: 365, label: 'مهلة سداد الفاتورة من غير تاريخ استحقاق (يوم)' },
};
export function thresholdsOf(settings: Record<string, unknown> | null | undefined): Thresholds {
  const out = { ...THRESHOLD_DEFAULTS };
  for (const [k, d] of Object.entries(THRESHOLD_KEYS) as [keyof Thresholds, (typeof THRESHOLD_KEYS)[keyof Thresholds]][]) {
    const n = Number(settings?.[d.key]);
    if (settings?.[d.key] != null && Number.isFinite(n) && n >= d.min && n <= d.max) out[k] = Math.round(n);
  }
  // التنبيه المبكر بيشمل القريب: مايبقاش أقصر منه
  out.archiveLaterDays = Math.max(out.archiveLaterDays, out.archiveSoonDays);
  return out;
}
export const docSoonDays = (settings: Record<string, unknown> | null | undefined): number => thresholdsOf(settings).docSoonDays;
