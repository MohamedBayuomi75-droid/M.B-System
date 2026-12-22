/** اسم المستند المطلوب لكل خطوة في المسار الافتراضي. المدة والمسؤول الافتراضي بيحددهم المدير من «إعدادات الخطوات» */
export type StepSettings = Record<string, { days?: number; responsible?: string }>;
const DOCS: Record<string, string> = {
  survey_works: 'محضر حصر الأعمال', boq: 'المقايسة', buy_tender_book: 'إيصال شراء كراسة الشروط',
  initial_insurance: 'خطاب التأمين الابتدائي', tech_envelopes: 'العرض الفني', fin_envelopes: 'العرض المالي',
  tech_committee: 'ما يثبت تقديم العرض الفني', fin_committee: 'ما يثبت تقديم العرض المالي', project_stance: 'خطاب الترسية',
  guarantee_letter: 'خطاب الضمان', insurance_policy: 'بوليصة التأمين', refund_initial: 'إيصال رد التأمين الابتدائي',
  site_handover: 'محضر استلام الموقع', car_check: 'صورة شيك السيارات', attach_a_contract: 'العقد والمرفق أ',
  works_exec: 'تقرير تنفيذ الأعمال', inspect_match: 'محضر الفحص والمطابقة',
  prep_survey_book: 'دفتر الحصر', prep_invoice: 'المستخلص', lab_results: 'نتائج الاختبارات المعملية', deliver_invoice: 'إيصال تسليم المستخلص',
  labor_cert: 'شهادة القوى العاملة', insurance_cert: 'شهادة التأمينات', form41: 'نموذج 41 والإقرارات',
  tech_inspect: 'محضر المعاينة الفنية', prelim_hand: 'محضر التسليم الابتدائي',
  e_invoice: 'الفاتورة الإلكترونية', review_invoice: 'المستخلص بعد المراجعة', pay_inv: 'إشعار الصرف', deductions: 'بيان الاستقطاعات',
  maintenance: 'محضر انتهاء الصيانة', final_hand: 'محضر التسليم النهائي', release_guarantees: 'خطاب الإفراج عن الضمانات',
};
export function stepHint(step: { key: string; label: string; dueDays?: number; docName?: string }, settings?: StepSettings) {
  return { docName: step.docName || DOCS[step.key] || step.label, dueDays: settings?.[step.key]?.days || step.dueDays || 0 };
}
/** تاريخ الاستحقاق = البداية + المدة (أيام تقويمية) */
export function dueFrom(start: string, days: number): string {
  const t = Date.parse(start);
  return days && Number.isFinite(t) ? new Date(t + days * 86400000).toISOString().slice(0, 10) : '';
}
