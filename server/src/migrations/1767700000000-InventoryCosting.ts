import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * 13م.8أ (B-50/B-20): تكلفة المخزون بالمتوسط المتحرك بدقة 6 خانات + الجرد.
 *  - توسيع أعمدة التكلفة (wh_items.avg_cost/last_cost وwh_movements.unit_cost) من (18,5) لـ (20,6) — توسيع آمن بدون فقد بيانات.
 *  - مستند الجرد (SC-YYYY-NNNNN، NO_GAPS) وبنوده: الكمية الدفترية وقت الجرد + الكمية الفعلية. الفروق بتتحوّل لتسويات B-51 معتمدة
 *    (مفيش تعديل مباشر للرصيد)، فالجرد نفسه مابيحرّكش المخزون.
 */
export class InventoryCosting1767700000000 implements MigrationInterface {
  name = 'InventoryCosting1767700000000';
  async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "wh_items" ALTER COLUMN "avg_cost" TYPE numeric(20,6), ALTER COLUMN "last_cost" TYPE numeric(20,6)`);
    await q.query(`ALTER TABLE "wh_movements" ALTER COLUMN "unit_cost" TYPE numeric(20,6)`);
    await q.query(`CREATE TABLE "stock_counts" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      "code" text NOT NULL UNIQUE,
      "location_id" text NOT NULL,
      "count_date" date NOT NULL DEFAULT CURRENT_DATE,
      "status" text NOT NULL DEFAULT 'draft' CHECK ("status" IN ('draft','submitted','cancelled')),
      "notes" text,
      "cancel_reason" text,
      "rev" int NOT NULL DEFAULT 1,
      "created_by" uuid NOT NULL,
      "created_at" timestamptz NOT NULL DEFAULT now(),
      "submitted_at" timestamptz,
      "updated_at" timestamptz NOT NULL DEFAULT now())`);
    await q.query(`CREATE TABLE "stock_count_lines" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      "count_id" uuid NOT NULL REFERENCES "stock_counts"("id"),
      "item_id" text NOT NULL,
      "system_qty" numeric(18,5) NOT NULL,
      "counted_qty" numeric(18,5) CHECK ("counted_qty" IS NULL OR "counted_qty" >= 0),
      "adjustment_id" uuid,
      UNIQUE ("count_id", "item_id"))`);
    await q.query(`CREATE INDEX "ix_stock_count_lines_count" ON "stock_count_lines" ("count_id")`);
  }
  async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE "stock_count_lines"`);
    await q.query(`DROP TABLE "stock_counts"`);
    await q.query(`ALTER TABLE "wh_movements" ALTER COLUMN "unit_cost" TYPE numeric(18,5)`);
    await q.query(`ALTER TABLE "wh_items" ALTER COLUMN "avg_cost" TYPE numeric(18,5), ALTER COLUMN "last_cost" TYPE numeric(18,5)`);
  }
}
