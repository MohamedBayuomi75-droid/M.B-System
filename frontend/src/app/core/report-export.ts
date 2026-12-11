/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * تصدير التقارير الإدارية (11.3/11.4، DEC-0150 د-10) لـ Excel بـ SheetJS اللي مع البرنامج (/app/vendor/xlsx.full.min.js).
 * سطر عنوان (التقرير والفلتر ووقت الحساب)، والعناوين، والصفوف (الأرقام كأرقام مش نص)، وسطر إجمالي اختياري. الشيت من اليمين للشمال.
 */
function loadXlsx(): Promise<any> {
  const w = window as any;
  if (w.XLSX) return Promise.resolve(w.XLSX);
  return new Promise((resolve, reject) => {
    const sc = document.createElement('script'); sc.src = '/app/vendor/xlsx.full.min.js';
    sc.onload = () => resolve(w.XLSX); sc.onerror = () => reject(new Error('تعذّر تحميل مكتبة Excel'));
    document.head.appendChild(sc);
  });
}
/** قيمة رقمية للخلية: فاضي لو مفيش، ورقم لو فيه */
export const xn = (v: unknown) => (v === null || v === undefined || v === '' ? '' : Number(v));

// ---------- باك لوج #7: خلايا رقمية حقيقية (SUM بيشتغل) من غير ما نحسب أي مبلغ في الواجهة — بنقرا النص اللي جاي من السيرفر بس
const AR_DIGITS = '٠١٢٣٤٥٦٧٨٩', FA_DIGITS = '۰۱۲۳۴۵۶۷۸۹';
const normDigits = (s: string) => s.replace(/[٠-٩۰-۹]/g, (c) => String(Math.max(AR_DIGITS.indexOf(c), FA_DIGITS.indexOf(c))));
/** أعمدة نصية بطبيعتها (أكواد/أرقام مرجعية/تليفونات): ما بتتحوّلش لأرقام حتى لو شكلها أرقام */
const TEXT_HEADER = /(كود|رقم|هاتف|موبايل|تليفون|بطاقة|قومي|حساب|سجل|ضريب|code|no\b|id\b|phone|mobile)/i;
/**
 * نص → رقم لو هو رقم صريح (مع فواصل آلاف اختيارية، وعلامة سالب، وأرقام عربية). بيرجّع القيمة وعدد الخانات العشرية.
 * بيرفض: الأصفار في الأول (كود 007)، وأكتر من 15 رقم (الدقة بتضيع في Excel) — بيفضلوا نص زي ما هم.
 */
export function parseCellNumber(raw: unknown): { n: number; dec: number } | null {
  if (typeof raw === 'number') return Number.isFinite(raw) ? { n: raw, dec: (String(raw).split('.')[1] ?? '').length } : null;
  if (typeof raw !== 'string') return null;
  const t = normDigits(raw.replace(/[\u200e\u200f\u202a-\u202e\u00a0\s]/g, '').replace(/[٬]/g, ',').replace(/٫/g, '.').replace(/[−–]/g, '-'));
  if (!/^-?(\d{1,3}(,\d{3})+|\d+)(\.\d+)?$/.test(t)) return null;
  const clean = t.replace(/,/g, ''), unsigned = clean.replace(/^-/, ''), [int, frac = ''] = unsigned.split('.');
  if (int.length > 1 && int.startsWith('0')) return null;
  if (int.length + frac.length > 15) return null;
  return { n: Number(clean), dec: frac.length };
}
/** صفوف جاهزة للتصدير: الأعمدة الرقمية بتتحوّل لأرقام (numCols صريحة، أو استنتاج: كل الخلايا الغير فاضية أرقام)، وبترجع الخانات العشرية لكل عمود */
export function buildRows(head: string[], rows: unknown[][], numCols?: number[]): { rows: unknown[][]; decimals: (number | null)[] } {
  const explicit = numCols ? new Set(numCols) : null;
  const isNum = head.map((h, i) => {
    if (explicit) return explicit.has(i);
    if (TEXT_HEADER.test(h)) return false;
    let seen = false;
    for (const r of rows) { const v = r[i]; if (v === '' || v === null || v === undefined) continue; if (!parseCellNumber(v)) return false; seen = true; }
    return seen;
  });
  const decimals: (number | null)[] = head.map(() => null);
  const out = rows.map((r) => r.map((v, i) => {
    if (!isNum[i]) return v;
    if (v === '' || v === null || v === undefined) return '';
    const p = parseCellNumber(v);
    if (!p) return explicit ? xn(v) : v;
    decimals[i] = Math.min(6, Math.max(decimals[i] ?? 0, p.dec));
    return p.n;
  }));
  return { rows: out, decimals };
}
const fmtCode = (dec: number) => (dec > 0 ? `#,##0.${'0'.repeat(dec)}` : '#,##0');

export async function exportReport(o: { title: string; sheet: string; file: string; head: string[]; rows: unknown[][]; total?: unknown[]; wide?: number[]; decimals?: (number | null)[] }) {
  const X = await loadXlsx();
  const ws = X.utils.aoa_to_sheet([[o.title], [], o.head, ...o.rows, ...(o.total ? [o.total] : [])]);
  ws['!cols'] = o.head.map((h, i) => ({ wch: (o.wide ?? [1]).includes(i) ? 28 : Math.max(10, h.length + 2) }));
  if (o.decimals) {
    const last = 3 + o.rows.length + (o.total ? 1 : 0);
    for (let r = 3; r < last; r++) o.decimals.forEach((d, c) => { const cell = ws[X.utils.encode_cell({ r, c })]; if (d !== null && cell && cell.t === 'n') cell.z = fmtCode(d); });
  }
  const wb = X.utils.book_new(); wb.Workbook = { Views: [{ RTL: true }] };
  X.utils.book_append_sheet(wb, ws, o.sheet);
  X.writeFile(wb, o.file);
}
