import { MigrationInterface, QueryRunner } from 'typeorm';

/** مرحلة ج: مصروف مدفوع مقدماً (يتوزّع على شهور) — عمودين جداد بس على general_expenses، الاتنين مع بعض أو الاتنين فاضيين */
export class GeneralExpensePrepaid1768900000000 implements MigrationInterface {
  name = 'GeneralExpensePrepaid1768900000000';
  async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "general_expenses" ADD COLUMN "prepaid_months" integer CHECK ("prepaid_months" BETWEEN 2 AND 60), ADD COLUMN "prepaid_from" date,
      ADD CONSTRAINT "ck_general_expenses_prepaid" CHECK (("prepaid_months" IS NULL) = ("prepaid_from" IS NULL))`);
  }
  async down(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "general_expenses" DROP CONSTRAINT "ck_general_expenses_prepaid", DROP COLUMN "prepaid_from", DROP COLUMN "prepaid_months"`);
  }
}
