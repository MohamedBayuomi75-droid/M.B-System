import { statementF05, voidedInvoiceIds } from './payment-rules';
import { invoiceRemaining, invoiceStatusKey, paidByInvoice, returnedByInvoice } from '../supplier-invoices/invoice-rules';

/** 12.2 — D-0019 وD-0020 (DEC-0153): أثر المرتجعات على رصيد المورد وباقي الفاتورة */
describe('supplier balance and invoice remaining with returns (DEC-0153)', () => {
  const sup = { id: 's1', openingBalance: 0 };
  const inv = (id: string, o: Record<string, unknown> = {}) => ({ id, supplierId: 's1', invoiceNo: id, date: '2027-01-05', netInvoice: 1000, isReturn: false, ...o });
  const ret = (id: string, of: string, net: number) => inv(id, { isReturn: true, linkedInvoiceId: of, netInvoice: net, date: '2027-01-06' });

  it('D-0019: a cancelled invoice and its returns both stay out (net zero), other returns still count', () => {
    const invoices = [inv('a', { cancelled: true }), ret('ra1', 'a', 600), ret('ra2', 'a', 400), inv('b', { netInvoice: 500 }), ret('rb', 'b', 100), ret('free', '', 50)];
    const st = statementF05(sup as never, invoices as never, []);
    expect(st.closing).toBe('350.000000'); // 500 − 100 − 50 (مرتجع مطلق)
    expect(st.lines.map((l) => l.id)).toEqual(['b', 'free', 'rb']);
    expect([...voidedInvoiceIds(invoices as never)]).toEqual(['a']);
  });

  it('D-0019: a cancelled invoice without returns (old data) is still zero, as F-05 says', () => {
    expect(statementF05(sup as never, [inv('a', { cancelled: true })] as never, []).closing).toBe('0.000000');
  });

  it('D-0020: remaining = net − linked returns − paid; status follows it', () => {
    const invoices = [inv('a', { netInvoice: 1130 }), ret('r1', 'a', 100)];
    const returned = returnedByInvoice(invoices as never);
    const a = invoices[0] as never;
    expect(invoiceRemaining(a, paidByInvoice([]), returned)).toBe(1030);
    expect(invoiceStatusKey(a, paidByInvoice([]), returned)).toBe('unpaid');
    expect(invoiceStatusKey(a, paidByInvoice([{ invoiceId: 'a', amount: 600 }] as never), returned)).toBe('partial');
    expect(invoiceStatusKey(a, paidByInvoice([{ invoiceId: 'a', amount: 1030 }] as never), returned)).toBe('paid');
    expect(invoiceRemaining(a, paidByInvoice([]))).toBe(1130); // من غير خريطة المرتجعات = الحساب القديم
  });
});
