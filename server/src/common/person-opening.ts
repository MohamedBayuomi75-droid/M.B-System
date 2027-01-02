import type { EntityManager } from 'typeorm';
import { OPENING_ENTRY } from './opening-entries';

/**
 * رصيد أول المدة للأشخاص (عمال، وسواقين، ومشرفين، وموظفين، ومعدات) من **القيد الافتتاحي المرحَّل**: موجب = ليه عندنا، وسالب = سلفة عليه.
 * بعد ترحيل الافتتاحي ده المصدر الوحيد للي قبل تاريخ القطع — المستحقات بتبدأ من التاريخ ده وتضيف عليه الرصيد (dues-rules).
 * advances: الجزء اللي على حساب السلف (1241 / 1242) من نفس القيد، عشان السلفة المفتوحة تتخصم وقت الصرف بالمبلغ المختار.
 */
export interface PersonOpening { readonly date: string; readonly today: string; readonly balances: ReadonlyMap<string, string>; readonly advances: ReadonlyMap<string, string> }

export const PERSON_ACCOUNT_KEYS = ['payroll.workers_payable', 'payroll.employees_payable', 'payroll.equipment_payable', 'advances.workers', 'advances.employees'];
const ADVANCE_KEYS = PERSON_ACCOUNT_KEYS.filter((k) => k.startsWith('advances.'));
const PERSON_TYPES = ['worker', 'driver', 'supervisor', 'employee', 'equipment'];
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

/** نفس المحتوى ← نفس الكائن، عشان الحسابات المحفوظة (memoOn بالهوية) تفضل صالحة لحد ما الافتتاحي أو اليوم يتغيّر */
const SAME = new Map<string, PersonOpening>();
export function personOpeningOf(date: string, on: string, rows: { party_type: string; party_id: string; balance: string; advance?: string }[]): PersonOpening {
  const key = JSON.stringify([date, on, rows.map((r) => [r.party_type, r.party_id, r.balance, r.advance ?? '0'])]);
  const by = (f: (r: (typeof rows)[number]) => string) => new Map(rows.map((r) => [`${r.party_type}:${r.party_id}`, f(r)]));
  let v = SAME.get(key);
  if (!v) {
    v = Object.freeze({ date, today: on, balances: by((r) => r.balance), advances: by((r) => r.advance ?? '0') });
    SAME.set(key, v);
    if (SAME.size > 8) SAME.delete(SAME.keys().next().value as string);
  }
  return v;
}

export async function loadPersonOpening(em: EntityManager): Promise<PersonOpening | null> {
  const [s] = await em.query(`SELECT to_char(min(as_of), 'YYYY-MM-DD') AS d FROM gl_opening_sets WHERE status = 'posted'`);
  if (!s?.d) return null;
  const taken = 'coalesce(sum(l.debit - l.credit) FILTER (WHERE a.system_key = ANY($3)), 0)';
  const rows = await em.query(`SELECT l.party_type, l.party_id, sum(l.credit - l.debit)::text AS balance, ${taken}::text AS advance FROM gl_journals j JOIN gl_journal_lines l ON l.journal_id = j.id JOIN gl_accounts a ON a.id = l.account_id
    WHERE ${OPENING_ENTRY} AND j.status = 'posted' AND l.party_type = ANY($1) AND a.system_key = ANY($2) GROUP BY 1, 2 HAVING sum(l.credit - l.debit) <> 0 OR ${taken} <> 0 ORDER BY 1, 2`, [PERSON_TYPES, PERSON_ACCOUNT_KEYS, ADVANCE_KEYS]);
  return personOpeningOf(s.d as string, today(), rows);
}
