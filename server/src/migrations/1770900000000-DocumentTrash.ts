import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * سلة المستندات (المرحلة 2 من السجل المركزي): المستند العادي ينفع يتنقل للسلة ويرجع. مستند السجل المحاسبي المعتمد أو
 * المرحَّل ممنوع من السلة في قاعدة البيانات نفسها (`attachment_locked`)، ومتاح ليه إصدار أحدث بس. مفيش حذف نهائي لأي ملف.
 * الدالة هي المصدر الوحيد للحماية: الـ trigger والسيرفر الاتنين بيقروا منها.
 */
export class DocumentTrash1770900000000 implements MigrationInterface {
  name = 'DocumentTrash1770900000000';

  async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "attachments" ADD "deleted_by" uuid`);
    await q.query(`CREATE INDEX "ix_attachments_trash" ON "attachments" ("deleted_at") WHERE "deleted_at" IS NOT NULL`);
    // السجلات القديمة (مصروف، تكلفة، فاتورة، دفعة، حركة مخزن) مالهاش حالة مسودة: مقفولة دايمًا. الباقي مسموح وهو مسودة أو مرفوض بس،
    // والسجل اللي مش موجود بيتعامل كأنه مقفول.
    await q.query(`CREATE FUNCTION "attachment_locked"("coll" text, "owner" text) RETURNS boolean LANGUAGE plpgsql STABLE AS $$
      DECLARE st text;
      BEGIN
        IF coll IN ('costs', 'expenses', 'supervisorExpenses', 'licenseExpenses', 'fuelLogs', 'payments', 'workerPayments', 'supervisorPayments', 'payroll',
                    'ledger.invoices', 'ledger.payments', 'warehouses.movements', 'warehouses.stocktakes',
                    'clients.invoices', 'clients.collections', 'clients.guarantees', 'client-collections', 'client-guarantees', 'received-guarantees',
                    'dailyTasks', 'followUps') THEN RETURN true; END IF;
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
      END $$`);
    await q.query(`CREATE OR REPLACE FUNCTION "attachments_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'stored documents are never deleted' USING ERRCODE = 'insufficient_privilege'; END IF;
        IF OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL AND attachment_locked(OLD.owner_collection, OLD.owner_id) THEN
          RAISE EXCEPTION 'documents of approved or posted records cannot be trashed' USING ERRCODE = 'insufficient_privilege'; END IF;
        IF OLD.doc_no IS NOT NULL AND NEW.doc_no IS DISTINCT FROM OLD.doc_no THEN RAISE EXCEPTION 'document number is immutable' USING ERRCODE = 'insufficient_privilege'; END IF;
        RETURN NEW;
      END $$`);
  }

  async down(q: QueryRunner): Promise<void> {
    await q.query(`CREATE OR REPLACE FUNCTION "attachments_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'stored documents are never deleted' USING ERRCODE = 'insufficient_privilege'; END IF;
        IF OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL THEN RAISE EXCEPTION 'stored documents cannot be trashed' USING ERRCODE = 'insufficient_privilege'; END IF;
        IF OLD.doc_no IS NOT NULL AND NEW.doc_no IS DISTINCT FROM OLD.doc_no THEN RAISE EXCEPTION 'document number is immutable' USING ERRCODE = 'insufficient_privilege'; END IF;
        IF TG_OP = 'UPDATE' THEN RETURN NEW; END IF;
        RETURN OLD;
      END $$`);
    await q.query(`DROP FUNCTION "attachment_locked"(text, text)`);
    await q.query(`DROP INDEX "ix_attachments_trash"`);
    await q.query(`ALTER TABLE "attachments" DROP COLUMN "deleted_by"`);
  }
}
