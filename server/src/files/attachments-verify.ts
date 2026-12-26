import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, join } from 'node:path';
import { DataSource } from 'typeorm';
import { COLLECTIONS_MAP } from '../data/collections-map.generated';
import { inspectFile } from './file-inspector';

/**
 * 12.6 — التحقق من المرفقات (خطة v1.4.5، المرحلة 12: «التحقق من المرفقات والأرشيف»). **قراءة بس.** المخرج أعداد، والتفاصيل (معرّفات المرفقات
 * بس، من غير أسماء ولا محتوى) في ملف محلي لو اتطلب.
 *  - **كل ملف ليه سجل وبصمة:** المحتوى موجود (أو مكانه القديم)، والبصمة (sha256) والحجم مطابقين للمحتوى فعلًا.
 *  - **مفيش مرفق يتيم:** السجل المالك موجود (السجلات، وبنود السلامة والجودة، والتسويات المخزنية). السجل المحذوف حذف ناعم بيتعدّ لوحده
 *    كمعلومة (الحذف بيترجع والمرفق بيرجع معاه)، أما سجل مش موجود أصلًا أو مالك من نوع مش معروف فمشكلة.
 *  - **الإصدارات سليمة:** كل إصدار بيشاور على أصل موجود لنفس السجل، ولكل سلسلة آخر إصدار واحد بس.
 *  - **(اختياري) الفحص العميق:** المحتوى لسه بيعدّي فاحص الملفات (نوعه الفعلي = النوع المسجّل).
 *  - **(اختياري) مجلد الملفات القديم:** مفيش ملف على الديسك مالوش سجل (بالبصمة)، ومفيش سجل قديم ملفه مش موجود.
 */
export interface VerifyOptions { deep?: boolean; dir?: string }
export interface VerifyReport {
  ok: boolean;
  totals: { rows: number; live: number; deleted: number; superseded: number; withContent: number; legacyOnly: number; storageKeyOnly: number; bytes: number;
    /** مرفقات سجلها محذوف حذف ناعم (معلومة مش مشكلة: الحذف بيترجع والمرفق بيرجع معاه) */ ownerSoftDeleted: number };
  problems: {
    noStoredFile: number; hashMismatch: number; sizeMismatch: number; missingHash: number;
    noOwner: number; ownerMissing: number; unknownOwnerType: number;
    brokenVersion: number; versionOwnerMismatch: number; multipleLatest: number;
    kindMismatch: number; rejectedByInspector: number;
    filesWithoutRecord: number; recordsWithoutFile: number;
  };
  folder?: { files: number; matched: number };
  /** معرّفات المرفقات لكل مشكلة (للملف المحلي بس) */
  details: Record<string, string[]>;
}

const RECORD_OWNERS = (ds: DataSource) => ds.query(`
  SELECT a.id, a.owner_collection AS c, a.owner_id AS o,
    CASE
      WHEN a.owner_collection IS NULL OR a.owner_id IS NULL THEN 'none'
      WHEN a.owner_collection = 'safety.items' THEN (CASE WHEN EXISTS (SELECT 1 FROM field_items f WHERE f.id::text = a.owner_id) THEN (CASE WHEN EXISTS (SELECT 1 FROM field_items f WHERE f.id::text = a.owner_id AND f.deleted_at IS NULL) THEN 'ok' ELSE 'deleted' END) ELSE 'missing' END)
      WHEN a.owner_collection = 'project-steps' THEN (CASE WHEN EXISTS (SELECT 1 FROM legacy_records p WHERE p.collection = 'projects' AND p.id = regexp_replace(a.owner_id, ':[^:]*$', '')) THEN (CASE WHEN EXISTS (SELECT 1 FROM legacy_records p WHERE p.collection = 'projects' AND p.id = regexp_replace(a.owner_id, ':[^:]*$', '') AND p.deleted_at IS NULL) THEN 'ok' ELSE 'deleted' END) ELSE 'missing' END)
      WHEN a.owner_collection = 'general-expenses' THEN (CASE WHEN EXISTS (SELECT 1 FROM general_expenses g WHERE g.id::text = a.owner_id) THEN 'ok' ELSE 'missing' END)
      WHEN a.owner_collection = 'fixed-assets' THEN (CASE WHEN EXISTS (SELECT 1 FROM fixed_assets g WHERE g.id::text = a.owner_id) THEN 'ok' ELSE 'missing' END)
      WHEN a.owner_collection = 'received-guarantees' THEN (CASE WHEN EXISTS (SELECT 1 FROM received_guarantees g WHERE g.id::text = a.owner_id) THEN 'ok' ELSE 'missing' END)
      WHEN a.owner_collection = 'gl-journals' THEN (CASE WHEN EXISTS (SELECT 1 FROM gl_journals j WHERE j.id::text = a.owner_id) THEN 'ok' ELSE 'missing' END)
      WHEN a.owner_collection = 'stock.adjustments' THEN (CASE WHEN EXISTS (SELECT 1 FROM stock_adjustments s WHERE s.id::text = a.owner_id) THEN 'ok' ELSE 'missing' END)
      ELSE (CASE WHEN EXISTS (SELECT 1 FROM legacy_records r WHERE r.collection = a.owner_collection AND r.id = a.owner_id AND r.deleted_at IS NULL) THEN 'ok'
        WHEN EXISTS (SELECT 1 FROM legacy_records r WHERE r.collection = a.owner_collection AND r.id = a.owner_id) THEN 'deleted' ELSE 'missing' END)
    END AS owner
  FROM attachments a WHERE a.deleted_at IS NULL`);

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => { const p = join(dir, n); return statSync(p).isDirectory() ? walk(p) : [p]; });
}

export async function verifyAttachments(ds: DataSource, opts: VerifyOptions = {}): Promise<VerifyReport> {
  const details: Record<string, string[]> = {};
  const flag = (k: string, id: string) => { (details[k] ??= []).push(id); };

  const [t] = await ds.query(`SELECT count(*)::int AS rows, count(*) FILTER (WHERE deleted_at IS NULL)::int AS live, count(*) FILTER (WHERE deleted_at IS NOT NULL)::int AS deleted,
      count(*) FILTER (WHERE deleted_at IS NULL AND superseded_at IS NOT NULL)::int AS superseded,
      count(*) FILTER (WHERE deleted_at IS NULL AND content IS NOT NULL)::int AS "withContent",
      count(*) FILTER (WHERE deleted_at IS NULL AND content IS NULL AND legacy_path IS NOT NULL)::int AS "legacyOnly",
      count(*) FILTER (WHERE deleted_at IS NULL AND content IS NULL AND legacy_path IS NULL AND storage_key IS NOT NULL)::int AS "storageKeyOnly",
      coalesce(sum(octet_length(content)) FILTER (WHERE deleted_at IS NULL), 0)::bigint AS bytes FROM attachments`);

  // المحتوى: البصمة والحجم من المحتوى نفسه (جوه القاعدة — من غير ما المحتوى يطلع)
  const integrity: { id: string; stored: boolean; hash_ok: boolean | null; size_ok: boolean | null; has_hash: boolean }[] = await ds.query(`
    SELECT id, (content IS NOT NULL OR legacy_path IS NOT NULL OR storage_key IS NOT NULL) AS stored,
      CASE WHEN content IS NULL THEN NULL ELSE encode(sha256(content), 'hex') = sha256 END AS hash_ok,
      CASE WHEN content IS NULL THEN NULL ELSE octet_length(content) = size_bytes END AS size_ok,
      (sha256 IS NOT NULL AND sha256 <> '') AS has_hash
    FROM attachments WHERE deleted_at IS NULL`);
  for (const r of integrity) {
    if (!r.stored) flag('noStoredFile', r.id);
    if (r.hash_ok === false) flag('hashMismatch', r.id);
    if (r.size_ok === false) flag('sizeMismatch', r.id);
    if (!r.has_hash) flag('missingHash', r.id);
  }

  // السجل المالك
  let deletedOwner = 0;
  for (const r of (await RECORD_OWNERS(ds)) as { id: string; c: string | null; owner: string }[]) {
    if (r.owner === 'none') { flag('noOwner', r.id); continue; }
    const known = r.c === 'safety.items' || r.c === 'stock.adjustments' || r.c === 'general-expenses' || r.c === 'gl-journals' || r.c === 'fixed-assets' || r.c === 'received-guarantees' || r.c === 'project-steps' || COLLECTIONS_MAP[r.c as string] === 'collection';
    if (!known) flag('unknownOwnerType', r.id);
    else if (r.owner === 'missing') flag('ownerMissing', r.id);
    else if (r.owner === 'deleted') deletedOwner++; // السجل محذوف حذف ناعم (ينفع يترجع) — المرفق محفوظ معاه، مش يتيم
  }

  // الإصدارات
  const versions: { id: string; problem: string }[] = await ds.query(`
    SELECT a.id, CASE WHEN o.id IS NULL THEN 'broken' ELSE 'owner' END AS problem
    FROM attachments a LEFT JOIN attachments o ON o.id = a.version_of
    WHERE a.deleted_at IS NULL AND a.version_of IS NOT NULL
      AND (o.id IS NULL OR o.owner_collection IS DISTINCT FROM a.owner_collection OR o.owner_id IS DISTINCT FROM a.owner_id)`);
  for (const v of versions) flag(v.problem === 'broken' ? 'brokenVersion' : 'versionOwnerMismatch', v.id);
  const latest: { root: string }[] = await ds.query(`
    SELECT coalesce(version_of, id)::text AS root FROM attachments WHERE deleted_at IS NULL AND superseded_at IS NULL
    GROUP BY coalesce(version_of, id) HAVING count(*) > 1`);
  for (const l of latest) flag('multipleLatest', l.root);

  // الفحص العميق: المحتوى بيعدّي الفاحص، والنوع زي المسجّل — على دفعات (المحتوى بيتقري 20 ملف كل مرة)
  if (opts.deep) {
    let after = '00000000-0000-0000-0000-000000000000';
    for (;;) {
      const batch: { id: string; filename: string; kind: string | null; content: Buffer }[] = await ds.query(
        `SELECT id, filename, kind, content FROM attachments WHERE deleted_at IS NULL AND content IS NOT NULL AND id > $1 ORDER BY id LIMIT 20`, [after]);
      if (!batch.length) break;
      for (const b of batch) {
        const r = inspectFile(b.content, b.filename, Number.MAX_SAFE_INTEGER);
        if (!r.ok) flag('rejectedByInspector', b.id);
        else if (b.kind && r.kind !== b.kind) flag('kindMismatch', b.id);
      }
      after = batch[batch.length - 1].id;
    }
  }

  // مجلد الملفات القديم: كل ملف ليه سجل (بالبصمة)، وكل سجل قديم ملفه موجود
  let folder: VerifyReport['folder'];
  if (opts.dir) {
    const known = new Set<string>(((await ds.query(`SELECT DISTINCT sha256 FROM attachments WHERE deleted_at IS NULL AND sha256 IS NOT NULL`)) as { sha256: string }[]).map((x) => x.sha256));
    const files = walk(opts.dir);
    let matched = 0;
    files.forEach((f, i) => {
      if (known.has(createHash('sha256').update(readFileSync(f)).digest('hex'))) matched++;
      else flag('filesWithoutRecord', `file#${i + 1}`); // رقم الملف بس — مفيش أسماء في التقرير
    });
    folder = { files: files.length, matched };
    const legacy: { id: string; legacy_path: string }[] = await ds.query(`SELECT id, legacy_path FROM attachments WHERE deleted_at IS NULL AND content IS NULL AND legacy_path IS NOT NULL`);
    for (const l of legacy) if (!existsSync(l.legacy_path) && !existsSync(join(opts.dir, basename(l.legacy_path.replace(/\\/g, '/'))))) flag('recordsWithoutFile', l.id);
  }

  const n = (k: string) => details[k]?.length ?? 0;
  const problems: VerifyReport['problems'] = {
    noStoredFile: n('noStoredFile'), hashMismatch: n('hashMismatch'), sizeMismatch: n('sizeMismatch'), missingHash: n('missingHash'),
    noOwner: n('noOwner'), ownerMissing: n('ownerMissing'), unknownOwnerType: n('unknownOwnerType'),
    brokenVersion: n('brokenVersion'), versionOwnerMismatch: n('versionOwnerMismatch'), multipleLatest: n('multipleLatest'),
    kindMismatch: n('kindMismatch'), rejectedByInspector: n('rejectedByInspector'),
    filesWithoutRecord: n('filesWithoutRecord'), recordsWithoutFile: n('recordsWithoutFile'),
  };
  return { ok: Object.values(problems).every((x) => x === 0), totals: { ...t, bytes: Number(t.bytes), ownerSoftDeleted: deletedOwner }, problems, ...(folder ? { folder } : {}), details };
}
