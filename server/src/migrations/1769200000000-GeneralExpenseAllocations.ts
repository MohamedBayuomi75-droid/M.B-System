import { MigrationInterface, QueryRunner } from 'typeorm';

/** مرحلة ز: توزيع المصروف العام على أكتر من مشروع — جدول جديد بس (سطر لكل مشروع بمركز تكلفته)، مفيش لمس لأي جدول قديم */
export class GeneralExpenseAllocations1769200000000 implements MigrationInterface {
  name = 'GeneralExpenseAllocations1769200000000';
  async up(q: QueryRunner): Promise<void> {
    await q.query(`CREATE TABLE "general_expense_allocations" (
      "id" bigserial PRIMARY KEY,
      "expense_id" uuid NOT NULL REFERENCES "general_expenses"("id"),
      "line_no" smallint NOT NULL,
      "project_id" text NOT NULL,
      "cost_center_id" text NOT NULL REFERENCES "cost_centers"("id"),
      "amount" numeric(20,6) NOT NULL CHECK ("amount" > 0),
      CONSTRAINT "uq_gx_alloc_line" UNIQUE ("expense_id", "line_no"),
      CONSTRAINT "uq_gx_alloc_project" UNIQUE ("expense_id", "project_id"))`);
  }
  async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE "general_expense_allocations"`);
  }
}
