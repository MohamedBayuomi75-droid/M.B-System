/**
 * «القيد الافتتاحي» في كل الشاشات (شرط SQL على gl_journals j): قيد مجموعة الأرصدة الافتتاحية، وأي قيد يدوي بيكمّلها —
 * بنفس تاريخها وعلى الحساب الوسيط (3151) — وعكسه أياً كان تاريخه. رصيد أول المدة مش حركة، حتى لو تاريخه جوه الفترة.
 * ممكن يرجّع NULL: النفي `IS NOT TRUE`، مش `NOT`.
 */
export const OPENING_ENTRY = `(j.source_type = 'opening' OR (j.source_type IS NULL
  AND coalesce((SELECT r.date FROM gl_journals r WHERE r.id = j.reversal_of), j.date) = (SELECT min(as_of) FROM gl_opening_sets WHERE status = 'posted')
  AND EXISTS (SELECT 1 FROM gl_journal_lines ol JOIN gl_accounts oa ON oa.id = ol.account_id WHERE ol.journal_id = j.id AND oa.system_key = 'equity.opening')))`;
/** قيد يدوي (أو سند، أو عكس عملته بإيدك) مش من الافتتاحي: البرنامج مالوش مستند ليه */
export const MANUAL_ENTRY = `(j.source_type IS NULL AND (${OPENING_ENTRY}) IS NOT TRUE)`;
