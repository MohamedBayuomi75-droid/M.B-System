import { DataSource, EntitySubscriberInterface, EventSubscriber } from 'typeorm';

/**
 * 11.8: طلبات قراية متطابقة **شغّالة في نفس اللحظة** بتشارك تحميل واحد (زي لوحة الإدارة: المؤشرات والتقارير والتنبيهات بالتوازي، وكل واحد
 * محتاج نفس سياق المستحقات أو التكلفة). **مفيش كاش**: أول ما التحميل يخلص بيتمسح، واللي بعده بيحمّل من جديد. للقراية بس (مش جوه transaction)،
 * والنتيجة مشتركة فماحدش يعدّل فيها (السياقات دي بتتقري بس — الفلترة والترتيب على نسخ).
 * **ومفيش قراية قديمة بعد كتابة**: كل transaction بيتعمله commit بيزوّد «جيل الكتابة»، والمفتاح فيه الجيل — فالقراية اللي بتبدأ بعد الـ commit
 * مابتركبش على تحميل بدأ قبله (كل الكتابة على legacy_records جوه transaction).
 */
let generation = 0;
const flights = new Map<string, Promise<unknown>>();
export function coalesce<T>(key: string, f: () => Promise<T>): Promise<T> {
  const k = `${generation}|${key}`;
  const hit = flights.get(k);
  if (hit) return hit as Promise<T>;
  const p = f().finally(() => flights.delete(k));
  flights.set(k, p);
  return p;
}

/** بيزوّد جيل الكتابة بعد أي commit (مسجّل في إعدادات TypeORM) */
@EventSubscriber()
export class WriteGeneration implements EntitySubscriberInterface {
  afterTransactionCommit(): void { generation++; }
}

export interface RawRow { id: string; data: Record<string, any>; rev: number } // eslint-disable-line @typescript-eslint/no-explicit-any
/** سجلات مجموعة (legacy_records) — نفس الاستعلام في كل الـ repositories، والطلبات المتزامنة بتشارك نتيجة واحدة (للقراية بس) */
export function sharedRows(ds: DataSource, collection: string): Promise<RawRow[]> {
  return coalesce(`rows:${collection}`, () => ds.query(`SELECT id, data, rev FROM legacy_records WHERE collection = $1 AND deleted_at IS NULL ORDER BY created_at, id`, [collection]));
}

/** مستند إعدادات (docs) — نفس المشاركة (للقراية بس) */
export function sharedDoc(ds: DataSource, key: string): Promise<{ data: unknown; rev: number } | null> {
  return coalesce(`doc:${key}`, async () => { const [r] = await ds.query(`SELECT data, rev FROM docs WHERE key = $1`, [key]); return r ? { data: r.data, rev: Number(r.rev) } : null; });
}

/** حساب مشتق من مصفوفات مشتركة بيتعمل مرة واحدة طول ما نفس المصفوفات (بالهوية) موجودة — المفتاح أول مصفوفة، والباقي لازم يطابق */
const MEMO = new WeakMap<object, Map<string, { deps: object[]; v: unknown }>>();
export function memoOn<T>(name: string, deps: object[], f: () => T): T {
  let m = MEMO.get(deps[0]);
  if (!m) MEMO.set(deps[0], (m = new Map()));
  const hit = m.get(name);
  if (hit && hit.deps.length === deps.length && hit.deps.every((d, i) => d === deps[i])) return hit.v as T;
  const v = f();
  m.set(name, { deps, v });
  return v;
}
