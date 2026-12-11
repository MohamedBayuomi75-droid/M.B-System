import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * 13م.6ج (م-4): مستخلصات العملاء (CC-YYYY-NNNNN) — معادلة F-03 التراكمية بـ Money (6 خانات HALF_UP)، في جدول مستقل مربوط بالعقد.
 * الضرايب بتتدخل يدوي وبعلامة «غير معتمد» لحد ما المستشار الضريبي يعتمد النسب (PROFESSIONAL_REVIEW_REQUIRED).
 * المعتمد مابيتعدّلش (إلغاء بسبب لآخر مستخلص بس). الأحداث بتتسجل في integration_events.
 */
export class ClientCertificates1767300000000 implements MigrationInterface {
  name = 'ClientCertificates1767300000000';
  async up(q: QueryRunner): Promise<void> {
    await q.query(`CREATE TABLE "client_certificates" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      "code" text NOT NULL UNIQUE,
      "contract_id" uuid NOT NULL REFERENCES "client_contracts"("id"),
      "customer_id" text NOT NULL,
      "project_id" text,
      "cert_no" int NOT NULL,
      "cert_date" date NOT NULL,
      "prev_cert_id" uuid REFERENCES "client_certificates"("id"),
      "prev_cumulative_gross" numeric(20,6) NOT NULL DEFAULT 0,
      "prev_cumulative_net" numeric(20,6) NOT NULL DEFAULT 0,
      "current_works" numeric(20,6) NOT NULL DEFAULT 0 CHECK ("current_works" >= 0),
      "extras" numeric(20,6) NOT NULL DEFAULT 0 CHECK ("extras" >= 0),
      "excluded" numeric(20,6) NOT NULL DEFAULT 0 CHECK ("excluded" >= 0),
      "deductions" numeric(20,6) NOT NULL DEFAULT 0 CHECK ("deductions" >= 0),
      "advance_deduct" numeric(20,6) NOT NULL DEFAULT 0 CHECK ("advance_deduct" >= 0),
      "retention_pct" numeric(9,6) NOT NULL DEFAULT 0 CHECK ("retention_pct" BETWEEN 0 AND 100),
      "withholding_pct" numeric(9,6) NOT NULL DEFAULT 0 CHECK ("withholding_pct" BETWEEN 0 AND 100),
      "vat_pct" numeric(9,6) NOT NULL DEFAULT 0 CHECK ("vat_pct" BETWEEN 0 AND 100),
      "tax_unapproved" boolean NOT NULL DEFAULT false,
      "cumulative_gross" numeric(20,6) NOT NULL,
      "retention_amount" numeric(20,6) NOT NULL,
      "withholding_amount" numeric(20,6) NOT NULL,
      "cumulative_net" numeric(20,6) NOT NULL,
      "period_due" numeric(20,6) NOT NULL,
      "vat_amount" numeric(20,6) NOT NULL,
      "payable" numeric(20,6) NOT NULL,
      "collected" numeric(20,6) NOT NULL DEFAULT 0 CHECK ("collected" >= 0),
      "status" text NOT NULL DEFAULT 'مسودة' CHECK ("status" IN ('مسودة','قيد الاعتماد','معتمد','محصّل جزئياً','محصّل','مرفوض','ملغي')),
      "approval_request_id" uuid,
      "approved_at" timestamptz,
      "approved_by" uuid,
      "cancel_reason" text,
      "notes" text,
      "rev" int NOT NULL DEFAULT 1,
      "created_by" uuid NOT NULL,
      "created_at" timestamptz NOT NULL DEFAULT now(),
      "updated_at" timestamptz NOT NULL DEFAULT now(),
      UNIQUE ("contract_id", "cert_no"))`);
    await q.query(`CREATE INDEX "ix_client_certificates_customer" ON "client_certificates" ("customer_id")`);
  }
  async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE "client_certificates"`);
  }
}
