import { MigrationInterface, QueryRunner } from 'typeorm';

/** الدفعة 2: أرقام السندات على القيود، ونوع «عُهدة موقع» واسم المسؤول على الخزاين، وإيداع الشيكات. إضافة بس — مفيش أي سجل قديم بيتغيّر */
export class TreasuryVouchers1770100000000 implements MigrationInterface {
  async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "gl_journals" ADD COLUMN IF NOT EXISTS "voucher_type" text, ADD COLUMN IF NOT EXISTS "voucher_no" text`);
    await q.query(`CREATE UNIQUE INDEX IF NOT EXISTS "uq_gl_journals_voucher_no" ON "gl_journals" ("voucher_no") WHERE "voucher_no" IS NOT NULL`);
    await q.query(`ALTER TABLE "treasuries" ADD COLUMN IF NOT EXISTS "custodian" text NOT NULL DEFAULT ''`);
    await q.query(`ALTER TABLE "treasuries" DROP CONSTRAINT IF EXISTS "treasuries_kind_check"`);
    await q.query(`ALTER TABLE "treasuries" ADD CONSTRAINT "treasuries_kind_check" CHECK ("kind" IN ('cash', 'bank', 'custody'))`);
    await q.query(`CREATE TABLE IF NOT EXISTS "cheque_deposits" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      "source_type" text NOT NULL, "source_id" text NOT NULL, "treasury_id" text NOT NULL, "deposit_date" date NOT NULL,
      "status" text NOT NULL DEFAULT 'مسجّل' CHECK ("status" IN ('مسجّل','ملغي')),
      "created_by" uuid NOT NULL, "created_at" timestamptz NOT NULL DEFAULT now(), "updated_at" timestamptz NOT NULL DEFAULT now())`);
    await q.query(`CREATE UNIQUE INDEX IF NOT EXISTS "uq_cheque_deposit_live" ON "cheque_deposits" ("source_type","source_id") WHERE "status" = 'مسجّل'`);
  }
  async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE IF EXISTS "cheque_deposits"`);
    await q.query(`ALTER TABLE "treasuries" DROP CONSTRAINT IF EXISTS "treasuries_kind_check"`);
    await q.query(`ALTER TABLE "treasuries" ADD CONSTRAINT "treasuries_kind_check" CHECK ("kind" IN ('cash', 'bank'))`);
    await q.query(`ALTER TABLE "treasuries" DROP COLUMN IF EXISTS "custodian"`);
    await q.query(`DROP INDEX IF EXISTS "uq_gl_journals_voucher_no"`);
    await q.query(`ALTER TABLE "gl_journals" DROP COLUMN IF EXISTS "voucher_type", DROP COLUMN IF EXISTS "voucher_no"`);
  }
}
