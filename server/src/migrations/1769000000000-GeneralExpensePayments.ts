import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * مرحلة د: سداد المصروف الآجل (تسوية التزام مش مصروف جديد) — جدول جديد بس. الدفعة مرقّمة من لحظة تسجيلها (مفيش مسودة)، والإلغاء بسبب ومحفوظ الرقم.
 * مجموع الدفعات الشغّالة ما يعديش إجمالي المصروف (الخدمة بتضمنه تحت قفل المصروف).
 */
export class GeneralExpensePayments1769000000000 implements MigrationInterface {
  name = 'GeneralExpensePayments1769000000000';
  async up(q: QueryRunner): Promise<void> {
    await q.query(`CREATE TABLE "general_expense_payments" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      "code" text NOT NULL UNIQUE,
      "expense_id" uuid NOT NULL REFERENCES "general_expenses"("id"),
      "pay_date" date NOT NULL,
      "amount" numeric(20,6) NOT NULL CHECK ("amount" > 0),
      "pay_method" text NOT NULL CHECK ("pay_method" IN ('cash', 'sites', 'bank')),
      "reference" text NOT NULL DEFAULT '',
      "notes" text NOT NULL DEFAULT '',
      "status" text NOT NULL DEFAULT 'مسجّلة' CHECK ("status" IN ('مسجّلة', 'ملغية')),
      "created_by" uuid NOT NULL,
      "cancelled_by" uuid, "cancelled_at" timestamptz, "cancel_reason" text,
      "row_version" integer NOT NULL DEFAULT 1,
      "created_at" timestamptz NOT NULL DEFAULT now(), "updated_at" timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT "ck_gx_pay_cancel" CHECK (("status" = 'ملغية') = ("cancel_reason" IS NOT NULL)))`);
    await q.query(`CREATE INDEX "ix_gx_payments_expense" ON "general_expense_payments" ("expense_id", "status")`);
  }
  async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE "general_expense_payments"`);
  }
}
