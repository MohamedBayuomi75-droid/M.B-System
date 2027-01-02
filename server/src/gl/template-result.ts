/**
 * قاعدة الترحيل لما ماتطلّعش قيد. من غير `missing` = المستند مالوش أثر محاسبي بطبيعته (ملغي، مبلغه صفر، حركة قيدها مع مستند تاني)
 * وبيتسجّل عادي. ومعاها = له أثر وناقصه حساب أو بيان، فحفظه أو اعتماده بيترفض بالسبب ده (AutoPostingService).
 */
export interface Skip { skip: string; missing?: true }
export const need = (reason: string): Skip => ({ skip: reason, missing: true });
export const NO_TREASURY = 'الخزنة أو البنك المختار مش مربوط بحساب في «دليل الحسابات»';
