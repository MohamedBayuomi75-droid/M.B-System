import { sourceLabel } from './posting-templates';

/**
 * مصدر السطر في تقارير الدفتر: المستند اللي رحّل القيد، والعكس مع أصله عشان الرقم يبقى الصافي، والسندات لوحدها، والباقي قيد يدوي.
 * j = القيد، وo = القيد اللي j بيعكسه (ORIGIN_JOIN).
 */
export const ORIGIN_JOIN = `LEFT JOIN gl_journals o ON o.id = j.reversal_of`;
export const SOURCE_SQL = `coalesce(regexp_replace(coalesce(j.source_type, o.source_type), '-reversal$', ''), CASE WHEN coalesce(j.voucher_type, o.voucher_type) IS NULL THEN 'manual' ELSE 'voucher' END)`;
/** قيمة فلتر المصدر في الـ API */
export const SOURCE_PATTERN = /^[a-z][a-z-]{1,39}$/;
const NAMED: Record<string, string> = { docs: 'سندات المصروفات', manual: 'قيد يدوي', voucher: 'سند صرف أو قبض' };
export const groupLabel = (source: string): string => NAMED[source] ?? sourceLabel(source);
/** اسم مصدر سطر واحد: مستنده، و«عكس …» لو القيد بيعكس قيد تاني */
export function lineSourceLabel(l: { source: string; source_type?: string | null; reversal_of?: string | null }): string {
  if (l.source_type) return sourceLabel(l.source_type);
  return l.reversal_of ? `عكس ${groupLabel(l.source)}` : groupLabel(l.source);
}
