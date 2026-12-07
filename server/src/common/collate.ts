/**
 * 12.5ب (D-0025): مقارنة الأسماء بالعربي بـ Intl.Collator واحد محفوظ.
 * `a.localeCompare(b, 'ar', opts)` بتعمل نفس المقارنة بالظبط (ECMA-402: بتبني Collator بنفس اللغة والخيارات)، بس بتبنيه مع **كل** مقارنة،
 * وده كان من أتقل حاجات الترتيب في جداول الأشخاص. النتيجة والترتيب واحد.
 */
const AR_BASE = new Intl.Collator('ar', { sensitivity: 'base' });
/** = String(a).localeCompare(String(b), 'ar', { sensitivity: 'base' }) */
export const arBase = (a: unknown, b: unknown): number => AR_BASE.compare(String(a), String(b));
