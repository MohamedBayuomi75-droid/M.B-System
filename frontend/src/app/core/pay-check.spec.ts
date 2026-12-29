import { cash, checkPay, exact, rounded, spread, typed } from './pay-check';

/** أرقام نافذة الدفع قبل الحفظ: بأعداد صحيحة من غير كسور عائمة، والسيرفر هو الحكم */
describe('pay window numbers', () => {
  it('reads the amount as people type it, and refuses what cannot be paid', () => {
    expect([typed('7000'), typed('٧٠٠٠٫٥'), typed(' 1,200.50 ')].map((n) => exact(n!))).toEqual(['7000.00', '7000.50', '1200.50']);
    expect([typed(''), typed('abc'), typed('-5'), typed('1.234'), typed('1.2.3')]).toEqual([null, null, null, null, null]);
  });
  it('keeps every digit of a document balance, so it can be settled in full', () => {
    expect(exact(typed('1172.8415', 6)!)).toBe('1172.8415');
    expect(typed('1.1234567', 6)).toBeNull();
  });
  it('shows money the way the rest of the program does', () => {
    expect(cash(typed('1234567.5')!)).toBe('1,234,567.50');
    expect(cash(-typed('20')!)).toBe('\u2066-20.00\u2069');
  });
  it('treats less than half a piaster as nothing left', () => {
    expect([rounded('0.003333'), rounded('-0.004'), rounded('0.005'), rounded('333.336667')].map(exact)).toEqual(['0.00', '0.00', '0.01', '333.34']);
  });
  it('sums the batch exactly and splits what is above each balance', () => {
    const r = checkPay([{ key: 'a', payable: '0.1', text: '0.1' }, { key: 'b', payable: '0.2', text: '0.20' }, { key: 'c', payable: '6500', text: '7000' }], '20000');
    expect([exact(r.total), r.bad, [...r.over].map(([k, n]) => [k, exact(n)]), exact(r.after!), r.short]).toEqual(['7000.30', [], [['c', '500.00']], '12999.70', null]);
  });
  it('knows when the treasury is not enough, and by how much', () => {
    const r = checkPay([{ key: 'a', payable: '100.1', text: '100.1' }], '100');
    expect([exact(r.after!), exact(r.short!)]).toEqual(['-0.10', '0.10']);
    expect(checkPay([{ key: 'a', payable: '5', text: '5' }], null).after).toBeNull();
  });
  it('points at a zero or an unreadable amount', () => {
    expect(checkPay([{ key: 'a', payable: '5', text: '0' }, { key: 'b', payable: '5', text: '' }, { key: 'c', payable: '5', text: '5' }], null).bad).toEqual(['a', 'b']);
  });
  it('spreads a supplier payment over invoices', () => {
    const inv = (id: string, amount: string, checked = true) => ({ id, amount, checked, remaining: '1000' });
    expect(spread('1500', [inv('1', '1000'), inv('2', '500'), inv('3', '9', false)])).toEqual({ sum: 1500000000n, rest: 0n, bad: false });
    expect(exact(spread('2000', [inv('1', '1000')]).rest)).toBe('1000.00');
    expect(exact(spread('900', [inv('1', '1000')]).rest)).toBe('-100.00');
    expect([spread('900', [inv('1', 'x')]).bad, spread('900', [inv('1', '1000.01')]).bad]).toEqual([true, true]);
  });
});
