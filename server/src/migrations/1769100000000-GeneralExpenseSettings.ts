import { MigrationInterface, QueryRunner } from 'typeorm';

/** مرحلة د: إعدادات المصروف العام (حد الاعتماد بالمبلغ للمدير المالي) — جدول مفتاح/قيمة جديد بس، مفيش فيه قيم افتراضية (فاضي = مفيش حد) */
export class GeneralExpenseSettings1769100000000 implements MigrationInterface {
  name = 'GeneralExpenseSettings1769100000000';
  async up(q: QueryRunner): Promise<void> {
    await q.query(`CREATE TABLE "general_expense_settings" ("key" text PRIMARY KEY, "value" text NOT NULL, "updated_by" uuid, "updated_at" timestamptz NOT NULL DEFAULT now())`);
  }
  async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE "general_expense_settings"`);
  }
}
