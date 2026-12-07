/**
 * 11.8 (الأداء على 10 أضعاف الحجم): فهارس بتتبني **مرة واحدة لكل مصفوفة** بدل ما كل شخص / مشروع يمسح كل السجلات.
 * للأداء بس — اللي بيستخدمها بيطبّق **نفس الشرط الأصلي** على المجموعة اللي رجعت، فالنتيجة وترتيبها زي المسح الكامل بالظبط
 * (المجموعة بتحافظ على ترتيب المصفوفة، والمفتاح لازم يغطي كل سجل ممكن يطابق الشرط).
 * الفهرس بيتبني تاني لو طول المصفوفة اتغير (حماية لو حد ضاف عليها بعد ما اتفهرست).
 */
type Keys<T> = (x: T) => unknown[];
const GROUPS = new WeakMap<object, Map<string, { n: number; ix: Map<unknown, unknown[]> }>>();
const FIRSTS = new WeakMap<object, { n: number; ix: Map<unknown, unknown> }>();

/** السجلات مجمّعة بمفتاح (أو أكتر من مفتاح للسجل) — `name` بيفرّق بين فهارس مختلفة على نفس المصفوفة */
export function groupBy<T>(list: T[], name: string, keys: Keys<T>): Map<unknown, T[]> {
  let all = GROUPS.get(list);
  if (!all) GROUPS.set(list, (all = new Map()));
  const hit = all.get(name);
  if (hit && hit.n === list.length) return hit.ix as Map<unknown, T[]>;
  const ix = new Map<unknown, T[]>();
  for (const x of list) {
    for (const k of new Set(keys(x))) {
      if (k === undefined || k === null || k === '') continue;
      const a = ix.get(k);
      if (a) a.push(x); else ix.set(k, [x]);
    }
  }
  all.set(name, { n: list.length, ix: ix as Map<unknown, unknown[]> });
  return ix;
}

/** السجلات اللي مفتاحها `key` (أو [] — لو المفتاح فاضي: مفيش سجلات، وعشان كده الشرط الأصلي لازم مايطابقش مفتاح فاضي) */
export function bucket<T>(list: T[], name: string, keys: Keys<T>, key: unknown): T[] {
  if (key === undefined || key === null || key === '') return [];
  return groupBy(list, name, keys).get(key) ?? [];
}

/** أول سجل بالـ id (زي `list.find((x) => x.id === id)` بالظبط) */
export function firstById<T extends { id?: unknown }>(list: T[]): Map<unknown, T> {
  const hit = FIRSTS.get(list);
  if (hit && hit.n === list.length) return hit.ix as Map<unknown, T>;
  const ix = new Map<unknown, T>();
  for (const x of list) if (x && !ix.has(x.id)) ix.set(x.id, x);
  FIRSTS.set(list, { n: list.length, ix });
  return ix;
}
