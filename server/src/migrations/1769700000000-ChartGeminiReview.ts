import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * 2026-12-22: التأمين الابتدائي أصل مسترد (مش مصروف)، وتكلفة مبيعات الخامات في فرع 517 بدل المعدات، وحسابات ناقصة.
 * النقل بنفس المعرّف. حساب التأمين المستخدم قبل كده بيتساب ويتوقف (عشان القوائم التاريخية ماتتغيرش) ويتعمل 1251 جديد.
 */
export class ChartGeminiReview1769700000000 implements MigrationInterface {
  name = 'ChartGeminiReview1769700000000';
  async up(q: QueryRunner): Promise<void> {
    const add = (code: string, name: string, cc = false) => q.query(`INSERT INTO "gl_accounts" ("id", "code", "name", "parent_id", "level", "type", "requires_cost_center", "created_by")
      SELECT gen_random_uuid()::text, $1, $2, p."id", p."level" + 1, p."type", $3, p."created_by" FROM "gl_accounts" p
      WHERE p."code" = left($1, p."level") AND p."level" = length($1) - 1 AND NOT EXISTS (SELECT 1 FROM "gl_accounts" a WHERE a."code" = $1)`, [code, name, cc]);
    await add('1125', 'مجمع إهلاك العدد والأدوات');
    await add('1234', 'مخزون خامات التوريد والبيع');
    await add('125', 'تأمينات مستردة');
    await q.query(`UPDATE "gl_accounts" a SET "code" = '1251', "name" = 'تأمين ابتدائي للمناقصات', "parent_id" = p."id", "type" = 'asset', "requires_cost_center" = false
      FROM "gl_accounts" p WHERE a."code" = '6212' AND p."code" = '125' AND NOT EXISTS (SELECT 1 FROM "gl_accounts" x WHERE x."code" = '1251')
      AND NOT EXISTS (SELECT 1 FROM "gl_journal_lines" l WHERE l."account_id" = a."id") AND NOT EXISTS (SELECT 1 FROM "general_expenses" g WHERE g."account_id" = a."id")
      AND NOT EXISTS (SELECT 1 FROM "gl_opening_lines" o WHERE o."account_id" = a."id") AND NOT EXISTS (SELECT 1 FROM "general_expense_budgets" b WHERE b."account_id" = a."id")
      AND NOT EXISTS (SELECT 1 FROM "general_expense_recurring" r WHERE r."account_id" = a."id")`);
    await add('1251', 'تأمين ابتدائي للمناقصات');
    await q.query(`UPDATE "gl_accounts" SET "active" = false WHERE "code" = '6212'`);
    await add('517', 'تكلفة التوريدات ومبيعات الخامات');
    await q.query(`UPDATE "gl_accounts" a SET "code" = '5171', "parent_id" = p."id" FROM "gl_accounts" p
      WHERE a."code" = '5135' AND p."code" = '517' AND NOT EXISTS (SELECT 1 FROM "gl_accounts" x WHERE x."code" = '5171')`);
    // بند المصروف المسجّل على الحساب (لو موجود) ياخد نوع تكلفة الفرع الجديد
    await q.query(`UPDATE "gl_expense_items" i SET "cost_type" = 'material' FROM "gl_accounts" a WHERE a."id" = i."account_id" AND a."code" = '5171' AND i."cost_type" = 'equipment'`);
    await add('6135', 'وقود وصيانة السيارات الإدارية', true);
    await add('6136', 'تدريب وتطوير إداري', true);
    await add('66', 'ضرائب الأرباح');
    await add('661', 'ضريبة الدخل');
    await add('6611', 'ضريبة الدخل على أرباح النشاط');
  }
  async down(q: QueryRunner): Promise<void> {
    // الحسابات ممكن يكون عليها قيود — الرجوع من النسخة الاحتياطية
    await q.query('SELECT 1');
  }
}
