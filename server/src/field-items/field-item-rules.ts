/**
 * بنود السلامة والجودة — القواعد المشتركة (9.1، DEC-0146). جديد بالكامل (مفيش أصل في البرنامج القديم).
 *  - الأنواع والبادئات (د-7)، والأولويات، والحالات وانتقالاتها (د-2)، وشروط الإغلاق (د-3).
 */
export type J = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
export const KINDS = [
  { code: 'obs', prefix: 'OBS', label: 'ملاحظة ميدانية' },
  { code: 'incident', prefix: 'INC', label: 'حادث' },
  { code: 'risk', prefix: 'RSK', label: 'خطر' },
  { code: 'inspection', prefix: 'INS', label: 'تفتيش' },
  { code: 'car', prefix: 'CAR', label: 'إجراء تصحيحي' },
  { code: 'ir', prefix: 'IR', label: 'طلب فحص' },
  { code: 'ncr', prefix: 'NCR', label: 'عدم مطابقة' },
  { code: 'handover', prefix: 'HO', label: 'محضر استلام' },
] as const;
export type Kind = (typeof KINDS)[number]['code'];
/** الأنواع اللي ليها شاشة تسجيل جاهزة — الباقي بيتفتح مع حزمته (9.2–9.5) */
export const ENABLED_KINDS: readonly Kind[] = ['obs'];
export const PRIORITIES = [{ code: 'low', label: 'منخفضة' }, { code: 'medium', label: 'متوسطة' }, { code: 'high', label: 'عالية' }, { code: 'critical', label: 'حرجة' }] as const;
export const STATUSES = [{ code: 'open', label: 'مفتوح' }, { code: 'in_progress', label: 'قيد التنفيذ' }, { code: 'pending_verification', label: 'مستني تحقق' }, { code: 'closed', label: 'مقفول' }] as const;
export type Status = (typeof STATUSES)[number]['code'];
/** الانتقالات المسموحة؛ الرجوع (للخلف) لازم ملاحظة */
export const TRANSITIONS: Record<Status, Status[]> = {
  open: ['in_progress', 'pending_verification'],
  in_progress: ['pending_verification', 'open'],
  pending_verification: ['closed', 'in_progress'],
  closed: ['in_progress'],
};
const ORDER: Status[] = ['open', 'in_progress', 'pending_verification', 'closed'];
export const isBackward = (from: Status, to: Status) => ORDER.indexOf(to) < ORDER.indexOf(from);
export const prefixOf = (kind: string) => (KINDS.find((k) => k.code === kind) || KINDS[0]).prefix;
export const labelOf = (list: readonly { code: string; label: string }[], code: string) => (list.find((x) => x.code === code) || { label: code }).label;
export const numberOf = (kind: string, year: string, n: number) => `${prefixOf(kind)}-${year}-${String(n).padStart(5, '0')}`;

/** هل الانتقال ده مسموح؟ رسالة الرفض بالعربي أو null */
export function transitionError(item: { status: Status; opened_by: string }, to: Status, by: string, note: string, evidenceCount: number): string | null {
  if (!TRANSITIONS[item.status]?.includes(to)) return `مينفعش البند يروح من «${labelOf(STATUSES, item.status)}» لـ «${labelOf(STATUSES, to)}»`;
  if (isBackward(item.status, to) && !note.trim()) return 'اكتب سبب الرجوع';
  if (to === 'closed') {
    if (item.opened_by === by) return 'الإغلاق لازم يكون من شخص غير اللي فتح البند';
    if (!note.trim()) return 'اكتب ملاحظة الإغلاق';
    if (evidenceCount < 1) return 'ارفع دليل الإغلاق (صورة أو ملف) الأول';
  }
  return null;
}
export const isOverdue = (r: { status: string; due_date: string | null }, today: string) => r.status !== 'closed' && !!r.due_date && r.due_date < today;
