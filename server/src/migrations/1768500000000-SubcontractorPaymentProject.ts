import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * ربط دفعة مقاول الباطن بمشروع (موافقة 2026-12-20): عمود اختياري بس.
 * الدفعات القديمة تفضل من غير مشروع (NULL) ومفيش أي تعديل على بيانات موجودة.
 */
export class SubcontractorPaymentProject1768500000000 implements MigrationInterface {
  name = 'SubcontractorPaymentProject1768500000000';
  async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "subcontractor_payments" ADD COLUMN "project_id" text`);
    await q.query(`CREATE INDEX "ix_sc_payments_project" ON "subcontractor_payments" ("project_id") WHERE "project_id" IS NOT NULL`);
  }
  async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP INDEX IF EXISTS "ix_sc_payments_project"`);
    await q.query(`ALTER TABLE "subcontractor_payments" DROP COLUMN IF EXISTS "project_id"`);
  }
}
