/**
 * كشف حساب المشرف الكامل (renderSupervisorStatementPage + supervisorWageStatement): المشرف وعماله ومعداته بفلتر الفترة والمشروع.
 * الأرقام من نفس حساب جدول المستحقات (supervisorStatement)؛ فلتر المشروع = نفس الحساب على سجلات المشروع بس.
 * اختلاف مقصود عن القديمة: تجميع العمال حسب المشروع بيشمل مشاريع كل حركة (مش الحضور بس)، فمجموع المجموعات = إجمالي العمال.
 */
import { arBase } from '../common/collate';
import { Money } from '../common/money';
import { daysCredit, dayWage, newNet, toInt } from '../dailies/dailies-rules';
import { costItemText } from '../costs/cost-rules';
import {
  attOf, costsOf, costsTotal, Ctx, equipmentDailyCost, expenseAmount, expensesOf, expensesTotal, extrasTotal, isOpened, openingOf, paidTotal, penaltyTotal, supervisorStatement,
} from './dues-rules';

type J = Record<string, any>;
const NONE = 'غير محدد';
const text = (v: unknown) => String(v ?? '').trim();
const num = (v: string | number) => Money.of(String(v)).toFixed().replace(/\.?0+$/, '') || '0';
const sum = (xs: (string | number)[]) => num(Money.sum(['0', ...xs.map(String)]).toFixed());
const minus = (a: string | number, ...b: (string | number)[]) => num(b.reduce<Money>((r, x) => r.minus(String(x)), Money.of(String(a))).toFixed());
const inRange = (d: unknown, F?: string, T?: string) => !(F && String(d || '') < F) && !(T && String(d || '') > T);
const byDate = (a: J, b: J) => String(a.date || '').localeCompare(String(b.date || ''));
/** نفس البيانات بالسجلات اللي مشروعها بيعدّي الشرط بس */
const scope = (c: Ctx, keep: (x: J) => boolean, keepOpening = false): Ctx => {
  const f = (xs: J[]) => xs.filter((x) => x && keep(x));
  // رصيد أول المدة مالوش مشروع: بيتحسب تحت «غير محدد» بس
  const opening = c.opening && !keepOpening ? { ...c.opening, balances: new Map<string, string>() } : c.opening;
  return { ...c, opening, att: f(c.att), pays: f(c.pays), costs: f(c.costs), expenses: f(c.expenses), supExpenses: f(c.supExpenses), eqDaily: f(c.eqDaily) };
};
const absentDays = (list: J[]) => new Set(list.filter((a) => String(a.status || '').toLowerCase() === 'absent').map((a) => a.date || '')).size;

const MONEY = ['baseDue', 'extras', 'bonus', 'costs', 'due', 'penalty', 'expenses', 'paid', 'opening', 'bal'] as const;
type Totals = Record<(typeof MONEY)[number], string>;
const totalsOf = (rows: Totals[]) => Object.fromEntries(MONEY.map((k) => [k, sum(rows.map((r) => r[k]))])) as Totals;

function workerLine(c: Ctx, w: J, from?: string, T?: string) {
  const opened = isOpened(c, from, T), F = opened ? c.opening!.date : from, opening = opened ? num(openingOf(c, 'worker', w.id).toFixed()) : '0';
  const list = attOf(c, 'worker', w.id, F, T);
  const baseDue = sum(list.map((a) => newNet(a, w, c.flags.get(a.id) || []).net));
  const extras = extrasTotal(c, 'worker', w.id, F, T), costs = costsTotal(c, 'worker', w.id, F, T);
  const paid = paidTotal(c, 'worker', w.id, F, T), penalty = penaltyTotal(c, 'worker', w.id, F, T), expenses = expensesTotal(c, 'worker', w.id, F, T);
  const due = sum([baseDue, extras]);
  return {
    id: w.id, code: w.code || '', name: w.name || '', dailyWage: num(toInt(w.dailyWage)),
    days: Math.round(list.reduce((s, a) => s + daysCredit(a), 0) * 100) / 100, absent: absentDays(list),
    baseDue, extras: num(extras), bonus: minus(extras, costs), costs: num(costs), due, penalty: num(penalty), expenses: num(expenses), paid: num(paid), opening, bal: minus(sum([opening, due]), penalty, expenses, paid),
  };
}

/** العمال حسب المشروع / الموقع: كل حركة للعامل (حضور وصرف وخصم وتكلفة ومصروف) تحت مشروعها */
function projectGroups(c: Ctx, workers: J[], from?: string, T?: string) {
  const opened = isOpened(c, from, T), F = opened ? c.opening!.date : from;
  const keyOf = (x: J) => text(x.project) || NONE;
  const keys = new Set<string>();
  const mine = workers.map((w) => {
    const own = new Set<string>();
    const add = (xs: J[]) => { for (const x of xs) if (x && inRange(x.date, F, T)) own.add(keyOf(x)); };
    add(attOf(c, 'worker', w.id, F, T));
    add(c.pays.filter((p) => p.workerId === w.id || (p.personType === 'worker' && p.personId === w.id)));
    add(costsOf(c, 'worker', w.id, F, T));
    add(expensesOf(c, 'worker', w.id, F, T));
    if (!own.size || (opened && !openingOf(c, 'worker', w.id).isZero())) own.add(NONE);
    own.forEach((k) => keys.add(k));
    return { w, own };
  });
  return [...keys].sort((a, b) => (a === NONE ? 1 : b === NONE ? -1 : arBase(a, b))).map((project) => {
    const sc = scope(c, (x) => keyOf(x) === project, project === NONE);
    const rows = mine.filter((m) => m.own.has(project)).map((m) => workerLine(sc, m.w, from, T));
    return { project, days: Math.round(rows.reduce((s, r) => s + r.days, 0) * 100) / 100, rows, totals: totalsOf(rows) };
  });
}

/** أيام فيها أكتر من سجل حضور محسوب (attendanceMultiSiteDays القديمة): المشرف وكل عماله، بالفترة ومن غير فلتر المشروع */
function multiSiteDays(c: Ctx, s: J, F?: string, T?: string) {
  const people = [{ kind: 'supervisor' as const, p: s, name: `${s.name || ''} (المشرف)` },
    ...c.people.worker.filter((w) => w.supervisorId === s.id).map((p) => ({ kind: 'worker' as const, p, name: String(p.name || '') }))];
  return people.flatMap(({ kind, p, name }) => {
    const byDay = new Map<string, J[]>();
    for (const a of attOf(c, kind, p.id, F, T)) if (a.date && daysCredit(a) > 0) byDay.set(a.date, [...(byDay.get(a.date) || []), a]);
    return [...byDay].filter(([, xs]) => xs.length > 1).map(([date, xs]) => ({
      date, name, sites: xs.map((a) => text(a.project) || text(a.site) || NONE).sort(arBase),
      days: Math.round(xs.reduce((n, a) => n + daysCredit(a), 0) * 100) / 100,
    }));
  }).sort((a, b) => a.date.localeCompare(b.date) || arBase(a.name, b.name));
}

export function supervisorFullStatement(all: Ctx, s: J, from?: string, T?: string, project = '') {
  const P = text(project);
  const c = P ? scope(all, (x) => text(x.project) === P) : all;
  const st = supervisorStatement(c, s, from, T);
  // «كل المدة» بعد الافتتاحي: رصيد أول المدة + الحركة من تاريخ القطع
  const opened = isOpened(c, from, T), F = opened ? c.opening!.date : from;
  // لما تتحدد فترة أو مشروع: العمال اللي اشتغلوا فيها بس (زي القديمة)
  const active = !!(from || T || P);
  const workers = all.people.worker.filter((w) => w.supervisorId === s.id)
    .filter((w) => !active || attOf(c, 'worker', w.id, F, T).some((a) => daysCredit(a) > 0) || (opened && !openingOf(c, 'worker', w.id).isZero()))
    .sort((a, b) => arBase(a.name || '', b.name || ''));
  const rows = workers.map((w) => workerLine(c, w, from, T));
  const wt = totalsOf(rows);
  const own = {
    days: st.ownDays, baseDue: num(st.ownBaseDue), extras: num(st.ownExtras), bonus: minus(st.ownExtras, st.ownCosts), costs: num(st.ownCosts), due: num(st.ownDue),
    penalty: num(st.ownPenalty), expenses: num(st.ownExpenses), paid: num(st.ownPaid), opening: num(st.ownOpening), bal: num(st.ownBal),
  };
  const equipment = { cost: num(st.equipCost), paid: num(st.equipPaid), opening: num(st.equipOpening), bal: num(st.equipBal) };
  const opening = sum([wt.opening, own.opening, equipment.opening]);
  const due = sum([wt.due, own.due, equipment.cost]), penalty = sum([wt.penalty, own.penalty]), expenses = sum([wt.expenses, own.expenses]), paid = sum([wt.paid, own.paid, equipment.paid]);

  const eqById = new Map(all.people.equipment.filter((q) => q.supervisorId === s.id).map((q) => [q.id, q]));
  const equipmentLogs = c.eqDaily.filter((d) => eqById.has(d.equipmentId) && inRange(d.date, F, T)).sort(byDate).map((d) => {
    const q = eqById.get(d.equipmentId) as J;
    return { date: d.date || '', name: q.name || q.code || '', code: q.code || '', project: text(d.project), days: Number(d.days) || 0, hours: Number(d.hours) || 0, fuel: Number(d.fuelLiters) || 0, cost: num(equipmentDailyCost(d, q)) };
  });
  const ownLogs = attOf(c, 'supervisor', s.id, F, T).slice().sort(byDate).map((a) => ({
    date: a.date || '', status: a.status || 'present', days: daysCredit(a), wage: num(dayWage(a, s)), deduction: num(toInt(a.deduction)),
    net: num(newNet(a, s, c.flags.get(a.id) || []).net), project: text(a.project),
  }));
  // مصاريف المشرف: سجلات supervisorExpenses القديمة + المصروفات الموحّدة من غير تكرار (نفس قاعدة الحساب)
  const legacy = c.supExpenses.filter((e) => e && e.supervisorId === s.id && inRange(e.date, F, T));
  const unified = expensesOf(c, 'supervisor', s.id, F, T).filter((e) => e.personKind === 'supervisor' && !legacy.some((x) => x.id === e.id));
  const expenseList = [...legacy, ...unified].sort(byDate).map((e) => ({
    date: e.date || '', type: text(e.item || e.type), amount: num(expenseAmount(e)), project: text(e.project),
    notes: [Array.isArray(e.lines) ? e.lines.map((l: J) => `${text(l.item)}: ${num(toInt(l.amount))}`).join(' · ') : '', text(e.notes)].filter(Boolean).join(' — '),
  }));
  const costList = [{ kind: 'supervisor' as const, p: s }, ...all.people.worker.filter((w) => w.supervisorId === s.id).map((p) => ({ kind: 'worker' as const, p }))]
    .flatMap(({ kind, p }) => costsOf(c, kind, p.id, F, T).map((x) => ({ date: x.date || '', name: p.name || '', item: costItemText(x, (n) => num(n)), project: text(x.project), notes: text(x.notes), amount: num(toInt(x.amount)) })))
    .sort(byDate);

  const projects = new Set<string>();
  for (const xs of [all.att, all.eqDaily, all.costs, all.pays, all.expenses]) for (const x of xs) if (x && text(x.project)) projects.add(text(x.project));

  return {
    supervisor: { id: s.id, code: s.code || '', name: s.name || '', dailyWage: num(toInt(s.dailyWage)) },
    projects: [...projects].sort(arBase),
    workerCount: rows.length, days: Math.round((rows.reduce((a, r) => a + r.days, 0) + st.ownDays) * 100) / 100,
    workers: wt, own, equipment,
    total: {
      baseDue: sum([wt.baseDue, own.baseDue, equipment.cost]), bonus: sum([wt.bonus, own.bonus]), costs: sum([wt.costs, own.costs]),
      due, penalty, expenses, paid, opening, bal: minus(sum([opening, due]), penalty, expenses, paid),
    },
    openingDate: opened ? c.opening!.date : '',
    groups: projectGroups(c, workers, from, T),
    ownLogs, equipmentLogs, expenses: expenseList, costs: costList,
    multiSite: multiSiteDays(all, s, F, T),
  };
}
