import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * 10.5 — الحسابات الفرعية (DEC-0148 د-9): الطرف (مورد / عامل / سواق / مشرف / موظف / معدة) على سطور حسابات المراقبة،
 * عشان رصيد كل طرف في الأستاذ يتقارن برصيده في الموديول بتاعه (المطابقة). السطور من غير طرف زي ما هي.
 */
export class GlParties1766500000000 implements MigrationInterface {
  name = 'GlParties1766500000000';
  async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "gl_journal_lines" ADD COLUMN "party_type" text CHECK ("party_type" IN ('supplier', 'customer', 'worker', 'driver', 'supervisor', 'employee', 'equipment')), ADD COLUMN "party_id" text`);
    await q.query(`ALTER TABLE "gl_journal_lines" ADD CONSTRAINT "ck_gl_lines_party" CHECK (("party_type" IS NULL) = ("party_id" IS NULL))`);
    await q.query(`CREATE INDEX "ix_gl_lines_party" ON "gl_journal_lines" ("party_type", "party_id") WHERE "party_type" IS NOT NULL`);
  }
  async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP INDEX "ix_gl_lines_party"`);
    await q.query(`ALTER TABLE "gl_journal_lines" DROP CONSTRAINT "ck_gl_lines_party", DROP COLUMN "party_id", DROP COLUMN "party_type"`);
  }
}
