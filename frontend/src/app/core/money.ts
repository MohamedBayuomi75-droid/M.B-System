/**
 * عرض المبالغ بس (مفيش أي حساب في الواجهة — ADR-023): أرقام إنجليزي وخانتين عشريتين في البرنامج كله.
 * التخزين والحساب على السيرفر بست خانات (DEC-0112). النص العشري بيتقرّب HALF_UP من غير تحويله لـ JS number.
 */
const fmt = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const isNum = (s: string) => /^-?\d+(\.\d+)?$/.test(s);
/** السالب معزول الاتجاه عشان علامته تفضل على شمال الرقم وسط الكلام العربي */
const iso = (s: string) => (s.startsWith('-') ? `\u2066${s === '-0.00' ? '0.00' : s}\u2069` : s);
export function formatMoney(v: string | number | null | undefined): string {
  const s = String(v ?? '');
  if (s === '') return '—';
  if (!isNum(s)) return typeof v === 'number' ? iso(fmt.format(v)) : s;
  return iso((fmt as unknown as { format(x: string): string }).format(s));
}
/** مبلغ وجنبه العملة: 1,234.50 ج.م */
export function formatCost(v: string | number | null | undefined): string {
  const s = String(v ?? '');
  if (!isNum(s)) return typeof v === 'number' ? `${formatMoney(v)} ج.م` : s || '—';
  return `${formatMoney(s)} ج.م`;
}
/** زي formatCost، ومن غير «.00» للمبلغ الصحيح (كروت لوحة القسم) */
export const formatCostShort = (v: string | number | null | undefined): string => formatCost(v).replace(/\.00(?=\D*$)/, '');
/** أعداد وكميات ونسب (مش مبالغ): أرقام إنجليزي، والكسر زي ما هو لحد عدد الخانات المطلوب */
export const formatQty = (v: unknown, digits = 2): string => (Number(v) || 0).toLocaleString('en-US', { maximumFractionDigits: digits });
