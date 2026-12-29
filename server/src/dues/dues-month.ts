/* eslint-disable @typescript-eslint/no-explicit-any */
import { Money } from '../common/money';
import { toInt } from '../dailies/dailies-rules';
import { monthEnd } from '../gl/accruals';
import { MONTHS } from '../gl/gl-rules';
import {
  bonusesOf, costsOf, Ctx, employeeMonths, employeePenaltiesOf, employeeRow, equipmentRow, expenseAmount, expensesOf, isOpened, laborRow, openingOf, paymentsOf, penaltiesOf, PKind, supervisorStatement,
} from './dues-rules';

/**
 * مستحقات شهر واحد — فوق نفس قواعد المستحقات (dues-rules). الفرق الوحيد إن **الصرف بيتحسب على شهره** (forMonth) مش على شهر تاريخه:
 * مرتب مارس اللي اتدفع يوم 2 أبريل بيقفل مارس.
 *   الباقي = باقي سابق + المستحق + البدلات − السلف − الخصم − المدفوع
 * بعد ترحيل الافتتاحي: «الباقي السابق» لشهر القطع هو رصيد أول المدة، وأي صرف تاريخه قبل القطع محسوب جوه الرصيد ده.
 */
type J = Record<string, any>;
export const ADVANCE_ITEM = 'سلفة';
export const DUES_KINDS: PKind[] = ['employee', 'worker', 'supervisor', 'driver', 'equipment'];
const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
/** اللي ساب الشغل أو المعدة اللي خرجت: بيظهر بس لو ليه أو عليه أرقام */
const GONE = new Set(['inactive', 'resigned', 'left', 'terminated', 'retired', 'sold', 'scrapped']);

const dayBefore = (ymd: string) => new Date(Date.parse(`${ymd}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
const openMonth = (c: Ctx) => c.opening?.date.slice(0, 7) ?? '';
const amounts = (xs: J[]) => Money.sum(xs.map((x) => String(toInt(x.amount))).concat(['0']));
/** نص من غير أصفار زيادة (زي أرقام جدول المستحقات) */
export const plain = (v: Money) => v.toFixed().replace(/\.?0+$/, '') || '0';
export const monthLabel = (ym: string) => `${MONTHS[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}`;

/** آخر شهر بيتعرض ويتدفع عنه: الشهر الحالي، أو شهر القطع لو لسه ماجاش */
export const lastMonth = (c: Ctx, today: string) => { const now = today.slice(0, 7), first = openMonth(c); return first > now ? first : now; };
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
/** فلوس اتاخدت مقدّم: سلفة فوق الباقي، أو من مستحقه بس متسجّلة «سلفة» */
const isAdvance = (p: J) => !!p.isAdvance || String(p.payCategory || '').trim() === ADVANCE_ITEM;

export interface MonthFigures { prev: Money; due: Money; extras: Money; advances: Money; penalty: Money; paid: Money; left: Money; days: number; absent: number; hours: number }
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
/** اللي كان باقي قبل الشهر، والصرف محسوب على شهوره */
function before(c: Ctx, kind: PKind, p: J, ym: string, pays: J[]): Money {
  if (c.opening && openMonth(c) === ym) return openingOf(c, kind, p.id);
  const end = dayBefore(`${ym}-01`);
  if (kind === 'employee' && !isOpened(c, undefined, end)) {
    // الموظف من غير افتتاحي: شهوره اللي ليه فيها أي سجل بس
    const earned = [...employeeMonths(c, p, end, (x) => payMonth(c, x))].map((month) => { const v = movement(c, kind, p, `${month}-01`, monthEnd(month)); return v.due.plus(v.extras).minus(v.penalty).minus(v.expenses); });
    return Money.sum(earned).minus(amounts(pays.filter((x) => payMonth(c, x) < ym)));
  }
  return balanceAt(c, kind, p, end).minus(amounts(pays.filter((x) => String(x.date || '') > end && payMonth(c, x) < ym))).plus(amounts(pays.filter((x) => String(x.date || '') <= end && payMonth(c, x) >= ym)));
}
/** openEnd: من أول الشهر ومن غير نهاية (كل اللي اتسجّل لحد دلوقتي) */
export function monthFigures(c: Ctx, kind: PKind, p: J, ym: string, openEnd = false): MonthFigures {
  const pays = paymentsOf(c, kind, p.id).filter(sameBooks(c, ym));
  const mine = pays.filter((x) => (openEnd ? payMonth(c, x) >= ym : payMonth(c, x) === ym));
  const prev = before(c, kind, p, ym, pays), v = movement(c, kind, p, monthStart(c, ym), openEnd ? undefined : monthEnd(ym));
  const advances = amounts(mine.filter(isAdvance)).plus(v.expenses), paid = amounts(mine.filter((x) => !isAdvance(x)));
  return { prev, due: v.due, extras: v.extras, advances, penalty: v.penalty, paid, left: prev.plus(v.due).plus(v.extras).minus(advances).minus(v.penalty).minus(paid), days: v.days, absent: v.absent, hours: v.hours };
}
/**
 * أكتر مبلغ يتدفع عن الشهر من غير ما يبقى سلفة: الباقي فيه، ومش أكتر من اللي فاضل للشخص فعلاً لحد دلوقتي —
 * فالسلفة أو الخصم اللي بعد الشهر بيتخصم لوحده (DEC-0132). بالقرش.
 */
export function payableOf(c: Ctx, kind: PKind, p: J, ym: string, last: string, left = monthFigures(c, kind, p, ym).left): Money {
  const now = monthFigures(c, kind, p, last, true).left;
  return (left.cmp(now) <= 0 ? left : now).max0().round(2);
}

export interface MonthRow {
  kind: PKind; id: string; code: string; name: string; departmentId: string; departmentName: string; supervisorId: string; supervisorName: string; gone: boolean;
  days: number; absent: number; hours: number; prev: string; due: string; extras: string; advances: string; penalty: string; paid: string; left: string; payable: string;
}
const isGone = (p: J) => GONE.has(String(p.status || '').toLowerCase());
export const nameOf = (kind: PKind, p: J) => String((kind === 'equipment' ? p.name || p.typeLabel : p.name) || p.code || '');
export function monthRows(c: Ctx, ym: string, last: string): MonthRow[] {
  const dep = new Map(c.departments.map((d) => [String(d.id), String(d.name || '')])), sup = new Map(c.people.supervisor.map((x) => [x.id, String(x.name || '')]));
  const out: MonthRow[] = [];
  for (const kind of DUES_KINDS) for (const p of c.people[kind]) {
    const f = monthFigures(c, kind, p, ym), gone = isGone(p);
    if (gone && [f.prev, f.due, f.extras, f.advances, f.penalty, f.paid].every((x) => x.isZero())) continue;
    const departmentId = String(p.departmentId || p.categoryId || '').trim(), supervisorId = kind === 'worker' || kind === 'equipment' ? String(p.supervisorId || '') : '';
    out.push({ kind, id: p.id, code: String(p.code || ''), name: nameOf(kind, p), departmentId, departmentName: dep.get(departmentId) ?? '', supervisorId, supervisorName: sup.get(supervisorId) ?? '', gone,
      days: f.days, absent: f.absent, hours: f.hours, prev: plain(f.prev), due: plain(f.due), extras: plain(f.extras), advances: plain(f.advances), penalty: plain(f.penalty), paid: plain(f.paid), left: plain(f.left),
      payable: plain(payableOf(c, kind, p, ym, last, f.left)) });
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

export type MoveType = 'pay' | 'advance' | 'bonus' | 'penalty';
/** src: مكان السجل — الصرف وخصم الموظف بيتلغوا من هنا، والتكلفة والمصروف من شاشاتهم */
export interface MonthMove { id: string; rev: number; src: 'pay' | 'empPen' | 'cost' | 'expense'; type: MoveType; kind: PKind; personId: string; name: string; date: string; amount: string; item: string; notes: string; reference: string; treasuryId: string; batchId: string; batchNo: number }
const moveOf = (src: MonthMove['src'], type: MoveType, kind: PKind, person: J, x: J, amount: string, item: string): MonthMove => ({ id: String(x.id), rev: Number(x.rev) || 0, src, type, kind, personId: person.id, name: nameOf(kind, person),
  date: String(x.date || ''), amount, item, notes: String(x.notes || ''), reference: String(x.transferRef || ''), treasuryId: String(x.treasuryId || ''), batchId: String(x.batchId || ''), batchNo: Number(x.batchNo) || 0 });
const payMove = (kind: PKind, person: J, x: J) => moveOf('pay', isAdvance(x) ? 'advance' : 'pay', kind, person, x, String(toInt(x.amount)), String(x.payCategory || 'دفع مستحقات'));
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
/** صرف ملغي (في السلة) كان على الشهر ده — بيفضل ظاهر بسببه ومابيتحسبش */
export function cancelledMoves(c: Ctx, ym: string, rows: { id: string; data: J }[]): MonthMove[] {
  const people = new Map(DUES_KINDS.flatMap((kind) => c.people[kind].map((p) => [`${kind}:${p.id}`, p] as const)));
  return rows.filter((r) => sameBooks(c, ym)(r.data) && payMonth(c, r.data) === ym).map((r) => {
    const kind = (r.data.personType || 'worker') as PKind, id = String(r.data.personId || r.data.workerId || '');
    return payMove(kind, people.get(`${kind}:${id}`) ?? { id, name: '' }, { ...r.data, id: r.id });
  });
}
