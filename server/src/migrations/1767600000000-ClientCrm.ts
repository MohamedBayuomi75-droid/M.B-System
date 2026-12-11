import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * 13م.6ز (م-4): فرص المبيعات (OP-YYYY-NNNNN) وأنشطة التواصل (AC-YYYY-NNNNN) لعملاء الشركة.
 * مفيش حذف: الإلغاء بسبب (الرقم بيفضل). القيمة المتوقعة numeric(20,6). المتابعة المنجزة بتتعلّم بدل ما تتمسح.
 */
export class ClientCrm1767600000000 implements MigrationInterface {
  name = 'ClientCrm1767600000000';
  async up(q: QueryRunner): Promise<void> {
    await q.query(`CREATE TABLE "client_opportunities" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      "code" text NOT NULL UNIQUE,
      "customer_id" text NOT NULL,
      "title" text NOT NULL,
      "stage" text NOT NULL DEFAULT 'عميل محتمل' CHECK ("stage" IN ('عميل محتمل','تواصل','عرض سعر','تفاوض','ترسية','خسارة','فوز')),
      "expected_value" numeric(20,6) NOT NULL DEFAULT 0 CHECK ("expected_value" >= 0),
      "source" text,
      "opp_date" date,
      "next_follow_up" date,
      "notes" text,
      "status" text NOT NULL DEFAULT 'نشط' CHECK ("status" IN ('نشط','ملغي')),
      "cancel_reason" text,
      "rev" int NOT NULL DEFAULT 1,
      "created_by" uuid NOT NULL,
      "created_at" timestamptz NOT NULL DEFAULT now(),
      "updated_at" timestamptz NOT NULL DEFAULT now())`);
    await q.query(`CREATE INDEX "ix_client_opportunities_customer" ON "client_opportunities" ("customer_id")`);
    await q.query(`CREATE TABLE "client_activities" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      "code" text NOT NULL UNIQUE,
      "customer_id" text NOT NULL,
      "opportunity_id" uuid REFERENCES "client_opportunities"("id"),
      "channel" text NOT NULL CHECK ("channel" IN ('اتصال','واتساب','بريد','اجتماع','زيارة','أخرى')),
      "activity_date" date NOT NULL,
      "note" text NOT NULL,
      "next_date" date,
      "done_at" timestamptz,
      "status" text NOT NULL DEFAULT 'نشط' CHECK ("status" IN ('نشط','ملغي')),
      "cancel_reason" text,
      "rev" int NOT NULL DEFAULT 1,
      "created_by" uuid NOT NULL,
      "created_at" timestamptz NOT NULL DEFAULT now(),
      "updated_at" timestamptz NOT NULL DEFAULT now())`);
    await q.query(`CREATE INDEX "ix_client_activities_customer" ON "client_activities" ("customer_id")`);
  }
  async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE "client_activities"`);
    await q.query(`DROP TABLE "client_opportunities"`);
  }
}
