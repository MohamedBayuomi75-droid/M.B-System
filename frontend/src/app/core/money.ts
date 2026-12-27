/**
 * عرض المبالغ بس (مفيش أي حساب في الواجهة — ADR-023): المبلغ جاي من السيرفر نص عشري بست خانات (DEC-0112)
 * وبيتنسّق من غير تحويله لـ JS number (Intl.NumberFormat بيقبل نص عشري ويحافظ على كل الخانات).
 */
const fmt = new Intl.NumberFormat('ar-EG', { minimumFractionDigits: 2, maximumFractionDigits: 6 }); // خانات المبالغ 6 (DEC-0112)
export function formatMoney(v: string | null | undefined): string {
  if (v == null || v === '') return '—';
  if (!/^-?\d+(\.\d+)?$/.test(v)) return v;
  return (fmt as unknown as { format(x: string): string }).format(v);
}
/** أرقام صفحة التكاليف: أرقام إنجليزي بخانتين (٢ و٣ العربي بيتقروا مكان بعض في المبالغ الكبيرة). عرض بس، والتخزين 6 خانات */
const costFmt = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export function formatCost(v: string | number | null | undefined): string {
  const s = String(v ?? '');
  if (!/^-?\d+(\.\d+)?$/.test(s)) return s || '—';
  return `\u2066${(costFmt as unknown as { format(x: string): string }).format(s)}\u2069 ج.م`;
}
/** زي formatCost، ومن غير «.00» للمبلغ الصحيح (كروت لوحة القسم) */
export const formatCostShort = (v: string | number | null | undefined): string => formatCost(v).replace(/\.00(?=\D*$)/, "");
