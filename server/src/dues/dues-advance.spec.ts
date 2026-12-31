import { personOpeningOf } from '../common/person-opening';
import { Money } from '../common/money';
import { flagsOf } from '../dailies/dailies-rules';
import { accrualOf, monthEnd } from '../gl/accruals';
import { PostCtx, templateOf } from '../gl/posting-templates';
import { MonthRow, monthRows, openAdvance, payableOf } from './dues-month';
import { Ctx, laborRow, PKind, supervisorStatement } from './dues-rules';

/** السلفة بتتخصم وقت الصرف بالمبلغ المختار، والباقي منها بيفضل مفتوح للشهر اللي بعده. بيانات صناعية بس */
type J = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
let n = 0;
const day = (date: string, dayWage: number, personId = 'w1', personType = 'worker') => ({ id: `a${++n}`, personType, personKind: personType, personId, workerId: personType === 'worker' ? personId : '', date, status: 'present', days: 1, dayWage, deduction: 0 });
const pay = (date: string, amount: number, set: J = {}) => ({ id: `p${++n}`, personType: 'worker', personId: 'w1', workerId: 'w1', type: 'pay', date, amount, ...set });
const spent = (date: string, amount: number, set: J = {}) => ({ id: `x${++n}`, personKind: 'worker', personId: 'w1', date, amount, ...set });
function ctx(o: J = {}): Ctx {
  const people = { worker: [{ id: 'w1', name: 'عامل', dailyWage: 5000 }], supervisor: [{ id: 's1', name: 'مشرف', dailyWage: 400 }], driver: [], employee: [{ id: 'e1', name: 'موظف', salary: 6000 }], equipment: [{ id: 'q1', name: 'لودر', dailyCost: 1000 }], ...o.people };
  const att = o.att ?? [];
  return { people, att, empAtt: [], pays: o.pays ?? [], empPens: [], costs: [], expenses: o.expenses ?? [], supExpenses: o.supExpenses ?? [], eqDaily: o.eqDaily ?? [], payroll: [], settings: {}, departments: [], idlePercent: 50, flags: flagsOf(att, people), opening: o.opening ?? null } as Ctx;
}
const at = (c: Ctx, ym: string, id = 'w1', last = '2027-12'): MonthRow => monthRows(c, ym, last).find((r) => r.id === id)!;
/** باقي سابق، مستحق، سلف، مدفوع، الباقي */
const nums = (r: MonthRow) => [r.prev, r.due, r.advances, r.paid, r.left];
/** إجمالي المستحق قبل السلفة، رصيد السلفة المفتوحة، الخصم الافتراضي، الصافي */
const four = (r: MonthRow) => [r.gross, r.advance, r.deduct, r.payable];

describe('the open advance and what the payment deducts from it', () => {
  const jan = [day('2027-01-10', 5000)], given = pay('2027-01-05', 2000, { isAdvance: true, payCategory: 'سلفة' });

  it('shows the due before the advance, the open advance, and deducts all it can by default', () => {
    const r = at(ctx({ att: jan, pays: [given] }), '2027-01');
    expect(nums(r)).toEqual(['0', '5000', '2000', '0', '3000']);
    expect(four(r)).toEqual(['5000', '2000', '2000', '3000']);
  });

  it('two instalments: what is left of the advance waits for the next month', () => {
    const first = pay('2027-02-01', 4500, { forMonth: '2027-01', advanceDeduction: 500 });
    const c = ctx({ att: [...jan, day('2027-02-10', 5000)], pays: [given, first] });
    expect([nums(at(c, '2027-01')), four(at(c, '2027-01'))]).toEqual([['0', '5000', '2000', '4500', '-1500'], ['0', '1500', '0', '0']]);
    expect([nums(at(c, '2027-02')), four(at(c, '2027-02'))]).toEqual([['-1500', '5000', '0', '0', '3500'], ['5000', '1500', '1500', '3500']]);
    const second = pay('2027-03-01', 3500, { forMonth: '2027-02', advanceDeduction: 1500 });
    const done = ctx({ att: c.att, pays: [given, first, second] });
    expect([nums(at(done, '2027-02')), four(at(done, '2027-02'))]).toEqual([['-1500', '5000', '0', '3500', '0'], ['0', '0', '0', '0']]);
  });

  it('nothing deducted: the whole due is paid and the whole advance stays open', () => {
    const c = ctx({ att: jan, pays: [given, pay('2027-02-01', 5000, { forMonth: '2027-01' })] });
    expect([at(c, '2027-01').left, four(at(c, '2027-01'))]).toEqual(['-2000', ['0', '2000', '0', '0']]);
  });

  it('an advance bigger than the due is deducted up to the due only', () => {
    const c = ctx({ att: jan, pays: [pay('2027-01-05', 8000, { isAdvance: true })] });
    expect(four(at(c, '2027-01'))).toEqual(['5000', '8000', '5000', '0']);
    const settled = ctx({ att: jan, pays: [...c.pays, pay('2027-01-31', 0, { forMonth: '2027-01', advanceDeduction: 5000 })] });
    expect([at(settled, '2027-01').left, four(at(settled, '2027-01'))]).toEqual(['-3000', ['0', '3000', '0', '0']]);
  });

  it('an advance taken in a later month: the older month stays right after deducting from it', () => {
    const late = pay('2027-02-05', 2000, { isAdvance: true, forMonth: '2027-02' });
    const open = ctx({ att: jan, pays: [late] });
    expect([at(open, '2027-01').left, four(at(open, '2027-01', 'w1', '2027-02'))]).toEqual(['5000', ['5000', '2000', '2000', '3000']]);
    // فبراير ليه مستحق يغطّيها: مابتتخصمش من يناير لوحدها، ومسموح باختيار المستخدم
    const covered = ctx({ att: [...jan, day('2027-02-20', 5000)], pays: [late] });
    expect(four(at(covered, '2027-01'))).toEqual(['5000', '2000', '0', '5000']);
    const c = ctx({ att: covered.att, pays: [late, pay('2027-02-21', 4500, { forMonth: '2027-01', advanceDeduction: 500 })] });
    expect([nums(at(c, '2027-01')), four(at(c, '2027-01'))]).toEqual([['0', '5000', '500', '4500', '0'], ['0', '1500', '0', '0']]);
    expect([nums(at(c, '2027-02')), four(at(c, '2027-02'))]).toEqual([['0', '5000', '1500', '0', '3500'], ['5000', '1500', '1500', '3500']]);
  });

  it('expenses on the person are an advance; on equipment and in the old supervisor list they are not', () => {
    const c = ctx({ att: [...jan, day('2027-01-11', 400, 's1', 'supervisor')], eqDaily: [{ id: 'd1', equipmentId: 'q1', date: '2027-01-12', days: 1, hours: 8 }],
      expenses: [spent('2027-01-06', 300), spent('2027-01-06', 90, { personKind: 'supervisor', personId: 's1' }), spent('2027-01-06', 70, { personKind: 'equipment', personId: 'q1', equipmentId: 'q1' })], supExpenses: [{ id: 'o1', supervisorId: 's1', date: '2027-01-07', amount: 40 }] });
    expect(four(at(c, '2027-01'))).toEqual(['5000', '300', '300', '4700']);
    expect(four(at(c, '2027-01', 's1'))).toEqual(['360', '90', '90', '270']);
    expect(four(at(c, '2027-01', 'q1'))).toEqual(['930', '0', '0', '930']);
  });
});

describe('the open advance after the opening balances are posted', () => {
  const opening = (rows: J[]) => personOpeningOf('2027-01-01', '2027-02-01', rows as never);

  it('comes from the advances account of the opening entry, even when the person is owed the same amount', () => {
    const c = ctx({ att: [day('2027-01-10', 5000)], opening: opening([{ party_type: 'worker', party_id: 'w1', balance: '0', advance: '1000' }]) });
    expect([nums(at(c, '2027-01')), four(at(c, '2027-01'))]).toEqual([['0', '5000', '0', '0', '5000'], ['6000', '1000', '1000', '5000']]);
  });
  it('older records are inside the opening balance and are not counted again', () => {
    const c = ctx({ att: [day('2027-01-10', 5000)], pays: [pay('2026-12-20', 700, { isAdvance: true })], expenses: [spent('2026-12-21', 60)], opening: opening([{ party_type: 'worker', party_id: 'w1', balance: '-760', advance: '760' }]) });
    expect(four(at(c, '2027-01'))).toEqual(['5000', '760', '760', '4240']);
    expect(four(at(c, '2026-12'))).toEqual(['0', '0', '0', '0']); // قبل القطع للعرض بس
    expect(openAdvance(c, 'worker', c.people.worker[0]).toFixed(2)).toBe('760.00');
  });
});

describe('a bounced cheque', () => {
  const jan = [day('2027-01-10', 5000)];
  const cheque = pay('2027-01-20', 3000, { forMonth: '2027-01', method: 'شيك', advanceDeduction: 500, chequeBounced: '2027-02-08' });

  it('counts as paid until the day it bounces, then the person is owed again', () => {
    const c = ctx({ att: jan, pays: [cheque] }), w = c.people.worker[0];
    expect(['2027-01-19', '2027-01-20', '2027-02-07', '2027-02-08'].map((d) => laborRow(c, 'worker', w, undefined, d).bal)).toEqual(['5000', '2000', '2000', '5000']);
  });
  it('is left out of its month, and the instalment deducted with it stays', () => {
    const c = ctx({ att: [...jan, day('2027-02-10', 5000)], pays: [pay('2027-01-05', 2000, { isAdvance: true }), cheque] });
    expect([nums(at(c, '2027-01')), four(at(c, '2027-01'))]).toEqual([['0', '5000', '2000', '0', '3000'], ['4500', '1500', '1500', '3000']]);
    expect(nums(at(c, '2027-02'))).toEqual(['3000', '5000', '0', '0', '8000']);
    expect(nums(at(c, '2027-03'))[0]).toBe('8000');
  });
  it('an advance paid by a cheque that bounced is not an advance any more', () => {
    const c = ctx({ att: jan, pays: [pay('2027-01-05', 2000, { isAdvance: true, method: 'شيك', chequeBounced: '2027-01-15' })] });
    expect([nums(at(c, '2027-01')), four(at(c, '2027-01'))]).toEqual([['0', '5000', '0', '0', '5000'], ['5000', '0', '0', '5000']]);
  });
  it('an advance cheque that bounced after part of it was deducted: that part is owed to the person', () => {
    const c = ctx({ att: jan, pays: [pay('2027-01-05', 2000, { isAdvance: true, method: 'شيك', chequeBounced: '2027-02-08' }), pay('2027-01-31', 4500, { forMonth: '2027-01', advanceDeduction: 500 })] });
    expect([nums(at(c, '2027-01')), four(at(c, '2027-01'))]).toEqual([['0', '5000', '0', '4500', '500'], ['500', '0', '0', '500']]);
    expect([nums(at(c, '2027-02')), four(at(c, '2027-02'))]).toEqual([['500', '0', '0', '0', '500'], ['500', '0', '0', '500']]);
    expect(laborRow(c, 'worker', c.people.worker[0], undefined, '2027-02-28').bal).toBe('500');
  });
  it('gives back the equipment of a supervisor in the supervisor statement', () => {
    const c = ctx({ people: { equipment: [{ id: 'q1', name: 'لودر', dailyCost: 1000, supervisorId: 's1' }] }, eqDaily: [{ id: 'd1', equipmentId: 'q1', date: '2027-01-12', days: 1, hours: 8 }],
      pays: [pay('2027-01-13', 1000, { personType: 'equipment', personId: 'q1', workerId: '', method: 'شيك', chequeBounced: '2027-01-20' })] });
    const st = (to: string) => supervisorStatement(c, c.people.supervisor[0], undefined, to);
    expect([st('2027-01-15').equipPaid, st('2027-01-20').equipPaid]).toEqual([1000, 0]);
  });
  it('a cheque from before the opening that bounced after it comes back in the month it bounced', () => {
    const c = ctx({ att: jan, pays: [pay('2026-12-20', 800, { method: 'شيك', chequeBounced: '2027-02-08' })], opening: personOpeningOf('2027-01-01', '2027-02-01', []) });
    expect([at(c, '2027-01').left, nums(at(c, '2027-02')), at(c, '2027-03').prev]).toEqual(['5000', ['5000', '0', '0', '-800', '5800'], '5800']);
    expect(laborRow(c, 'worker', c.people.worker[0], undefined, '2027-02-28').bal).toBe('5800');
  });
});

describe('random months: the sheet, the balances and the ledger entries never part', () => {
  let seed = 20270101;
  const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor(seed / 65536) / 32768; };
  const int = (a: number, b: number) => a + Math.floor(rnd() * (b - a + 1));
  const post = { ccByProjectName: () => null, ccByProjectId: () => null, adminCc: 'ADM', equipmentCc: 'EQ', treasuryAccount: () => 'CASH' } as unknown as PostCtx;
  const MONTHS = ['2027-01', '2027-02', '2027-03', '2027-04'], END = '2027-04-30';

  /** رصيد المستحقات والسلفة للشخص من سطور القيود نفسها */
  function ledger(c: Ctx, kind: PKind, p: J) {
    let payable = Money.zero(), advance = Money.zero();
    const add = (docType: string, d: J) => {
      const r = templateOf(docType)!.build(d, post);
      if ('skip' in r) return;
      for (const l of r.lines) {
        if (l.party?.id !== p.id) continue;
        const net = (l.credit ?? Money.zero()).minus(l.debit ?? Money.zero());
        if (l.key!.startsWith('payroll.')) payable = payable.plus(net); else if (l.key!.startsWith('advances.')) advance = advance.minus(net);
      }
    };
    for (const ym of MONTHS) { const d = accrualOf(c, kind as 'worker', p, ym, monthEnd(ym)); if (d) add('labor-accrual', d as never); }
    for (const x of c.expenses) add('expense-advance', x);
    for (const x of c.pays) {
      add('worker-payment', x);
      if (x.chequeBounced) add('cheque-settlement', { direction: 'out', outcome: 'bounced', sourceType: 'worker-payment', partyType: x.personType, partyId: x.personId, isAdvance: x.isAdvance, amount: x.amount, treasuryId: 'bank', date: x.chequeBounced });
    }
    return { payable, advance };
  }

  it('80 random stories', () => {
    for (let story = 0; story < 80; story++) {
      const att: J[] = [], pays: J[] = [], expenses: J[] = [];
      const make = () => ctx({ att: att.slice(), pays: pays.slice(), expenses: expenses.slice() });
      for (const ym of MONTHS) {
        const date = () => `${ym}-${String(int(1, 28)).padStart(2, '0')}`;
        for (let i = 0; i < int(1, 4); i++) att.push(day(date(), int(1, 40) * 25));
        if (rnd() < 0.5) expenses.push(spent(date(), int(1, 9) * 10.5));
        if (rnd() < 0.6) pays.push(pay(date(), int(1, 40) * 10, { isAdvance: true, forMonth: ym, ...(rnd() < 0.15 ? { method: 'شيك', chequeBounced: `${ym}-28` } : {}) }));
        // دفعة عن الشهر ده أو شهر قبله بخصم عشوائي في حدود المسموح
        for (let i = 0; i < int(0, 2); i++) {
          const c = make(), w = c.people.worker[0], month = MONTHS[int(0, MONTHS.indexOf(ym))], v = payableOf(c, 'worker', w, month, ym);
          expect([story, v.net.isNegative(), v.gross.minus(v.deduct).eq(v.net)]).toEqual([story, false, true]);
          const max = v.advance.cmp(v.gross) < 0 ? v.advance : v.gross;
          expect([story, v.deduct.cmp(max) <= 0]).toEqual([story, true]);
          const deduct = rnd() < 0.4 ? v.deduct : max.times(['0', '0.25', '0.5', '1'][int(0, 3)]).round(2), net = v.gross.minus(deduct), amount = rnd() < 0.6 ? net : net.times('0.5').round(2);
          if (amount.isZero() && deduct.isZero()) continue;
          pays.push(pay(date(), Number(amount.toFixed(2)), { forMonth: month, ...(deduct.isZero() ? {} : { advanceDeduction: Number(deduct.toFixed(2)) }), ...(!amount.isZero() && rnd() < 0.2 ? { method: 'شيك', chequeBounced: `${ym}-28` } : {}) }));
        }
      }
      const c = make(), w = c.people.worker[0], book = ledger(c, 'worker', w), bal = Money.of(laborRow(c, 'worker', w, undefined, END).bal);
      expect([story, openAdvance(c, 'worker', w).toFixed(2)]).toEqual([story, book.advance.toFixed(2)]);
      expect([story, book.advance.isNegative()]).toEqual([story, false]);
      expect([story, bal.toFixed(2)]).toEqual([story, book.payable.minus(book.advance).toFixed(2)]);
      // آخر شهر = كل اللي للشخص، وكل شهر بيبدأ من اللي سابه اللي قبله
      const last = at(c, '2027-04', 'w1', '2027-04');
      expect([story, Money.of(last.left).toFixed(2), last.gross]).toEqual([story, bal.toFixed(2), book.payable.max0().toFixed().replace(/\.?0+$/, '') || '0']);
      for (let i = 1; i < MONTHS.length; i++) expect([story, MONTHS[i], at(c, MONTHS[i]).prev]).toEqual([story, MONTHS[i], at(c, MONTHS[i - 1]).left]);
    }
  });
});
