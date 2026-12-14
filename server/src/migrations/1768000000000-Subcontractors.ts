import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * مقاولي الباطن — المرحلة الأولى (تصميم 2026-12-14): سجل مستقل، عقد ببنود، مستخلص بالكميات.
 * إضافة جداول بس — مفيش تعديل على أي داتا موجودة.
 */
export class Subcontractors1768000000000 implements MigrationInterface {
  name = 'Subcontractors1768000000000';
  async up(q: QueryRunner): Promise<void> {
    await q.query(`CREATE TABLE "subcontractors" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(), "code" text NOT NULL UNIQUE, "name" text NOT NULL,
      "specialty" text, "phone" text, "address" text, "tax_id" text, "notes" text,
      "active" boolean NOT NULL DEFAULT true, "rev" int NOT NULL DEFAULT 1, "created_by" uuid NOT NULL,
      "created_at" timestamptz NOT NULL DEFAULT now(), "updated_at" timestamptz NOT NULL DEFAULT now())`);
    await q.query(`CREATE UNIQUE INDEX "ux_subcontractors_name" ON "subcontractors" (lower(btrim("name")))`);
    await q.query(`CREATE TABLE "subcontractor_contracts" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(), "code" text NOT NULL UNIQUE,
      "subcontractor_id" uuid NOT NULL REFERENCES "subcontractors"("id"), "project_id" text NOT NULL,
      "title" text NOT NULL, "contract_date" date NOT NULL,
      "retention_pct" numeric(9,6) NOT NULL DEFAULT 0 CHECK ("retention_pct" BETWEEN 0 AND 100),
      "total_value" numeric(20,6) NOT NULL DEFAULT 0, "notes" text,
      "status" text NOT NULL DEFAULT 'مسودة' CHECK ("status" IN ('مسودة','ساري','منتهي','ملغي')),
      "rev" int NOT NULL DEFAULT 1, "created_by" uuid NOT NULL,
      "created_at" timestamptz NOT NULL DEFAULT now(), "updated_at" timestamptz NOT NULL DEFAULT now())`);
    await q.query(`CREATE TABLE "subcontractor_contract_items" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(), "contract_id" uuid NOT NULL REFERENCES "subcontractor_contracts"("id"),
      "item_no" int NOT NULL, "description" text NOT NULL, "unit" text NOT NULL,
      "qty" numeric(18,5) NOT NULL CHECK ("qty" > 0), "price" numeric(20,6) NOT NULL CHECK ("price" >= 0),
      "active" boolean NOT NULL DEFAULT true)`);
    await q.query(`CREATE INDEX "ix_sc_items_contract" ON "subcontractor_contract_items" ("contract_id")`);
    await q.query(`CREATE TABLE "subcontractor_certificates" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(), "code" text NOT NULL UNIQUE,
      "contract_id" uuid NOT NULL REFERENCES "subcontractor_contracts"("id"),
      "subcontractor_id" uuid NOT NULL REFERENCES "subcontractors"("id"), "project_id" text NOT NULL,
      "cert_no" int NOT NULL, "cert_date" date NOT NULL,
      "retention_pct" numeric(9,6) NOT NULL DEFAULT 0 CHECK ("retention_pct" BETWEEN 0 AND 100),
      "withholding_pct" numeric(9,6) NOT NULL DEFAULT 0 CHECK ("withholding_pct" BETWEEN 0 AND 100),
      "vat_pct" numeric(9,6) NOT NULL DEFAULT 0 CHECK ("vat_pct" BETWEEN 0 AND 100),
      "tax_unapproved" boolean NOT NULL DEFAULT false,
      "works" numeric(20,6) NOT NULL, "retention_amount" numeric(20,6) NOT NULL, "withholding_amount" numeric(20,6) NOT NULL,
      "vat_amount" numeric(20,6) NOT NULL, "payable" numeric(20,6) NOT NULL,
      "status" text NOT NULL DEFAULT 'مسودة' CHECK ("status" IN ('مسودة','قيد الاعتماد','معتمد','مرفوض','ملغي')),
      "approval_request_id" uuid, "approved_at" timestamptz, "approved_by" uuid, "cancel_reason" text, "notes" text,
      "rev" int NOT NULL DEFAULT 1, "created_by" uuid NOT NULL,
      "created_at" timestamptz NOT NULL DEFAULT now(), "updated_at" timestamptz NOT NULL DEFAULT now(),
      UNIQUE ("contract_id", "cert_no"))`);
    await q.query(`CREATE UNIQUE INDEX "ux_sc_cert_open" ON "subcontractor_certificates" ("contract_id") WHERE "status" IN ('مسودة','قيد الاعتماد')`);
    await q.query(`CREATE TABLE "subcontractor_certificate_lines" (
      "certificate_id" uuid NOT NULL REFERENCES "subcontractor_certificates"("id"),
      "item_id" uuid NOT NULL REFERENCES "subcontractor_contract_items"("id"),
      "qty" numeric(18,5) NOT NULL CHECK ("qty" >= 0), "price" numeric(20,6) NOT NULL, "value" numeric(20,6) NOT NULL,
      PRIMARY KEY ("certificate_id", "item_id"))`);
  }
  async down(q: QueryRunner): Promise<void> {
    for (const t of ['subcontractor_certificate_lines', 'subcontractor_certificates', 'subcontractor_contract_items', 'subcontractor_contracts', 'subcontractors']) await q.query(`DROP TABLE "${t}"`);
  }
}
