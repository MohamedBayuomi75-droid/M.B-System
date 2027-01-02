/**
 * عمود date في Postgres بيرجع من pg كـ Date عند منتصف الليل بالتوقيت المحلي. لو اتحوّل بـ toISOString أو JSON على سيرفر غير UTC (القاهرة مثلًا)
 * اليوم بيتزحزح. الدالة دي بتطلّع «YYYY-MM-DD» من المكوّنات المحلية، فنفس اليوم على أي توقيت.
 */
export function dateOnly(v: string | Date | null | undefined): string | null {
  if (v == null) return null;
  if (typeof v === 'string') return v.slice(0, 10);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${v.getFullYear()}-${p(v.getMonth() + 1)}-${p(v.getDate())}`;
}
/** اليوم اللي قبله */
export const dayBefore = (ymd: string): string => new Date(Date.parse(`${ymd}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
/** التاريخ في رسايل المستخدم زي الشاشات: يوم/شهر/سنة (2027-01-01 ← 1/1/2027) */
export const dmy = (v: string): string => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(v); return m ? `${Number(m[3])}/${Number(m[2])}/${m[1]}` : v; };
