import { docLink } from './doc-links';

describe('docLink: from a journal to its document', () => {
  it('opens the document itself, and a reversal opens the same document', () => {
    expect(docLink({ sourceType: 'supplier-invoice', sourceId: 'i1' })).toEqual({ path: '/supplier-invoices', queryParams: { open: 'i1' } });
    expect(docLink({ sourceType: 'client-collection-reversal', sourceId: 'c1' })).toEqual({ path: '/client-collections', queryParams: { focus: 'c1' } });
  });
  it('uses the party of the lines and the parent document when the page needs them', () => {
    expect(docLink({ sourceType: 'subcontractor-payment', sourceId: 'p1', lines: [{}, { partyType: 'subcontractor', partyId: 's1' }] })?.queryParams).toEqual({ open: 's1', tab: 'payments', focus: 'p1' });
    expect(docLink({ sourceType: 'expense-payment', sourceId: 'x', sourceParentId: 'e1' })?.queryParams).toEqual({ open: 'e1' });
    expect(docLink({ sourceType: 'expense-prepaid', sourceId: 'e1:3' })?.queryParams).toEqual({ open: 'e1' });
    expect(docLink({ sourceType: 'worker-payment', sourceId: 'w1', lines: [{ partyType: 'driver', partyId: 'd1' }] })?.queryParams).toEqual({ kind: 'drivers', focus: 'w1' });
  });
  it('opens cheques inside the treasury screen, and a voucher as its journal', () => {
    expect(docLink({ sourceType: 'cheque-settlement', sourceId: 'n1' })).toEqual({ path: '/accounting/treasury', queryParams: { tab: 'cheques', focus: 'n1' } });
    expect(docLink({ sourceType: 'voucher', sourceId: 'j1' })).toEqual({ path: '/accounting/journals', queryParams: { open: 'j1' } });
  });
  it('has nothing to open for a manual journal', () => { expect(docLink({ sourceType: null, sourceId: null })).toBeNull(); });
});
