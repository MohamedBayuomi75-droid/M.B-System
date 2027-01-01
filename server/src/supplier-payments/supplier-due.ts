import { Money } from '../common/money';
import { cover, fifo, UNDATED } from '../gl/open-items-rules';
import type { Inv, Supplier } from '../supplier-invoices/invoice-rules';
import { Pay, statementF05 } from './payment-rules';

/** amount: المستحق فعلاً بعد الدفعات اللي على الحساب. remaining: باقي الفاتورة نفسها من غيرها (سقف ربط دفعة بالفاتورة) */
export interface DueDoc { kind: 'supplier' | 'opening' | 'other'; invoiceId: string | null; ref: string; date: string; dueDate: string | null; amount: string; remaining: string }
/** onAccount: اللي اتخصم من المستندات المفتوحة من فلوس مش مربوطة بفاتورة (دفعات على الحساب ومرتجعات) */
export interface SupplierDue { net: Money; onAccount: Money; docs: DueDoc[] }

const s = (v: unknown) => (v == null ? '' : String(v));
const money = (v: unknown) => Money.of(String(v || 0));

/**
 * المستحق للمورد لحد تاريخ — القاعدة الواحدة لشاشة «علينا» ولنافذة الدفع وللحارس:
 * الصافي = رصيد كشف الحساب (F-05) بالظبط؛ المدفوع على فاتورة بيقفلها، والباقي (على الحساب ومرتجعات) بيقفل الأقدم الأول.
 */
export function supplierDue(supplier: Supplier & { openingBalance?: unknown }, allInvoices: Inv[], allPayments: Pay[], upTo = '9999-12-31'): SupplierDue {
  const invoices = allInvoices.filter((i) => s(i.date) <= upTo), payments = allPayments.filter((p) => s(p.date) <= upTo);
  const net = Money.of(statementF05(supplier, invoices, payments, '', upTo).closing);
  if (net.cmp('0') <= 0) return { net, onAccount: Money.zero(), docs: [] };
  const docs: DueDoc[] = invoices.filter((i) => !i.isReturn && !i.cancelled).map((i) => {
    // الشيك المرتد لحد التاريخ ده مش سداد: الفاتورة رجعت مفتوحة
    const linked = payments.filter((p) => p.invoiceId === i.id && p.direction === 'pay' && !(p.chequeBounced && s(p.chequeBounced) <= upTo)).map((p) => money(p.amount));
    const returns = invoices.filter((r) => r.isReturn && r.linkedInvoiceId === i.id).map((r) => money(r.netInvoice));
    const open = money(i.netInvoice ?? i.totalInvoice).minus(Money.sum([...linked, ...returns].map((x) => x.toFixed()))).toFixed();
    return { kind: 'supplier' as const, invoiceId: s(i.id), ref: s(i.invoiceNo) || s(i.id), date: s(i.date), dueDate: s(i.dueDate) || null, amount: open, remaining: open };
  }).filter((d) => Money.of(d.amount).cmp('0') > 0);
  const whole = (kind: 'opening' | 'other', ref: string, date: string, amount: string): DueDoc => ({ kind, invoiceId: null, ref, date, dueDate: null, amount, remaining: amount });
  const opening = money(supplier.openingBalance);
  if (opening.cmp('0') > 0) docs.push(whole('opening', '—', UNDATED, opening.toFixed()));
  const gross = Money.sum(docs.map((d) => d.amount));
  // فرق موجب بين كشف الحساب ومجموع المفتوح (تحصيل من المورد مثلاً) بيتعرض سطر لوحده
  if (net.cmp(gross) > 0) docs.push(whole('other', 'تسويات', docs[0]?.date ?? UNDATED, net.minus(gross).toFixed()));
  const onAccount = gross.minus(net).max0();
  return { net, onAccount, docs: fifo(docs, onAccount.toFixed()).rows };
}

/**
 * المورد اللي رصيده لصالحنا (`ahead`): من أنهي دفعات — اللي على الحساب الأول (المربوطة بفاتورة قافلاها) والأحدث قبل الأقدم،
 * واللي مالوش دفعة (مرتجع أو رصيد افتتاحي لينا) سطر لوحده.
 */
export function supplierPrepaid(allPayments: Pay[], ahead: string, upTo = '9999-12-31'): { kind: 'prepaid' | 'opening'; paymentId: string | null; ref: string; date: string; amount: string }[] {
  const paid = allPayments.filter((p) => p.direction === 'pay' && !p.cancelled && s(p.date) <= upTo && !(p.chequeBounced && s(p.chequeBounced) <= upTo))
    .map((p) => ({ paymentId: s(p.id), ref: s(p.internalNo) || (s(p.paymentNo) ? `#${s(p.paymentNo)}` : '—'), date: s(p.date), dueDate: null, amount: money(p.amount).toFixed(), free: !p.invoiceId }))
    .sort((a, b) => Number(b.free) - Number(a.free) || b.date.localeCompare(a.date) || b.ref.localeCompare(a.ref, 'en', { numeric: true }));
  const { rows, rest } = cover(paid, ahead);
  return [...rows.map(({ paymentId, ref, date, amount }) => ({ kind: 'prepaid' as const, paymentId, ref, date, amount })), ...(money(rest).isZero() ? [] : [{ kind: 'opening' as const, paymentId: null, ref: '—', date: UNDATED, amount: rest }])];
}
