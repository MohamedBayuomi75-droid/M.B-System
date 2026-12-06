import { DataSource } from 'typeorm';
import { verifyAttachments } from '../files/attachments-verify';
import { reconcileModule } from './module-cutover';
import { MODULES } from './parties-cutover';

/**
 * 12.8 (د-6) — جزء القاعدة في المطابقة النهائية. **قراءة بس**، و**أعداد وبصمات بس** (مفيش أي قيمة من البيانات).
 * بيجمّع المطابقات الموجودة: مطابقة النقل لكل موديول (reconcileModule)، وعدد سجلات كل مجموعة في الشكل القديم (legacy_records)،
 * والتحقق من المرفقات (12.6). ومع `expect` (تقرير قديم من نفس الأداة، مثلًا قبل النقل على البروفة) بيقارن العدد والبصمة.
 */
export interface FinalReconcileDb {
  at: string;
  modules: { module: string; cutover: number; collections: { collection: string; source: 'records' | 'table'; count: number; content: string; order: string }[] }[];
  others: { collections: number; count: number; content: string };
  legacy: { collections: number; count: number; byCollection: Record<string, number> };
  attachments: { ok: boolean; totals: Record<string, number>; problems: Record<string, number> };
  compare?: { against: string; matched: number; mismatches: { what: string; expected: string; actual: string }[] };
  ok: boolean;
}

export async function finalReconcileDb(ds: DataSource, opts: { expect?: FinalReconcileDb; deep?: boolean; attachmentsDir?: string } = {}): Promise<FinalReconcileDb> {
  const modules: FinalReconcileDb['modules'] = [];
  let others: FinalReconcileDb['others'] = { collections: 0, count: 0, content: '' };
  const all = Object.values(MODULES).flatMap((m) => m.collections.map((c) => c.collection));
  for (const [name, spec] of Object.entries(MODULES)) {
    const r = await reconcileModule(ds, spec);
    modules.push({ module: name, cutover: r.collections.filter((c) => c.source === 'table').length, collections: r.collections });
  }
  // «باقي المجموعات» مرة واحدة لكل الموديولات (مش لكل موديول لوحده)
  [others] = await ds.query(`SELECT count(DISTINCT collection)::int AS collections, count(*)::int AS count,
      coalesce(md5(string_agg(collection || '/' || id || ':' || rev || ':' || md5(data::text), ',' ORDER BY collection, id)), '') AS content
    FROM legacy_records WHERE deleted_at IS NULL AND NOT (collection = ANY($1))`, [all]);
  const rows: { collection: string; n: number }[] = await ds.query(`SELECT collection, count(*)::int AS n FROM legacy_records WHERE deleted_at IS NULL GROUP BY collection ORDER BY collection`);
  const legacy = { collections: rows.length, count: rows.reduce((s, r) => s + r.n, 0), byCollection: Object.fromEntries(rows.map((r) => [r.collection, r.n])) };
  const a = await verifyAttachments(ds, { deep: opts.deep, dir: opts.attachmentsDir });
  const report: FinalReconcileDb = { at: new Date().toISOString(), modules, others, legacy, attachments: { ok: a.ok, totals: a.totals as unknown as Record<string, number>, problems: a.problems as unknown as Record<string, number> }, ok: a.ok };
  if (opts.expect) report.compare = compareFinal(opts.expect, report);
  if (report.compare?.mismatches.length) report.ok = false;
  return report;
}

/** مقارنة تقريرين: عدد وبصمة كل مجموعة في كل موديول، وباقي المجموعات، وعدد كل مجموعة في الشكل القديم. بصمة الترتيب مش بتتقارن (الترتيب ممكن يتغيّر بالنقل) */
export function compareFinal(expected: FinalReconcileDb, actual: FinalReconcileDb): NonNullable<FinalReconcileDb['compare']> {
  const mismatches: { what: string; expected: string; actual: string }[] = [];
  let matched = 0;
  const check = (what: string, e: unknown, a: unknown) => { if (String(e) === String(a)) matched++; else mismatches.push({ what, expected: String(e ?? '—'), actual: String(a ?? '—') }); };
  const idx = (r: FinalReconcileDb) => new Map(r.modules.flatMap((m) => m.collections.map((c) => [c.collection, c] as const)));
  const E = idx(expected), A = idx(actual);
  for (const k of [...new Set([...E.keys(), ...A.keys()])].sort()) {
    check(`${k}: العدد`, E.get(k)?.count, A.get(k)?.count);
    check(`${k}: البصمة`, E.get(k)?.content, A.get(k)?.content);
  }
  check('باقي المجموعات: العدد', expected.others.count, actual.others.count);
  check('باقي المجموعات: البصمة', expected.others.content, actual.others.content);
  for (const k of [...new Set([...Object.keys(expected.legacy.byCollection), ...Object.keys(actual.legacy.byCollection)])].sort()) check(`الشكل القديم ${k}: العدد`, expected.legacy.byCollection[k], actual.legacy.byCollection[k]);
  return { against: expected.at, matched, mismatches };
}
