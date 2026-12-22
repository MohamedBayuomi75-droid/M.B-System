import { MigrationInterface, QueryRunner } from 'typeorm';

/** حسابات ناقصة في الإيرادات والخصوم وحقوق الملكية لدليل متحمّل من قبل (2026-12-22). إضافة بس: الكود المستخدم بيتساب زي ما هو. */
export class ChartRevenueLiabilities1769500000000 implements MigrationInterface {
  name = 'ChartRevenueLiabilities1769500000000';
  async up(q: QueryRunner): Promise<void> {
    const NEW: [string, string, boolean][] = [
      ['212', 'مخصصات والتزامات طويلة الأجل', false],
      ['226', 'مخصصات قصيرة الأجل', false],
      ['227', 'التزامات العقود', false],
      ['414', 'إيرادات الخدمات الهندسية', false],
      ['1229', 'مخصص الديون المشكوك في تحصيلها', false],
      ['2121', 'مخصص مكافأة نهاية الخدمة', false],
      ['2122', 'التزامات إيجار تمويلي', false],
      ['2224', 'رصيد إجازات ومكافآت مستحقة', false],
      ['2237', 'ضريبة الدخل المستحقة', false],
      ['2238', 'المساهمة التكافلية المستحقة', false],
      ['2239', 'تأمينات العمالة غير المنتظمة المستحقة', false],
      ['2244', 'أرباح موزعة مستحقة', false],
      ['2245', 'إيرادات مقبوضة مقدماً', false],
      ['2246', 'فوائد مستحقة', false],
      ['2261', 'مخصص ضرائب متنازع عليها', false],
      ['2262', 'مخصص ضمان الأعمال', false],
      ['2263', 'مخصص خسائر العقود', false],
      ['2264', 'مخصص قضايا ومطالبات', false],
      ['2271', 'فواتير زائدة عن الأعمال المنفّذة', false],
      ['3122', 'احتياطي عام', false],
      ['3133', 'توزيعات الأرباح', false],
      ['4114', 'إيرادات المطالبات والتعويضات من العملاء', true],
      ['4122', 'إيرادات تأجير سيارات ووسائل نقل', true],
      ['4141', 'إيرادات إشراف واستشارات', true],
      ['4142', 'إيرادات أعمال صيانة', true],
      ['4214', 'فوائد دائنة', true],
      ['4215', 'إيرادات بيع مخلفات وخردة', true],
      ['4216', 'تعويضات تأمين محصّلة', true],
      ['4217', 'أرباح فروق عملة', true],
      ['4218', 'ديون معدومة محصّلة', true],
    ];
    for (const [code, name, cc] of NEW) {
      await q.query(`INSERT INTO "gl_accounts" ("id", "code", "name", "parent_id", "level", "type", "requires_cost_center", "created_by")
        SELECT gen_random_uuid()::text, $1, $2, p."id", p."level" + 1, p."type", $3, p."created_by" FROM "gl_accounts" p
        WHERE p."code" = left($1, p."level") AND p."level" = length($1) - 1 AND NOT EXISTS (SELECT 1 FROM "gl_accounts" a WHERE a."code" = $1)`, [code, name, cc]);
    }
  }
  async down(q: QueryRunner): Promise<void> {
    // الحسابات ممكن يكون عليها قيود — الرجوع من النسخة الاحتياطية
    await q.query('SELECT 1');
  }
}
