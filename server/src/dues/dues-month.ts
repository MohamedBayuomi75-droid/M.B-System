/* eslint-disable @typescript-eslint/no-explicit-any */
import { memoResult } from '../common/coalesce';
import { Money } from '../common/money';
import { toInt } from '../dailies/dailies-rules';
import { monthEnd } from '../gl/accruals';
import { MONTHS } from '../gl/gl-rules';
import {
  bonusesOf, costsOf, Ctx, employeeMonths, employeePenaltiesOf, employeeRow, equipmentRow, expenseAmount, expensesOf, isOpened, isRefund, laborRow, openingOf, paymentsOf, penaltiesOf, PKind, signedPay, supervisorStatement,
} from './dues-rules';

/**
 * مستحقات شهر واحد — فوق نفس قواعد المستحقات (dues-rules). الفرق الوحيد إن **الصرف بيتحسب على شهره** (forMonth) مش على شهر تاريخه:
 * مرتب مارس اللي اتدفع يوم 2 أبريل بيقفل مارس.
 *   الباقي = باقي سابق + المستحق + البدلات − السلف − الخصم − المدفوع
 * بعد ترحيل الافتتاحي: «الباقي السابق» لشهر القطع هو رصيد أول المدة، وأي صرف تاريخه قبل القطع محسوب جوه الرصيد ده.
 * السلفة بتتخصم وقت الصرف بالمبلغ المختار (advanceDeduction على سجل الصرف)، والباقي منها بيفضل مفتوح ويترحّل للشهر اللي بعده.
 */
type J = Record<string, any>;
export const ADVANCE_ITEM = 'سلفة';
export const DUES_KINDS: PKind[] = ['employee', 'worker', 'supervisor', 'driver', 'equipment'];
const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
/** اللي ساب الشغل أو المعدة اللي خرجت: بيظهر بس لو ليه أو عليه أرقام */
const GONE = new Set(['inactive', 'resigned', 'left', 'terminated', 'retired', 'sold', 'scrapped']);

const dayBefore = (ymd: string) => new Date(Date.parse(`${ymd}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
const openMonth = (c: Pick<Ctx, 'opening'>) => c.opening?.date.slice(0, 7) ?? '';
const total = (xs: J[], of: (x: J) => unknown) => Money.sum(xs.map((x) => String(toInt(of(x)))).concat(['0']));
const amounts = (xs: J[]) => total(xs, (x) => x.amount);
const less = (a: Money, b: Money) => (a.cmp(b) <= 0 ? a : b);
/** نص من غير أصفار زيادة (زي أرقام جدول المستحقات) */
export const plain = (v: Money) => v.toFixed().replace(/\.?0+$/, '') || '0';
export const monthLabel = (ym: string) => `${MONTHS[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}`;

/** آخر شهر بيتعرض ويتدفع عنه: الشهر الحالي، أو شهر القطع لو لسه ماجاش */
export const lastMonth = (c: Pick<Ctx, 'opening'>, today: string) => { const now = today.slice(0, 7), first = openMonth(c); return first > now ? first : now; };
/** شهر لسه ماجاش: رسالة الرفض، أو null لو الشهر ينفع */
export const monthAhead = (month: string, last: string) => (month > last ? `شهر ${monthLabel(month)} لسه ماجاش — آخر شهر ينفع هو ${monthLabel(last)}` : null);
/** الشهر جوه الدفاتر المفتوحة (من شهر القطع)؛ اللي قبله للعرض بس، لأن الباقي منه بقى رصيد أول المدة */
export const inBooks = (c: Ctx, ym: string) => ym >= openMonth(c);
/** أول يوم محسوب في الشهر: شهر القطع بيبدأ من تاريخ القطع نفسه */
export const monthStart = (c: Ctx, ym: string) => (openMonth(c) === ym ? c.opening!.date : `${ym}-01`);

/** شهر الصرف: المكتوب عليه، وإلا شهر تاريخه. اللي اتدفع بعد القطع عن شهر أقدم بيتحسب على شهر القطع، لأن اللي قبله بقى رصيد أول المدة */
function payMonth(c: Ctx, p: J): string {
  const date = String(p.date || ''), own = MONTH_RE.test(String(p.forMonth || '')) ? String(p.forMonth) : date.slice(0, 7);
  const first = openMonth(c);
  return first && date >= c.opening!.date && own < first ? first : own;
}
/** الصرف اللي بيخص الشهر ده من ناحية الافتتاحي: قبل القطع لشهور ما قبله، ومن القطع للي بعده */
const sameBooks = (c: Ctx, ym: string) => (p: J) => !c.opening || (String(p.date || '') >= c.opening.date) === inBooks(c, ym);
/** فلوس اتاخدت مقدّم: سلفة على حساب السلف (isAdvance)، أو من السجلات القديمة اللي مكتوب عليها «سلفة» ومقفولة من المستحق */
const isAdvance = (p: J) => !!p.isAdvance || String(p.payCategory || '').trim() === ADVANCE_ITEM;
/** شيك ارتدّ: مابيتحسبش في شهره كأنه ماتدفعش (القسط اللي اتخصم من السلفة معاه بيفضل مخصوم) */
const cleared = (p: J) => !p.chequeBounced;
const dateOf = (x: J, key = 'date') => String(x[key] || '');

/**
 * السلفة المفتوحة على الشخص لحد آخر الشهر، بنفس حساب 1241 / 1242: اللي في القيد الافتتاحي + السلف والمصاريف اللي أخدها − اللي رجّعه منها − اللي اتخصم منها وقت الصرف.
 * بتطلع سالب لو سلفة شهر متأخر اتخصم منها في صرف شهر أقدم. مصاريف المعدة والمشرف القديمة (supervisorExpenses) مش سلف.
 */
export function openAdvance(c: Ctx, kind: PKind, p: J, ym = '9999-12'): Money {
  if (!inBooks(c, ym)) return Money.zero();
  const from = c.opening?.date, pays = paymentsOf(c, kind, p.id).filter((x) => (!from || dateOf(x) >= from) && payMonth(c, x) <= ym);
  const spent = kind === 'equipment' ? [] : expensesOf(c, kind, p.id, from, monthEnd(ym)).filter((e) => kind !== 'supervisor' || e.personKind === kind);
  return Money.of(c.opening?.advances.get(`${kind}:${p.id}`) ?? '0').plus(amounts(pays.filter((x) => x.isAdvance && cleared(x)))).plus(total(spent, expenseAmount)).minus(total(pays.filter((x) => !x.isAdvance), (x) => x.advanceDeduction));
}
/** اللي الشخص أخده لحد الشهر ده، الأحدث الأول (من غير الشيكات المرتدة ولا اللي رجّعه) */
export const paidUpTo = (c: Ctx, kind: PKind, p: J, ym = '9999-12'): J[] => paymentsOf(c, kind, p.id).filter((x) => cleared(x) && !isRefund(x) && payMonth(c, x) <= ym);

/** advance: السلفة المفتوحة لحد آخر الشهر (صفر بحد أدنى) */
export interface MonthFigures { prev: Money; due: Money; extras: Money; advances: Money; penalty: Money; paid: Money; left: Money; advance: Money; days: number; absent: number; hours: number }
/** حركة الشخص في الفترة من غير الصرف */
function movement(c: Ctx, kind: PKind, p: J, F: string, T?: string) {
  if (kind === 'supervisor') {
    const s = supervisorStatement(c, p, F, T, true);
    return { due: Money.of(s.ownBaseDue), extras: Money.of(String(s.ownExtras)), penalty: Money.of(String(s.ownPenalty)), expenses: Money.of(String(s.ownExpenses)), days: s.ownDays, absent: 0, hours: 0 };
  }
  const r = kind === 'employee' ? employeeRow(c, p, F, T) : kind === 'equipment' ? equipmentRow(c, p, F, T) : laborRow(c, kind, p, F, T);
  return { due: Money.of(String(r.baseDue)), extras: Money.of(String(r.extras)), penalty: Money.of(String(r.penalty)), expenses: Money.of(String(r.expenses)), days: Number(r.days) || 0, absent: Number(r.absent) || 0, hours: Number(r.hours) || 0 };
}
/** الرصيد لحد تاريخ من نفس حساب جدول المستحقات (الصرف بتاريخه) */
function balanceAt(c: Ctx, kind: PKind, p: J, to: string): Money {
  if (kind === 'supervisor') return Money.of(supervisorStatement(c, p, undefined, to, true).ownBal);
  return Money.of(String((kind === 'employee' ? employeeRow(c, p, undefined, to) : kind === 'equipment' ? equipmentRow(c, p, undefined, to) : laborRow(c, kind, p, undefined, to)).bal));
}
/** الموظف من غير افتتاحي: حركة شهوره اللي ليه فيها أي سجل لحد اليوم ده (والشهر المعروض لو اتحدد) */
function recorded(c: Ctx, p: J, to: string, shown = '') {
  const months = employeeMonths(c, p, to, (x) => payMonth(c, x));
  if (shown && shown <= to.slice(0, 7)) months.add(shown);
  return [...months].map((ym) => movement(c, 'employee', p, `${ym}-01`, monthEnd(ym) < to ? monthEnd(ym) : to));
}
/** اللي الموظف استحقه لحد اليوم ده من غير افتتاحي — لأعمار رصيده */
export const employeeEarned = (c: Ctx, p: J, to: string, shown: string): Money => Money.sum(recorded(c, p, to, shown).map((v) => v.due.plus(v.extras)));
/** اللي كان باقي قبل الشهر، والصرف محسوب على شهوره. returned: شيكات اترجعت بعد الشهر اللي قبله وتاريخها قبله — لسه متخصومة في رصيده */
function before(c: Ctx, kind: PKind, p: J, ym: string, pays: J[], bounced: J[]): Money {
  if (c.opening && openMonth(c) === ym) return openingOf(c, kind, p.id);
  const end = dayBefore(`${ym}-01`);
  if (kind === 'employee' && !isOpened(c, undefined, end)) {
    const earned = recorded(c, p, end).map((v) => v.due.plus(v.extras).minus(v.penalty).minus(v.expenses));
    return Money.sum(earned).minus(amounts(pays.filter((x) => payMonth(c, x) < ym)));
  }
  const returned = amounts(bounced.filter((x) => dateOf(x) <= end && dateOf(x, 'chequeBounced') > end));
  return balanceAt(c, kind, p, end).plus(returned).minus(amounts(pays.filter((x) => dateOf(x) > end && payMonth(c, x) < ym))).plus(amounts(pays.filter((x) => dateOf(x) <= end && payMonth(c, x) >= ym)));
}
/** openEnd: من أول الشهر ومن غير نهاية (كل اللي اتسجّل لحد دلوقتي) */
export function monthFigures(c: Ctx, kind: PKind, p: J, ym: string, openEnd = false): MonthFigures {
  const all = paymentsOf(c, kind, p.id), books = all.filter(sameBooks(c, ym)), pays = books.filter(cleared), start = monthStart(c, ym), end = openEnd ? undefined : monthEnd(ym);
  const mine = pays.filter((x) => (openEnd ? payMonth(c, x) >= ym : payMonth(c, x) === ym));
  // شيك من قبل القطع (مدفوع جوه الرصيد الافتتاحي) وارتدّ بعده: بيرجع للشخص في شهر ارتداده
  const back = c.opening && inBooks(c, ym) ? all.filter((x) => !cleared(x) && dateOf(x) < c.opening!.date && dateOf(x, 'chequeBounced') >= start && (!end || dateOf(x, 'chequeBounced') <= end)) : [];
  const v = movement(c, kind, p, start, end), open = openAdvance(c, kind, p, openEnd ? undefined : ym);
  // سلفة شهر متأخر اتخصم منها في صرف شهر أقدم: بتتحسب على الشهر اللي اتخصمت فيه مش على شهرها.
  // owed: شيك سلفة ارتدّ بعد ما جزء منها اتخصم — الجزء ده بقى للشخص، فمابيتحسبش عليه
  const owed = openEnd ? Money.zero() : openAdvance(c, kind, p).neg().max0(), over = (x: Money) => (openEnd ? Money.zero() : x.neg().minus(owed).max0());
  const early = over(open), earlier = over(openEnd ? open : openAdvance(c, kind, p, dayBefore(`${ym}-01`).slice(0, 7)));
  const prev = before(c, kind, p, ym, pays, books.filter((x) => !cleared(x))).minus(earlier);
  const advances = amounts(mine.filter(isAdvance)).plus(v.expenses).plus(early).minus(earlier), paid = amounts(mine.filter((x) => !isAdvance(x))).minus(amounts(back));
  return { prev, due: v.due, extras: v.extras, advances, penalty: v.penalty, paid, left: prev.plus(v.due).plus(v.extras).minus(advances).minus(v.penalty).minus(paid), advance: open.max0(), days: v.days, absent: v.absent, hours: v.hours };
}

/** gross: المستحق قبل السلفة · advance: السلفة المفتوحة دلوقتي · deduct: الخصم الافتراضي منها · net: الصافي اللي يتدفع. بالقرش */
export interface Payable { gross: Money; advance: Money; deduct: Money; net: Money }
/** أكتر خصم مسموح: رصيد السلفة أو المستحق، الأقل فيهم */
export const maxDeduct = (v: Pick<Payable, 'gross' | 'advance'>): Money => less(v.gross, v.advance);
/**
 * اللي يتدفع عن الشهر من غير ما يبقى سلفة جديدة. المستحق = الباقي في الشهر قبل السلفة، ومش أكتر من اللي للشخص فعلاً لحد دلوقتي،
 * والسلفة بتتخصم منه افتراضي زي ما كانت بتتخصم لوحدها (DEC-0132) — واللي بيدفع يقدر يقلّل الخصم ويسيب الباقي مفتوح.
 */
export function payableOf(c: Ctx, kind: PKind, p: J, ym: string, last: string, f = monthFigures(c, kind, p, ym)): Payable {
  const now = monthFigures(c, kind, p, last, true), alone = less(f.left, now.left).max0().round(2);
  if (!inBooks(c, ym)) return { gross: alone, advance: Money.zero(), deduct: Money.zero(), net: alone };
  const gross = less(f.left.plus(f.advance), now.left.plus(now.advance)).max0().round(2), advance = now.advance.round(2);
  const deduct = less(maxDeduct({ gross, advance }), gross.minus(alone)).max0();
  return { gross, advance, deduct, net: gross.minus(deduct) };
}

/** شيكات صرف ارتدّت: مستحق شهرها لسه مفتوح ويكفيها، ولا اتدفع بطريقة تانية؟ السلفة المرتدة مالهاش مستحق يتدفع مرتين */
export function stillOwed(c: Ctx, kind: PKind, p: J, bounced: J[], last: string): boolean {
  const need = new Map<string, Money>();
  for (const x of bounced) if (!x.isAdvance) {
    const ym = c.opening && dateOf(x) < c.opening.date ? dateOf(x, 'chequeBounced').slice(0, 7) : payMonth(c, x);
    need.set(ym, (need.get(ym) ?? Money.zero()).plus(String(toInt(x.amount))));
  }
  return [...need].every(([ym, amount]) => payableOf(c, kind, p, ym, last).gross.cmp(amount) >= 0);
}

export interface MonthRow {
  kind: PKind; id: string; code: string; name: string; departmentId: string; departmentName: string; supervisorId: string; supervisorName: string; /** اسم مشروعه في ملفه */ project: string; gone: boolean;
  days: number; absent: number; hours: number; prev: string; due: string; extras: string; advances: string; penalty: string; paid: string; left: string;
  /** نافذة الصرف: إجمالي المستحق قبل السلفة، ورصيد السلفة المفتوحة، والخصم الافتراضي منها، والصافي */
  gross: string; advance: string; deduct: string; payable: string;
}
const isGone = (p: J) => GONE.has(String(p.status || '').toLowerCase());
export const nameOf = (kind: PKind, p: J) => String((kind === 'equipment' ? p.name || p.typeLabel : p.name) || p.code || '');
export function monthRows(c: Ctx, ym: string, last: string): MonthRow[] {
  const dep = new Map(c.departments.map((d) => [String(d.id), String(d.name || '')])), sup = new Map(c.people.supervisor.map((x) => [x.id, String(x.name || '')]));
  const out: MonthRow[] = [];
  for (const kind of DUES_KINDS) for (const p of c.people[kind]) {
    const f = monthFigures(c, kind, p, ym), gone = isGone(p);
    if (gone && [f.prev, f.due, f.extras, f.advances, f.penalty, f.paid].every((x) => x.isZero())) continue;
    const v = payableOf(c, kind, p, ym, last, f), departmentId = String(p.departmentId || p.categoryId || '').trim(), supervisorId = kind === 'worker' || kind === 'equipment' ? String(p.supervisorId || '') : '';
    out.push({ kind, id: p.id, code: String(p.code || ''), name: nameOf(kind, p), departmentId, departmentName: dep.get(departmentId) ?? '', supervisorId, supervisorName: sup.get(supervisorId) ?? '', project: String(p.project || '').trim(), gone,
      days: f.days, absent: f.absent, hours: f.hours, prev: plain(f.prev), due: plain(f.due), extras: plain(f.extras), advances: plain(f.advances), penalty: plain(f.penalty), paid: plain(f.paid), left: plain(f.left),
      gross: plain(v.gross), advance: plain(v.advance), deduct: plain(v.deduct), payable: plain(v.net) });
  }
  return out;
}
/** «الباقي عليك» للي ليهم باقي بس؛ واللي واخد أكتر من حقه في ahead (سلف مقدّمة) */
export function monthCards(rows: MonthRow[]) {
  const sum = (f: (r: MonthRow) => Money) => plain(Money.sum(rows.map(f)));
  const of = (k: 'due' | 'extras' | 'advances' | 'penalty' | 'paid' | 'left') => (r: MonthRow) => Money.of(r[k]);
  return { due: sum((r) => of('due')(r).plus(r.extras)), advances: sum(of('advances')), penalty: sum(of('penalty')), paid: sum(of('paid')),
    left: sum((r) => of('left')(r).max0()), ahead: sum((r) => (of('left')(r).isNegative() ? of('left')(r).abs() : Money.zero())) };
}

export type MoveType = 'pay' | 'advance' | 'refund' | 'bonus' | 'penalty';
/** src: مكان السجل — الصرف وخصم الموظف بيتلغوا من هنا، والتكلفة والمصروف من شاشاتهم */
export interface MonthMove {
  id: string; rev: number; src: 'pay' | 'empPen' | 'cost' | 'expense'; type: MoveType; kind: PKind; personId: string; name: string; date: string; amount: string; item: string; notes: string; reference: string; treasuryId: string; batchId: string; batchNo: number;
  /** method: مكتوبة على الشيكات بس · bounced: تاريخ ارتداد الشيك · deducted: اللي اتخصم من السلفة مع الدفعة · fee: عمولة التحويل */
  method: string; bounced: string; deducted: string; fee: string;
}
const moveOf = (src: MonthMove['src'], type: MoveType, kind: PKind, person: J, x: J, amount: string, item: string): MonthMove => ({ id: String(x.id), rev: Number(x.rev) || 0, src, type, kind, personId: person.id, name: nameOf(kind, person),
  date: String(x.date || ''), amount, item, notes: String(x.notes || ''), reference: String(x.transferRef || ''), treasuryId: String(x.treasuryId || ''), batchId: String(x.batchId || ''), batchNo: Number(x.batchNo) || 0,
  method: String(x.method || ''), bounced: String(x.chequeBounced || ''), deducted: String(x.isAdvance ? 0 : toInt(x.advanceDeduction)), fee: String(toInt(x.bankFee)) });
const payMove = (kind: PKind, person: J, x: J) => moveOf('pay', isRefund(x) ? 'refund' : isAdvance(x) ? 'advance' : 'pay', kind, person, x, String(toInt(x.amount)), String(x.payCategory || 'دفع مستحقات'));
/** كل السجلات اللي طلع منها رقم الشهر، شخص شخص */
export function monthMoves(c: Ctx, ym: string): MonthMove[] {
  const F = monthStart(c, ym), T = monthEnd(ym), out: MonthMove[] = [];
  for (const kind of DUES_KINDS) for (const p of c.people[kind]) {
    for (const x of paymentsOf(c, kind, p.id).filter(sameBooks(c, ym))) if (payMonth(c, x) === ym) out.push(payMove(kind, p, x));
    for (const x of bonusesOf(c, kind, p.id, F, T)) out.push(moveOf('pay', 'bonus', kind, p, x, String(toInt(x.amount || x.extrasAmount)), String(x.payCategory || 'مكافأة')));
    for (const x of penaltiesOf(c, kind, p.id, F, T)) out.push(moveOf('pay', 'penalty', kind, p, x, String(toInt(x.amount)), String(x.payCategory || x.reason || 'خصم')));
    if (kind === 'employee') for (const x of employeePenaltiesOf(c, p.id, F, T)) out.push(moveOf('empPen', 'penalty', kind, p, x, String(toInt(x.amount)), String(x.reason || 'خصم')));
    for (const x of costsOf(c, kind, p.id, F, T)) out.push(moveOf('cost', 'bonus', kind, p, x, String(toInt(x.amount)), String(x.item || x.category || 'تكلفة')));
    const old = kind === 'supervisor' ? c.supExpenses.filter((e) => e && e.supervisorId === p.id && String(e.date || '') >= F && String(e.date || '') <= T) : [];
    for (const x of [...old, ...expensesOf(c, kind, p.id, F, T).filter((e) => !old.some((o) => o.id === e.id))]) out.push(moveOf('expense', 'advance', kind, p, x, String(toInt(expenseAmount(x))), String(x.item || x.category || 'مصروف')));
  }
  return out;
}
/** كشف الشهر محسوب مرة واحدة لنفس البيانات: شاشة مستحقات الشهر و«علينا» بيقروا نفس الأرقام */
export const monthSheet = (c: Ctx, ym: string, last: string) => memoResult(c, `month|${ym}|${last}`, () => { const rows = monthRows(c, ym, last); return { rows, cards: monthCards(rows), moves: monthMoves(c, ym) }; });
/** صرف ملغي (في السلة) كان على الشهر ده — بيفضل ظاهر بسببه ومابيتحسبش */
export function cancelledMoves(c: Ctx, ym: string, rows: { id: string; data: J }[]): MonthMove[] {
  const people = new Map(DUES_KINDS.flatMap((kind) => c.people[kind].map((p) => [`${kind}:${p.id}`, p] as const)));
  return rows.filter((r) => sameBooks(c, ym)(r.data) && payMonth(c, r.data) === ym).map((r) => {
    const kind = (r.data.personType || 'worker') as PKind, id = String(r.data.personId || r.data.workerId || '');
    return payMove(kind, people.get(`${kind}:${id}`) ?? { id, name: '' }, { ...signedPay(r.data), id: r.id });
  });
}
