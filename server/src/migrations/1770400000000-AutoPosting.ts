import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * الدفعة 4 — الترحيل التلقائي: قيد المستند بيترحّل في نفس معاملة اعتماده، وعكسه مع إلغائه.
 *  - `template_version`: نسخة القالب على القيد نفسه (القيد التلقائي مالوش دفعة ترحيل).
 *  - اللي اعتمد المستند هو اللي رحّل قيده التلقائي (`source = 'auto'`)، والقيد اليدوي والدفعات فصل المهام فيهم زي ما هو.
 *  - المقاول طرف على سطور القيود. والدفتر مفعّل رسمياً.
 */
const PARTIES = `'supplier', 'customer', 'subcontractor', 'worker', 'driver', 'supervisor', 'employee', 'equipment'`;
export class AutoPosting1770400000000 implements MigrationInterface {
  name = 'AutoPosting1770400000000';
  async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "gl_journals" ADD COLUMN "template_version" int`);
    await q.query(`ALTER TABLE "gl_journals" DROP CONSTRAINT "ck_gl_journals_poster"`);
    await q.query(`ALTER TABLE "gl_journals" ADD CONSTRAINT "ck_gl_journals_poster" CHECK ("posted_by" IS NULL OR "posted_by" <> "created_by" OR "source" = 'auto')`);
    await q.query(`ALTER TABLE "gl_journal_lines" DROP CONSTRAINT "gl_journal_lines_party_type_check"`);
    await q.query(`ALTER TABLE "gl_journal_lines" ADD CONSTRAINT "gl_journal_lines_party_type_check" CHECK ("party_type" IN (${PARTIES}))`);
    await q.query(`UPDATE "gl_activation_state" SET "mode" = 'active', "changed_at" = now(), "row_version" = "row_version" + 1 WHERE "id" = 1 AND "mode" <> 'active'`);
  }
  async down(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "gl_journal_lines" DROP CONSTRAINT "gl_journal_lines_party_type_check"`);
    await q.query(`ALTER TABLE "gl_journal_lines" ADD CONSTRAINT "gl_journal_lines_party_type_check" CHECK ("party_type" IN ('supplier', 'customer', 'worker', 'driver', 'supervisor', 'employee', 'equipment'))`);
    await q.query(`ALTER TABLE "gl_journals" DROP CONSTRAINT "ck_gl_journals_poster"`);
    await q.query(`ALTER TABLE "gl_journals" ADD CONSTRAINT "ck_gl_journals_poster" CHECK ("posted_by" IS NULL OR "posted_by" <> "created_by")`);
    await q.query(`ALTER TABLE "gl_journals" DROP COLUMN "template_version"`);
  }
}
