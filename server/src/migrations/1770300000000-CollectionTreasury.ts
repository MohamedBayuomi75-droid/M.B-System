import { MigrationInterface, QueryRunner } from 'typeorm';

/** الدفعة 3.7: الخزنة أو البنك اللي استلم التحصيل. إضافة بس — التحصيلات القديمة بتفضل من غير خزنة وبتترحّل على نفس حساباتها */
export class CollectionTreasury1770300000000 implements MigrationInterface {
  async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "client_collections" ADD COLUMN IF NOT EXISTS "treasury_id" text REFERENCES "treasuries"("id")`);
  }
  async down(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "client_collections" DROP COLUMN IF EXISTS "treasury_id"`);
  }
}
