import { MigrationInterface, QueryRunner } from 'typeorm';

const LATE = ['worker-payment', 'asset-payment', 'expense-payment'];
const types = (extra: string[]) => ['client-collection', 'supplier-payment', 'subcontractor-payment', ...extra].map((t) => `'${t}'`).join(',');
const sourceCheck = (extra: string[]) => `ALTER TABLE "cheque_settlements" DROP CONSTRAINT "cheque_settlements_source_type_check", ADD CONSTRAINT "cheque_settlements_source_type_check" CHECK ("source_type" IN (${types(extra)}))`;

/**
 * الدفعة 4: الشيك لكل الأطراف، وعمولة التحويل البنكي، وإقفال فرق التحصيل.
 * أعمدة إضافية وتوسيع قايمة أنواع الشيكات بس: السجلات القايمة زي ما هي، والعمود الجديد الفاضي (أو الصفر) معناه السلوك القديم.
 * دفعات الأشخاص والموردين سجلاتها JSON، فمفيش لها أعمدة هنا.
 */
export class ChequesFeesDifferences1771100000000 implements MigrationInterface {
  name = 'ChequesFeesDifferences1771100000000';

  async up(q: QueryRunner): Promise<void> {
    await q.query(sourceCheck(LATE));
    for (const t of ['asset_payments', 'general_expense_payments']) {
      await q.query(`ALTER TABLE "${t}" ADD COLUMN "method" text CHECK ("method" IN ('نقدي', 'تحويل بنكي', 'شيك')), ADD COLUMN "cheque_bank" text, ADD COLUMN "cheque_due" date`);
    }
    for (const t of ['subcontractor_payments', 'asset_payments', 'general_expense_payments']) await q.query(`ALTER TABLE "${t}" ADD COLUMN "bank_fee" numeric(20,6) NOT NULL DEFAULT 0 CHECK ("bank_fee" >= 0)`);
    await q.query(`ALTER TABLE "client_collections" ADD COLUMN "difference" numeric(20,6) NOT NULL DEFAULT 0 CHECK ("difference" >= 0), ADD COLUMN "difference_kind" text CHECK ("difference_kind" IN ('stamps', 'bank', 'discount', 'withholding'))`);
    await q.query(`ALTER TABLE "client_collections" ADD CONSTRAINT "ck_client_collections_difference" CHECK (("difference" > 0) = ("difference_kind" IS NOT NULL))`);
    await q.query(`UPDATE "gl_accounts" SET "system_key" = 'cost.certificate_stamps' WHERE "code" = '5164' AND "system_key" IS NULL
      AND NOT EXISTS (SELECT 1 FROM "gl_accounts" WHERE "system_key" = 'cost.certificate_stamps')`);
  }

  async down(q: QueryRunner): Promise<void> {
    await q.query(`UPDATE "gl_accounts" SET "system_key" = NULL WHERE "system_key" = 'cost.certificate_stamps' AND "code" = '5164'`);
    await q.query(`ALTER TABLE "client_collections" DROP CONSTRAINT "ck_client_collections_difference", DROP COLUMN "difference_kind", DROP COLUMN "difference"`);
    for (const t of ['subcontractor_payments', 'asset_payments', 'general_expense_payments']) await q.query(`ALTER TABLE "${t}" DROP COLUMN "bank_fee"`);
    for (const t of ['asset_payments', 'general_expense_payments']) await q.query(`ALTER TABLE "${t}" DROP COLUMN "cheque_due", DROP COLUMN "cheque_bank", DROP COLUMN "method"`);
    await q.query(sourceCheck([]));
  }
}
