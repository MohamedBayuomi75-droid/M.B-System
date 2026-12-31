import { createCipheriv, randomBytes, scryptSync } from 'node:crypto';
import { Readable, Transform } from 'node:stream';
import { createGzip } from 'node:zlib';
import type { QueryRunner } from 'typeorm';

/**
 * ملف النسخة اليدوية (.mbbak): القاعدة كلها بالمرفقات في ملف واحد مضغوط ومشفّر بكلمة مرور يختارها المدير.
 *  الصيغة: "MBBACKUP1" (9) + salt (16) + iv (12) + [gzip(NDJSON) مشفّر AES-256-GCM] + tag (16).
 *  السطور: رأس الملف، وبعده لكل جدول سطر تعريف وصفوفه (كل صف = قايمة نصوص بترتيب الأعمدة)، وآخر سطر فيه أعداد الصفوف والعدّادات.
 *  الاستعادة: tools/ops/restore-backup-file.js (على قاعدة جديدة بس). مفيش أي أمر نظام بيتشغّل ولا مدخل من المستخدم داخل في استعلام.
 */
export const BACKUP_MAGIC = Buffer.from('MBBACKUP1');
export const BACKUP_FORMAT = 1;
/** جداول مابتتاخدش صفوفها: الجلسات المفتوحة مالهاش لازمة بعد الاستعادة */
export const SKIP_ROWS = new Set(['sessions']);
const SKIP_TABLES = ['typeorm_migrations', 'typeorm_metadata'];
const q = (s: string) => `"${s.replace(/"/g, '""')}"`;

export interface BackupCounts { tables: number; rows: number }

/** سطور النسخة من لقطة واحدة (REPEATABLE READ للقراية بس)، من غير ما الجدول كله يتحمّل في الذاكرة */
export async function* backupLines(qr: QueryRunner, header: Record<string, unknown>, counts: BackupCounts): AsyncGenerator<string> {
  await qr.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  try {
    await qr.query(`SET LOCAL bytea_output = 'hex'`);
    await qr.query(`SET LOCAL TimeZone = 'UTC'`);
    const migrations: { name: string }[] = await qr.query(`SELECT name FROM typeorm_migrations ORDER BY id`);
    yield JSON.stringify({ format: BACKUP_FORMAT, ...header, migrations: migrations.map((m) => m.name) }) + '\n';
    const cols: { t: string; c: string; ty: string }[] = await qr.query(`SELECT r.relname AS t, a.attname AS c, format_type(a.atttypid, a.atttypmod) AS ty
      FROM pg_class r JOIN pg_namespace n ON n.oid = r.relnamespace JOIN pg_attribute a ON a.attrelid = r.oid
      WHERE n.nspname = 'public' AND r.relkind = 'r' AND a.attnum > 0 AND NOT a.attisdropped AND a.attgenerated = '' AND NOT (r.relname = ANY($1)) ORDER BY r.relname, a.attnum`, [SKIP_TABLES]);
    const tables = new Map<string, { name: string; type: string }[]>();
    for (const x of cols) tables.set(x.t, [...(tables.get(x.t) ?? []), { name: x.c, type: x.ty }]);
    const done: Record<string, number> = {};
    for (const [t, cs] of tables) {
      yield JSON.stringify({ table: t, columns: cs }) + '\n';
      done[t] = 0;
      if (SKIP_ROWS.has(t)) continue;
      // جداول الملفات صف صف: محتوى الملف ممكن يبقى كبير
      const batch = cs.some((c) => c.type === 'bytea') ? 1 : 500;
      await qr.query(`DECLARE mb_backup NO SCROLL CURSOR FOR SELECT json_build_array(${cs.map((c) => `${q(c.name)}::text`).join(', ')})::text AS l FROM ${q(t)}`);
      for (;;) {
        const rows: { l: string }[] = await qr.query(`FETCH ${batch} FROM mb_backup`);
        if (!rows.length) break;
        done[t] += rows.length;
        yield rows.map((r) => r.l.replace(/\n/g, ' ')).join('\n') + '\n';
      }
      await qr.query('CLOSE mb_backup');
    }
    const seqs: { name: string }[] = await qr.query(`SELECT r.relname AS name FROM pg_class r JOIN pg_namespace n ON n.oid = r.relnamespace WHERE n.nspname = 'public' AND r.relkind = 'S' ORDER BY 1`);
    const sequences: { name: string; last: string; called: boolean }[] = [];
    for (const s of seqs) { const [v] = await qr.query(`SELECT last_value::text AS last, is_called AS called FROM ${q(s.name)}`); sequences.push({ name: s.name, last: v.last, called: v.called }); }
    counts.tables = tables.size; counts.rows = Object.values(done).reduce((a, b) => a + b, 0);
    yield JSON.stringify({ end: true, rows: done, sequences }) + '\n';
  } finally { await qr.query('ROLLBACK').catch(() => undefined); }
}

/** السطور ← ضغط ← تشفير. أي قص أو تعديل في الملف بيبان وقت الاستعادة (بصمة GCM في آخره) */
export function backupStream(lines: AsyncIterable<string>, password: string): Readable {
  const salt = randomBytes(16), iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', scryptSync(password.normalize('NFC'), salt, 32), iv);
  let opened = false;
  const wrap = new Transform({
    transform(chunk, _e, cb) { if (!opened) { opened = true; this.push(Buffer.concat([BACKUP_MAGIC, salt, iv])); } cb(null, chunk); },
    flush(cb) { this.push(cipher.getAuthTag()); cb(); },
  });
  const src = Readable.from(lines), gz = createGzip({ level: 6 });
  // فشل في أي حلقة يقفل الباقي: العميل بيشوف التحميل اتقطع، مش ملف ناقص شكله سليم
  for (const [a, b] of [[src, gz], [gz, cipher], [cipher, wrap]] as const) { a.on('error', (e: Error) => b.destroy(e)); a.pipe(b); }
  wrap.on('close', () => { src.destroy(); gz.destroy(); cipher.destroy(); });
  return wrap;
}
