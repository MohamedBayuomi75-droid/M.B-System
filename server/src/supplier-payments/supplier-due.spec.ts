import { supplierDue, supplierPrepaid } from './supplier-due';

/** المستحق للمورد: الدفعات «على الحساب» بتقفل الأقدم الأول، والإجمالي = رصيد كشف الحساب بالظبط */
describe('supplier due: on-account money closes the oldest debt first', () => {
  const sup = (openingBalance = 0) => ({ id: 's1', openingBalance });
  const inv = (id: string, date: string, netInvoice: number, o: Record<string, unknown> = {}) => ({ id, supplierId: 's1', invoiceNo: id.toUpperCase(), date, netInvoice, ...o });
  const pay = (id: string, amount: number, o: Record<string, unknown> = {}) => ({ id, supplierId: 's1', date: '2027-01-20', direction: 'pay', invoiceId: '', amount, ...o });
  const of = (r: ReturnType<typeof supplierDue>) => [r.net.toFixed(2), r.docs.map((d) => [d.kind, d.invoiceId, d.amount])];

  it('an invoice with an on-account payment owes the net, not the whole invoice', () => {
    const r = supplierDue(sup(), [inv('i1', '2027-01-05', 1000)], [pay('p1', 300)]);
    expect(of(r)).toEqual(['700.00', [['supplier', 'i1', '700.000000']]]);
    // الباقي على الفاتورة نفسها (للربط) لسه الألف كلها
    expect(r.docs[0].remaining).toBe('1000.000000');
  });

  it('tells how much on-account money was taken off the open documents', () => {
    const invoices = [inv('i1', '2027-01-05', 1000)], off = (payments: ReturnType<typeof pay>[]) => supplierDue(sup(), invoices, payments).onAccount.toFixed(2);
    expect(off([pay('p1', 300)])).toBe('300.00');
    expect(off([pay('p1', 400, { invoiceId: 'i1' }), pay('p2', 100)])).toBe('100.00'); // المدفوع على الفاتورة نفسها مش «على الحساب»
    expect(off([])).toBe('0.00');
    expect(off([pay('p1', 1500)])).toBe('0.00'); // المورد اللي واخد زيادة: مفيش مستندات مفتوحة يتخصم منها
  });

  it('the oldest invoice is closed before the newer one', () => {
    const r = supplierDue(sup(), [inv('new', '2027-02-01', 500), inv('old', '2027-01-01', 1000)], [pay('p1', 1200)]);
    expect(of(r)).toEqual(['300.00', [['supplier', 'new', '300.000000']]]);
  });

  it('the opening balance is the oldest debt', () => {
    expect(of(supplierDue(sup(200), [inv('i1', '2027-01-05', 1000)], [pay('p1', 300)]))).toEqual(['900.00', [['supplier', 'i1', '900.000000']]]);
    expect(of(supplierDue(sup(200), [inv('i1', '2027-01-05', 1000)], [pay('p1', 50)]))).toEqual(['1150.00', [['opening', null, '150.000000'], ['supplier', 'i1', '1000.000000']]]);
  });

  it('money paid on the invoice itself is counted once', () => {
    expect(of(supplierDue(sup(), [inv('i1', '2027-01-05', 1000)], [pay('p1', 400, { invoiceId: 'i1' }), pay('p2', 100)]))).toEqual(['500.00', [['supplier', 'i1', '500.000000']]]);
  });

  it('an overpaid supplier has nothing to pay', () => {
    expect(of(supplierDue(sup(), [inv('i1', '2027-01-05', 100)], [pay('p1', 150)]))).toEqual(['-50.00', []]);
  });

  it('a bounced cheque, a cancelled invoice and a payment without direction do not count', () => {
    const invoices = [inv('i1', '2027-01-05', 1000), inv('i2', '2027-01-06', 700, { cancelled: true })];
    const payments = [pay('p1', 300, { chequeBounced: '2027-01-25' }), pay('p2', 80, { direction: undefined }), pay('p3', 250)];
    expect(of(supplierDue(sup(), invoices, payments))).toEqual(['750.00', [['supplier', 'i1', '750.000000']]]);
  });

  it('money taken back from the supplier is owed again on its own line', () => {
    const r = supplierDue(sup(), [inv('i1', '2027-01-05', 100)], [pay('p1', 100, { invoiceId: 'i1' }), pay('p2', 40, { direction: 'collect' })]);
    expect(of(r)).toEqual(['40.00', [['other', null, '40.000000']]]);
  });

  it('only documents up to the given date are counted', () => {
    const invoices = [inv('i1', '2027-01-05', 1000), inv('i2', '2027-02-05', 500)];
    expect(of(supplierDue(sup(), invoices, [pay('p1', 300, { date: '2027-02-10' })], '2027-01-31'))).toEqual(['1000.00', [['supplier', 'i1', '1000.000000']]]);
  });

  it('a prepaid supplier is told from which payments, and one that never had a number shows a dash', () => {
    const ref = (o: Record<string, unknown>) => supplierPrepaid([pay('p1', 50, o)], '50').map((d) => [d.ref, d.amount]);
    expect(ref({ internalNo: 'PV-2027-00001', paymentNo: 900 })).toEqual([['PV-2027-00001', '50.000000']]);
    expect(ref({ paymentNo: 900 })).toEqual([['#900', '50.000000']]);
    expect(ref({})).toEqual([['—', '50.000000']]);
  });
});
