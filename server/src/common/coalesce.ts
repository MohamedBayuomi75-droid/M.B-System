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

/**
 * 11.8: مشاركة جوه «تحميل» واحد (زي طلبات اللوحة الواحدة بنفس x-load-id): النتيجة بتفضل متاحة لباقي طلبات نفس التحميل حتى بعد ما تخلص
 * (لحد 20 ثانية)، وأي commit بيلغيها (الجيل في المفتاح). التحميل مفتاحه فيه المستخدم، فمفيش مشاركة بين مستخدمين.
 */
const LOAD_TTL_MS = 20_000;
const loads = new Map<string, { at: number; m: Map<string, Promise<unknown>> }>();
export function withinLoad<T>(load: string, key: string, f: () => Promise<T>): Promise<T> {
  const now = Date.now();
  for (const [k, v] of loads) { if (now - v.at <= LOAD_TTL_MS && loads.size <= 500) break; loads.delete(k); } // الأقدم الأول (ترتيب الإضافة)
  let L = loads.get(load);
  if (!L) loads.set(load, (L = { at: now, m: new Map() }));
  const k = `${generation}|${key}`;
  let p = L.m.get(k) as Promise<T> | undefined;
  if (!p) { const m = L.m; p = f(); m.set(k, p); p.catch(() => m.delete(k)); }
  return p;
}

/** بيزوّد جيل الكتابة بعد أي commit (مسجّل في إعدادات TypeORM) */
@EventSubscriber()
export class WriteGeneration implements EntitySubscriberInterface {
  afterTransactionCommit(): void { generation++; }
}

export interface RawRow { id: string; data: Record<string, any>; rev: number } // eslint-disable-line @typescript-eslint/no-explicit-any

/**
 * 12.5ب (D-0025): كاش حقيقي لسجلات المجموعات ومستندات الإعدادات، بيتمسح أوتوماتيك مع أي كتابة.
 *  - **نسخة المجموعة** = آخر `seq` ليها في جدول التغييرات (`changes`، append-only). كل كتابة من التطبيق (DataService.sync) بتضيف سطر فيه
 *    في نفس الـ transaction، فبعد الـ commit النسخة بتتغير والقراية الجاية بتحمّل من جديد. الاستعلام ده بيستخدم فهرس (collection, seq) فهو لحظي.
 *  - **الترتيب مهم:** النسخة بتتقري **قبل** السجلات. لو حصلت كتابة بينهم، السجلات اللي اتحفظت أحدث من النسخة، فأول قراية بعدها هتلاقي نسخة
 *    مختلفة وتحمّل تاني (تحميل زيادة، مش قراية قديمة).
 *  - **الكاش لكل قاعدة بيانات** (WeakMap على الـ DataSource)، فقاعدتين في نفس الـ process (الاختبارات) مابيتلخبطوش.
 *  - **النتيجة مشتركة ومتجمّدة (Object.freeze):** أي كود يحاول يعدّل فيها بيقع فورًا بدل ما يغيّر الأرقام لكل المستخدمين.
 *  - **جوه transaction مفيش كاش:** الـ repositories بتقرا بالـ EntityManager مباشرة.
 */
const DOC_VERSION_COLLECTION = '$doc'; // نفس DOC_COLLECTION في data.service
type Cached<T> = { ver: string; value: Promise<T> };
const CACHES = new WeakMap<DataSource, Map<string, Cached<unknown>>>();
function cacheOf(ds: DataSource) { let m = CACHES.get(ds); if (!m) CACHES.set(ds, (m = new Map())); return m; }
let cacheStats = { hits: 0, loads: 0 };
/** للاختبار والتشخيص: عدد مرات الكاش والتحميل */
export function rowCacheStats() { return { ...cacheStats }; }
export function resetRowCacheStats() { cacheStats = { hits: 0, loads: 0 }; }

function collectionVersion(ds: DataSource, collection: string): Promise<string> {
  return coalesce(`ver:${collection}`, async () => {
    const [r] = await ds.query(`SELECT max(seq)::text AS v FROM changes WHERE collection = $1`, [collection]);
    return r?.v ?? '0';
  });
}
export function deepFreeze<T>(v: T): T {
  if (v && typeof v === 'object' && !Object.isFrozen(v)) { Object.freeze(v); for (const k of Object.keys(v as object)) deepFreeze((v as Record<string, unknown>)[k]); }
  return v;
}
async function cached<T>(ds: DataSource, key: string, collection: string, load: () => Promise<T>): Promise<T> {
  const ver = await collectionVersion(ds, collection);
  const m = cacheOf(ds);
  const hit = m.get(key) as Cached<T> | undefined;
  if (hit && hit.ver === ver) { cacheStats.hits++; return hit.value; }
  cacheStats.loads++;
  const value = coalesce(`${key}@${ver}`, load).then(deepFreeze);
  const entry = { ver, value };
  m.set(key, entry);
  value.catch(() => { if (m.get(key) === entry) m.delete(key); });
  return value;
}

/** سجلات مجموعة (legacy_records) — نفس الاستعلام في كل الـ repositories، وبكاش لحد ما المجموعة تتغير (للقراية بس، برا الـ transaction) */
export function sharedRows(ds: DataSource, collection: string): Promise<RawRow[]> {
  return cached(ds, `rows:${collection}`, collection, () => ds.query(`SELECT id, data, rev FROM legacy_records WHERE collection = $1 AND deleted_at IS NULL ORDER BY created_at, id`, [collection]));
}

/** مستند إعدادات (docs) — نفس الكاش (أي تغيير في أي مستند بيمسح كاش المستندات كلها) */
export function sharedDoc(ds: DataSource, key: string): Promise<{ data: unknown; rev: number } | null> {
  return cached(ds, `doc:${key}`, DOC_VERSION_COLLECTION, async () => { const [r] = await ds.query(`SELECT data, rev FROM docs WHERE key = $1`, [key]); return r ? { data: r.data, rev: Number(r.rev) } : null; });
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

/**
 * 12.5ب (D-0025): نتيجة حساب تقيل (جدول المستحقات، والشبكة الشهرية، وتكلفة المشاريع، …) محفوظة على «سياق» مبني من المصفوفات المشتركة.
 *  - السياق بيتبني مرة لكل نسخة بيانات (memoOn على مصفوفات sharedRows)، فلما أي مجموعة تتغير بيطلع سياق جديد والنتايج القديمة بتروح معاه (WeakMap).
 *  - المفتاح لازم يحتوي على **كل** حاجة النتيجة بتعتمد عليها غير السياق: الاستعلام، ونطاق مشاريع المستخدم، وصلاحية الحقول، وتاريخ النهارده.
 *  - النتيجة متجمّدة (مشتركة بين المستخدمين)، وآخر 64 مفتاح بس لكل سياق.
 */
const RESULTS = new WeakMap<object, Map<string, unknown>>();
const RESULTS_PER_OWNER = 64;
export function memoResult<T>(owner: object, key: string, f: () => T): T {
  let m = RESULTS.get(owner);
  if (!m) RESULTS.set(owner, (m = new Map()));
  if (m.has(key)) { const v = m.get(key); m.delete(key); m.set(key, v); cacheStats.hits++; return v as T; }
  const v = deepFreeze(f());
  m.set(key, v);
  if (m.size > RESULTS_PER_OWNER) m.delete(m.keys().next().value as string);
  return v;
}
