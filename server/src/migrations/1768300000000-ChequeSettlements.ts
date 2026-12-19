import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * دورة الشيكات (موافقة 2026-12-19): إشعارات تحصيل الشيكات الواردة (تحصيل من البنك / ارتداد) والصادرة (صرف من البنك / ارتداد).
 * إضافة جدول بس، وربط مفتاح النظام «cheques.payable» بحساب أوراق الدفع 2214 لو موجود وماعليهوش مفتاح — مفيش تعديل على أي داتا تانية.
 */
export class ChequeSettlements1768300000000 implements MigrationInterface {
  name = 'ChequeSettlements1768300000000';
  async up(q: QueryRunner): Promise<void> {
    await q.query(`CREATE TABLE "cheque_settlements" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      "notice_id" uuid NOT NULL, "notice_code" text NOT NULL,
      "direction" text NOT NULL CHECK ("direction" IN ('in','out')),
      "outcome" text NOT NULL CHECK ("outcome" IN ('cleared','bounced')),
      "source_type" text NOT NULL CHECK ("source_type" IN ('client-collection','supplier-payment','subcontractor-payment')),
      "source_id" text NOT NULL, "source_code" text,
      "party_type" text, "party_id" text, "party_name" text,
      "amount" numeric(20,6) NOT NULL CHECK ("amount" > 0),
      "settle_date" date NOT NULL, "treasury_id" text, "notes" text,
      "status" text NOT NULL DEFAULT 'مسجّل' CHECK ("status" IN ('مسجّل','ملغي')), "cancel_reason" text,
      "rev" int NOT NULL DEFAULT 1, "created_by" uuid NOT NULL,
      "created_at" timestamptz NOT NULL DEFAULT now(), "updated_at" timestamptz NOT NULL DEFAULT now())`);
    await q.query(`CREATE UNIQUE INDEX "uq_cheque_settlement_live" ON "cheque_settlements" ("source_type","source_id") WHERE "status" = 'مسجّل'`);
    await q.query(`CREATE INDEX "ix_cheque_settlement_notice" ON "cheque_settlements" ("notice_id")`);
    await q.query(`UPDATE "gl_accounts" SET "system_key" = 'cheques.payable' WHERE "code" = '2214' AND "system_key" IS NULL
      AND NOT EXISTS (SELECT 1 FROM "gl_accounts" WHERE "system_key" = 'cheques.payable')`);
  }
  async down(q: QueryRunner): Promise<void> {
    await q.query(`UPDATE "gl_accounts" SET "system_key" = NULL WHERE "system_key" = 'cheques.payable' AND "code" = '2214'`);
    await q.query(`DROP TABLE "cheque_settlements"`);
  }
}
