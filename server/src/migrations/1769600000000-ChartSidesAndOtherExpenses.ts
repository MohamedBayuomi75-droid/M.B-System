import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * 2026-12-22: فرع 65 للخسائر والمصروفات الأخرى (نقل بنفس المعرّف)، وحساب دفعات مقاولي الباطن، ومفتاح ثابت للمصروف المقدم،
 * واختيار خزنة/بنك بعينه في المصروف العام ودفعاته. من غير حذف، وآمن يتكرر.
 */
export class ChartSidesAndOtherExpenses1769600000000 implements MigrationInterface {
  name = 'ChartSidesAndOtherExpenses1769600000000';
  async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "general_expenses" ADD COLUMN IF NOT EXISTS "pay_account_id" text REFERENCES "gl_accounts"("id")`);
    await q.query(`ALTER TABLE "general_expense_payments" ADD COLUMN IF NOT EXISTS "pay_account_id" text REFERENCES "gl_accounts"("id")`);
    const add = (code: string, name: string, cc = false) => q.query(`INSERT INTO "gl_accounts" ("id", "code", "name", "parent_id", "level", "type", "requires_cost_center", "created_by")
      SELECT gen_random_uuid()::text, $1, $2, p."id", p."level" + 1, p."type", $3, p."created_by" FROM "gl_accounts" p
      WHERE p."code" = left($1, p."level") AND p."level" = length($1) - 1 AND NOT EXISTS (SELECT 1 FROM "gl_accounts" a WHERE a."code" = $1)`, [code, name, cc]);
    await add('65', 'الخسائر والمصروفات الأخرى');
    await add('651', 'خسائر ومصروفات أخرى');
    for (const [from, to] of [['6414', '6511'], ['6415', '6512'], ['6416', '6513'], ['6417', '6514']]) {
      await q.query(`UPDATE "gl_accounts" a SET "code" = $2, "parent_id" = p."id" FROM "gl_accounts" p
        WHERE a."code" = $1 AND p."code" = '651' AND NOT EXISTS (SELECT 1 FROM "gl_accounts" x WHERE x."code" = $2)`, [from, to]);
    }
    await add('6514', 'خسائر فروق عملة', true);
    await add('1249', 'دفعات مقدمة لمقاولي الباطن');
    await q.query(`UPDATE "gl_accounts" SET "name" = 'دفعات مقدمة للموردين' WHERE "code" = '1243' AND "name" = 'دفعات مقدمة للموردين ومقاولي الباطن'`);
    await q.query(`UPDATE "gl_accounts" SET "system_key" = 'asset.prepaid' WHERE "code" = '1246' AND "system_key" IS NULL
      AND NOT EXISTS (SELECT 1 FROM "gl_accounts" x WHERE x."system_key" = 'asset.prepaid')`);
  }
  async down(q: QueryRunner): Promise<void> {
    // الحسابات ممكن يكون عليها قيود — الرجوع من النسخة الاحتياطية
    await q.query('SELECT 1');
  }
}
