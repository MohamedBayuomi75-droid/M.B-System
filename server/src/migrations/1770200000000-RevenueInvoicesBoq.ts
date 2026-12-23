import { MigrationInterface, QueryRunner } from 'typeorm';

/** الدفعة 3: فواتير إيرادات غير المقاولات، وربط المصروف ببند المقايسة، وموازنة البند. إضافة بس — مفيش تعديل على داتا */
export class RevenueInvoicesBoq1770200000000 implements MigrationInterface {
  name = 'RevenueInvoicesBoq1770200000000';
  async up(q: QueryRunner): Promise<void> {
    await q.query(`CREATE TABLE "revenue_invoices" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      "code" text NOT NULL UNIQUE,
      "kind" text NOT NULL CHECK ("kind" IN ('equipment_rent','material_sale','supervision','misc')),
      "customer_id" text NOT NULL,
      "project_id" text,
      "invoice_date" date NOT NULL,
      "due_date" date,
      "description" text NOT NULL CHECK (length(btrim("description")) > 0),
      "amount" numeric(20,6) NOT NULL CHECK ("amount" > 0),
      "settlement" text NOT NULL CHECK ("settlement" IN ('cash','credit')),
      "treasury_id" text,
      "account_id" text NOT NULL REFERENCES "gl_accounts"("id"),
      "item_id" text, "location_id" text, "qty" numeric(20,6) CHECK ("qty" > 0),
      "movement_id" text,
      "cost" numeric(20,6) NOT NULL DEFAULT 0 CHECK ("cost" >= 0),
      "status" text NOT NULL DEFAULT 'مسودة' CHECK ("status" IN ('مسودة','معتمد','ملغي')),
      "cancel_reason" text,
      "rev" int NOT NULL DEFAULT 1,
      "created_by" uuid NOT NULL, "approved_by" uuid, "approved_at" timestamptz,
      "created_at" timestamptz NOT NULL DEFAULT now(), "updated_at" timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT "ck_revenue_invoices_cash" CHECK (("settlement" = 'cash') = ("treasury_id" IS NOT NULL)),
      CONSTRAINT "ck_revenue_invoices_stock" CHECK (("kind" = 'material_sale') = ("item_id" IS NOT NULL AND "location_id" IS NOT NULL AND "qty" IS NOT NULL)),
      CONSTRAINT "ck_revenue_invoices_cancel" CHECK (("status" = 'ملغي') = ("cancel_reason" IS NOT NULL)))`);
    await q.query(`CREATE INDEX "ix_revenue_invoices_date" ON "revenue_invoices" ("invoice_date")`);
    await q.query(`ALTER TABLE "client_collections" ADD COLUMN "revenue_invoice_id" uuid REFERENCES "revenue_invoices"("id")`);
    await q.query(`ALTER TABLE "general_expenses" ADD COLUMN "boq_item_id" uuid`);
    await q.query(`CREATE TABLE "boq_budgets" (
      "boq_item_id" uuid PRIMARY KEY,
      "budget" numeric(20,6) NOT NULL CHECK ("budget" >= 0),
      "updated_by" uuid NOT NULL,
      "updated_at" timestamptz NOT NULL DEFAULT now())`);
  }
  async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE "boq_budgets"`);
    await q.query(`ALTER TABLE "general_expenses" DROP COLUMN "boq_item_id"`);
    await q.query(`ALTER TABLE "client_collections" DROP COLUMN "revenue_invoice_id"`);
    await q.query(`DROP TABLE "revenue_invoices"`);
  }
}
