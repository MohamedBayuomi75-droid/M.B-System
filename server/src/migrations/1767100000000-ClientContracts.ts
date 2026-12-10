import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * 13م.6أ (م-4): عقود العملاء وأوامر التغيير — جداول مستقلة (القرار 6) بأرقام NO_GAPS سنوية (CT-/VO-).
 * القيمة الحالية = الأصلية + مجموع أوامر التغيير المعتمدة (بتتحسب في الخادم جوه معاملة الاعتماد، Money بست خانات).
 * أمر التغيير المعتمد مابيتعدّلش (الإلغاء بسبب، والتصحيح بأمر عكسي). مفيش مسح.
 */
export class ClientContracts1767100000000 implements MigrationInterface {
  name = 'ClientContracts1767100000000';
  async up(q: QueryRunner): Promise<void> {
    await q.query(`CREATE TABLE "client_contracts" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      "code" text NOT NULL UNIQUE,
      "legacy_ref" text,
      "customer_id" text NOT NULL,
      "project_id" text,
      "title" text NOT NULL,
      "start_date" date,
      "end_date" date,
      "original_value" numeric(20,6) NOT NULL CHECK ("original_value" >= 0),
      "current_value" numeric(20,6) NOT NULL CHECK ("current_value" >= 0),
      "retention_pct" numeric(9,6) NOT NULL DEFAULT 0 CHECK ("retention_pct" >= 0 AND "retention_pct" <= 100),
      "advance_pct" numeric(9,6) NOT NULL DEFAULT 0 CHECK ("advance_pct" >= 0 AND "advance_pct" <= 100),
      "payment_terms" text,
      "status" text NOT NULL DEFAULT 'ساري' CHECK ("status" IN ('ساري','منتهي','موقوف','ملغي')),
      "boq_ref" text,
      "notes" text,
      "rev" int NOT NULL DEFAULT 1,
      "created_by" uuid,
      "created_at" timestamptz NOT NULL DEFAULT now(),
      "updated_at" timestamptz NOT NULL DEFAULT now(),
      CHECK ("end_date" IS NULL OR "start_date" IS NULL OR "end_date" >= "start_date"))`);
    await q.query(`CREATE INDEX "ix_client_contracts_customer" ON "client_contracts" ("customer_id")`);
    await q.query(`CREATE INDEX "ix_client_contracts_project" ON "client_contracts" ("project_id")`);
    await q.query(`CREATE TABLE "client_change_orders" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      "code" text NOT NULL UNIQUE,
      "contract_id" uuid NOT NULL REFERENCES "client_contracts"("id"),
      "title" text NOT NULL,
      "order_date" date NOT NULL,
      "amount" numeric(20,6) NOT NULL CHECK ("amount" <> 0),
      "reason" text NOT NULL,
      "items_note" text,
      "status" text NOT NULL DEFAULT 'مسودة' CHECK ("status" IN ('مسودة','قيد الاعتماد','معتمد','مرفوض','ملغي')),
      "approval_request_id" uuid,
      "approved_at" timestamptz,
      "approved_by" uuid,
      "cancel_reason" text,
      "rev" int NOT NULL DEFAULT 1,
      "created_by" uuid NOT NULL,
      "created_at" timestamptz NOT NULL DEFAULT now(),
      "updated_at" timestamptz NOT NULL DEFAULT now())`);
    await q.query(`CREATE INDEX "ix_client_change_orders_contract" ON "client_change_orders" ("contract_id")`);
  }
  async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE "client_change_orders"`);
    await q.query(`DROP TABLE "client_contracts"`);
  }
}
