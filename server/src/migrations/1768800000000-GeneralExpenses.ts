import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * مستند المصروف العام (مرحلة ب، موافقة 2026-12-20): جداول جديدة بس — مفيش أي تعديل على مصاريف الأشخاص والمعدات القديمة ولا المستحقات.
 * الحالات: مسودة ← بانتظار الاعتماد ← معتمد (يترحّل بقالب expense-item) / مرفوض / ملغي. الرقم بيتصرف عند الإرسال (من غير فجوات).
 */
export class GeneralExpenses1768800000000 implements MigrationInterface {
  name = 'GeneralExpenses1768800000000';
  async up(q: QueryRunner): Promise<void> {
    await q.query(`CREATE TABLE "general_expenses" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      "code" text UNIQUE,
      "status" text NOT NULL DEFAULT 'مسودة' CHECK ("status" IN ('مسودة', 'بانتظار الاعتماد', 'معتمد', 'مرفوض', 'ملغي')),
      "expense_date" date NOT NULL,
      "description" text NOT NULL CHECK (length(btrim("description")) > 0),
      "account_id" text NOT NULL REFERENCES "gl_accounts"("id"),
      "project_id" text, "cost_center_id" text REFERENCES "cost_centers"("id"),
      "party_name" text NOT NULL DEFAULT '',
      "doc_type" text NOT NULL DEFAULT 'none' CHECK ("doc_type" IN ('invoice', 'receipt', 'none')),
      "external_ref" text NOT NULL DEFAULT '',
      "pay_method" text NOT NULL CHECK ("pay_method" IN ('cash', 'sites', 'bank', 'credit')),
      "credit_account_id" text REFERENCES "gl_accounts"("id"),
      "due_date" date, "notes" text NOT NULL DEFAULT '',
      "total" numeric(20,6) NOT NULL DEFAULT 0 CHECK ("total" >= 0),
      "created_by" uuid NOT NULL, "submitted_by" uuid, "submitted_at" timestamptz,
      "approved_by" uuid, "approved_at" timestamptz, "reject_reason" text,
      "cancelled_by" uuid, "cancelled_at" timestamptz, "cancel_reason" text,
      "row_version" int NOT NULL DEFAULT 1,
      "created_at" timestamptz NOT NULL DEFAULT now(), "updated_at" timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT "ck_general_expenses_credit" CHECK (("pay_method" = 'credit') = ("credit_account_id" IS NOT NULL)),
      CONSTRAINT "ck_general_expenses_code" CHECK (("status" IN ('مسودة')) OR "code" IS NOT NULL))`);
    await q.query(`CREATE INDEX "ix_general_expenses_date" ON "general_expenses" ("expense_date")`);
    await q.query(`CREATE INDEX "ix_general_expenses_status" ON "general_expenses" ("status")`);
    await q.query(`CREATE TABLE "general_expense_lines" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      "expense_id" uuid NOT NULL REFERENCES "general_expenses"("id"),
      "line_no" int NOT NULL,
      "description" text NOT NULL CHECK (length(btrim("description")) > 0),
      "quantity" numeric(20,6) NOT NULL CHECK ("quantity" > 0),
      "unit" text NOT NULL DEFAULT '',
      "unit_price" numeric(20,6) NOT NULL CHECK ("unit_price" >= 0),
      "discount" numeric(20,6) NOT NULL DEFAULT 0 CHECK ("discount" >= 0),
      "total" numeric(20,6) NOT NULL CHECK ("total" >= 0),
      CONSTRAINT "uq_general_expense_lines" UNIQUE ("expense_id", "line_no"))`);
  }
  async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE "general_expense_lines"`);
    await q.query(`DROP TABLE "general_expenses"`);
  }
}
