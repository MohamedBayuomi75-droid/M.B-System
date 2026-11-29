import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * 10.3 — الخزاين والبنوك (DEC-0148 د-8): كل خزنة / حساب بنك كيان مربوط **بحساب تحليلي واحد** في الدليل (أصول) — مفيش خزنتين على نفس الحساب،
 * فرصيد الخزنة = رصيد حسابها من القيود المرحّلة (وضع ظل). الدفعات الجديدة بتشيل `treasuryId` (في legacy_extra لجداول الدفعات — مفيش تعديل عليها).
 */
export class GlTreasuries1766300000000 implements MigrationInterface {
  name = 'GlTreasuries1766300000000';
  async up(q: QueryRunner): Promise<void> {
    await q.query(`CREATE TABLE "treasuries" (
      "id" text PRIMARY KEY,
      "code" text NOT NULL UNIQUE CHECK (length(btrim("code")) > 0),
      "name" text NOT NULL CHECK (length(btrim("name")) > 0),
      "kind" text NOT NULL CHECK ("kind" IN ('cash', 'bank')),
      "account_id" text NOT NULL UNIQUE REFERENCES "gl_accounts"("id"),
      "bank_name" text NOT NULL DEFAULT '', "account_no" text NOT NULL DEFAULT '',
      "active" boolean NOT NULL DEFAULT true,
      "row_version" int NOT NULL DEFAULT 1,
      "created_by" uuid, "created_at" timestamptz NOT NULL DEFAULT now(), "updated_at" timestamptz NOT NULL DEFAULT now())`);
  }
  async down(q: QueryRunner): Promise<void> { await q.query(`DROP TABLE "treasuries"`); }
}
