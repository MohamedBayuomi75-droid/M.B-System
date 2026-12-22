import { MigrationInterface, QueryRunner } from 'typeorm';

/** مرحلة ح: ميزانية سنوية لبند المصروف، والمصروفات المتكررة (قالب + سجل توليد لكل شهر) — جداول جديدة بس */
export class GeneralExpenseExtras1769300000000 implements MigrationInterface {
  name = 'GeneralExpenseExtras1769300000000';
  async up(q: QueryRunner): Promise<void> {
    await q.query(`CREATE TABLE "general_expense_budgets" (
      "account_id" text NOT NULL REFERENCES "gl_accounts"("id"), "year" int NOT NULL CHECK ("year" BETWEEN 2000 AND 2100),
      "amount" numeric(20,6) NOT NULL CHECK ("amount" >= 0), "updated_by" uuid, "updated_at" timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY ("account_id", "year"))`);
    await q.query(`CREATE TABLE "general_expense_recurring" (
      "id" uuid PRIMARY KEY, "name" text NOT NULL, "account_id" text NOT NULL REFERENCES "gl_accounts"("id"), "description" text NOT NULL,
      "amount" numeric(20,6) NOT NULL CHECK ("amount" > 0), "day_of_month" smallint NOT NULL CHECK ("day_of_month" BETWEEN 1 AND 28),
      "project_id" text, "cost_center_id" text REFERENCES "cost_centers"("id"), "pay_method" text NOT NULL, "credit_account_id" text, "party_name" text NOT NULL DEFAULT '',
      "active" boolean NOT NULL DEFAULT true, "created_by" uuid NOT NULL, "created_at" timestamptz NOT NULL DEFAULT now(), "updated_at" timestamptz NOT NULL DEFAULT now())`);
    await q.query(`CREATE TABLE "general_expense_recurring_runs" (
      "recurring_id" uuid NOT NULL REFERENCES "general_expense_recurring"("id"), "month" text NOT NULL CHECK ("month" ~ '^\\d{4}-\\d{2}$'),
      "expense_id" uuid NOT NULL REFERENCES "general_expenses"("id"), "created_by" uuid, "created_at" timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY ("recurring_id", "month"))`);
  }
  async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE "general_expense_recurring_runs"`);
    await q.query(`DROP TABLE "general_expense_recurring"`);
    await q.query(`DROP TABLE "general_expense_budgets"`);
  }
}
