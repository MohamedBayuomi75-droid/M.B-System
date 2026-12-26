/**
 * مركز التكلفة المناسب لكل بند (المجموعة 5): البند بيحدد أنواع المراكز المسموحة غير المشروع، والمركز اللي بيتحط لوحده.
 * `kinds = null` = أي مركز. القاعدة دي بتتفرض على السيرفر، والواجهة بتفلتر القايمة بيها.
 */
export interface CenterRule { kinds: string[] | null; auto: string | null }
const RULES: [prefix: string, rule: CenterRule][] = [
  ['5156', { kinds: ['project', 'shared'], auto: null }],
  ['513', { kinds: ['project', 'equipment'], auto: null }],
  ['517', { kinds: ['project', 'supply'], auto: null }],
  ['51', { kinds: ['project'], auto: null }],
  ['52', { kinds: null, auto: 'shared' }],
];
export function centerRuleOf(code: string): CenterRule {
  return RULES.find(([p]) => code.startsWith(p))?.[1] ?? { kinds: null, auto: 'admin' };
}
/** المراكز التشغيلية الأساسية (مرة واحدة لكل نوع) */
export const BASE_CENTERS: [code: string, name: string, kind: string][] = [
  ['ADM', 'الإدارة العامة', 'admin'], ['EQP', 'أسطول المعدات والورشة', 'equipment'],
  ['OPS', 'التشغيل المشترك والمخزن المركزي', 'shared'], ['TRD', 'التوريدات والمبيعات', 'supply'],
];
