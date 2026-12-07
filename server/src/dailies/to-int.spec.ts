import { round2, toInt } from './dailies-rules';

/** 11.8: الطرق السريعة في round2 وtoInt (الرقم الصحيح، والرقم العادي كنص) = الحساب الأصلي بالظبط (حتى -0) */
function original(n: unknown): number {
  const r2 = (v: unknown) => { const x = Number(v); if (!Number.isFinite(x)) return 0; return Math.round((x + (x < 0 ? -Number.EPSILON : Number.EPSILON)) * 100) / 100; };
  if (n == null || n === '') return 0;
  if (typeof n === 'number') return Number.isFinite(n) ? r2(n) : 0;
  let s = String(n).trim().replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)));
  s = s.replace(/٫/g, '.').replace(/[٬،]/g, '').replace(/,/g, '').replace(/[^\d.-]/g, '');
  const x = Number(s); return Number.isFinite(x) ? r2(x) : 0;
}
describe('toInt / round2 fast paths = original', () => {
  const xs: unknown[] = [0, -0, 1, -1, 250, 1e11, -1e11, 1e12, 2 ** 53, 0.5, 1.005, -2.675, NaN, Infinity, '0', '-0', '12', '-12', '12.5', '12.345', ' 12 ', '1,200', '٢٥٠', '12.', '.5', '-', '', null, undefined, '00012', '1e3', true, {}];
  for (let i = -5000; i < 5000; i++) xs.push(i, i / 7, String(i), String(i / 4), String(i * 1.005));
  it('toInt', () => { for (const x of xs) expect([x, Object.is(toInt(x), original(x))]).toEqual([x, true]); });
  it('round2 (numbers)', () => { for (const x of xs) if (typeof x === 'number' && Number.isFinite(x)) expect([x, Object.is(round2(x), original(x))]).toEqual([x, true]); });
});
