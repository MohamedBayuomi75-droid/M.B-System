/**
 * تنسيق العرض بنفس دوال الواجهة القديمة (renderer/modules/ledger/helpers.js) — للعرض بس، ومفيش أي حساب مالي هنا (ADR-023).
 * مشترك بين شاشات الفواتير والدفعات وكشف الحساب (المرحلة 7).
 */
import { formatMoney } from './money';

export const AR = '٠١٢٣٤٥٦٧٨٩';
export const toAr = (s: string) => s.replace(/[0-9]/g, (d) => AR[+d]);
export const toLatin = (s: string) => String(s).replace(/[٠-٩]/g, (d) => String(AR.indexOf(d))).replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)));
/** plainMoneyText (helpers.js): أرقام لاتينية من غير فواصل، للإرسال */
export const plain = (v: unknown) => toLatin(String(v ?? '').trim()).replace(/[‎‏‪-‮⁦-⁩]/g, '').replace(/[,٬\s]/g, '').replace(/٫/g, '.').replace(/−/g, '-');
/** roundMoney القديم (Math.round) — للعرض بس، زي fmt */
export const roundMoney = (n: number, d = 6) => { const f = Math.pow(10, d); return Math.round((Number(n) || 0) * f) / f; };
/** lgFmtDate: يوم/شهر/سنة */
export const fmtDate = (v: string) => { const m = String(v || '').match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? `${Number(m[3])}/${Number(m[2])}/${m[1]}` : v || ''; };
/** تاريخ ووقت بتوقيت القاهرة: يوم/شهر/سنة، وأرقام إنجليزية */
export const fmtStamp = (v: unknown): string => {
  const d = new Date(String(v || '')); if (Number.isNaN(d.getTime())) return '';
  const tz = { timeZone: 'Africa/Cairo' } as const;
  return `${fmtDate(d.toLocaleDateString('en-CA', tz))} · ${d.toLocaleTimeString('ar-EG-u-nu-latn', { ...tz, hour: 'numeric', minute: '2-digit' }).replace(/[\u200e\u200f]/g, '')}`;
};
/** fmt (helpers.js:279): أرقام إنجليزي بفاصلة آلاف وخانتين عشريتين (العرض بس؛ التخزين 6 خانات) */
export const legacyFmt = (n: unknown): string => formatMoney(n === null || n === undefined || n === '' ? 0 : (n as string | number));
