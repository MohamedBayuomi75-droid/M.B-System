import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * فصل التكاليف (5) عن المصروفات (6) في دليل متحمّل من قبل (2026-12-22).
 * - 52/53/54 بتتنقل لـ 61/63/64 بنفس الحسابات (نفس id والمفتاح)، فالقيود والإعدادات زي ما هي. مفيش حذف.
 * - بعدها بتتضاف الحسابات الجديدة اللي كودها مش مستخدم. على دليل فاضي مابتعملش حاجة (الدليل المقترح هو اللي بيتحمّل).
 */
export class ChartCostsExpensesSplit1769400000000 implements MigrationInterface {
  name = 'ChartCostsExpensesSplit1769400000000';
  async up(q: QueryRunner): Promise<void> {
    const at = async (code: string) => (await q.query(`SELECT "id", "name", "type" FROM "gl_accounts" WHERE "code" = $1`, [code]))[0] as { id: string; name: string; type: string } | undefined;
    const root = await at('5');
    if (!root || root.type !== 'expense') return;
    let six = await at('6');
    if (six && six.name !== 'المصروفات') throw new Error('كود 6 مستخدم في دليل الحسابات لحساب تاني — راجعه قبل تشغيل الـ migration');
    if (!six) {
      await q.query(`INSERT INTO "gl_accounts" ("id", "code", "name", "level", "type", "requires_cost_center", "created_by")
        SELECT gen_random_uuid()::text, '6', 'المصروفات', 1, 'expense', false, "created_by" FROM "gl_accounts" WHERE "code" = '5'`);
      six = (await at('6'))!;
      for (const [from, to] of [['52', '61'], ['53', '63'], ['54', '64']]) {
        await q.query(`UPDATE "gl_accounts" SET "parent_id" = $2 WHERE "code" = $1 AND "parent_id" = $3`, [from, six.id, root.id]);
        await q.query(`UPDATE "gl_accounts" SET "code" = $2 || substr("code", 3), "row_version" = "row_version" + 1 WHERE "code" LIKE $1 || '%'`, [from, to]);
      }
      await q.query(`UPDATE "gl_accounts" SET "name" = 'تكاليف المشروعات', "row_version" = "row_version" + 1 WHERE "id" = $1 AND "name" = 'المصروفات والتكاليف'`, [root.id]);
    }
    const NEW: [string, string, boolean][] = [
      ['52', 'تكاليف المشروعات غير المباشرة', false],
      ['62', 'المناقصات والتسويق', false],
      ['516', 'تكاليف العقد', false],
      ['521', 'تكاليف مشتركة تتوزع على المشروعات', false],
      ['613', 'مصروفات إدارية أخرى', false],
      ['621', 'المناقصات والتسويق', false],
      ['632', 'المخصصات', false],
      ['5113', 'شدات وسقالات', true],
      ['5114', 'مواد مساعدة ومستهلكات', true],
      ['5123', 'أجور إضافية وحوافز العمالة', true],
      ['5124', 'تأمينات اجتماعية لعمالة المواقع', true],
      ['5125', 'إعاشة وإقامة ونقل العمالة', true],
      ['5126', 'مهمات الوقاية', true],
      ['5127', 'علاج وإصابات العمل', true],
      ['5136', 'إهلاك معدات المواقع', true],
      ['5137', 'أجور سائقين ومشغلين', true],
      ['5138', 'نقل وفك وتركيب المعدات', true],
      ['5139', 'تأمين وتراخيص المعدات', true],
      ['5142', 'أعمال توريد وتركيب (مقاولي الباطن)', true],
      ['5143', 'مصنعيات مقاولي الباطن', true],
      ['5157', 'رفع ومساحة ورسومات تنفيذية', true],
      ['5158', 'تصاريح ورسوم المشروع', true],
      ['5159', 'تجهيز الموقع والأعمال المؤقتة', true],
      ['5161', 'مصاريف خطابات الضمان', true],
      ['5162', 'تأمين أخطار المقاولين', true],
      ['5163', 'إصلاح العيوب في فترة الضمان', true],
      ['5164', 'دمغات ورسوم المستخلصات', true],
      ['5211', 'رواتب المهندسين المشتركين', true],
      ['5212', 'الورشة والمخزن المركزي', true],
      ['5213', 'سيارات خدمة المواقع', true],
      ['5214', 'عدد وأدوات صغيرة', true],
      ['5215', 'السلامة والتدريب', true],
      ['5216', 'الأمن والحراسة', true],
      ['5217', 'كرفانات ومكاتب الموقع', true],
      ['6131', 'صيانة المقر', true],
      ['6132', 'ضيافة ونظافة', true],
      ['6133', 'سفر وانتقالات إدارية', true],
      ['6134', 'برامج واشتراكات', true],
      ['6211', 'كراسات الشروط', true],
      ['6212', 'مصاريف التأمين الابتدائي', true],
      ['6213', 'إعداد العطاءات', true],
      ['6214', 'الدعاية والإعلان', true],
      ['6215', 'عمولات تسويقية', true],
      ['6321', 'مخصص ديون مشكوك في تحصيلها', true],
      ['6322', 'مخصص قضايا ومطالبات', true],
      ['6323', 'خسائر عقود متوقعة', true],
      ['6414', 'خسائر بيع أصول', true],
      ['6415', 'غرامات وجزاءات', true],
      ['6416', 'تبرعات', true],
    ];
    for (const [code, name, cc] of NEW) {
      // الأب = أطول كود موجود بيبدأ بيه الكود؛ من غير أب من نفس الفرع (مستويين فوق على الأكتر) مابنضيفش
      await q.query(`INSERT INTO "gl_accounts" ("id", "code", "name", "parent_id", "level", "type", "requires_cost_center", "created_by")
        SELECT gen_random_uuid()::text, $1, $2, p."id", p."level" + 1, p."type", $3, p."created_by" FROM "gl_accounts" p
        WHERE p."code" = left($1, p."level") AND p."level" = length($1) - 1 AND NOT EXISTS (SELECT 1 FROM "gl_accounts" a WHERE a."code" = $1)`, [code, name, cc]);
    }
  }
  async down(q: QueryRunner): Promise<void> {
    // الرجوع: من النسخة الاحتياطية — الحسابات الجديدة ممكن يكون عليها قيود
    await q.query('SELECT 1');
  }
}
