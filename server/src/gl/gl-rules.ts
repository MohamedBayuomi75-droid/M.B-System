/**
 * المحاسبة العامة — قواعد الأساس (10.1، DEC-0148). جديد بالكامل.
 *  - الدليل: شجرة لحد 4 مستويات، والكود بيبدأ بكود الأب وأطول منه، والنوع من الجذر، والطبيعة من النوع.
 *  - الترحيل على الحساب اللي مالوش فروع بس («تحليلي»).
 *  - مراكز التكلفة: المشروع = مركز (د-3)، ومراكز للإدارة والمعدات.
 *  - السنة الميلادية بـ 12 فترة (د-6)؛ القفل بالترتيب، والفتح تاني للأحدث بس وبسبب.
 */
export type J = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
export const ACCOUNT_TYPES = [
  { code: 'asset', label: 'أصول', side: 'debit' }, { code: 'liability', label: 'خصوم', side: 'credit' }, { code: 'equity', label: 'حقوق ملكية', side: 'credit' },
  { code: 'revenue', label: 'إيرادات', side: 'credit' }, { code: 'expense', label: 'مصروفات', side: 'debit' },
] as const;
export type AccountType = (typeof ACCOUNT_TYPES)[number]['code'];
export const SIDES = [{ code: 'debit', label: 'مدين' }, { code: 'credit', label: 'دائن' }] as const;
export const COST_CENTER_KINDS = [
  { code: 'project', label: 'مشروع مقاولة' }, { code: 'supply', label: 'عقد توريد / توريدات' }, { code: 'equipment', label: 'أسطول المعدات والورشة' },
  { code: 'shared', label: 'التشغيل المشترك' }, { code: 'admin', label: 'الإدارة العامة' }, { code: 'other', label: 'أخرى' },
] as const;
export const PERIOD_STATUSES = [{ code: 'open', label: 'مفتوحة' }, { code: 'closed', label: 'مقفولة' }] as const;
export const MAX_LEVEL = 4;
export const labelOf = (list: readonly { code: string; label: string }[], code: string) => (list.find((x) => x.code === code) || { label: code }).label;
export const sideOf = (type: string) => (ACCOUNT_TYPES.find((t) => t.code === type)?.side || 'debit') as 'debit' | 'credit';
/** مركز التكلفة إلزامي افتراضيًا على الإيرادات والمصروفات (د-3) */
export const defaultRequiresCostCenter = (type: string) => type === 'revenue' || type === 'expense';

/** تحقق كود حساب جديد / متعدّل تحت أبوه — رسالة بالعربي أو null */
export function accountCodeError(code: string, parent: { code: string; level: number } | null): string | null {
  if (!/^[0-9]{1,12}$/.test(code)) return 'كود الحساب أرقام بس (لحد 12 رقم)';
  if (!parent) return code.length === 1 ? null : 'الحساب الرئيسي (المستوى الأول) كوده رقم واحد';
  if (parent.level >= MAX_LEVEL) return `أقصى عمق للدليل ${MAX_LEVEL} مستويات`;
  if (!code.startsWith(parent.code) || code.length <= parent.code.length) return `كود الحساب لازم يبدأ بكود الحساب الأب (${parent.code}) ويبقى أطول منه`;
  return null;
}

/** السنة المالية = السنة الميلادية بـ 12 فترة شهرية (د-6) */
export function monthlyPeriods(year: number): { period_no: number; start_date: string; end_date: string }[] {
  const pad = (n: number) => String(n).padStart(2, '0');
  return Array.from({ length: 12 }, (_, i) => {
    const m = i + 1, last = new Date(Date.UTC(year, m, 0)).getUTCDate();
    return { period_no: m, start_date: `${year}-${pad(m)}-01`, end_date: `${year}-${pad(m)}-${pad(last)}` };
  });
}
export const MONTHS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];

/** القفل بالترتيب: مينفعش تقفل فترة وفيه فترة قبلها مفتوحة؛ والفتح تاني للأحدث المقفول بس */
export function closeError(periods: { period_no: number; status: string }[], no: number): string | null {
  const p = periods.find((x) => x.period_no === no);
  if (!p) return 'الفترة غير موجودة';
  if (p.status === 'closed') return 'الفترة مقفولة بالفعل';
  const before = periods.filter((x) => x.period_no < no && x.status !== 'closed');
  if (before.length) return `اقفل الفترات اللي قبلها الأول (${before.map((x) => MONTHS[x.period_no - 1]).join('، ')})`;
  return null;
}
export function reopenError(periods: { period_no: number; status: string }[], no: number, reason: string): string | null {
  const p = periods.find((x) => x.period_no === no);
  if (!p) return 'الفترة غير موجودة';
  if (p.status !== 'closed') return 'الفترة مفتوحة بالفعل';
  if (periods.some((x) => x.period_no > no && x.status === 'closed')) return 'افتح الفترات اللي بعدها الأول (الفتح تاني للأحدث المقفول بس)';
  if (!reason.trim()) return 'اكتب سبب فتح الفترة تاني';
  return null;
}

export const TREASURY_KINDS = [{ code: 'cash', label: 'خزنة' }, { code: 'bank', label: 'حساب بنك' }, { code: 'custody', label: 'عُهدة موقع' }] as const;

/** حسابات الخزن والبنوك المسموحة: مجموعة النقدية (121) من غير حساب الشيكات تحت التحصيل (بيتقيّد بالدورة المستندية للشيكات) */
/** الحسابات المقابلة (مجمع الإهلاك، مخصص الديون، توزيعات الأرباح) طبيعتها عكس نوعها */
const CONTRA_PREFIXES = ['112', '1229', '3133'];
export const normalSideOf = (type: string, code: string): 'debit' | 'credit' => {
  const side = sideOf(type);
  return CONTRA_PREFIXES.some((p) => code.startsWith(p)) ? (side === 'debit' ? 'credit' : 'debit') : side;
};

/** تصنيف الحساب للعرض والتصدير: المجموعة 5 «تكاليف» والمجموعة 6 «مصروفات» (النوع المحاسبي واحد) */
export const accountTypeLabel = (type: string, code: string) => (type === 'expense' && code.startsWith('5') ? 'تكاليف' : labelOf(ACCOUNT_TYPES, type));

export const isTreasuryAccount = (a: J) => a.code.startsWith('121') && a.code.length > 3 && a.system_key !== 'cheques.receivable';
