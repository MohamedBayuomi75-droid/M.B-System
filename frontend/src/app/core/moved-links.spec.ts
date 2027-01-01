import { fromCollections, fromDues, fromSupplierPayments } from './moved-links';

describe('links of the three pages that moved into «الذمم والمدفوعات»', () => {
  it('the dues page opens the month sheet, on the same kind and the same person', () => {
    expect(fromDues({})).toEqual({ tab: 'payable', type: 'people' });
    expect(fromDues({ kind: 'workers' })).toEqual({ tab: 'payable', type: 'people', only: 'worker' });
    expect(fromDues({ kind: 'employees', focus: 'e1' })).toEqual({ tab: 'payable', type: 'people', only: 'employee', person: 'employee:e1' });
    expect(fromDues({ kind: 'nonsense', focus: 'e1' })).toEqual({ tab: 'payable', type: 'people' });
  });
  it('and its pay button opens the pay window on that kind', () => {
    expect(fromDues({ kind: 'equipment', pay: '1' })).toEqual({ tab: 'payable', type: 'people', only: 'equipment', pay: '1', kind: 'equipment' });
  });
  it('supplier payments open the log on the suppliers, keeping the supplier and the period', () => {
    expect(fromSupplierPayments({})).toEqual({ tab: 'log', part: 'suppliers' });
    expect(fromSupplierPayments({ supplierId: 's1', from: '2026-11-01', to: '2026-11-30' })).toEqual({ tab: 'log', part: 'suppliers', party: 'supplier:s1', from: '2026-11-01', to: '2026-11-30' });
    expect(fromSupplierPayments({ open: 'pay_1' })).toEqual({ tab: 'log', part: 'suppliers', show: 'supplier-payment:pay_1' });
  });
  it('and a new supplier payment opens the pay window on that supplier and method', () => {
    expect(fromSupplierPayments({ add: '1', supplierId: 's1', method: 'شيك' })).toEqual({ tab: 'payable', type: 'suppliers', pay: '1', kind: 'supplier', party: 's1', method: 'شيك' });
    expect(fromSupplierPayments({ add: '1' })).toEqual({ tab: 'payable', type: 'suppliers', pay: '1', kind: 'supplier' });
  });
  it('collections open the log on the clients, one collection in its window, and a new one in the collection window', () => {
    expect(fromCollections({})).toEqual({ tab: 'log', part: 'collections' });
    expect(fromCollections({ focus: 'c1' })).toEqual({ tab: 'log', part: 'collections', show: 'client-collection:c1' });
    expect(fromCollections({ add: '1', method: 'شيك' })).toEqual({ tab: 'receivable', collect: '1', kind: 'client', method: 'شيك' });
  });
});
