import { ConflictException } from '@nestjs/common';
import type { QueryRunner } from 'typeorm';

/**
 * المستند اللي له قيد في الدفتر ثابت (الدفعة 3.7): مايتعدّلش ومايتمسحش ومايرجعش من السلة — من أي مسار (الشاشات أو المزامنة).
 * التصحيح بالإلغاء بسبب، والقيد العكسي بيترحّل معاه تلقائي. `free`: حقول مالهاش أثر محاسبي، و`system`: حقول السيرفر بيحسبها بنفسه.
 */
interface Lock { types: readonly string[]; free: readonly string[]; system?: readonly string[] }
const LOCKS: Record<string, Lock> = {
  'ledger.payments': { types: ['supplier-payment'], free: ['attachments'], system: ['chequeBounced'] },
  costs: { types: ['cost'], free: ['attachments'] },
  workerPayments: { types: ['worker-payment', 'worker-refund'], free: ['attachments'], system: ['chequeBounced'] },
  expenses: { types: ['expense-advance', 'expense-general'], free: ['attachments'] },
  'warehouses.movements': { types: ['stock-receipt', 'stock-issue', 'stock-adjustment'], free: ['attachments', 'notes'] },
  'ledger.invoices': { types: ['supplier-invoice', 'supplier-return'], free: ['attachments', 'withheldStatus'], system: ['cancelled', 'postReturnWht', 'linkedReturnIds'] },
};

export interface PlannedWrite { collection: string; id: string; kind: 'restore' | 'update' | 'delete'; fields: readonly string[]; system: boolean }
/** cancel: إلغاء بسبب (مسموح للمرحَّل)، relabel: تغيير اسم قسم أو بند أو مشروع من شاشة إدارتهم، أو ربط دفعة على الحساب بفاتورة (مفيش أثر على القيد) */
export interface PostedOptions { cancel?: boolean; relabel?: boolean; reason?: string }
/** التعديل ده بيغيّر حاجة ليها أثر محاسبي (مش مرفق أو ملاحظة أو حقل السيرفر بيحسبه)؟ */
export function touchesJournal(collection: string, fields: readonly string[]): boolean {
  const lock = LOCKS[collection];
  return !!lock && fields.some((f) => !lock.free.includes(f) && !lock.system?.includes(f));
}

/** طريقة التصحيح المتاحة فعلاً لكل نوع */
const fixOf = (type: string) => type === 'supplier-invoice' ? 'التصحيح: سجّل مرتجع كامل للفاتورة (قيده بيترحّل لوحده) وبعده الفاتورة الصح'
  : type === 'supplier-return' ? 'التصحيح: سجّل فاتورة بنفس قيمة المرتجع'
    : type.startsWith('stock-') ? 'التصحيح بحركة مخزن أو تسوية جرد جديدة'
      : 'التصحيح: الغِه بسبب (وقيده بيتعكس لوحده) وسجّل واحد جديد';

export async function assertNotPosted(qr: QueryRunner, writes: readonly PlannedWrite[], opts: PostedOptions = {}): Promise<void> {
  const touched = writes.filter((w) => {
    const lock = LOCKS[w.collection];
    if (!lock || (w.kind === 'update' && opts.relabel)) return false;
    const free = w.system ? [...lock.free, ...(lock.system ?? [])] : lock.free;
    return w.kind !== 'update' || w.fields.some((f) => !free.includes(f));
  });
  if (!touched.length) return;
  const journals: { source_type: string; source_id: string; status: string; number: string | null }[] = await qr.query(
    `SELECT source_type, source_id, status, number FROM gl_journals WHERE status <> 'cancelled' AND source_type = ANY($1) AND source_id = ANY($2)`,
    [[...new Set(touched.flatMap((w) => LOCKS[w.collection].types))], touched.map((w) => w.id)]);
  for (const w of touched) {
    for (const j of journals) {
      if (j.source_id !== w.id || !LOCKS[w.collection].types.includes(j.source_type)) continue;
      if (j.status !== 'posted') throw new ConflictException({ statusCode: 409, code: 'HAS_JOURNAL', message: 'المستند ده جوه دفعة ترحيل لسه مفتوحة — الغِ دفعة الترحيل الأول' });
      if (opts.cancel && w.kind === 'delete') continue;
      throw new ConflictException({ statusCode: 409, code: 'POSTED', message: `المستند ده مرحَّل في الدفتر${j.number ? ` (قيد ${j.number})` : ''} — مايتعدّلش ومايتمسحش. ${fixOf(j.source_type)}` });
    }
  }
}
