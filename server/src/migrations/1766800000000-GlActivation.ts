import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * 10.8 — بوابة التفعيل (DEC-0148 د-1، د-14): حالة المحاسبة (ظل / مفعّلة) في صف واحد، وسجل إلحاق بس للبروفة، والموافقة المهنية،
 * وتوقيع المدير المالي الكتابي، والتفعيل والرجوع للظل (بلقطة من فحوصات البوابة وقت الحدث).
 * **التفعيل بمفتاح من الأدمن وقت التشغيل، مش من الكود، وبعد ما كل الفحوصات تعدّي.** ومفيش ترحيل آلي حي في الحالتين.
 */
export class GlActivation1766800000000 implements MigrationInterface {
  name = 'GlActivation1766800000000';
  async up(q: QueryRunner): Promise<void> {
    await q.query(`CREATE TABLE "gl_activation_state" (
      "id" int PRIMARY KEY CHECK ("id" = 1),
      "mode" text NOT NULL DEFAULT 'shadow' CHECK ("mode" IN ('shadow', 'active')),
      "changed_by" uuid, "changed_at" timestamptz,
      "row_version" int NOT NULL DEFAULT 1)`);
    await q.query(`INSERT INTO "gl_activation_state" ("id", "mode") VALUES (1, 'shadow')`);
    await q.query(`CREATE TABLE "gl_activation_log" (
      "id" bigserial PRIMARY KEY,
      "at" timestamptz NOT NULL DEFAULT now(),
      "by" uuid NOT NULL,
      "kind" text NOT NULL CHECK ("kind" IN ('rehearsal', 'professional', 'cfo-signoff', 'activated', 'deactivated')),
      "reference" text NOT NULL CHECK (length(btrim("reference")) > 0),
      "notes" text,
      "gates" jsonb)`);
    await q.query(`CREATE FUNCTION gl_activation_log_immutable() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'gl_activation_log is append-only'; END $$`);
    await q.query(`CREATE TRIGGER "trg_gl_activation_log_immutable" BEFORE UPDATE OR DELETE ON "gl_activation_log" FOR EACH ROW EXECUTE FUNCTION gl_activation_log_immutable()`);
  }
  async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE "gl_activation_log"`);
    await q.query(`DROP FUNCTION gl_activation_log_immutable()`);
    await q.query(`DROP TABLE "gl_activation_state"`);
  }
}
