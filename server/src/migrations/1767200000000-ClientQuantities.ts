import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * 13م.6ب (م-4): المقايسات (BQ-) وأعمال الحصر (WS-) — جداول مستقلة برأس وبنود، ترقيم NO_GAPS سنوي.
 * الكميات والإجماليات بتتحسب في الخادم بـ Money (6 خانات HALF_UP). الإلغاء بسبب بدل المسح (مفيش حذف بيانات).
 */
export class ClientQuantities1767200000000 implements MigrationInterface {
  name = 'ClientQuantities1767200000000';
  async up(q: QueryRunner): Promise<void> {
    await q.query(`CREATE TABLE "client_boqs" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      "code" text NOT NULL UNIQUE,
      "customer_id" text NOT NULL,
      "project_id" text,
      "title" text NOT NULL,
      "notes" text,
      "survey_ids" text[] NOT NULL DEFAULT '{}',
      "status" text NOT NULL DEFAULT 'ساري' CHECK ("status" IN ('ساري','ملغي')),
      "total" numeric(20,6) NOT NULL DEFAULT 0,
      "cancel_reason" text,
      "rev" int NOT NULL DEFAULT 1,
      "created_by" uuid,
      "created_at" timestamptz NOT NULL DEFAULT now(),
      "updated_at" timestamptz NOT NULL DEFAULT now())`);
    await q.query(`CREATE INDEX "ix_client_boqs_customer" ON "client_boqs" ("customer_id")`);
    await q.query(`CREATE TABLE "client_boq_items" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      "boq_id" uuid NOT NULL REFERENCES "client_boqs"("id"),
      "line_no" int NOT NULL,
      "code" text, "name" text, "unit" text,
      "qty" numeric(20,6) NOT NULL DEFAULT 0 CHECK ("qty" >= 0),
      "price" numeric(20,6) NOT NULL DEFAULT 0 CHECK ("price" >= 0),
      "total" numeric(20,6) NOT NULL DEFAULT 0,
      UNIQUE ("boq_id", "line_no"))`);
    await q.query(`CREATE TABLE "client_surveys" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      "code" text NOT NULL UNIQUE,
      "customer_id" text NOT NULL,
      "project_id" text,
      "work_type" text,
      "location" text,
      "officer" text,
      "supervisor" text,
      "exec_date" date,
      "status" text NOT NULL DEFAULT 'مسودة' CHECK ("status" IN ('مسودة','معتمد','تم التفاوض','تم التعاقد','مرفوض','ملغي')),
      "notes" text,
      "total" numeric(20,6) NOT NULL DEFAULT 0,
      "cancel_reason" text,
      "rev" int NOT NULL DEFAULT 1,
      "created_by" uuid,
      "created_at" timestamptz NOT NULL DEFAULT now(),
      "updated_at" timestamptz NOT NULL DEFAULT now())`);
    await q.query(`CREATE INDEX "ix_client_surveys_customer" ON "client_surveys" ("customer_id")`);
    await q.query(`CREATE TABLE "client_survey_items" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      "survey_id" uuid NOT NULL REFERENCES "client_surveys"("id"),
      "line_no" int NOT NULL,
      "code" text, "name" text, "unit" text,
      "method" text NOT NULL DEFAULT 'يدوي' CHECK ("method" IN ('يدوي','حجم','مساحة','طول','عدد')),
      "length" numeric(20,6), "width" numeric(20,6), "height" numeric(20,6), "count_n" numeric(20,6),
      "qty" numeric(20,6) NOT NULL DEFAULT 0 CHECK ("qty" >= 0),
      "price" numeric(20,6) NOT NULL DEFAULT 0 CHECK ("price" >= 0),
      "total" numeric(20,6) NOT NULL DEFAULT 0,
      "notes" text,
      "is_header" boolean NOT NULL DEFAULT false,
      UNIQUE ("survey_id", "line_no"))`);
  }
  async down(q: QueryRunner): Promise<void> {
    for (const t of ['client_survey_items', 'client_surveys', 'client_boq_items', 'client_boqs']) await q.query(`DROP TABLE "${t}"`);
  }
}
