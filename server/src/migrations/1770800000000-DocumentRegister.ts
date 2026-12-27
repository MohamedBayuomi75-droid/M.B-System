import { MigrationInterface, QueryRunner } from 'typeorm';
import { docScope, documentPrefix, formatDocNo } from '../files/doc-prefix';

/**
 * السجل المركزي للمستندات (المرحلة 1): رقم ثابت لكل مستند وبيانات وصفية على جدول المرفقات، وترقيم الملفات القديمة
 * بترتيب رفعها، وحماية: المرفق مايتمسحش ولا يتعلّم محذوف ولا يتغيّر رقمه.
 * إضافة أعمدة بس: مفيش تعديل في محتوى أي ملف.
 */
export class DocumentRegister1770800000000 implements MigrationInterface {
  name = 'DocumentRegister1770800000000';

  async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "attachments" ADD "doc_no" text, ADD "doc_title" text, ADD "doc_type" text, ADD "issue_date" date, ADD "expiry_date" date`);
    await q.query(`CREATE UNIQUE INDEX "uq_attachments_doc_no" ON "attachments" ("doc_no") WHERE "version_of" IS NULL`);
    await q.query(`CREATE INDEX "ix_attachments_expiry" ON "attachments" ("expiry_date") WHERE "expiry_date" IS NOT NULL AND "superseded_at" IS NULL`);

    // ترقيم الملفات القديمة (لو الرقم اتصرف قبل كده بعد رجوع الـ migration بيتاخد زي ما هو)
    const roots: { id: string; owner_collection: string; year: string; created_by: string | null }[] = await q.query(
      `SELECT id, owner_collection, to_char(created_at AT TIME ZONE 'Africa/Cairo', 'YYYY') AS year, created_by
       FROM attachments WHERE version_of IS NULL AND owner_collection IS NOT NULL ORDER BY created_at, id`);
    for (const r of roots) {
      const prefix = documentPrefix(r.owner_collection), scope = docScope(prefix, r.year);
      const [old] = await q.query(`SELECT scope, number FROM document_numbers WHERE document_type = 'archive' AND document_id = $1`, [r.id]);
      let n = old ? Number(old.number) : 0;
      if (!old) {
        await q.query(`INSERT INTO document_counters (scope) VALUES ($1) ON CONFLICT (scope) DO NOTHING`, [scope]);
        const [{ last_value }] = await q.query(`SELECT last_value FROM document_counters WHERE scope = $1 FOR UPDATE`, [scope]);
        n = Number(last_value) + 1;
        await q.query(`UPDATE document_counters SET last_value = $2, updated_at = now() WHERE scope = $1`, [scope, n]);
        await q.query(`INSERT INTO document_numbers (scope, number, document_type, document_id, issued_by) VALUES ($1, $2, 'archive', $3, $4)`, [scope, n, r.id, r.created_by]);
      }
      await q.query(`UPDATE attachments SET doc_no = $2 WHERE id = $1 OR version_of = $1`, [r.id, formatDocNo(prefix, r.year, n)]);
    }

    await q.query(`CREATE FUNCTION "attachments_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'stored documents are never deleted' USING ERRCODE = 'insufficient_privilege'; END IF;
        IF OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL THEN RAISE EXCEPTION 'stored documents cannot be trashed' USING ERRCODE = 'insufficient_privilege'; END IF;
        IF OLD.doc_no IS NOT NULL AND NEW.doc_no IS DISTINCT FROM OLD.doc_no THEN RAISE EXCEPTION 'document number is immutable' USING ERRCODE = 'insufficient_privilege'; END IF;
        IF TG_OP = 'UPDATE' THEN RETURN NEW; END IF;
        RETURN OLD;
      END $$`);
    await q.query(`CREATE TRIGGER "trg_attachments_guard" BEFORE UPDATE OR DELETE ON "attachments" FOR EACH ROW EXECUTE FUNCTION "attachments_guard"()`);
  }

  async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TRIGGER "trg_attachments_guard" ON "attachments"`);
    await q.query(`DROP FUNCTION "attachments_guard"()`);
    await q.query(`DROP INDEX "ix_attachments_expiry"`);
    await q.query(`DROP INDEX "uq_attachments_doc_no"`);
    await q.query(`ALTER TABLE "attachments" DROP COLUMN "expiry_date", DROP COLUMN "issue_date", DROP COLUMN "doc_type", DROP COLUMN "doc_title", DROP COLUMN "doc_no"`);
  }
}
