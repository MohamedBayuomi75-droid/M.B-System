/**
 * جمع وطرح المبالغ في الواجهة بنفس دقة السيرفر (6 خانات عشرية) بأعداد صحيحة، من غير كسور عائمة.
 * للعرض والتنبيه بس (توازن القيد، وفرق فترتين): الحساب المعتمد على السيرفر.
 */
const RE = /^(-?)(\d{1,18})(?:\.(\d{0,6}))?$/;
/** نص المبلغ → عدد صحيح بالجزء من المليون. الفاضي صفر، والمكتوب غلط null */
export function micro(v: unknown): bigint | null {
  const t = String(v ?? '').trim();
  if (!t) return 0n;
  const m = RE.exec(t); if (!m) return null;
  const n = BigInt(m[2]) * 1000000n + BigInt((m[3] ?? '').padEnd(6, '0'));
  return m[1] ? -n : n;
}
/** المجموع، أو null لو فيه مبلغ مكتوب غلط */
export function sum6(values: readonly unknown[]): bigint | null {
  let t = 0n;
  for (const v of values) { const n = micro(v); if (n === null) return null; t += n; }
  return t;
}
/** 1,234.50 للعرض: خانتين مقرّبين HALF_UP */
export function show2(n: bigint | null): string {
  if (n === null) return '—';
  const a = n < 0n ? -n : n, r = ((a + 5000n) / 10000n) * 10000n;
  return show6(n < 0n ? -r : r);
}
/** بكل الخانات (خانتين على الأقل ولحد 6): للفروق الصغيرة اللي لازم تبان، زي قيد مش متوازن بجزء من المليون */
export function show6(n: bigint | null): string {
  if (n === null) return '—';
  const a = n < 0n ? -n : n, whole = (a / 1000000n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ','), frac = (a % 1000000n).toString().padStart(6, '0').replace(/0{1,4}$/, '');
  return `${n < 0n ? '-' : ''}${whole}.${frac}`;
}
/** الفرق بين مبلغين (الحالي − السابق) للعرض */
export function diff6(a: unknown, b: unknown): string { const x = micro(a), y = micro(b); return x === null || y === null ? '—' : show6(x - y); }
/** القيمة لخانة الإدخال: من غير أصفار زيادة، والصفر فاضي */
export function plain6(v: unknown): string { const n = micro(v); return n === null ? String(v ?? '') : n === 0n ? '' : show6(n).replace(/,/g, '').replace(/\.?0+$/, ''); }
