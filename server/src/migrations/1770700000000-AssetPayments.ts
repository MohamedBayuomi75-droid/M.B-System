import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * الدفعة 5.1: سداد التزامات شراء الأصول بالآجل (2216) باسم المورد والأصل. `asset_id` فاضي = سداد من الرصيد الافتتاحي للمورد على 2216.
 * إضافة جدول بس: مفيش تعديل ولا حذف لأي سجل قايم.
 */
export class AssetPayments1770700000000 implements MigrationInterface {
  name = 'AssetPayments1770700000000';
  async up(q: QueryRunner): Promise<void> {
    await q.query(`CREATE TABLE "asset_payments" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(), "code" text NOT NULL UNIQUE, "asset_id" uuid REFERENCES "fixed_assets"("id"), "supplier_id" text NOT NULL,
      "pay_date" date NOT NULL, "amount" numeric(20,6) NOT NULL CHECK ("amount" > 0), "treasury_id" text NOT NULL, "reference" text, "notes" text,
      "status" text NOT NULL DEFAULT 'بانتظار الاعتماد' CHECK ("status" IN ('بانتظار الاعتماد', 'معتمد', 'مرفوض', 'ملغي')),
      "rev" int NOT NULL DEFAULT 1, "created_by" uuid NOT NULL, "created_at" timestamptz NOT NULL DEFAULT now(), "updated_at" timestamptz NOT NULL DEFAULT now(),
      "updated_by" uuid, "approved_by" uuid, "approved_at" timestamptz, "reject_reason" text, "cancel_reason" text)`);
    await q.query(`CREATE INDEX "ix_asset_payments_asset" ON "asset_payments" ("asset_id")`);
    await q.query(`CREATE INDEX "ix_asset_payments_supplier" ON "asset_payments" ("supplier_id")`);
  }
  async down(q: QueryRunner): Promise<void> { await q.query(`DROP TABLE "asset_payments"`); }
}
