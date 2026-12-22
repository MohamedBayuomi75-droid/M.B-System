import { MigrationInterface, QueryRunner } from 'typeorm';

/** 2026-12-22: مراجعة الدليل — حسابات ناقصة، وأسماء مصروفات المخصصات، ومالك واحد، وفروق التقريب تحت المصروفات الأخرى. من غير حذف، وآمن يتكرر. */
export class ChartReviewGaps1769800000000 implements MigrationInterface {
  name = 'ChartReviewGaps1769800000000';
  async up(q: QueryRunner): Promise<void> {
    const add = (code: string, name: string, cc = false) => q.query(`INSERT INTO "gl_accounts" ("id", "code", "name", "parent_id", "level", "type", "requires_cost_center", "created_by")
      SELECT gen_random_uuid()::text, $1, $2, p."id", p."level" + 1, p."type", $3, p."created_by" FROM "gl_accounts" p
      WHERE p."code" = left($1, p."level") AND p."level" = length($1) - 1 AND NOT EXISTS (SELECT 1 FROM "gl_accounts" a WHERE a."code" = $1)`, [code, name, cc]);
    await add('2247', 'دائنون متنوعون');
    await add('2252', 'تسهيلات بنكية قصيرة الأجل');
    await add('6114', 'مصروف مكافأة نهاية الخدمة والإجازات', true);
    await add('6324', 'مصروف مخصصات أخرى', true);
    // الاسم بيتغيّر بس لو لسه اسم القالب القديم (لو المستخدم عدّله بيتساب)
    for (const [code, from, to] of [
      ['314', 'جاري الشركاء', 'جاري المالك'], ['3141', 'جاري الشركاء', 'جاري المالك'],
      ['6321', 'مخصص ديون مشكوك في تحصيلها', 'مصروف مخصص الديون المشكوك في تحصيلها'],
      ['6322', 'مخصص قضايا ومطالبات', 'مصروف مخصص القضايا والمطالبات'],
      ['6323', 'خسائر عقود متوقعة', 'مصروف خسائر العقود المتوقعة'],
    ]) await q.query(`UPDATE "gl_accounts" SET "name" = $3 WHERE "code" = $1 AND "name" = $2`, [code, from, to]);
    await q.query(`UPDATE "gl_accounts" a SET "code" = '6515', "parent_id" = p."id" FROM "gl_accounts" p
      WHERE a."code" = '6413' AND p."code" = '651' AND NOT EXISTS (SELECT 1 FROM "gl_accounts" x WHERE x."code" = '6515')`);
  }
  async down(q: QueryRunner): Promise<void> {
    // الحسابات ممكن يكون عليها قيود — الرجوع من النسخة الاحتياطية
    await q.query('SELECT 1');
  }
}
