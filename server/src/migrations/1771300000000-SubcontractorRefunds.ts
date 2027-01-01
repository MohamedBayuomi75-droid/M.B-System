import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * مقاول الباطن: نوع جديد «استرداد» (فلوس رجعت منه)، وعلامة إن الدفعة فيها جزء مقدم بموافقة صريحة.
 * إضافة بس: الدفعات المسجّلة قبل كده ماتتغيّرش، ولا مبلغ ولا قيد بيتلمس.
 */
export class SubcontractorRefunds1771300000000 implements MigrationInterface {
  name = 'SubcontractorRefunds1771300000000';

  async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "subcontractor_payments" DROP CONSTRAINT "subcontractor_payments_kind_check",
      ADD CONSTRAINT "subcontractor_payments_kind_check" CHECK ("kind" IN ('pay', 'retention', 'refund')), ADD COLUMN "advance" boolean NOT NULL DEFAULT false`);
  }

  /** لو فيه استرداد متسجّل، الرجوع بيقف هنا بدل ما يضيّعه */
  async down(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "subcontractor_payments" DROP CONSTRAINT "subcontractor_payments_kind_check",
      ADD CONSTRAINT "subcontractor_payments_kind_check" CHECK ("kind" IN ('pay', 'retention')), DROP COLUMN "advance"`);
  }
}
