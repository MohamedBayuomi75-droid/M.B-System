import { Money } from '../common/money';

/** أنواع المستندات اللي بتمشي على مسار اعتماد. الموديول = الصفحة اللي «تعديل» عليها مطلوب للإرسال */
export const APPROVAL_PATHS = [
  { code: 'gl-journal', name: 'قيد يومية', module: 'gl.journals', byAmount: true, usedIn: 'القيود اليومية والسندات' },
  { code: 'gl-posting-batch', name: 'دفعة ترحيل', module: 'gl.journals', byAmount: true, usedIn: 'الترحيل الآلي' },
  { code: 'gl-opening', name: 'الأرصدة الافتتاحية', module: 'gl.journals', byAmount: true, usedIn: 'أول المدة' },
  { code: 'client-certificate', name: 'مستخلص عميل', module: 'clients.invoices', byAmount: true, usedIn: 'مستخلصات العملاء' },
  { code: 'client-change-order', name: 'أمر تغيير عقد عميل', module: 'clients.contracts', byAmount: true, usedIn: 'عقود العملاء' },
  { code: 'subcontractor-certificate', name: 'مستخلص مقاول باطن', module: 'subcontractors.home', byAmount: true, usedIn: 'مستخلصات المقاولين' },
  { code: 'stock-adjustment', name: 'تسوية مخزنية', module: 'warehouses.home', byAmount: false, usedIn: 'المخازن' },
  { code: 'person-change', name: 'تغيير وظيفي', module: 'workers', byAmount: false, usedIn: 'العمال والمشرفين والسائقين' },
] as const;
export const pathOf = (code: string) => APPROVAL_PATHS.find((p) => p.code === code);

export interface PathRange { from: string | null; to: string | null }
/** قيم مالهاش مسار: الإرسال عندها بيترفض. حدود النطاق داخلة في الطرفين، فأصغر فرق بين نطاقين هو 0.000001 */
export function rangeGaps(ranges: PathRange[]): PathRange[] {
  const step = Money.of('0.000001'), out: PathRange[] = [];
  const list = [...ranges].sort((a, b) => Money.of(a.from ?? '0').cmp(Money.of(b.from ?? '0')));
  let next: Money | null = Money.of('0');
  for (const r of list) {
    const from = Money.of(r.from ?? '0');
    if (next && from.cmp(next) > 0) out.push({ from: next.toFixed(), to: from.minus(step).toFixed() });
    if (r.to === null) { next = null; break; }
    const after = Money.of(r.to).plus(step);
    if (next && after.cmp(next) > 0) next = after;
  }
  if (next) out.push({ from: next.toFixed(), to: null });
  return out;
}
