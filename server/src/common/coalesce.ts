import { DataSource, EntityManager, EntitySubscriberInterface, EventSubscriber } from 'typeorm';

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
type Prev<T> = { ver: string; value: T } | undefined;
type Cached<T> = { ver: string; value: Promise<T>; settled?: T; prev?: Prev<T> };
const CACHES = new WeakMap<DataSource, Map<string, Cached<unknown>>>();
function cacheOf(ds: DataSource) { let m = CACHES.get(ds); if (!m) CACHES.set(ds, (m = new Map())); return m; }
let cacheStats = { hits: 0, loads: 0, deltas: 0 };
/** للاختبار والتشخيص: مرات الكاش، والتحميل الكامل، والتحديث بالتغييرات بس */
export function rowCacheStats() { return { ...cacheStats }; }
export function resetRowCacheStats() { cacheStats = { hits: 0, loads: 0, deltas: 0 }; }
/** آخر نسخة خلص تحميلها فعلاً، عشان نكمّل عليها بالتغييرات بس */
const loaded = <T>(hit: Cached<T> | undefined): Prev<T> => (hit && hit.settled !== undefined ? { ver: hit.ver, value: hit.settled } : hit?.prev);
function setEntry<T>(m: Map<string, Cached<unknown>>, key: string, ver: string, value: Promise<T>, prev?: Prev<T>) {
  const entry: Cached<T> = { ver, value, prev };
  m.set(key, entry as Cached<unknown>);
  value.then((v) => { entry.settled = v; entry.prev = undefined; }, () => { if (m.get(key) === entry) m.delete(key); });
}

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
async function cached<T>(ds: DataSource, key: string, collection: string, load: (prev: Prev<T>) => Promise<T>): Promise<T> {
  const ver = await collectionVersion(ds, collection);
  const m = cacheOf(ds);
  const hit = m.get(key) as Cached<T> | undefined;
  if (hit && hit.ver === ver) { cacheStats.hits++; return hit.value; }
  const prev = loaded(hit);
  const value = coalesce(`${key}@${ver}`, () => load(prev)).then(deepFreeze);
  setEntry(m, key, ver, value, prev);
  return value;
}

/**
 * 12.5ب: القراية جوه الحفظ. الحفظ (DataService.sync) بياخد قفل الكتابة الواحد، وبعدين خطوة «before» بتاعة الموديول بتقرا المجموعات عشان تحسب.
 * قبل كده كانت بتحمّل المجموعات كاملة من القاعدة وهي ماسكة القفل، فكل حفظ بيستنى اللي قبله. دلوقتي في الفترة دي بس (بعد القفل وقبل أي كتابة
 * في نفس الـ transaction) القراية بتستخدم الكاش **بعد ما تتأكد من نسخة المجموعة بنفس الاتصال**: مع القفل مفيش حد تاني بيكتب، فلو النسخة زي
 * اللي في الكاش يبقى الكاش = اللي في القاعدة بالظبط. ولو مختلفة بتحمّل بالاتصال ده وتحدّث الكاش.
 * **ومابيستناش تحميل لسه شغّال برّه:** التحميل ده ممكن يكون مستني اتصال، والاتصالات كلها مع طلبات مستنية القفل اللي معانا — فالسيرفر كله كان
 * بيقف (10 حفظ في نفس اللحظة). لو اللي في الكاش لسه ماخلصش، الحفظ بيحمّل بالاتصال بتاعه.
 */
const FRESH_TX = new WeakSet<object>();
export function markFreshTx(em: EntityManager): void { FRESH_TX.add(em); }
export function unmarkFreshTx(em: EntityManager): void { FRESH_TX.delete(em); }
async function lockedCached<T>(ds: DataSource, em: EntityManager, key: string, collection: string, load: (prev: Prev<T>) => Promise<T>): Promise<T> {
  const [r] = await em.query(`SELECT max(seq)::text AS v FROM changes WHERE collection = $1`, [collection]);
  const ver: string = r?.v ?? '0';
  const m = cacheOf(ds);
  const hit = m.get(key) as Cached<T> | undefined;
  if (hit && hit.ver === ver && hit.settled !== undefined) { cacheStats.hits++; return hit.settled; }
  const v = deepFreeze(await load(loaded(hit)));
  setEntry(m, key, ver, Promise.resolve(v));
  return v;
}

/**
 * 12.5ب: تحديث الكاش بالتغييرات بس. لما نسخة المجموعة تتغير، بدل ما نحمّل المجموعة كلها (عشرات الآلاف من السجلات بعد كل حفظ)،
 * بنجيب السجلات اللي اتغيرت من جدول التغييرات (seq أكبر من نسخة الكاش) ونحدّثها في نسخة جديدة من المصفوفة:
 *  - المعدّل في مكانه (لو created_at زي ما هو)، والمحذوف بيتشال، والجديد (أو اللي created_at بتاعه اتغير، زي الاسترجاع) بيدخل في مكانه بالترتيب.
 *  - **نفس ترتيب الاستعلام الكامل** (ORDER BY created_at, id): مفتاح الترتيب created_at بالميكروثانية. لو سجل جديد له نفس created_at بتاع سجل
 *    موجود (الترتيب ساعتها بالـ id وبـ collation القاعدة) أو التغييرات كتير (> 2000) أو أي created_at فاضي — تحميل كامل.
 *  - الاختبار (read-cache) بيقارن النتيجة بالاستعلام الكامل بعد إضافة وتعديل وحذف واسترجاع.
 */
const KEY_COL = `to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS.US') AS k`;
const ROWS_SQL = `SELECT id, data, rev, ${KEY_COL} FROM legacy_records WHERE collection = $1 AND deleted_at IS NULL ORDER BY created_at, id`;
const DELTA_MAX = 2000;
const ROW_KEYS = new WeakMap<RawRow[], string[]>();
type KeyedRow = RawRow & { k: string | null };
const plain = (r: KeyedRow): RawRow => ({ id: r.id, data: r.data, rev: r.rev });
async function fullRows(m: EntityManager, collection: string): Promise<RawRow[]> {
  cacheStats.loads++;
  const res: KeyedRow[] = await m.query(ROWS_SQL, [collection]);
  const rows = res.map(plain);
  if (res.every((r) => typeof r.k === 'string')) ROW_KEYS.set(rows, res.map((r) => r.k as string));
  return rows;
}
async function deltaRows(m: EntityManager, collection: string, prev: { ver: string; value: RawRow[] }): Promise<RawRow[] | null> {
  const keys = ROW_KEYS.get(prev.value);
  if (!keys) return null;
  const ch: { id: string }[] = await m.query(`SELECT DISTINCT record_id AS id FROM changes WHERE collection = $1 AND seq > $2`, [collection, prev.ver]);
  if (!ch.length || ch.length > DELTA_MAX) return null;
  const ids = new Set(ch.map((x) => x.id));
  const fresh: KeyedRow[] = await m.query(`SELECT id, data, rev, ${KEY_COL} FROM legacy_records WHERE collection = $1 AND deleted_at IS NULL AND id = ANY($2::text[])`, [collection, [...ids]]);
  if (fresh.some((f) => typeof f.k !== 'string')) return null;
  const byId = new Map(fresh.map((f) => [f.id, f]));
  const rows: RawRow[] = [], out: string[] = [];
  prev.value.forEach((r, i) => {
    if (!ids.has(r.id)) { rows.push(r); out.push(keys[i]); return; }
    const f = byId.get(r.id);
    if (f && f.k === keys[i]) { rows.push(plain(f)); out.push(keys[i]); byId.delete(r.id); } // اتعدّل في مكانه — وإلا اتحذف أو هيدخل في مكانه الجديد تحت
  });
  for (const f of byId.values()) {
    let lo = 0, hi = out.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (out[mid] < f.k!) lo = mid + 1; else hi = mid; }
    if (out[lo] === f.k) return null; // نفس الوقت بالظبط: الترتيب بالـ id حسب القاعدة — تحميل كامل
    rows.splice(lo, 0, plain(f)); out.splice(lo, 0, f.k!);
  }
  ROW_KEYS.set(rows, out);
  cacheStats.deltas++;
  return rows;
}
function rowsLoader(m: EntityManager, collection: string) {
  return async (prev: Prev<RawRow[]>) => (prev && (await deltaRows(m, collection, prev))) || fullRows(m, collection);
}
/**
 * سجلات مجموعة (legacy_records) — نفس الاستعلام في كل الـ repositories:
 *  - برا الـ transaction: من الكاش لحد ما المجموعة تتغير (وبعدها تحديث بالتغييرات بس).
 *  - جوه الحفظ قبل أي كتابة (markFreshTx): من الكاش بعد التأكد من النسخة بنفس الاتصال.
 *  - جوه أي transaction تاني: من القاعدة مباشرة (ممكن يكون فيه كتابة لسه ماتعملهاش commit).
 */
export function sharedRows(ds: DataSource, collection: string, em?: EntityManager): Promise<RawRow[]> {
  if (!em || em === ds.manager) return cached(ds, `rows:${collection}`, collection, rowsLoader(ds.manager, collection));
  if (FRESH_TX.has(em)) return lockedCached(ds, em, `rows:${collection}`, collection, rowsLoader(em, collection));
  return em.query(ROWS_SQL, [collection]).then((res: KeyedRow[]) => res.map(plain));
}

/** مستند إعدادات (docs) — نفس الكاش (أي تغيير في أي مستند بيمسح كاش المستندات كلها) */
export function sharedDoc(ds: DataSource, key: string, em?: EntityManager): Promise<{ data: unknown; rev: number } | null> {
  const load = (m: EntityManager) => async () => { cacheStats.loads++; const [r] = await m.query(`SELECT data, rev FROM docs WHERE key = $1`, [key]); return r ? { data: r.data, rev: Number(r.rev) } : null; };
  if (!em || em === ds.manager) return cached(ds, `doc:${key}`, DOC_VERSION_COLLECTION, load(ds.manager));
  if (FRESH_TX.has(em)) return lockedCached(ds, em, `doc:${key}`, DOC_VERSION_COLLECTION, load(em));
  return load(em)();
}

/**
 * 12.5ج (D-0025): نسخة ثابتة لكل صف مشترك (زي `{ ...r.data, id: r.id }`): نفس الصف (بالهوية) ← نفس الكائن، حتى بعد ما المجموعة تتغير
 * (التحديث بالتغييرات بيسيب الصفوف اللي ماتغيرتش زي ما هي). كده الحسابات المحفوظة بالسجل (صافي اليومية مثلًا) وملخص المشروع بيفضلوا
 * صالحين للي ماتغيرش. `tag` لازم يبقى ثابت ومختلف لكل شكل. النسخة متجمّدة (سطحيًا؛ والبيانات جوه متجمّدة من الكاش).
 */
const STABLE = new Map<string, WeakMap<object, unknown>>();
export function stableMap<R extends object, T>(rows: readonly R[], tag: string, f: (r: R) => T): T[] {
  let m = STABLE.get(tag);
  if (!m) STABLE.set(tag, (m = new WeakMap()));
  const wm = m;
  return rows.map((r) => {
    if (!r || typeof r !== 'object') return f(r);
    let v = wm.get(r) as T | undefined;
    if (v === undefined) { v = f(r); if (v && typeof v === 'object') Object.freeze(v); wm.set(r, v); }
    return v;
  });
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
