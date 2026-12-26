import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * 2026-12-26: المجموعة 5 مش للمشروعات بس — اسمها بقى «تكاليف المشروعات والتشغيل»، وحسابين لتكلفة عقود التوريد، ومراكز تكلفة تشغيلية.
 * من غير حذف ولا تغيير كود ولا مساس بأي قيد، والاسم بيتغيّر بس لو لسه اسم القالب (اللي المستخدم عدّله بيتساب)، وآمن يتكرر.
 */
export class OperatingCostCenters1770500000000 implements MigrationInterface {
  name = 'OperatingCostCenters1770500000000';
  async up(q: QueryRunner): Promise<void> {
    await q.query(`UPDATE "gl_accounts" SET "name" = 'تكاليف المشروعات والتشغيل', "row_version" = "row_version" + 1 WHERE "code" = '5' AND "name" = 'تكاليف المشروعات'`);
    for (const [code, name] of [['5172', 'تكلفة عقود التوريدات'], ['5173', 'نقل وشحن التوريدات']])
      await q.query(`INSERT INTO "gl_accounts" ("id", "code", "name", "parent_id", "level", "type", "requires_cost_center", "created_by")
        SELECT gen_random_uuid()::text, $1, $2, p."id", p."level" + 1, p."type", true, p."created_by" FROM "gl_accounts" p
        WHERE p."code" = '517' AND NOT EXISTS (SELECT 1 FROM "gl_accounts" a WHERE a."code" = $1)`, [code, name]);
    // إيرادات عامة مالهاش مشروع: مركز التكلفة اختياري
    await q.query(`UPDATE "gl_accounts" SET "requires_cost_center" = false, "row_version" = "row_version" + 1 WHERE "code" IN ('4214', '4216', '4217', '4218') AND "requires_cost_center"`);
    await q.query(`ALTER TABLE "cost_centers" DROP CONSTRAINT "cost_centers_kind_check"`);
    await q.query(`ALTER TABLE "cost_centers" ADD CONSTRAINT "cost_centers_kind_check" CHECK ("kind" IN ('project', 'supply', 'equipment', 'shared', 'admin', 'other'))`);
    // المراكز الأساسية بتتضاف هنا للنظام اللي شغّال بس؛ الجديد بياخدها من «مزامنة المشاريع»
    await q.query(`UPDATE "cost_centers" SET "name" = 'أسطول المعدات والورشة', "row_version" = "row_version" + 1, "updated_at" = now() WHERE "kind" = 'equipment' AND "name" = 'المعدات والسيارات'`);
    for (const [code, name, kind] of [['EQP', 'أسطول المعدات والورشة', 'equipment'], ['OPS', 'التشغيل المشترك والمخزن المركزي', 'shared'], ['TRD', 'التوريدات والمبيعات', 'supply']])
      await q.query(`INSERT INTO "cost_centers" ("id", "code", "name", "kind") SELECT gen_random_uuid()::text, $1, $2, $3
        WHERE EXISTS (SELECT 1 FROM "cost_centers") AND NOT EXISTS (SELECT 1 FROM "cost_centers" WHERE "kind" = $3 OR "code" = $1)`, [code, name, kind]);
  }
  async down(q: QueryRunner): Promise<void> {
    // الحسابات والمراكز ممكن يكون عليها قيود — الرجوع من النسخة الاحتياطية
    await q.query('SELECT 1');
  }
}
