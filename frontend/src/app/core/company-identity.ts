/** بيانات الشركة المطبوعة (من الإعدادات). الحقل الفاضي مابيظهرش ومابيسيبش مكان */
export interface CompanyIdentity {
  companyName?: string; companyNameEn?: string; companyCommercialRegister?: string; companyTaxId?: string; companyAddress?: string;
  companyPhone?: string; companyEmail?: string; companyChairman?: string; companyManager?: string; companyPrintFooter?: string;
}
let current: CompanyIdentity = {};
/** بتتحط بعد الدخول من السيرفر، وفي الذاكرة بس */
export const setIdentity = (c: CompanyIdentity) => { current = c; };
export const identity = (): CompanyIdentity => current;

const LINE: [keyof CompanyIdentity, string, boolean][] = [
  ['companyCommercialRegister', 'سجل تجاري', true], ['companyTaxId', 'رقم ضريبي', true], ['companyAddress', 'العنوان', false], ['companyPhone', 'هاتف', true], ['companyEmail', 'إيميل', true],
];
/** سطر بيانات الترويسة: [العنوان، القيمة، اتجاه لاتيني] */
export const identityLine = (c: CompanyIdentity): { label: string; value: string; ltr: boolean }[] =>
  LINE.filter(([k]) => c[k]?.trim()).map(([k, label, ltr]) => ({ label, value: c[k]!.trim(), ltr }));
/** توقيعات الشركة آخر الورقة */
export const identitySignatures = (c: CompanyIdentity): { title: string; name: string }[] =>
  ([['companyManager', 'مدير الشركة'], ['companyChairman', 'رئيس مجلس الإدارة']] as const).filter(([k]) => c[k]?.trim()).map(([k, title]) => ({ title, name: c[k]!.trim() }));
