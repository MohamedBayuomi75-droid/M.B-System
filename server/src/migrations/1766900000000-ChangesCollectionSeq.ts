import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * 12.5ب (D-0025): فهرس (collection, seq) على جدول التغييرات — «نسخة المجموعة» (آخر seq ليها) بتتقري مع كل طلب قراية عشان كاش السجلات
 * (common/coalesce.ts) يعرف إمتى يتمسح. من غير الفهرس الاستعلام بيلف على الجدول كله.
 */
export class ChangesCollectionSeq1766900000000 implements MigrationInterface {
  name = 'ChangesCollectionSeq1766900000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`CREATE INDEX "ix_changes_collection_seq" ON "changes" ("collection", "seq")`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP INDEX "public"."ix_changes_collection_seq"`);
  }
}
