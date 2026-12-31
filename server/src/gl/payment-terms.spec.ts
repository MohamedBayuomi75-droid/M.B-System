import { paymentTerms, PaymentTermsInput } from './payment-terms';

const code = (x: PaymentTermsInput) => { try { const r = paymentTerms(x); return [r.cheque, r.fee.toFixed(2)]; } catch (e) { return (e as { response: { code: string } }).response.code; } };

describe('how a payment is made', () => {
  it('a cheque is drawn on a bank and has a number', () => {
    expect(code({ method: 'شيك', kind: 'bank', chequeNo: '100' })).toEqual([true, '0.00']);
    expect(code({ method: 'شيك', kind: null, chequeNo: '100' })).toEqual([true, '0.00']); // قبل ما الخزاين تتعرّف
    for (const kind of ['cash', 'custody']) expect(code({ method: 'شيك', kind, chequeNo: '100' })).toBe('CHEQUE_NEEDS_BANK');
    for (const chequeNo of [undefined, '', '  ']) expect(code({ method: 'شيك', kind: 'bank', chequeNo })).toBe('VALIDATION');
  });
  it('a bank fee comes with a transfer from a bank only', () => {
    expect(code({ method: 'تحويل بنكي', kind: 'bank', bankFee: '15.5' })).toEqual([false, '15.50']);
    expect(code({ kind: 'bank', bankFee: '15.5' })).toEqual([false, '15.50']);
    expect(code({ method: 'شيك', kind: 'bank', chequeNo: '1', bankFee: '5' })).toBe('FEE_NEEDS_TRANSFER');
    expect(code({ method: 'نقدي', kind: 'bank', bankFee: '5' })).toBe('FEE_NEEDS_TRANSFER');
    for (const kind of ['cash', 'custody', null]) expect(code({ method: 'تحويل بنكي', kind, bankFee: '5' })).toBe('FEE_NEEDS_TRANSFER');
    for (const bankFee of [undefined, '', '0', '0.00']) expect(code({ method: 'نقدي', kind: 'cash', bankFee })).toEqual([false, '0.00']);
  });
});
