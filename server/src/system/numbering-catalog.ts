import { DOC_PREFIXES, docScope, formatDocNo } from '../files/doc-prefix';
import { KINDS, numberOf } from '../field-items/field-item-rules';

/** أشكال أرقام البرنامج كلها (للعرض بس: الرقم بيتصرف جوه معاملة كل مستند) */
export interface NumberSeries {
  group: string; label: string;
  /** شكل الرقم: YYYY = السنة، و# = خانة في التسلسل */
  pattern: string; example: string;
  /** true = تسلسل من غير فجوات (document_counters)، false = أكبر رقم + 1 */
  gapless: boolean;
  /** نطاق العدّاد؛ {y} = السنة. null = مالوش عدّاد */
  scope: string | null;
  /** إعداد البادئة لو متسجّلة في مستند إعدادات */
  setting?: { doc: string; key: string; fallback: string };
}
const Y = '2027';
const y5 = (group: string, label: string, prefix: string, scope: string): NumberSeries => ({ group, label, pattern: `${prefix}-YYYY-#####`, example: `${prefix}-${Y}-00001`, gapless: true, scope });
const code = (group: string, label: string, prefix: string, digits: number, setting?: NumberSeries['setting']): NumberSeries => ({ group, label, pattern: prefix + '#'.repeat(digits), example: prefix + '1'.padStart(digits, '0'), gapless: false, scope: null, ...(setting ? { setting } : {}) });
const ARCHIVE_LABEL: Record<(typeof DOC_PREFIXES)[number], string> = { CO: 'الشركة', PRJ: 'المشاريع', ACC: 'الحسابات', SUP: 'الموردين والمخازن', SUB: 'المقاولين', EQP: 'المعدات', HR: 'الموارد البشرية', CLI: 'العملاء', HSE: 'السلامة والجودة' };

export const NUMBER_SERIES: readonly NumberSeries[] = [
  code('الأكواد', 'العملاء', 'CUS-', 4, { doc: 'clients.settings', key: 'customerPrefix', fallback: 'CUS-' }),
  code('الأكواد', 'أصناف المخازن', 'ITM-', 4, { doc: 'warehouses.settings', key: 'itemPrefix', fallback: 'ITM-' }),
  code('الأكواد', 'حركات المخازن', 'MV-', 4, { doc: 'warehouses.settings', key: 'movementPrefix', fallback: 'MV-' }),
  code('الأكواد', 'المشاريع', 'PRJ-', 3), code('الأكواد', 'المعدات', 'EQ-', 3), code('الأكواد', 'العمال', 'WRK-', 3), code('الأكواد', 'الموظفين', 'EMP-', 3),
  code('الأكواد', 'المشرفين', 'SUP-', 3), code('الأكواد', 'السائقين', 'DRV-', 3), code('الأكواد', 'المواقع', 'SITE-', 4),
  { group: 'الأكواد', label: 'مقاولي الباطن', pattern: 'SUB-#####', example: 'SUB-00001', gapless: true, scope: 'subcontractor' },
  { group: 'الأكواد', label: 'الأصول الثابتة', pattern: 'FA-#####', example: 'FA-00001', gapless: true, scope: 'fixed-asset' },
  y5('الحسابات', 'القيود اليومية', 'JV', 'gl.journal.{y}'), y5('الحسابات', 'سندات القبض', 'RV', 'gl.voucher.rv.{y}'), y5('الحسابات', 'سندات الصرف', 'CPV', 'gl.voucher.pv.{y}'), y5('الحسابات', 'سندات التحويل', 'TV', 'gl.voucher.tv.{y}'),
  { ...y5('الحسابات', 'المصروفات العامة', 'GX', 'general-expense') }, { ...y5('الحسابات', 'سداد المصروفات العامة', 'GXP', 'general-expense-payment') },
  y5('الحسابات', 'الشيكات', 'CHQ', 'cheque-notice:{y}'), y5('الحسابات', 'فواتير الإيرادات الأخرى', 'RI', 'revenue-invoice:{y}'),
  y5('الحسابات', 'سداد الأصول', 'AP', 'asset-payment:{y}'), y5('الحسابات', 'الإهلاك', 'DP', 'depreciation-run:{y}'), y5('الحسابات', 'استبعاد الأصول', 'DS', 'asset-disposal:{y}'),
  y5('العملاء', 'العقود', 'CT', 'client-contract:{y}'), y5('العملاء', 'أوامر التغيير', 'VO', 'client-change-order:{y}'), y5('العملاء', 'المستخلصات', 'CC', 'client-certificate:{y}'), y5('العملاء', 'التحصيلات', 'CR', 'client-collection:{y}'),
  y5('العملاء', 'المقايسات', 'BQ', 'client-boq:{y}'), y5('العملاء', 'الحصر', 'WS', 'client-survey:{y}'), y5('العملاء', 'الفرص', 'OP', 'client-opportunity:{y}'), y5('العملاء', 'الأنشطة', 'AC', 'client-activity:{y}'),
  y5('العملاء', 'خطابات الضمان الصادرة', 'GR', 'client-guarantee:{y}'), y5('العملاء', 'خطابات الضمان الواردة', 'RG', 'received-guarantee:{y}'), y5('العملاء', 'حركات خطابات الضمان', 'GE', 'guarantee-event:{y}'),
  y5('الموردين والمقاولين', 'فواتير الموردين', 'PI', 'supplier-invoice:{y}'), y5('الموردين والمقاولين', 'مرتجعات الموردين', 'PR', 'supplier-return:{y}'), y5('الموردين والمقاولين', 'مدفوعات الموردين', 'PV', 'supplier-payment:{y}'),
  y5('الموردين والمقاولين', 'مستخلصات التوريدات', 'TSE', 'supply-extract:{y}'), y5('الموردين والمقاولين', 'عقود المقاولين', 'SC', 'subcontractor-contract:{y}'), y5('الموردين والمقاولين', 'مستخلصات المقاولين', 'SCC', 'subcontractor-certificate:{y}'),
  y5('الموردين والمقاولين', 'مدفوعات المقاولين', 'SCP', 'subcontractor-payment:{y}'), y5('الموردين والمقاولين', 'جرد المخازن', 'STK', 'stock-count:{y}'),
  ...KINDS.map((k): NumberSeries => ({ group: 'السلامة والجودة', label: k.label, pattern: `${k.prefix}-YYYY-#####`, example: numberOf(k.code, Y, 1), gapless: true, scope: `safety.${k.code}.{y}` })),
  ...DOC_PREFIXES.map((p): NumberSeries => ({ group: 'مستندات الأرشيف', label: `أرشيف ${ARCHIVE_LABEL[p]}`, pattern: `${p}-YYYY-######`, example: formatDocNo(p, Y, 1), gapless: true, scope: docScope(p, '{y}') })),
];

/** السلسلة صاحبة النطاق والسنة بتاعته؛ null = نطاق مالوش تعريف هنا */
export function seriesOf(scope: string): { index: number; year: string | null } | null {
  for (const [index, s] of NUMBER_SERIES.entries()) {
    if (!s.scope) continue;
    if (s.scope === scope) return { index, year: null };
    const [head, tail] = s.scope.split('{y}');
    if (tail !== undefined && scope.startsWith(head) && /^\d{4}$/.test(scope.slice(head.length))) return { index, year: scope.slice(head.length) };
  }
  return null;
}
