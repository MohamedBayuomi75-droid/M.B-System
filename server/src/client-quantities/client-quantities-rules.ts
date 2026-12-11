import { Money } from '../common/money';

/** قواعد المقايسات والحصر (13م.6ب) — دوال نقية بـ Money (6 خانات HALF_UP)، من غير أي JS Number */
export const METHODS = ['يدوي', 'حجم', 'مساحة', 'طول', 'عدد'] as const;
export const SURVEY_STATUSES = ['مسودة', 'معتمد', 'تم التفاوض', 'تم التعاقد', 'مرفوض', 'ملغي'] as const;

export interface ItemIn { code?: string; name?: string; unit?: string; method?: string; qty?: string; price?: string; length?: string; width?: string; height?: string; count?: string; notes?: string; isHeader?: boolean }
export interface ItemOut { code: string | null; name: string | null; unit: string | null; method: string; length: string | null; width: string | null; height: string | null; countN: string | null; qty: string; price: string; total: string; notes: string | null; isHeader: boolean }

const m = (v: string | undefined) => Money.of(v && v.trim() !== '' ? v : '0');
const opt = (v: string | undefined) => (v && v.trim() !== '' ? Money.of(v).round().toFixed() : null);
const txt = (v: string | undefined) => (v && v.trim() !== '' ? v.trim() : null);

/** الكمية حسب طريقة الحصر (زي clCalcSurveyItem في القديمة): كمية الأبعاد بتغلب اليدوي، وبتتقرّب لـ 3 خانات */
export function quantity(it: ItemIn): Money {
  const method = it.method ?? 'يدوي';
  const L = m(it.length), W = m(it.width), H = m(it.height);
  const C = m(it.count).isZero() ? Money.of('1') : m(it.count);
  let q = m(it.qty);
  if (method === 'حجم' && (!L.isZero() || !W.isZero() || !H.isZero())) q = L.times(W).times(H).times(C);
  else if (method === 'مساحة' && (!L.isZero() || !W.isZero())) q = L.times(W).times(C);
  else if (method === 'طول' && !L.isZero()) q = L.times(C);
  else if (method === 'عدد') q = m(it.count).isZero() ? m(it.qty) : m(it.count);
  return q.round(3);
}

/** بند محسوب: الإجمالي = كمية × سعر (6 خانات)، والعنوان الفرعي إجماليه صفر */
export function calcItem(it: ItemIn, surveyKind: boolean): ItemOut {
  const method = surveyKind ? (it.method ?? 'يدوي') : 'يدوي';
  const header = !!it.isHeader && surveyKind;
  const qty = header ? Money.zero() : quantity({ ...it, method });
  const price = header ? Money.zero() : m(it.price);
  return {
    code: txt(it.code), name: txt(it.name), unit: txt(it.unit), method,
    length: surveyKind ? opt(it.length) : null, width: surveyKind ? opt(it.width) : null, height: surveyKind ? opt(it.height) : null, countN: surveyKind ? opt(it.count) : null,
    qty: qty.round().toFixed(), price: price.round().toFixed(), total: qty.times(price).round().toFixed(), notes: surveyKind ? txt(it.notes) : null, isHeader: header,
  };
}

export const totalOf = (items: { total: string; isHeader?: boolean }[]) => Money.sum(items.filter((i) => !i.isHeader).map((i) => i.total)).round().toFixed();
export const codeOf = (prefix: 'BQ' | 'WS', y: number, n: number) => `${prefix}-${y}-${String(n).padStart(5, '0')}`;
export const year = (d: Date = new Date()) => d.getUTCFullYear();
