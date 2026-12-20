import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * بيانات الشيك (موافقة 2026-12-20): البنك وتاريخ الاستحقاق على التحصيل ودفعة مقاول الباطن.
 * أعمدة اختيارية بس: مفيش أي تعديل على بيانات موجودة، والقديم يفضل فاضي (NULL).
 */
export class ChequeDetails1768600000000 implements MigrationInterface {
  name = 'ChequeDetails1768600000000';
  async up(q: QueryRunner): Promise<void> {
    for (const t of ['client_collections', 'subcontractor_payments']) {
      await q.query(`ALTER TABLE "${t}" ADD COLUMN "cheque_bank" text`);
      await q.query(`ALTER TABLE "${t}" ADD COLUMN "cheque_due" date`);
    }
  }
  async down(q: QueryRunner): Promise<void> {
    for (const t of ['client_collections', 'subcontractor_payments']) {
      await q.query(`ALTER TABLE "${t}" DROP COLUMN IF EXISTS "cheque_due"`);
      await q.query(`ALTER TABLE "${t}" DROP COLUMN IF EXISTS "cheque_bank"`);
    }
  }
}
