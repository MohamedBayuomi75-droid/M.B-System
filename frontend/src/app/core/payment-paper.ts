import { fmtDate } from './legacy-format';
import { formatMoney } from './money';
import { rounded } from './pay-check';
import type { PrintDoc } from './print-doc';

/** سطر في سجل المدفوعات والمقبوضات (gl/payments-log). cancel = المستخدم يقدر يلغي الحركة دي */
export interface LogRow { part: string; kind: string; kindLabel: string; direction: 'in' | 'out'; sourceType: string; sourceId: string; sourceParentId: string | null; code: string; date: string; partyType: string; partyId: string; partyName: string;
  method: string; treasuryName: string; ref: string; amount: string; fee: string; state: 'bounced' | 'pending' | 'waiting' | 'cancelled' | ''; reason: string; cancelledAt: string; cancel: boolean }
/** ورقة الحركة (gl/payments-log/:type/:id). total = السند كله، لو السطر بند واحد من كذا بند */
export interface Paper { row: LogRow; total: string; /** اللي اتخصم من سلفة الشخص مع الدفعة، من غير فلوس */ deducted: string; docs: { label: string; ref: string; amount: string; /** المستند اللي الحركة اتسجّلت عليه */ source?: { type: string; id: string } }[]; extra: { label: string; value: string }[]; notes: string; chequeBank: string; chequeDue: string; projectName: string; rev: number; createdBy: string; createdAt: string;
  journals: { id: string; number: string | null; date: string; status: string; statusLabel: string; reversal: boolean }[]; can: { cancel: boolean; link: boolean; edit: boolean; classify: boolean }; files: { collection: string; recordId: string; canEdit: boolean } | null }

const CHEQUE = 'شيك', JOURNALS = '«القيود اليومية»';
const some = (v: string) => rounded(v) > 0n;
export const isVoucher = (p: Paper): boolean => p.row.sourceType === 'voucher';
const posted = (p: Paper) => p.journals.some((j) => j.status === 'posted' && !j.reversal);

/** كل نوع بيتلغي من مساره الأصلي بقواعده وقيده العكسي. سند القبض أو الصرف اليدوي بيتعكس بتاريخ */
export function cancelCall(p: Paper, reason: string, date: string): { url: string; body: Record<string, unknown> } {
  const { sourceType, sourceId: id, sourceParentId } = p.row, why = reason.trim();
  if (sourceType === 'voucher') return { url: `/api/v1/gl/journals/${id}/reverse`, body: { date, reason: why } };
  if (sourceType === 'client-collection') return { url: `/api/v1/client-collections/${id}/cancel`, body: { reason: why } };
  const at: Record<string, string> = { 'supplier-payment': `supplier-payments/${id}`, 'worker-payment': `dues/pay/${id}`, 'worker-refund': `dues/pay/${id}`, 'subcontractor-payment': `subcontractors/payments/${id}`, 'asset-payment': `fixed-assets/payments/${id}`, 'asset-acquisition': `fixed-assets/${id}`,
    'expense-item': `general-expenses/${id}`, 'expense-payment': `general-expenses/${sourceParentId}/payments/${id}`, 'revenue-invoice': `revenue-invoices/${id}` };
  return { url: `/api/v1/${at[sourceType]}/cancel`, body: { rev: p.rev, reason: why } };
}

/** اللي هيحصل للفلوس والطرف والقيد، قبل التأكيد */
export function cancelText(p: Paper): string {
  if (isVoucher(p)) return `السند ده مرحّل: الإلغاء بيعمل له قيد عكسي بالتاريخ ده، ومفعوله بيبدأ لما القيد يتعتمد من ${JOURNALS}.`;
  const r = p.row, v = formatMoney(p.total), out = r.direction === 'out', place = r.treasuryName || 'الخزنة';
  const money = r.method === CHEQUE ? `الشيك ${v} هيخرج من الشيكات ${out ? 'الصادرة' : 'الواردة'}` : `المبلغ ${v} ${out ? 'هيرجع لـ' : 'هيخرج من'} ${place}${some(r.fee) ? ` ومعاه عمولة البنك ${formatMoney(r.fee)}` : ''}`;
  const more = (side: string, up = true) => `${side} ${up ? 'هيزيد' : 'هيقل'} بنفس المبلغ`, her = (side: string, up = true) => `${side} ${up ? 'هتزيد' : 'هتقل'} بنفس المبلغ`;
  const then: Record<string, () => string> = {
    'client-collection': () => (r.method === 'دفعة مقدمة' ? her(`والدفعة المقدمة اللي لـ ${r.partyName} عندنا`, false) : more(`والمستحق على ${r.partyName}`)),
    'supplier-payment': () => more(`والمستحق لـ ${r.partyName}`, out),
    'worker-payment': () => (r.kind === 'advance' ? her(`والسلفة اللي على ${r.partyName}`, false) : more(`والباقي لـ ${r.partyName}`)),
    'worker-refund': () => (r.kind === 'advance-back' ? her(`والسلفة اللي على ${r.partyName}`) : `والزيادة اللي على ${r.partyName} هترجع بنفس المبلغ`),
    'subcontractor-payment': () => (out ? more(`والباقي لـ ${r.partyName}`) : her(`والدفعة المقدمة اللي عند ${r.partyName}`)),
    'asset-payment': () => more('والباقي من تمن الأصل'),
    'expense-payment': () => more('والباقي من المصروف'),
    'expense-item': () => 'والمصروف نفسه هيتلغي',
    'asset-acquisition': () => 'والأصل نفسه هيتلغي من سجل الأصول',
    'revenue-invoice': () => 'والإيراد نفسه هيتلغي',
  };
  return `${p.docs.length > 1 && r.sourceType === 'supplier-payment' ? `السند على ${p.docs.length} بنود وهيتلغي كله. ` : ''}${money}، ${then[r.sourceType]?.() ?? 'والحركة هتتلغي'}.${some(p.deducted) ? ` والـ ${formatMoney(p.deducted)} اللي اتخصمت من سلفته هترجع سلفة مفتوحة عليه.` : ''}${posted(p) ? ' قيدها المرحّل هيتعكس بقيد جديد، والاتنين بيفضلوا محفوظين.' : ''}`;
}
export function cancelledText(p: Paper): string {
  const r = p.row, code = r.code ? ` ${r.code}` : '';
  if (isVoucher(p)) return `اتعمل قيد عكسي للسند${code}، ومستني الاعتماد من ${JOURNALS}`;
  return `اتلغت الحركة${code}: ${r.kindLabel} ${formatMoney(p.total)} — ${r.partyName}${posted(p) ? '، وقيدها اتعكس' : ''}`;
}

export function stateText(r: LogRow): string {
  return r.state === 'cancelled' ? 'ملغية' : r.state === 'waiting' ? 'بانتظار الاعتماد' : r.state === 'bounced' ? 'شيك مرتد' : r.state === 'pending' ? (r.direction === 'in' ? 'شيك لسه ما اتحصّلش' : 'شيك لسه ما اتصرفش') : 'تم';
}
/** بيانات الحركة بترتيب واحد للشاشة والطباعة، والفاضي مابيظهرش */
export function paperFields(p: Paper): [string, string][] {
  const r = p.row, cheque = r.method === CHEQUE;
  const all: [string, string][] = [['المستند', r.code], ['التاريخ', fmtDate(r.date)], ['النوع', r.kindLabel], ['الطرف', r.partyName], ['طريقة الدفع', r.method], ['الخزنة / البنك', r.treasuryName], [cheque ? 'رقم الشيك' : 'المرجع / البيان', r.ref],
    ['البنك المسحوب عليه', p.chequeBank], ['استحقاق الشيك', fmtDate(p.chequeDue)], ['عمولة بنكية', some(r.fee) ? formatMoney(r.fee) : ''], ['المشروع', p.projectName], ...p.extra.map((x): [string, string] => [x.label, x.value]),
    ['الحالة', stateText(r) + (r.state === 'cancelled' && r.cancelledAt ? ` يوم ${fmtDate(r.cancelledAt)}` : '')], ['سبب الإلغاء', r.reason], ['سجّلها', p.createdBy ? `${p.createdBy} — ${fmtDate(p.createdAt)}` : '']];
  return all.filter(([, v]) => v);
}
export function printPaper(p: Paper): PrintDoc {
  const r = p.row, lines = p.docs.map((d): [string, string] => [[d.label, d.ref].filter(Boolean).join(' '), formatMoney(d.amount)]);
  return { title: `${r.direction === 'in' ? 'سند قبض' : 'سند صرف'}${r.state === 'cancelled' ? ' (ملغي)' : ''}`, subtitle: [r.kindLabel, r.code].filter(Boolean).join(' — '), signatures: ['المستلم', 'المحاسب'],
    fields: [...paperFields(p), ['المبلغ', `${formatMoney(p.total)} ج.م`], ...lines, ...(p.notes ? [['ملاحظات', p.notes] as [string, string]] : [])] };
}
