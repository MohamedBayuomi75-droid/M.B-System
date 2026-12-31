import { closedDifference, closingKinds } from './client-collections-rules';

/** إقفال فرق التحصيل: القايمة المقفولة، والفرق لازم يبقى كل المتبقي بعد المبلغ، وضريبة الخصم مرة واحدة بس */
describe('closing a collection difference', () => {
  const at = (over: Partial<Parameters<typeof closedDifference>[0]> = {}) => closedDifference({ kind: 'stamps', expected: '50', amount: '9950', left: '10000', withheld: '0', onDocument: true, ...over });
  const code = (r: ReturnType<typeof closedDifference>) => (typeof r === 'string' ? r : [r[0], r[1]]);

  it('offers four accounts only, and withholding tax is blocked when the certificate already has it', () => {
    expect(closingKinds('0').map((k) => [k.id, k.label, k.blocked])).toEqual([['stamps', 'دمغات ورسوم', false], ['bank', 'عمولات ومصاريف بنكية', false], ['discount', 'خصم مسموح به', false], ['withholding', 'ضريبة خصم من المنبع', false]]);
    const taken = closingKinds('100.5');
    expect(taken.filter((k) => k.blocked).map((k) => k.id)).toEqual(['withholding']);
    expect(taken.find((k) => k.blocked)!.reason).toContain('100.50');
    expect(taken.filter((k) => !k.blocked).every((k) => k.reason === '')).toBe(true);
  });

  it('is the whole remainder at six decimals, and zero when nothing was chosen', () => {
    expect([at(), at({ amount: '9999.999999', expected: '0.000001' }), at({ kind: undefined, expected: undefined })]).toEqual(['50.000000', '0.000001', '0.000000']);
  });

  it.each([
    ['an amount without its account', { kind: undefined }, [400, 'DIFFERENCE_AMOUNT']],
    ['an account without its amount', { expected: undefined }, [400, 'DIFFERENCE_AMOUNT']],
    ['a collection on account', { onDocument: false }, [400, 'DIFFERENCE_NEEDS_DOCUMENT']],
    ['a full collection', { amount: '10000' }, [400, 'NO_DIFFERENCE']],
    ['a part of the remainder', { expected: '49.999999' }, [409, 'DIFFERENCE_CHANGED']],
    ['withholding tax twice', { kind: 'withholding', withheld: '100' }, [409, 'WITHHOLDING_TAKEN']],
  ])('refuses %s', (_name, over, want) => { expect(code(at(over))).toEqual(want); });

  it('allows withholding tax when the document has none', () => { expect(at({ kind: 'withholding' })).toBe('50.000000'); });
});
