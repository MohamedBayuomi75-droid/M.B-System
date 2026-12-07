import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * 10.1 — أساس المحاسبة العامة (DEC-0148): دليل الحسابات، ومراكز التكلفة، والسنة المالية وفتراتها. **جديد بالكامل** (مفيش محاسبة قديمة).
 *  - الدليل (Policy A، د-2): شجرة لحد 4 مستويات؛ الكود بيبدأ بكود الأب؛ النوع بيتورث من الجذر؛ «طبيعة» الحساب من نوعه
 *    (الأصول والمصروفات مدين، والباقي دائن)؛ الترحيل على الحساب اللي مالوش فروع بس (بيتحقق في الخدمة، والقيود في 10.2).
 *  - مراكز التكلفة (د-3): المشروع = مركز (مشروع واحد لمركز واحد)، ومراكز للإدارة والمعدات.
 *  - السنة الميلادية بـ 12 فترة شهرية (د-6)؛ الفترة المقفولة مابتقبلش ترحيل، وفتحها تاني بسبب — وسجل الفترات إلحاق بس.
 */
export class GlFoundation1766100000000 implements MigrationInterface {
  name = 'GlFoundation1766100000000';
  async up(q: QueryRunner): Promise<void> {
    await q.query(`CREATE TABLE "gl_accounts" (
      "id" text PRIMARY KEY,
      "code" text NOT NULL UNIQUE CHECK ("code" ~ '^[0-9]{1,12}$'),
      "name" text NOT NULL CHECK (length(btrim("name")) > 0),
      "parent_id" text REFERENCES "gl_accounts"("id"),
      "level" smallint NOT NULL CHECK ("level" BETWEEN 1 AND 4),
      "type" text NOT NULL CHECK ("type" IN ('asset', 'liability', 'equity', 'revenue', 'expense')),
      "requires_cost_center" boolean NOT NULL DEFAULT false,
      "system_key" text UNIQUE,
      "active" boolean NOT NULL DEFAULT true,
      "description" text NOT NULL DEFAULT '',
      "row_version" int NOT NULL DEFAULT 1,
      "created_by" uuid, "created_at" timestamptz NOT NULL DEFAULT now(), "updated_at" timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT "ck_gl_accounts_root" CHECK (("parent_id" IS NULL) = ("level" = 1)))`);
    await q.query(`CREATE INDEX "ix_gl_accounts_parent" ON "gl_accounts" ("parent_id")`);
    await q.query(`CREATE TABLE "cost_centers" (
      "id" text PRIMARY KEY,
      "code" text NOT NULL UNIQUE CHECK (length(btrim("code")) > 0),
      "name" text NOT NULL CHECK (length(btrim("name")) > 0),
      "kind" text NOT NULL CHECK ("kind" IN ('project', 'admin', 'equipment', 'other')),
      "project_id" text UNIQUE,
      "active" boolean NOT NULL DEFAULT true,
      "row_version" int NOT NULL DEFAULT 1,
      "created_at" timestamptz NOT NULL DEFAULT now(), "updated_at" timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT "ck_cost_centers_project" CHECK (("kind" = 'project') = ("project_id" IS NOT NULL)))`);
    await q.query(`CREATE TABLE "fiscal_years" (
      "year" int PRIMARY KEY CHECK ("year" BETWEEN 2000 AND 2100),
      "start_date" date NOT NULL, "end_date" date NOT NULL,
      "created_by" uuid, "created_at" timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT "ck_fiscal_years_range" CHECK ("start_date" < "end_date"))`);
    await q.query(`CREATE TABLE "fiscal_periods" (
      "id" text PRIMARY KEY,
      "year" int NOT NULL REFERENCES "fiscal_years"("year"),
      "period_no" smallint NOT NULL CHECK ("period_no" BETWEEN 1 AND 12),
      "start_date" date NOT NULL, "end_date" date NOT NULL,
      "status" text NOT NULL DEFAULT 'open' CHECK ("status" IN ('open', 'closed')),
      "closed_by" uuid, "closed_at" timestamptz,
      "row_version" int NOT NULL DEFAULT 1,
      CONSTRAINT "uq_fiscal_periods" UNIQUE ("year", "period_no"),
      CONSTRAINT "ck_fiscal_periods_closed" CHECK (("status" = 'closed') = ("closed_by" IS NOT NULL AND "closed_at" IS NOT NULL)))`);
    await q.query(`CREATE TABLE "fiscal_period_history" (
      "id" bigserial PRIMARY KEY, "period_id" text NOT NULL REFERENCES "fiscal_periods"("id"), "at" timestamptz NOT NULL DEFAULT clock_timestamp(),
      "by" uuid NOT NULL, "action" text NOT NULL CHECK ("action" IN ('closed', 'reopened')), "reason" text)`);
    await q.query(`CREATE FUNCTION fiscal_period_history_immutable() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'fiscal_period_history is append-only'; END $$`);
    await q.query(`CREATE TRIGGER "trg_fiscal_period_history_immutable" BEFORE UPDATE OR DELETE ON "fiscal_period_history" FOR EACH ROW EXECUTE FUNCTION fiscal_period_history_immutable()`);
  }
  async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE "fiscal_period_history"`);
    await q.query(`DROP FUNCTION fiscal_period_history_immutable()`);
    await q.query(`DROP TABLE "fiscal_periods"`);
    await q.query(`DROP TABLE "fiscal_years"`);
    await q.query(`DROP TABLE "cost_centers"`);
    await q.query(`DROP TABLE "gl_accounts"`);
  }
}
