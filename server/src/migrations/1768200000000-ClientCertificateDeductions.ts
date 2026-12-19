import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * فصل خصم مكتب العمل والتأمينات عن «الاستقطاعات» في مستخلص العميل (2026-12-14).
 * - عمودين جداد قيمتهم صفر — المستخلصات القديمة زي ما هي.
 * - لو دليل الحسابات متحمّل من قبل: حسابين فرعيين تحت 515 عشان قيد المستخلص يلاقيهم. مفيش تعديل على أي حساب موجود.
 */
export class ClientCertificateDeductions1768200000000 implements MigrationInterface {
  name = 'ClientCertificateDeductions1768200000000';
  async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "client_certificates"
      ADD "labor_office_deduction" numeric(20,6) NOT NULL DEFAULT 0 CHECK ("labor_office_deduction" >= 0),
      ADD "insurance_deduction" numeric(20,6) NOT NULL DEFAULT 0 CHECK ("insurance_deduction" >= 0)`);
    for (const [code, name, key] of [['5154', 'خصم مكتب العمل من المستخلصات', 'cost.labor_office'], ['5155', 'تأمينات اجتماعية مخصومة من المستخلصات', 'cost.contracting_insurance']]) {
      await q.query(`INSERT INTO "gl_accounts" ("id", "code", "name", "parent_id", "level", "type", "requires_cost_center", "system_key", "created_by")
        SELECT gen_random_uuid()::text, $1, $2, p."id", p."level" + 1, p."type", true, $3, p."created_by" FROM "gl_accounts" p
        WHERE p."code" = '515' AND NOT EXISTS (SELECT 1 FROM "gl_accounts" a WHERE a."code" = $1 OR a."system_key" = $3)`, [code, name, key]);
    }
  }
  async down(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "client_certificates" DROP COLUMN "labor_office_deduction", DROP COLUMN "insurance_deduction"`);
  }
}
