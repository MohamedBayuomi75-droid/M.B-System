import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * 10.4 — قوالب الترحيل والترحيل «الظل» من المستندات التشغيلية (DEC-0148 د-7؛ المواصفات §6.1 و§6.4).
 *  - القوالب متعرّفة في الكود بمفاتيح الحسابات (مش الأكواد)؛ هنا **اعتمادها** لكل نسخة (gl_posting_templates) — مفيش توليد بقالب مش معتمد.
 *  - **دفعة الترحيل** (gl_posting_batches): نوع مستند + فترة ← قيود مسودة (قيد لكل مستند) ← اعتماد الدفعة (محرك الاعتمادات، فصل المهام إلزامي)
 *    ← ترحيل الدفعة كلها في معاملة واحدة (كل قيد برقمه). مفيش ترحيل آلي.
 *  - **قيد واحد شغّال لكل مستند** (uq_gl_journals_source) — الطلب المكرر مابيعملش أثر تاني.
 */
export class GlPosting1766400000000 implements MigrationInterface {
  name = 'GlPosting1766400000000';
  async up(q: QueryRunner): Promise<void> {
    await q.query(`CREATE TABLE "gl_posting_templates" (
      "doc_type" text NOT NULL, "version" int NOT NULL,
      "approved_by" uuid NOT NULL, "approved_at" timestamptz NOT NULL DEFAULT now(), "note" text,
      PRIMARY KEY ("doc_type", "version"))`);
    await q.query(`CREATE TABLE "gl_posting_batches" (
      "id" text PRIMARY KEY,
      "doc_type" text NOT NULL, "template_version" int NOT NULL,
      "date_from" date NOT NULL, "date_to" date NOT NULL,
      "status" text NOT NULL DEFAULT 'draft' CHECK ("status" IN ('draft', 'submitted', 'approved', 'posted', 'cancelled')),
      "journal_count" int NOT NULL DEFAULT 0, "total" numeric(20,6) NOT NULL DEFAULT 0,
      "skipped" jsonb NOT NULL DEFAULT '[]'::jsonb,
      "approval_request_id" text,
      "created_by" uuid NOT NULL, "posted_by" uuid, "posted_at" timestamptz, "cancel_reason" text,
      "row_version" int NOT NULL DEFAULT 1,
      "created_at" timestamptz NOT NULL DEFAULT now(), "updated_at" timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT "ck_gl_batches_range" CHECK ("date_from" <= "date_to"),
      CONSTRAINT "ck_gl_batches_poster" CHECK ("posted_by" IS NULL OR "posted_by" <> "created_by"))`);
    await q.query(`ALTER TABLE "gl_journals" ADD COLUMN "source_type" text, ADD COLUMN "source_id" text, ADD COLUMN "batch_id" text REFERENCES "gl_posting_batches"("id")`);
    await q.query(`CREATE UNIQUE INDEX "uq_gl_journals_source" ON "gl_journals" ("source_type", "source_id") WHERE "source_type" IS NOT NULL AND "status" <> 'cancelled'`);
    await q.query(`CREATE INDEX "ix_gl_journals_batch" ON "gl_journals" ("batch_id") WHERE "batch_id" IS NOT NULL`);
  }
  async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP INDEX "ix_gl_journals_batch"`);
    await q.query(`DROP INDEX "uq_gl_journals_source"`);
    await q.query(`ALTER TABLE "gl_journals" DROP COLUMN "batch_id", DROP COLUMN "source_id", DROP COLUMN "source_type"`);
    await q.query(`DROP TABLE "gl_posting_batches"`);
    await q.query(`DROP TABLE "gl_posting_templates"`);
  }
}
