import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * علامة «راجعه المحاسب» على نسخة القالب: للتوثيق بس ومابتوقفش أي ترحيل. الجدول إضافة بس (كل حطّ أو شيل للعلامة سطر، وآخر سطر هو الحالة).
 * `gl_posting_templates` (اعتمادات القوالب القديمة) فاضل زي ما هو كتاريخ.
 */
export class TemplateReviews1771400000000 implements MigrationInterface {
  name = 'TemplateReviews1771400000000';

  async up(q: QueryRunner): Promise<void> {
    await q.query(`CREATE TABLE "gl_posting_template_reviews" (
      "id" bigserial PRIMARY KEY, "doc_type" text NOT NULL, "version" int NOT NULL, "reviewed" boolean NOT NULL,
      "by_user" uuid NOT NULL, "at" timestamptz NOT NULL DEFAULT now(), "note" text)`);
  }

  async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE "gl_posting_template_reviews"`);
  }
}
