import { Money } from '../common/money';

/**
 * قواعد تكلفة المخزون (13م.8أ — B-20/B-50): دوال نقية بـ Money (6 خانات، HALF_UP) من غير JS Number.
 * التكلفة «الوارد أولاً يصرف أولاً» (FIFO)، و`avgCost` بتاع الصنف = متوسط الرصيد الباقي (للعرض).
 */
export const costOf = (avg: string | null | undefined, last: string | null | undefined): Money => {
  const a = Money.of(avg || '0'); if (!a.isZero()) return a;
  return Money.of(last || '0');
};

/** قيمة = كمية × تكلفة، بتقريب 6 خانات HALF_UP لكل بند */
export const valueOf = (qty: string, cost: Money): Money => Money.of(qty).times(cost).round();

/** فرق الجرد = الفعلي − الدفتري */
export const varianceOf = (counted: string, system: string): Money => Money.of(counted).minus(system);

/** رقم الجرد: STK من 2026-12-31. اللي قبلها اتسجّل بـ SC- (بادئة عقود المقاولين) وبيفضل برقمه */
export const codeOf = (y: number, n: number) => `STK-${y}-${String(n).padStart(5, '0')}`;
export const year = (d: Date = new Date()) => d.getUTCFullYear();
export const todayISO = (d: Date = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export interface MoveRow { type: string; item_id: string; qty: string; location_id: string; to_location_id: string; unit_cost: string | null }
/**
 * تكلفة الصرف «الوارد أولاً يصرف أولاً» (قرار المستخدم 2026-12-14): طبقات لكل صنف في كل مخزن، بتتبني من الحركات بترتيبها.
 *  - وارد/تسوية بالزيادة: طبقة جديدة بتكلفتها (ومن غير تكلفة ← آخر تكلفة معروفة للصنف).
 *  - منصرف/تسوية بالنقص: من أقدم طبقة. التحويل: نفس الطبقات بتكلفتها وعمرها للمخزن التاني.
 *  - عجز في بيانات قديمة (صرف قبل وارده) بيتخصم من أول وارد بعده.
 * الحركات القديمة مابتتعدّلش؛ الطبقات للحساب بس.
 */
export interface Layer { qty: Money; cost: Money | null; seq: number }
export interface FifoStock { layers: Map<string, Layer[]>; last: Map<string, Money> }
const key = (item: string, loc: string) => `${item}\u0000${loc}`;
const zero = () => Money.zero();

/** بياخد الكمية من أقدم الطبقات (بيعدّل القايمة)، وبيرجّع المأخوذ والعجز */
function take(list: Layer[], qty: Money): { taken: Layer[]; short: Money } {
  const taken: Layer[] = [];
  let need = qty;
  while (need.cmp('0') > 0 && list.length) {
    const l = list[0];
    const q = l.qty.cmp(need) > 0 ? need : l.qty;
    taken.push({ qty: q, cost: l.cost, seq: l.seq });
    need = need.minus(q);
    if (q.cmp(l.qty) === 0) list.shift();
    else list[0] = { ...l, qty: l.qty.minus(q) };
  }
  return { taken, short: need };
}

export function fifoStock(rows: MoveRow[]): FifoStock {
  const layers = new Map<string, Layer[]>();
  const last = new Map<string, Money>();
  const debt = new Map<string, Money>();
  const at = (k: string) => { let v = layers.get(k); if (!v) layers.set(k, (v = [])); return v; };
  const put = (k: string, l: Layer) => {
    const owed = debt.get(k) ?? zero();
    const used = owed.cmp(l.qty) > 0 ? l.qty : owed;
    debt.set(k, owed.minus(used));
    const left = l.qty.minus(used);
    if (left.isZero()) return;
    const list = at(k);
    const i = list.findIndex((x) => x.seq > l.seq);
    list.splice(i < 0 ? list.length : i, 0, { ...l, qty: left });
  };
  rows.forEach((r, seq) => {
    const qty = Money.of(r.qty || '0');
    const k = key(r.item_id, r.location_id);
    if (r.type === 'in' || r.type === 'adjust_in') {
      if (r.unit_cost != null) last.set(r.item_id, Money.of(r.unit_cost));
      put(k, { qty, cost: last.get(r.item_id) ?? null, seq });
    } else if (r.type === 'out' || r.type === 'adjust_out') {
      const { short } = take(at(k), qty);
      if (!short.isZero()) debt.set(k, (debt.get(k) ?? zero()).plus(short));
    } else if (r.type === 'transfer') {
      const { taken, short } = take(at(k), qty);
      const dest = key(r.item_id, r.to_location_id);
      for (const l of taken) put(dest, l);
      if (!short.isZero()) { debt.set(k, (debt.get(k) ?? zero()).plus(short)); put(dest, { qty: short, cost: last.get(r.item_id) ?? null, seq }); }
    }
  });
  return { layers, last };
}

/** الطبقة اللي من غير تكلفة مسجّلة بتاخد تكلفة الصنف (fallback)؛ الوارد المجاني المسجّل بصفر بيفضل صفر */
const sumValue = (ls: Layer[], fallback: Money) => Money.sum(ls.map((l) => l.qty.times(l.cost ?? fallback).round())).round();

/** تكلفة صرف كمية من مخزن (من غير ما يغيّر الطبقات) */
export function issueCost(s: FifoStock, item: string, location: string, qty: string, fallback: Money): { value: Money; unitCost: Money } {
  const q = Money.of(qty);
  const { taken, short } = take([...(s.layers.get(key(item, location)) ?? [])], q);
  if (!short.isZero()) taken.push({ qty: short, cost: s.last.get(item) ?? null, seq: 0 });
  const value = sumValue(taken, fallback);
  return { value, unitCost: q.isZero() ? zero() : value.div(q).round() };
}

/** الباقي من صنف: في مخزن واحد أو على كل المخازن (location = null). estimated = فيه كمية من غير تكلفة مسجّلة */
export function stockValue(s: FifoStock, item: string, location: string | null, fallback: Money = zero()): { qty: Money; value: Money; estimated: boolean } {
  const ls = location
    ? s.layers.get(key(item, location)) ?? []
    : [...s.layers.entries()].filter(([k]) => k.startsWith(`${item}\u0000`)).flatMap(([, v]) => v);
  return { qty: Money.sum(ls.map((l) => l.qty)), value: sumValue(ls, fallback), estimated: ls.some((l) => l.cost === null) };
}

/** متوسط تكلفة الرصيد الباقي (للعرض في بطاقة الصنف)؛ لو الرصيد خلص بنسيب القيمة الحالية */
export function remainingAverage(rows: MoveRow[], item: string, fallback: Money): Money {
  const v = stockValue(fifoStock(rows), item, null, fallback);
  return v.qty.isZero() ? fallback.round() : v.value.div(v.qty).round();
}

/** بنود فاتورة المورد: الحقول بتتخزّن نص، كل بند في سطر (نفس ترتيب شاشة الفاتورة) */
export interface InvoiceLine { index: number; desc: string; internalCode: string; qty: string | null; unitPrice: string | null }
export function invoiceLines(d: Record<string, unknown>): InvoiceLine[] {
  const L = (k: string) => (d[k] == null ? [] : String(d[k]).split('\n').map((x) => x.trim()));
  const desc = L('description'), code = L('internalCode'), qty = L('quantity'), price = L('unitPrice');
  const num = (v: string | undefined) => (v && /^\d{1,13}(\.\d{1,6})?$/.test(v) ? v : null);
  const n = Math.max(desc.length, code.length, qty.length, price.length);
  const out: InvoiceLine[] = [];
  for (let i = 0; i < n; i++) {
    const q = num(qty[i]), p = num(price[i]);
    if (!q && !p && !(desc[i] ?? '') && !(code[i] ?? '')) continue; // سطر فاضي
    out.push({ index: i, desc: desc[i] ?? '', internalCode: code[i] ?? '', qty: q ? Money.of(q).toFixed(5) : null, unitPrice: p ? Money.of(p).round().toFixed() : null });
  }
  return out;
}

/** طبقات التكلفة الباقية لصنف (كل مخزن أو مخزن واحد)، من الأقدم للأحدث — للعرض بس، مابتغيّرش الحساب */
export function costLayers(s: FifoStock, item: string, location: string | null): { locationId: string; qty: Money; cost: Money | null; seq: number }[] {
  const out: { locationId: string; qty: Money; cost: Money | null; seq: number }[] = [];
  for (const [k, list] of s.layers.entries()) {
    const [it, loc] = k.split('\u0000');
    if (it !== item || (location && loc !== location)) continue;
    for (const l of list) out.push({ locationId: loc, qty: l.qty, cost: l.cost, seq: l.seq });
  }
  return out.sort((a, b) => a.seq - b.seq);
}

/** مطابقة بند الفاتورة بصنف المخزن: الكود الداخلي هو الهوية، ومن غير كود بالاسم */
const nameKey = (v: unknown) => String(v ?? '').toLowerCase().replace(/[ً-ْـ]/g, '').replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/\s+/g, ' ').trim();
export interface StockLine extends InvoiceLine { name: string; description: string; unit: string; supplierCode: string }
export function stockLines(d: Record<string, unknown>): StockLine[] {
  const L = (k: string) => (d[k] == null ? [] : String(d[k]).split('\n').map((x) => x.trim()));
  const long = L('itemDescription'), unit = L('unit'), sup = L('supplierItemCode');
  return invoiceLines(d).map((l) => ({ ...l, name: l.desc || (long[l.index] ?? ''), description: long[l.index] ?? '', unit: unit[l.index] ?? '', supplierCode: sup[l.index] ?? '' }));
}
export function itemMatcher(items: { id: string; data: Record<string, unknown> }[]) {
  const byCode = new Map<string, string>(), byName = new Map<string, string>(), freeByName = new Map<string, string>();
  const add = (id: string, data: Record<string, unknown>) => {
    for (const c of [data.code, data.internalCode]) if (c) byCode.set(String(c), id);
    if (data.name) { byName.set(nameKey(data.name), id); if (!data.internalCode) freeByName.set(nameKey(data.name), id); }
  };
  for (const i of items) add(i.id, i.data);
  // بالكود الداخلي أولًا؛ من غير كود بالاسم؛ وبكود جديد على صنف بنفس الاسم لسه مالوش كود داخلي
  return { add, find: (l: { internalCode: string; name?: string; desc: string }) => (l.internalCode ? byCode.get(l.internalCode) ?? freeByName.get(nameKey(l.name ?? l.desc)) : byName.get(nameKey(l.name ?? l.desc))) };
}
/** أصناف في الفاتورة ومش في الكتالوج: بتتسجل من غير أي رصيد ولا تكلفة */
export function newStockItems(invoice: Record<string, unknown>, items: { id: string; data: Record<string, unknown> }[], prefix: string, newId: () => string) {
  const m = itemMatcher(items);
  let max = 0;
  for (const i of items) { const n = String(i.data.code ?? '').match(/(\d+)\s*$/); if (n) max = Math.max(max, parseInt(n[1], 10) || 0); }
  const out: { id: string; code: string; internalCode: string; name: string; unit: string; category: string; minQty: null; avgCost: number; lastCost: number; notes: string }[] = [];
  for (const l of stockLines(invoice)) {
    if (!l.name || m.find(l)) continue;
    const id = newId();
    const code = prefix + String(++max).padStart(4, '0');
    out.push({ id, code, internalCode: l.internalCode, name: l.name.slice(0, 200), unit: l.unit.slice(0, 50) || 'قطعة', category: '', minQty: null, avgCost: 0, lastCost: 0, notes: l.description.slice(0, 2000) });
    m.add(id, { code, internalCode: l.internalCode, name: l.name });
  }
  return out;
}
