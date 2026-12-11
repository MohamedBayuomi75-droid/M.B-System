import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * 13م.6هـ (م-4): خطابات ضمان العملاء (GR-YYYY-NNNNN) + سجل التجديدات. مفيش حذف: الإلغاء بسبب (الرقم بيفضل)،
 * والتحرير والمصادرة حالات نهائية. «منتهي» حالة معروضة بتتحسب من تاريخ الانتهاء، مش مخزّنة.
 */
export class ClientGuarantees1767500000000 implements MigrationInterface {
  name = 'ClientGuarantees1767500000000';
  async up(q: QueryRunner): Promise<void> {
    await q.query(`CREATE TABLE "client_guarantees" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      "code" text NOT NULL UNIQUE,
      "customer_id" text NOT NULL,
      "contract_id" uuid REFERENCES "client_contracts"("id"),
      "project_id" text,
      "type" text NOT NULL CHECK ("type" IN ('ضمان ابتدائي (مناقصة)','ضمان دفعة مقدمة','ضمان حسن تنفيذ','ضمان أعمال صيانة','ضمان نهائي','ضمان احتجاز','خطاب ضمان بنكي','أخرى')),
      "letter_no" text,
      "issuer" text,
      "amount" numeric(20,6) NOT NULL CHECK ("amount" > 0),
      "pct" numeric(9,6) CHECK ("pct" IS NULL OR "pct" BETWEEN 0 AND 100),
      "issue_date" date NOT NULL,
      "expiry_date" date,
      "status" text NOT NULL DEFAULT 'ساري' CHECK ("status" IN ('ساري','قيد التجديد','محرَّر','مصادَر','ملغي')),
      "closed_date" date,
      "closed_note" text,
      "cancel_reason" text,
      "notes" text,
      "rev" int NOT NULL DEFAULT 1,
      "created_by" uuid NOT NULL,
      "created_at" timestamptz NOT NULL DEFAULT now(),
      "updated_at" timestamptz NOT NULL DEFAULT now())`);
    await q.query(`CREATE INDEX "ix_client_guarantees_customer" ON "client_guarantees" ("customer_id")`);
    await q.query(`CREATE TABLE "client_guarantee_renewals" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      "guarantee_id" uuid NOT NULL REFERENCES "client_guarantees"("id"),
      "from_date" date,
      "to_date" date NOT NULL,
      "letter_no" text,
      "note" text,
      "created_by" uuid NOT NULL,
      "created_at" timestamptz NOT NULL DEFAULT now())`);
    await q.query(`CREATE INDEX "ix_client_guarantee_renewals_g" ON "client_guarantee_renewals" ("guarantee_id")`);
  }
  async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE "client_guarantee_renewals"`);
    await q.query(`DROP TABLE "client_guarantees"`);
  }
}
