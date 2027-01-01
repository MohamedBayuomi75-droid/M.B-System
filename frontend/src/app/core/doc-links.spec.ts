import { docLink, ledgerLink } from './doc-links';

describe('docLink: from a journal to its document', () => {
  it('opens the document itself, and a reversal opens the same document', () => {
    expect(docLink({ sourceType: 'supplier-invoice', sourceId: 'i1' })).toEqual({ path: '/supplier-invoices', queryParams: { open: 'i1' } });
    expect(docLink({ sourceType: 'subcontractor-certificate-reversal', sourceId: 'c1' })).toEqual({ path: '/subcontractor-certificates', queryParams: { open: 'c1' } });
  });
  it('opens a payment or a collection as its paper in the one log, for whoever that log shows it to', () => {
    expect(docLink({ sourceType: 'client-collection-reversal', sourceId: 'c1' })).toEqual({ path: '/receivables', queryParams: { tab: 'log', show: 'client-collection:c1' }, pages: ['gl.reports', 'clients.collections', 'clients.accounts'] });
    expect(docLink({ sourceType: 'supplier-payment', sourceId: 'p1' })).toEqual({ path: '/receivables', queryParams: { tab: 'log', show: 'supplier-payment:p1' }, pages: ['gl.reports', 'ledger.payments', 'ledger.suppliers'] });
    expect(docLink({ sourceType: 'worker-payment', sourceId: 'w1', lines: [{ partyType: 'driver', partyId: 'd1' }] })).toEqual({ path: '/receivables', queryParams: { tab: 'log', show: 'worker-payment:w1' }, pages: ['gl.reports', 'workerDues'] });
    expect(docLink({ sourceType: 'worker-refund-reversal', sourceId: 'w2' })).toEqual({ path: '/receivables', queryParams: { tab: 'log', show: 'worker-refund:w2' }, pages: ['gl.reports', 'workerDues'] });
  });
  it('uses the party of the lines and the parent document when the page needs them', () => {
    expect(docLink({ sourceType: 'subcontractor-payment', sourceId: 'p1', lines: [{}, { partyType: 'subcontractor', partyId: 's1' }] })?.queryParams).toEqual({ open: 's1', tab: 'payments', focus: 'p1' });
    expect(docLink({ sourceType: 'expense-payment', sourceId: 'x', sourceParentId: 'e1' })?.queryParams).toEqual({ open: 'e1' });
    expect(docLink({ sourceType: 'expense-prepaid', sourceId: 'e1:3' })?.queryParams).toEqual({ open: 'e1' });
  });
  it('opens cheques inside the treasury screen, and a voucher as its journal', () => {
    expect(docLink({ sourceType: 'cheque-settlement', sourceId: 'n1' })).toEqual({ path: '/accounting/treasury', queryParams: { tab: 'cheques', focus: 'n1' } });
    expect(docLink({ sourceType: 'voucher', sourceId: 'j1' })).toEqual({ path: '/accounting/journals', queryParams: { open: 'j1' } });
  });
  it('has nothing to open for a manual journal', () => { expect(docLink({ sourceType: null, sourceId: null })).toBeNull(); });
  it('opens an accrual on the person in the sheet of its own month, even when there are no party lines', () => {
    expect(docLink({ sourceType: 'labor-accrual', sourceId: 'employee:emp1:2026-11' })).toEqual({ path: '/receivables', queryParams: { tab: 'payable', type: 'people', only: 'employee', person: 'employee:emp1', month: '2026-11' }, pages: ['workerDues'] });
    expect(docLink({ sourceType: 'equipment-accrual', sourceId: 'equipment:e7:2026-11' })?.queryParams).toMatchObject({ only: 'equipment', person: 'equipment:e7', month: '2026-11' });
    expect(docLink({ sourceType: 'labor-accrual', sourceId: 'x', lines: [{ partyType: 'driver', partyId: 'd1' }] })?.queryParams).toEqual({ tab: 'payable', type: 'people', only: 'driver', person: 'driver:d1' });
  });
  it('opens depreciation, asset sales and guarantee movements inside the assets screen', () => {
    expect(['asset-depreciation', 'asset-disposal', 'guarantee-event'].map((t) => docLink({ sourceType: t, sourceId: 'a1' }))).toEqual([
      { path: '/accounting/assets', queryParams: { tab: 'assets' } }, { path: '/accounting/assets', queryParams: { tab: 'assets' } }, { path: '/accounting/assets', queryParams: { tab: 'issued' } },
    ]);
  });
});

describe('ledgerLink: from a ledger line to where its figure came from', () => {
  const all = () => true, only = (...paths: string[]) => (l: { path: string; pages?: readonly string[] }) => (l.pages ? false : paths.includes(l.path));
  it('opens the document, and the journal itself for a manual entry or a voucher', () => {
    expect(ledgerLink({ source: 'supplier-invoice', sourceId: 'i1', journalId: 'j1' }, all)).toEqual({ path: '/supplier-invoices', queryParams: { open: 'i1' } });
    for (const source of ['manual', 'voucher']) expect(ledgerLink({ source, sourceId: null, journalId: 'j2' }, all)).toEqual({ path: '/accounting/journals', queryParams: { open: 'j2' } });
  });
  it('falls back to the journal when the document page is closed for the user, and to nothing when both are', () => {
    const line = { source: 'labor-accrual', sourceId: 'worker:w1:2026-11', journalId: 'j3' };
    expect(ledgerLink(line, only('/accounting/journals'))?.queryParams).toEqual({ open: 'j3' });
    expect(ledgerLink(line, only('/costs'))).toBeNull();
  });
});
