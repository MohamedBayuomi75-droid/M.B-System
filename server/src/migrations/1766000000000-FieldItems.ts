import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * 9.1 — الأساس المشترك لبنود السلامة والجودة (DEC-0146): جدول واحد لكل الأنواع + سجل الحالات.
 * **جديد بالكامل** (مفيش بيانات قديمة ومفيش نقل). التفاصيل الخاصة بكل نوع في `details` (jsonb) وبتتضاف في 9.2–9.5.
 *  - الحالات: open ← in_progress ← pending_verification ← closed (والرجوع بملاحظة) — CHECK.
 *  - الإغلاق: ملاحظة + مرفق + شخص غير اللي فتح (د-3) — بيتحقق في الخدمة، والقاعدة بتمنع إغلاق من غير closed_by/closed_at.
 *  - الرقم: بادئة النوع + السنة + عدّاد NO_GAPS (NumberingService، scope = safety.<kind>.<year>).
 */
export class FieldItems1766000000000 implements MigrationInterface {
  name = 'FieldItems1766000000000';
  async up(q: QueryRunner): Promise<void> {
    await q.query(`CREATE TABLE "field_items" (
      "id" text PRIMARY KEY,
      "kind" text NOT NULL CHECK ("kind" IN ('obs', 'incident', 'risk', 'inspection', 'car', 'ir', 'ncr', 'handover')),
      "number" text NOT NULL UNIQUE,
      "project_id" text, "project" text NOT NULL DEFAULT '',
      "date" date NOT NULL, "title" text NOT NULL, "description" text NOT NULL DEFAULT '',
      "owner_id" uuid, "due_date" date,
      "priority" text NOT NULL DEFAULT 'medium' CHECK ("priority" IN ('low', 'medium', 'high', 'critical')),
      "status" text NOT NULL DEFAULT 'open' CHECK ("status" IN ('open', 'in_progress', 'pending_verification', 'closed')),
      "details" jsonb NOT NULL DEFAULT '{}'::jsonb,
      "source_kind" text, "source_id" text,
      "opened_by" uuid NOT NULL, "closed_by" uuid, "closed_at" timestamptz, "closure_note" text,
      "row_version" int NOT NULL DEFAULT 1,
      "created_at" timestamptz NOT NULL DEFAULT now(), "updated_at" timestamptz NOT NULL DEFAULT now(), "deleted_at" timestamptz,
      CONSTRAINT "ck_field_items_closed" CHECK (("status" = 'closed') = ("closed_by" IS NOT NULL AND "closed_at" IS NOT NULL)),
      CONSTRAINT "ck_field_items_closer" CHECK ("closed_by" IS NULL OR "closed_by" <> "opened_by"))`);
    await q.query(`CREATE INDEX "ix_field_items_project" ON "field_items" ("project_id", "kind", "status") WHERE "deleted_at" IS NULL`);
    await q.query(`CREATE INDEX "ix_field_items_source" ON "field_items" ("source_kind", "source_id") WHERE "deleted_at" IS NULL`);
    await q.query(`CREATE TABLE "field_item_history" (
      "id" bigserial PRIMARY KEY, "item_id" text NOT NULL REFERENCES "field_items"("id"), "at" timestamptz NOT NULL DEFAULT clock_timestamp(),
      "by" uuid NOT NULL, "action" text NOT NULL, "from_status" text, "to_status" text, "note" text, "changes" jsonb NOT NULL DEFAULT '{}'::jsonb)`);
    await q.query(`CREATE INDEX "ix_field_item_history_item" ON "field_item_history" ("item_id", "at")`);
    // السجل مايتعدّلش ومايتمسحش (زي document_numbers)
    await q.query(`CREATE FUNCTION field_item_history_immutable() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'field_item_history is append-only'; END $$`);
    await q.query(`CREATE TRIGGER "trg_field_item_history_immutable" BEFORE UPDATE OR DELETE ON "field_item_history" FOR EACH ROW EXECUTE FUNCTION field_item_history_immutable()`);
  }
  async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE "field_item_history"`);
    await q.query(`DROP FUNCTION field_item_history_immutable()`);
    await q.query(`DROP TABLE "field_items"`);
  }
}
