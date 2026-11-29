import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * 10.2 — القيود اليومية (DEC-0148 د-4، د-5، د-6؛ مواصفات المحرك المالي §6.4). وضع ظل: القيود مش رسمية لحد التفعيل (10.8).
 *  - الدورة: مسودة ← مُرسل (محرك الاعتمادات) ← معتمد ← **مرحّل**؛ والمرتجع/المرفوض بيرجع مسودة؛ والمسودة بتتلغي (من غير رقم).
 *  - الرقم `JV-YYYY-NNNNN` بيطلع **وقت الترحيل** (NO_GAPS) — المسودات مابتحجزش رقم.
 *  - **القاعدة نفسها** بتضمن (مش الخدمة بس):
 *      · القيد المرحّل: متوازن (مدين = دائن > 0)، وسطرين على الأقل، وكل حساب تحليلي وشغّال، ومركز التكلفة موجود لو الحساب بيطلبه،
 *        والفترة المالية لتاريخه موجودة ومفتوحة، والرقم موجود.
 *      · القيد المرحّل **مايتعدّلش ولا يتمسح** (غير ربطه بالقيد العكسي مرة واحدة)، وسطور أي قيد مش مسودة ماتتغيّرش.
 *      · مينفعش حساب عليه سطور يبقى أب (الترحيل على التحليلي بس).
 *  - التصحيح بقيد عكسي مربوط بالأصل (reversal_of)، وقيد عكسي واحد شغّال لكل قيد.
 */
export class GlJournals1766200000000 implements MigrationInterface {
  name = 'GlJournals1766200000000';
  async up(q: QueryRunner): Promise<void> {
    await q.query(`CREATE TABLE "gl_journals" (
      "id" text PRIMARY KEY,
      "number" text UNIQUE,
      "date" date NOT NULL,
      "description" text NOT NULL DEFAULT '',
      "status" text NOT NULL DEFAULT 'draft' CHECK ("status" IN ('draft', 'submitted', 'approved', 'posted', 'cancelled')),
      "source" text NOT NULL DEFAULT 'manual',
      "reversal_of" text REFERENCES "gl_journals"("id"),
      "reversed_by" text REFERENCES "gl_journals"("id"),
      "approval_request_id" text,
      "total" numeric(20,6) NOT NULL DEFAULT 0,
      "created_by" uuid NOT NULL, "posted_by" uuid, "posted_at" timestamptz,
      "cancel_reason" text,
      "row_version" int NOT NULL DEFAULT 1,
      "created_at" timestamptz NOT NULL DEFAULT now(), "updated_at" timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT "ck_gl_journals_posted" CHECK (("status" = 'posted') = ("number" IS NOT NULL AND "posted_by" IS NOT NULL AND "posted_at" IS NOT NULL)),
      CONSTRAINT "ck_gl_journals_poster" CHECK ("posted_by" IS NULL OR "posted_by" <> "created_by"))`);
    await q.query(`CREATE UNIQUE INDEX "uq_gl_journals_reversal" ON "gl_journals" ("reversal_of") WHERE "reversal_of" IS NOT NULL AND "status" <> 'cancelled'`);
    await q.query(`CREATE INDEX "ix_gl_journals_date" ON "gl_journals" ("date", "status")`);
    await q.query(`CREATE TABLE "gl_journal_lines" (
      "id" bigserial PRIMARY KEY,
      "journal_id" text NOT NULL REFERENCES "gl_journals"("id") ON DELETE CASCADE,
      "line_no" smallint NOT NULL,
      "account_id" text NOT NULL REFERENCES "gl_accounts"("id"),
      "cost_center_id" text REFERENCES "cost_centers"("id"),
      "debit" numeric(20,6) NOT NULL DEFAULT 0 CHECK ("debit" >= 0),
      "credit" numeric(20,6) NOT NULL DEFAULT 0 CHECK ("credit" >= 0),
      "description" text NOT NULL DEFAULT '',
      CONSTRAINT "ck_gl_lines_one_side" CHECK (("debit" > 0) <> ("credit" > 0)),
      CONSTRAINT "uq_gl_lines_no" UNIQUE ("journal_id", "line_no"))`);
    await q.query(`CREATE INDEX "ix_gl_lines_account" ON "gl_journal_lines" ("account_id")`);

    // ---------- الثوابت في القاعدة
    await q.query(`CREATE FUNCTION gl_journal_guard() RETURNS trigger LANGUAGE plpgsql AS $$
      DECLARE d numeric; c numeric; n int; bad text; per text;
      BEGIN
        IF TG_OP = 'DELETE' THEN
          IF OLD.status = 'posted' THEN RAISE EXCEPTION 'GL_POSTED_IMMUTABLE: posted journal % cannot be deleted', OLD.number; END IF;
          RETURN OLD;
        END IF;
        IF OLD.status = 'posted' THEN
          -- المسموح الوحيد: ربط القيد العكسي مرة واحدة
          IF NEW.status = 'posted' AND OLD.reversed_by IS NULL AND NEW.reversed_by IS NOT NULL
             AND (NEW.number, NEW.date, NEW.description, NEW.total, NEW.posted_by, NEW.posted_at, NEW.created_by) IS NOT DISTINCT FROM (OLD.number, OLD.date, OLD.description, OLD.total, OLD.posted_by, OLD.posted_at, OLD.created_by) THEN
            RETURN NEW;
          END IF;
          RAISE EXCEPTION 'GL_POSTED_IMMUTABLE: posted journal % cannot be changed', OLD.number;
        END IF;
        IF NEW.status = 'posted' THEN
          SELECT coalesce(sum(debit), 0), coalesce(sum(credit), 0), count(*) INTO d, c, n FROM gl_journal_lines WHERE journal_id = NEW.id;
          IF n < 2 THEN RAISE EXCEPTION 'GL_UNBALANCED: journal needs at least two lines'; END IF;
          IF d <> c OR d <= 0 THEN RAISE EXCEPTION 'GL_UNBALANCED: debit % <> credit %', d, c; END IF;
          IF NEW.total <> d THEN RAISE EXCEPTION 'GL_UNBALANCED: total % <> lines %', NEW.total, d; END IF;
          SELECT string_agg(a.code, ',') INTO bad FROM gl_journal_lines l JOIN gl_accounts a ON a.id = l.account_id
            WHERE l.journal_id = NEW.id AND (NOT a.active OR EXISTS (SELECT 1 FROM gl_accounts ch WHERE ch.parent_id = a.id));
          IF bad IS NOT NULL THEN RAISE EXCEPTION 'GL_ACCOUNT_NOT_POSTABLE: %', bad; END IF;
          SELECT string_agg(a.code, ',') INTO bad FROM gl_journal_lines l JOIN gl_accounts a ON a.id = l.account_id LEFT JOIN cost_centers cc ON cc.id = l.cost_center_id
            WHERE l.journal_id = NEW.id AND ((a.requires_cost_center AND l.cost_center_id IS NULL) OR (l.cost_center_id IS NOT NULL AND NOT cc.active));
          IF bad IS NOT NULL THEN RAISE EXCEPTION 'GL_COST_CENTER_REQUIRED: %', bad; END IF;
          SELECT status INTO per FROM fiscal_periods WHERE NEW.date BETWEEN start_date AND end_date;
          IF per IS NULL THEN RAISE EXCEPTION 'GL_NO_PERIOD: no fiscal period for %', NEW.date; END IF;
          IF per <> 'open' THEN RAISE EXCEPTION 'GL_PERIOD_CLOSED: period of % is closed', NEW.date; END IF;
        END IF;
        RETURN NEW;
      END $$`);
    await q.query(`CREATE TRIGGER "trg_gl_journal_guard" BEFORE UPDATE OR DELETE ON "gl_journals" FOR EACH ROW EXECUTE FUNCTION gl_journal_guard()`);
    await q.query(`CREATE FUNCTION gl_journal_insert_guard() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN IF NEW.status NOT IN ('draft') THEN RAISE EXCEPTION 'GL_INSERT_DRAFT_ONLY: journals start as drafts'; END IF; RETURN NEW; END $$`);
    await q.query(`CREATE TRIGGER "trg_gl_journal_insert_guard" BEFORE INSERT ON "gl_journals" FOR EACH ROW EXECUTE FUNCTION gl_journal_insert_guard()`);
    await q.query(`CREATE FUNCTION gl_line_guard() RETURNS trigger LANGUAGE plpgsql AS $$
      DECLARE st text; jid text;
      BEGIN
        jid := CASE WHEN TG_OP = 'DELETE' THEN OLD.journal_id ELSE NEW.journal_id END;
        SELECT status INTO st FROM gl_journals WHERE id = jid;
        IF st IS NOT NULL AND st <> 'draft' THEN RAISE EXCEPTION 'GL_LINES_LOCKED: lines of a % journal cannot change', st; END IF;
        IF TG_OP = 'UPDATE' AND OLD.journal_id <> NEW.journal_id THEN RAISE EXCEPTION 'GL_LINES_LOCKED: line cannot move between journals'; END IF;
        RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
      END $$`);
    await q.query(`CREATE TRIGGER "trg_gl_line_guard" BEFORE INSERT OR UPDATE OR DELETE ON "gl_journal_lines" FOR EACH ROW EXECUTE FUNCTION gl_line_guard()`);
    // حساب عليه سطور مايبقاش أب
    await q.query(`CREATE FUNCTION gl_account_parent_guard() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF NEW.parent_id IS NOT NULL AND EXISTS (SELECT 1 FROM gl_journal_lines WHERE account_id = NEW.parent_id) THEN
          RAISE EXCEPTION 'GL_PARENT_HAS_LINES: account has journal lines and cannot get sub-accounts';
        END IF;
        RETURN NEW;
      END $$`);
    await q.query(`CREATE TRIGGER "trg_gl_account_parent_guard" BEFORE INSERT OR UPDATE OF parent_id ON "gl_accounts" FOR EACH ROW EXECUTE FUNCTION gl_account_parent_guard()`);
  }
  async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TRIGGER "trg_gl_account_parent_guard" ON "gl_accounts"`);
    await q.query(`DROP FUNCTION gl_account_parent_guard()`);
    await q.query(`DROP TABLE "gl_journal_lines"`);
    await q.query(`DROP FUNCTION gl_line_guard()`);
    await q.query(`DROP TABLE "gl_journals"`);
    await q.query(`DROP FUNCTION gl_journal_insert_guard()`);
    await q.query(`DROP FUNCTION gl_journal_guard()`);
  }
}
