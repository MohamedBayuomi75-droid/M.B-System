import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Backlog #8: ربط المقايسة (BQ-) بالعقد (CT-). عمود إضافي اختياري بس — مفيش تعديل ولا مسح لأي بيانات موجودة (المقايسات القديمة contract_id = NULL
 * لحد ما حد يربطها أو يشغّل «ربط تلقائي» صراحةً). contract_link: auto = اتحدد تلقائياً (عقد ساري وحيد لنفس العميل والمشروع)، manual = حد اختاره.
 */
export class BoqContractLink1767900000000 implements MigrationInterface {
  name = 'BoqContractLink1767900000000';
  async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "client_boqs" ADD COLUMN "contract_id" uuid REFERENCES "client_contracts"("id")`);
    await q.query(`ALTER TABLE "client_boqs" ADD COLUMN "contract_link" text CHECK ("contract_link" IN ('auto','manual'))`);
    await q.query(`ALTER TABLE "client_boqs" ADD CONSTRAINT "ck_client_boqs_link" CHECK (("contract_id" IS NULL) = ("contract_link" IS NULL))`);
    await q.query(`CREATE INDEX "ix_client_boqs_contract" ON "client_boqs" ("contract_id") WHERE "contract_id" IS NOT NULL`);
  }
  async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP INDEX IF EXISTS "ix_client_boqs_contract"`);
    await q.query(`ALTER TABLE "client_boqs" DROP CONSTRAINT IF EXISTS "ck_client_boqs_link"`);
    await q.query(`ALTER TABLE "client_boqs" DROP COLUMN "contract_link"`);
    await q.query(`ALTER TABLE "client_boqs" DROP COLUMN "contract_id"`);
  }
}
