import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * خصائص بنود المصروفات (مرحلة أ، موافقة 2026-12-20): جدول جديد بس، مفيش أي تعديل على جداول أو بيانات موجودة.
 * كل صف بيصف حساب مصروف تحليلي: نوع التكلفة، والإدخال اليدوي، ومشروع/مرفق إلزامي، والتقسيم، والحد الأقصى.
 */
export class ExpenseItems1768700000000 implements MigrationInterface {
  name = 'ExpenseItems1768700000000';
  async up(q: QueryRunner): Promise<void> {
    await q.query(`CREATE TABLE "gl_expense_items" (
      "account_id" text PRIMARY KEY REFERENCES "gl_accounts"("id"),
      "cost_type" text NOT NULL CHECK ("cost_type" IN ('material', 'labor', 'equipment', 'subcontract', 'site', 'admin', 'finance')),
      "manual_entry" boolean NOT NULL DEFAULT true,
      "requires_project" boolean NOT NULL DEFAULT false,
      "requires_attachment" boolean NOT NULL DEFAULT false,
      "splittable" boolean NOT NULL DEFAULT false,
      "max_amount" numeric(20,6) CHECK ("max_amount" IS NULL OR "max_amount" > 0),
      "row_version" int NOT NULL DEFAULT 1,
      "updated_by" uuid, "created_at" timestamptz NOT NULL DEFAULT now(), "updated_at" timestamptz NOT NULL DEFAULT now())`);
  }
  async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE "gl_expense_items"`);
  }
}
