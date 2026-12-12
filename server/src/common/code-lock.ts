import { ConflictException } from '@nestjs/common';

/**
 * حماية الأكواد (D2): كود السجل (مشروع، عميل، عامل، موظف، مشرف، سائق، معدة، صنف) بيتحدد مرة واحدة وقت الإنشاء
 * — تلقائي من السيرفر لو اتساب فاضي — وبعدها ثابت، لأن الكشوف والتقارير والمرفقات والاستيراد بتتربط بيه.
 *
 * lockedCode(current, given):
 *  - السجل مالوش كود (بيانات قديمة) ← null: المتصل يكمّل بقاعدته العادية (تلقائي/فريد).
 *  - السجل ليه كود والمبعوث فاضي أو نفس الكود (من غير حالة الأحرف والمسافات) ← الكود الحالي زي ما هو.
 *  - المبعوث كود مختلف ← 409 CODE_LOCKED، من غير ما يتغيّر أي حاجة (مفيش تغيير صامت).
 */
export function lockedCode(current: unknown, given: unknown): string | null {
  const cur = String(current ?? '').trim();
  if (!cur) return null;
  const g = String(given ?? '').trim();
  if (g && g.toUpperCase() !== cur.toUpperCase())
    throw new ConflictException({ statusCode: 409, code: 'CODE_LOCKED', message: `الكود ثابت بعد الإنشاء (${cur}) ومينفعش يتغيّر عشان مربوط بالكشوف والتقارير` });
  return cur;
}
