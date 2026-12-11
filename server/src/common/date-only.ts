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
