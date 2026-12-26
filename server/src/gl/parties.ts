/** الأطراف على سطور القيود: الأنواع، وحسابات المراقبة ومين مسموح عليها */
export const PARTY_LABELS: Record<string, string> = {
  customer: 'عميل', supplier: 'مورد', subcontractor: 'مقاول باطن', worker: 'عامل', driver: 'سواق', supervisor: 'مشرف', employee: 'موظف', equipment: 'معدة',
};
export const PARTY_TYPES = Object.keys(PARTY_LABELS);
const LABOR = ['worker', 'driver', 'supervisor'];
/**
 * حساب المراقبة (بمفتاحه الثابت) ← الأطراف المسموحة. الطرف إلزامي في القيد اليدوي والسند عشان مطابقة الحسابات الفرعية ماتتكسرش.
 * المعدات اختياري: أجرة مقاول النقل بتترحّل على نفس الحساب ومالهاش معدة مسجّلة.
 */
export const CONTROL_PARTIES: Record<string, { types: string[]; required: boolean }> = {
  'ar.control': { types: ['customer'], required: true }, 'ar.retention': { types: ['customer'], required: true }, 'ar.advances': { types: ['customer'], required: true },
  'ap.control': { types: ['supplier'], required: true }, 'advances.suppliers': { types: ['supplier'], required: true }, 'ap.assets': { types: ['supplier'], required: true },
  'ap.subcontractors': { types: ['subcontractor'], required: true }, 'ap.retention': { types: ['subcontractor'], required: true },
  'payroll.workers_payable': { types: LABOR, required: true }, 'advances.workers': { types: LABOR, required: true },
  'payroll.employees_payable': { types: ['employee'], required: true }, 'advances.employees': { types: ['employee'], required: true },
  'payroll.equipment_payable': { types: ['equipment'], required: false },
};
export const partyTypesText = (types: string[]) => types.map((t) => PARTY_LABELS[t]).join(' أو ');
export const partyKey = (type: string, id: string) => `${type}:${id}`;
/** طبيعة رصيد الطرف: العميل مدين (لينا)، والباقي دائن (علينا) */
export const partySide = (type: string): 'debit' | 'credit' => (type === 'customer' ? 'debit' : 'credit');
