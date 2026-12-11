import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * 13م.6د (م-4): تحصيلات العملاء (CR-YYYY-NNNNN). مستند مالي ثابت: مفيش تعديل ولا مسح، والتصحيح بإلغاء بسبب (يفضل الرقم بحالة ملغي).
 * بيتربط (اختياريًا) بمستخلص معتمد وبيحدّث «المحصّل» وحالته جوه نفس المعاملة، وبيسجّل حدث client-collection.posted في integration_events.
 */
export class ClientCollections1767400000000 implements MigrationInterface {
  name = 'ClientCollections1767400000000';
  async up(q: QueryRunner): Promise<void> {
    await q.query(`CREATE TABLE "client_collections" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      "code" text NOT NULL UNIQUE,
      "customer_id" text NOT NULL,
      "project_id" text,
      "certificate_id" uuid REFERENCES "client_certificates"("id"),
      "collection_date" date NOT NULL,
      "amount" numeric(20,6) NOT NULL CHECK ("amount" > 0),
      "method" text NOT NULL CHECK ("method" IN ('تحويل بنكي','شيك','نقدي','دفعة مقدمة','أخرى')),
      "ref_no" text,
      "notes" text,
      "status" text NOT NULL DEFAULT 'مسجّل' CHECK ("status" IN ('مسجّل','ملغي')),
      "cancel_reason" text,
      "rev" int NOT NULL DEFAULT 1,
      "created_by" uuid NOT NULL,
      "created_at" timestamptz NOT NULL DEFAULT now(),
      "updated_at" timestamptz NOT NULL DEFAULT now())`);
    await q.query(`CREATE INDEX "ix_client_collections_customer" ON "client_collections" ("customer_id")`);
    await q.query(`CREATE INDEX "ix_client_collections_cert" ON "client_collections" ("certificate_id")`);
  }
  async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE "client_collections"`);
  }
}
