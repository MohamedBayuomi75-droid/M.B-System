import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * التوريدات G8 (موافقة 2026-12-19): جدول أسعار التوريد للعملاء + جدول مستخلصات التوريد.
 * إضافة جدولين بس — حركات الصرف نفسها (legacy_records) بتاخد حقول التوريد جوه الـ JSON من غير أي تعديل على داتا موجودة
 */
export class SupplyPrices1768400000000 implements MigrationInterface {
  name = 'SupplyPrices1768400000000';
  async up(q: QueryRunner): Promise<void> {
    await q.query(`CREATE TABLE "supply_prices" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      "customer_id" text NOT NULL, "item_id" text NOT NULL,
      "price" numeric(20,6) NOT NULL CHECK ("price" >= 0),
      "valid_from" date NOT NULL, "notes" text,
      "status" text NOT NULL DEFAULT 'سارية' CHECK ("status" IN ('سارية','منتهية')),
      "rev" int NOT NULL DEFAULT 1, "created_by" uuid NOT NULL,
      "created_at" timestamptz NOT NULL DEFAULT now(), "updated_at" timestamptz NOT NULL DEFAULT now())`);
    await q.query(`CREATE UNIQUE INDEX "uq_supply_price_live" ON "supply_prices" ("customer_id","item_id","valid_from") WHERE "status" = 'سارية'`);
    await q.query(`CREATE TABLE "supply_extracts" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      "code" text NOT NULL UNIQUE,
      "customer_id" text NOT NULL, "project_id" text NOT NULL,
      "extract_date" date NOT NULL, "movement_ids" jsonb NOT NULL DEFAULT '[]'::jsonb,
      "revenue" numeric(20,6) NOT NULL DEFAULT 0, "cost" numeric(20,6) NOT NULL DEFAULT 0, "haul_fee" numeric(20,6) NOT NULL DEFAULT 0,
      "status" text NOT NULL DEFAULT 'مسودة' CHECK ("status" IN ('مسودة','معتمد','ملغي')), "cancel_reason" text, "notes" text,
      "rev" int NOT NULL DEFAULT 1, "created_by" uuid NOT NULL,
      "created_at" timestamptz NOT NULL DEFAULT now(), "updated_at" timestamptz NOT NULL DEFAULT now())`);
    // مفاتيح النظام لحسابات إيراد وتكلفة التوريد لو الحسابين موجودين وماعليهمش مفتاح (مفيش تعديل تاني على الداتا)
    for (const [code, key] of [['4131', 'revenue.supply'], ['5135', 'cost.supply']]) {
      await q.query(`UPDATE "gl_accounts" SET "system_key" = $2 WHERE "code" = $1 AND "system_key" IS NULL AND NOT EXISTS (SELECT 1 FROM "gl_accounts" WHERE "system_key" = $2)`, [code, key]);
    }
  }
  async down(q: QueryRunner): Promise<void> {
    await q.query(`UPDATE "gl_accounts" SET "system_key" = NULL WHERE "system_key" IN ('revenue.supply','cost.supply')`);
    await q.query(`DROP TABLE "supply_extracts"`);
    await q.query(`DROP TABLE "supply_prices"`);
  }
}
