import { MigrationInterface, QueryRunner } from 'typeorm';

/** ربط المصروف العام بالمعدة (اختياري). عمود جديد فاضي بس — مفيش أي سجل قديم بيتغيّر */
export class ExpenseEquipment1770000000000 implements MigrationInterface {
  async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "general_expenses" ADD COLUMN IF NOT EXISTS "equipment_id" text`);
    await q.query(`CREATE INDEX IF NOT EXISTS "idx_general_expenses_equipment" ON "general_expenses" ("equipment_id") WHERE "equipment_id" IS NOT NULL`);
  }
  async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP INDEX IF EXISTS "idx_general_expenses_equipment"`);
    await q.query(`ALTER TABLE "general_expenses" DROP COLUMN IF EXISTS "equipment_id"`);
  }
}
