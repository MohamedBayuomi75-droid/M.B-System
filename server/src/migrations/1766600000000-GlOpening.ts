import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * 10.6 — الأرصدة الافتتاحية (DEC-0148 د-10، Policy F): مجموعة افتتاحية لتاريخ (2027-01-01) بسطور (حساب، ومركز تكلفة، وطرف، ومدين / دائن، ومستند)،
 * ومطابقتها بأرصدة البرنامج قبل التاريخ، واعتمادها (محرك الاعتمادات، فصل المهام إلزامي)، وترحيلها كقيد افتتاحي واحد من المدير المالي (غير اللي جهّزها).
 * مجموعة واحدة شغّالة لكل تاريخ. **مفيش ترحيل افتتاحي من غير اعتماد.**
 */
export class GlOpening1766600000000 implements MigrationInterface {
  name = 'GlOpening1766600000000';
  async up(q: QueryRunner): Promise<void> {
    await q.query(`CREATE TABLE "gl_opening_sets" (
      "id" text PRIMARY KEY,
      "as_of" date NOT NULL,
      "status" text NOT NULL DEFAULT 'draft' CHECK ("status" IN ('draft', 'submitted', 'approved', 'posted', 'cancelled')),
      "journal_id" text REFERENCES "gl_journals"("id"),
      "approval_request_id" text,
      "accepted_differences" boolean NOT NULL DEFAULT false, "differences_reason" text,
      "created_by" uuid NOT NULL, "posted_by" uuid, "posted_at" timestamptz, "cancel_reason" text,
      "row_version" int NOT NULL DEFAULT 1,
      "created_at" timestamptz NOT NULL DEFAULT now(), "updated_at" timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT "ck_gl_opening_poster" CHECK ("posted_by" IS NULL OR "posted_by" <> "created_by"))`);
    await q.query(`CREATE UNIQUE INDEX "uq_gl_opening_active" ON "gl_opening_sets" ("as_of") WHERE "status" <> 'cancelled'`);
    await q.query(`CREATE TABLE "gl_opening_lines" (
      "id" bigserial PRIMARY KEY,
      "set_id" text NOT NULL REFERENCES "gl_opening_sets"("id") ON DELETE CASCADE,
      "line_no" int NOT NULL,
      "account_id" text NOT NULL REFERENCES "gl_accounts"("id"),
      "cost_center_id" text REFERENCES "cost_centers"("id"),
      "party_type" text, "party_id" text,
      "debit" numeric(20,6) NOT NULL DEFAULT 0 CHECK ("debit" >= 0),
      "credit" numeric(20,6) NOT NULL DEFAULT 0 CHECK ("credit" >= 0),
      "description" text NOT NULL DEFAULT '', "evidence" text NOT NULL DEFAULT '',
      CONSTRAINT "ck_gl_opening_one_side" CHECK (("debit" > 0) <> ("credit" > 0)),
      CONSTRAINT "uq_gl_opening_line" UNIQUE ("set_id", "line_no"))`);
    // سطور مجموعة مش مسودة ماتتغيّرش
    await q.query(`CREATE FUNCTION gl_opening_line_guard() RETURNS trigger LANGUAGE plpgsql AS $$
      DECLARE st text; sid text;
      BEGIN
        sid := CASE WHEN TG_OP = 'DELETE' THEN OLD.set_id ELSE NEW.set_id END;
        SELECT status INTO st FROM gl_opening_sets WHERE id = sid;
        IF st IS NOT NULL AND st <> 'draft' THEN RAISE EXCEPTION 'GL_OPENING_LOCKED: lines of a % opening set cannot change', st; END IF;
        RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
      END $$`);
    await q.query(`CREATE TRIGGER "trg_gl_opening_line_guard" BEFORE INSERT OR UPDATE OR DELETE ON "gl_opening_lines" FOR EACH ROW EXECUTE FUNCTION gl_opening_line_guard()`);
  }
  async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE "gl_opening_lines"`);
    await q.query(`DROP FUNCTION gl_opening_line_guard()`);
    await q.query(`DROP TABLE "gl_opening_sets"`);
  }
}
