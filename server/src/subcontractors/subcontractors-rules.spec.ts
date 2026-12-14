import { computeExtract, overContract } from './subcontractors-rules';

describe('computeExtract', () => {
  it('works, retention and WHT on period works', () => {
    expect(computeExtract([{ qty: '10', price: '200' }], '10', '1', '0')).toEqual({
      lineValues: ['2000.000000'], works: '2000.000000', retentionAmount: '200.000000', withholdingAmount: '20.000000',
      vatAmount: '0.000000', payable: '1780.000000', taxUnapproved: true,
    });
  });
  it('adds input VAT and is approved-tax when rates are zero', () => {
    expect(computeExtract([{ qty: '1', price: '100' }], '0', '0', '14').payable).toBe('114.000000');
    expect(computeExtract([{ qty: '1', price: '100' }], '5', '0', '0').taxUnapproved).toBe(false);
  });
  it('rounds each line HALF_UP to 6 places', () => {
    expect(computeExtract([{ qty: '0.00001', price: '0.050000' }], '0', '0', '0').works).toBe('0.000001');
  });
  it('detects quantity over the contract, even by one unit of the 5th place', () => {
    expect(overContract('50', '20', '30')).toBe(false);
    expect(overContract('50', '20', '30.00001')).toBe(true);
  });
});
