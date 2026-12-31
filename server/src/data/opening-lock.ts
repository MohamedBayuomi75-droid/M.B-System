import { BadRequestException } from '@nestjs/common';
import { dmy } from '../common/date-only';
import { Money } from '../common/money';

/**
 * قفل تاريخ القطع (الدفعة 5.1): بعد ترحيل القيد الافتتاحي، اللي قبل تاريخه محسوب جواه —
 * فمايتسجّلش ولا يتعدّل ولا يتلغيش مستند بتاريخ أقدم، ورصيد بطاقة المورد أو العميل بيتقفل. من أي مسار (الشاشات أو المزامنة).
 */
type Json = Record<string, unknown>;
export interface OpeningWrite { collection: string; before: Json | null; after: Json | null; fields: readonly string[]; system: boolean }

const DATED = new Set(['ledger.invoices', 'ledger.payments', 'costs', 'workerPayments', 'expenses', 'supervisorExpenses', 'warehouses.movements', 'workerAttendance', 'attendance', 'equipmentDaily', 'employeePenalties', 'payroll',
  'clients.invoices', 'clients.collections', 'payments']);
const CARDS = new Set(['ledger.suppliers', 'clients.customers']);
/** حقول مالهاش أثر على أي رصيد */
const FREE = new Set(['attachments', 'notes', 'extraFields', 'withheldStatus']);
/** حقول السيرفر بيحدّثها على مستند قديم بسبب مستند جديد (مرتجع على فاتورة، أو صرف مكافأة مستحقة، أو شيك قديم ارتدّ) — نفس استثناء posted-guard */
const DERIVED: Record<string, readonly string[]> = { 'ledger.invoices': ['cancelled', 'postReturnWht', 'linkedReturnIds'], 'ledger.payments': ['chequeBounced'], workerPayments: ['status', 'paidDate', 'chequeBounced'] };

const s = (v: unknown) => (v == null ? '' : String(v).trim());
const money = (v: unknown) => { try { return Money.of(s(v) || '0').round(); } catch { return Money.zero(); } };
/** التاريخ، أو الشهر لمسير المرتبات (بيتقارن بشهر القطع) */
const before = (collection: string, d: Json | null, od: string): boolean => {
  if (!d) return false;
  const date = s(d.date).slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}$/.test(date)) return date < od;
  const month = collection !== 'payroll' ? '' : /^\d{4}-\d{2}$/.test(s(d.month)) ? s(d.month) : d.year != null && d.month != null ? `${s(d.year)}-${s(d.month).padStart(2, '0')}` : '';
  return !!month && month < od.slice(0, 7);
};
const err = (code: string, message: string) => new BadRequestException({ statusCode: 400, code, message });
export const beforeOpening = (od: string) => err('BEFORE_OPENING', `التاريخ قبل تاريخ الأرصدة الافتتاحية (${dmy(od)}) — الأرصدة اتقفلت واترحّلت، فأي مستند جديد أو متعدّل لازم يكون بتاريخ ${dmy(od)} أو بعده`);
export const insideOpening = (od: string) => err('BEFORE_OPENING', `المستند ده قبل تاريخ الأرصدة الافتتاحية (${dmy(od)}) ومحسوب جواها — مايتعدّلش ومايتلغيش. التصحيح بمستند أو قيد تسوية بتاريخ ${dmy(od)} أو بعده`);

export async function assertOpeningLock(q: { query(sql: string): Promise<{ d: string | null }[]> }, writes: readonly OpeningWrite[], relabel = false): Promise<void> {
  const touched = writes.filter((w) => CARDS.has(w.collection) || (DATED.has(w.collection) && !(w.before && w.after && (relabel || w.fields.every((f) => FREE.has(f) || (w.system && !!DERIVED[w.collection]?.includes(f)))))));
  if (!touched.length) return;
  const od = (await q.query(`SELECT to_char(min(as_of), 'YYYY-MM-DD') AS d FROM gl_opening_sets WHERE status = 'posted'`))[0]?.d;
  if (!od) return;
  for (const w of touched) {
    if (CARDS.has(w.collection)) {
      if (w.after && !money(w.after.openingBalance).eq(money(w.before?.openingBalance)))
        throw err('OPENING_BALANCE_LOCKED', `الأرصدة الافتتاحية اترحّلت (${dmy(od)}) — خانة «الرصيد الافتتاحي» في البطاقة مقفولة. التصحيح بقيد تسوية`);
      continue;
    }
    if (before(w.collection, w.before, od)) throw insideOpening(od);
    if (before(w.collection, w.after, od)) throw beforeOpening(od);
  }
}
