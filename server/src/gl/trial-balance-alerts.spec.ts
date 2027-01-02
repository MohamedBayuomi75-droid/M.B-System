import { Money } from '../common/money';
import { COA_TEMPLATE } from './coa-template';
import { trialBalanceAlerts } from './trial-balance-alerts';

/** تنبيهات ميزان المراجعة: الحساب الوسيط لازم يتقفل على صفر، والأصل أو الالتزام برصيد مقلوب، وأرباح سنين لسه ماتقفلتش */
describe('trial balance alerts', () => {
  const TYPES = { 1: 'asset', 2: 'liability', 3: 'equity', 4: 'revenue', 5: 'expense', 6: 'expense' } as const;
  const accounts = COA_TEMPLATE.map((a) => ({ id: `a${a.code}`, code: a.code, name: a.name, type: TYPES[a.code[0] as unknown as keyof typeof TYPES], system_key: a.key ?? null }));
  /** { كود الحساب: [الافتتاحي، الختامي] } (مدين موجب) */
  const run = (x: Record<string, [string, string]>) => trialBalanceAlerts(accounts, new Map(Object.entries(x).map(([code, [open, close]]) => [`a${code}`, { open: Money.of(open), close: Money.of(close) }])));

  it('a healthy balance has no alerts: every account on its own side, contra accounts included', () => {
    expect(run({ 1211: ['0', '10'], 2211: ['0', '-10'], 1122: ['0', '-5'], 1229: ['0', '-1'], 3151: ['7', '0'], 4111: ['0', '-9'], 5111: ['0', '3'] })).toEqual({ openingAccount: null, reversed: [], unclosed: null });
  });

  it('the opening intermediary account must end at zero, on either side', () => {
    expect(run({ 3151: ['0', '3398150'] }).openingAccount).toEqual({ accountId: 'a3151', code: '3151', name: 'حساب الأرصدة الافتتاحية (وسيط)', amount: '3398150.00', side: 'debit', reason: expect.stringContaining('أصول ناقصة') });
    expect(run({ 3151: ['0', '-0.25'] }).openingAccount).toMatchObject({ amount: '0.25', side: 'credit', reason: expect.stringContaining('رأس مال أو أرباح سابقة') });
    expect(run({ 3151: ['0', '0.004'] }).openingAccount).toBeNull(); // بيتعرض 0.00
  });

  it('an asset or a liability on the wrong side is listed with the likely reason', () => {
    const r = run({ 2222: ['0', '4000'], 1211: ['0', '-50'], 1123: ['0', '8'], 2231: ['0', '0.004'], 3111: ['0', '9'], 4111: ['0', '6'] }).reversed;
    expect(r.map((x) => [x.code, x.amount, x.side])).toEqual([['1123', '8.00', 'debit'], ['1211', '50.00', 'credit'], ['2222', '4000.00', 'debit']]);
    expect(r[2].reason).toContain('استحقاقات الشهر');
    expect(r[1].reason).toContain('المنصرف أكتر من الموجود');
    expect(new Set(run(Object.fromEntries(accounts.filter((a) => a.code.length === 4).map((a) => [a.code, ['0', '1']] as [string, [string, string]]))).reversed.map((x) => !!x.reason))).toEqual(new Set([true]));
  });

  it('opening profit of years without a closing entry is named', () => {
    expect(run({ 4111: ['-29500000', '-29500000'], 5111: ['22200000', '22218000'] }).unclosed).toEqual({ profit: '7300000.00' });
    expect(run({ 4111: ['-100', '-100'], 5111: ['150', '150'] }).unclosed).toEqual({ profit: '-50.00' });
    expect(run({ 4111: ['0', '-100'] }).unclosed).toBeNull();
  });
});
