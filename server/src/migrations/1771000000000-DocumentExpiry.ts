import { MigrationInterface, QueryRunner } from 'typeorm';

/** نفس دالة المرحلة 2 (1770900000000)، و`extra` مجموعات زيادة مقفولة دايمًا */
const lockedFn = (extra: string) => `CREATE OR REPLACE FUNCTION "attachment_locked"("coll" text, "owner" text) RETURNS boolean LANGUAGE plpgsql STABLE AS $$
      DECLARE st text;
      BEGIN
        IF coll IN ('costs', 'expenses', 'supervisorExpenses', 'licenseExpenses', 'fuelLogs', 'payments', 'workerPayments', 'supervisorPayments', 'payroll',
                    'ledger.invoices', 'ledger.payments', 'warehouses.movements', 'warehouses.stocktakes',
                    'clients.invoices', 'clients.collections', 'clients.guarantees', 'client-collections', 'client-guarantees', 'received-guarantees',
                    'dailyTasks', 'followUps'${extra}) THEN RETURN true; END IF;
        CASE coll
          WHEN 'gl-journals' THEN SELECT status INTO st FROM gl_journals WHERE id::text = owner; RETURN st IS DISTINCT FROM 'draft';
          WHEN 'general-expenses' THEN SELECT status INTO st FROM general_expenses WHERE id::text = owner;
          WHEN 'fixed-assets' THEN SELECT status INTO st FROM fixed_assets WHERE id::text = owner;
          WHEN 'client-certificates' THEN SELECT status INTO st FROM client_certificates WHERE id::text = owner;
          WHEN 'subcontractor-certificates' THEN SELECT status INTO st FROM subcontractor_certificates WHERE id::text = owner;
          WHEN 'stock.adjustments' THEN SELECT status INTO st FROM stock_adjustments WHERE id::text = owner; RETURN st IS NULL OR st NOT IN ('draft', 'returned');
          ELSE RETURN false;
        END CASE;
        RETURN st IS NULL OR st NOT IN ('مسودة', 'مرفوض');
      END $$`;

/**
 * المرحلة 3 من السجل المركزي:
 *  - مشروع اختياري على التسوية المخزنية: ربط عرض وأرشيف بس، مالوش أي أثر على الكمية أو التكلفة. القديم بيفضل من غير مشروع.
 *  - مستندات دفعات مقاولي الباطن محمية من السلة زي باقي الدفعات.
 */
export class DocumentExpiry1771000000000 implements MigrationInterface {
  name = 'DocumentExpiry1771000000000';

  async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "stock_adjustments" ADD COLUMN "project_id" text`);
    await q.query(lockedFn(`, 'subcontractor-payments'`));
  }

  async down(q: QueryRunner): Promise<void> {
    await q.query(lockedFn(''));
    await q.query(`ALTER TABLE "stock_adjustments" DROP COLUMN "project_id"`);
  }
}
