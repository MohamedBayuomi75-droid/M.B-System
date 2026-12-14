import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * سداد مقاولي الباطن — المرحلة الثانية (تصميم 2026-12-14): سداد المستحق ورد المحتجز.
 * إضافة جدول بس — مفيش تعديل على أي داتا موجودة.
 */
export class SubcontractorPayments1768100000000 implements MigrationInterface {
  name = 'SubcontractorPayments1768100000000';
  async up(q: QueryRunner): Promise<void> {
    await q.query(`CREATE TABLE "subcontractor_payments" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(), "code" text NOT NULL UNIQUE,
      "subcontractor_id" uuid NOT NULL REFERENCES "subcontractors"("id"),
      "kind" text NOT NULL CHECK ("kind" IN ('pay','retention')),
      "pay_date" date NOT NULL, "amount" numeric(20,6) NOT NULL CHECK ("amount" > 0),
      "method" text, "treasury_id" text, "transfer_ref" text, "notes" text,
      "status" text NOT NULL DEFAULT 'سارية' CHECK ("status" IN ('سارية','ملغاة')), "cancel_reason" text,
      "rev" int NOT NULL DEFAULT 1, "created_by" uuid NOT NULL,
      "created_at" timestamptz NOT NULL DEFAULT now(), "updated_at" timestamptz NOT NULL DEFAULT now())`);
    await q.query(`CREATE INDEX "ix_sc_payments_party" ON "subcontractor_payments" ("subcontractor_id")`);
  }
  async down(q: QueryRunner): Promise<void> { await q.query(`DROP TABLE "subcontractor_payments"`); }
}
