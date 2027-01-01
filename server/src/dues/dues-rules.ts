import { arBase } from '../common/collate';
/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * 8.6.3 — قواعد المستحقات والصرف: نقل حرفي من الواجهة القديمة (renderer/core/helpers.js، وpages-worker-dues.js) — DEC-0137.
 * كل رقم «قديم» بنفس دوال القديمة بالظبط (toInt لكل مبلغ — المرجع لتقرير الفرق، phase84.js)، و«المستحق» و«المتبقي» كمان بالحساب
 * الجديد للأيام (DEC-0129/0130: newNet بـ Money، واليوميات المعلّمة صفر لحد قرار المراجعة — DEC-0133). باقي البنود (البدلات والتكاليف
 * والمصاريف والمدفوع والخصومات) واحدة في الحسابين.
 */
import { deepFreeze } from '../common/coalesce';
import { bucket } from '../common/indexed';
import type { PersonOpening } from '../common/person-opening';
import { Money } from '../common/money';
import { attPersonId, attType, daysCredit, DKind, Flag, legacyNet, newNet, round2, toInt } from '../dailies/dailies-rules';
import { idleAt, idleKey, IdlePercent, salaryModeAt, workDaysAt } from '../common/work-rules';
import { newCost } from '../equipment/equipment-rules';

type J = Record<string, any>;
export type PKind = 'worker' | 'supervisor' | 'driver' | 'employee' | 'equipment';
export interface Ctx {
  people: { worker: J[]; supervisor: J[]; driver: J[]; employee: J[]; equipment: J[] };
  att: J[]; empAtt: J[]; pays: J[]; empPens: J[]; costs: J[]; expenses: J[]; supExpenses: J[]; eqDaily: J[]; payroll: J[];
  settings: J; flags: Map<string, Flag[]>; departments: J[]; idlePercent?: IdlePercent;
  /** رصيد أول المدة من القيد الافتتاحي المرحَّل (null / مش موجود = لسه مفيش افتتاحي، والحساب من أول البيانات) */
  opening?: PersonOpening | null;
}
const m = (v: Money) => v.toFixed().replace(/\.?0+$/, '') || '0';
const inRange = (d: unknown, F?: string, T?: string) => !(F && String(d || '') < F) && !(T && String(d || '') > T);
const sumInt = (xs: J[], f: (x: J) => unknown) => toInt(xs.reduce((s, x) => s + toInt(f(x)), 0));
const getP = (c: Ctx, k: PKind, id: string) => c.people[k].find((x) => x.id === id);
/**
 * الرصيد التراكمي (من غير «من») بعد ترحيل الافتتاحي = رصيد أول المدة + حركة الشخص من تاريخ القطع؛ اللي قبله مغطّى بالافتتاحي ومابيتعدّش.
 * الفترة اللي ليها بداية بتفضل حركة الفترة بس، ولحد تاريخ قبل القطع بتفضل من السجلات القديمة.
 */
export const isOpened = (c: Ctx, F?: string, T?: string): boolean => !!c.opening && !F && (!T || T >= c.opening.date);
export const openingOf = (c: Ctx, kind: PKind, id: string): Money => Money.of(c.opening?.balances.get(`${kind}:${id}`) ?? '0');
/** الصف بعد رصيد أول المدة: عمود لوحده، والمتبقي شامله */
function withOpening(c: Ctx, kind: PKind, r: DuesRow): DuesRow {
  const o = openingOf(c, kind, r.id), bal = Money.of(String(r.bal)).plus(o);
  return { ...r, opening: m(o), bal: m(bal), legacyBal: toInt(r.legacyBal + Number(m(o))), paidBadge: badge(m(Money.of(String(r.due)).plus(o)), r.paid, m(bal)) };
}
// 11.8: سجلات الشخص من فهرس (مرة واحدة لكل سياق) — وبعدها نفس الشرط الأصلي بالظبط، فالنتيجة زي المسح الكامل
const attFor = (c: Ctx, id: string) => bucket(c.att, 'person', (a: J) => (a ? [a.workerId || a.personId, attPersonId(a)] : []), id);
const paysFor = (c: Ctx, id: string) => bucket(c.pays, 'person', (p: J) => (p ? [p.workerId, p.personId] : []), id);
const costsFor = (c: Ctx, id: string) => bucket(c.costs, 'person', (x: J) => (x ? [x.personId] : []), id);
const expensesFor = (c: Ctx, id: string) => bucket(c.expenses, 'person', (e: J) => (e ? [e.personId, e.equipmentId] : []), id);
const byEmployee = (xs: J[], id: string) => bucket(xs, 'employee', (x: J) => (x ? [x.employeeId] : []), id);
const eqDailyFor = (c: Ctx, id: string) => bucket(c.eqDaily, 'equipment', (d: J) => (d ? [d.equipmentId] : []), id);
/**
 * 11.8: الشهور (YYYY-MM) اللي فيها أي سجل للشخص (يوميات، صرف وخصومات ومكافآت، تكاليف، مصروفات، يوميات معدة) — للاستحقاق الشهري: الشهر اللي
 * مفيهوش ولا سجل مستحقه صفر أكيد (كل البنود بتتفلتر بتاريخ جوه الشهر)، فبيتخطّى. الموظف null (مستحقه من الراتب حتى من غير سجلات).
 */
export function personMonths(c: Ctx, kind: PKind, id: string): Set<string> | null {
  if (kind === 'employee') return null;
  const out = new Set<string>();
  const add = (xs: J[]) => { for (const x of xs) if (x && x.date) out.add(String(x.date).slice(0, 7)); };
  add(paysFor(c, id)); add(costsFor(c, id)); add(expensesFor(c, id));
  if (kind === 'equipment') add(eqDailyFor(c, id)); else add(attFor(c, id));
  if (kind === 'supervisor') add(c.supExpenses.filter((e) => e && e.supervisorId === id));
  return out;
}

// ---------------- isActualPayment / isBonusEntitlement (helpers.js:4103)
export function isActualPayment(p: J): boolean {
  if (!p) return false;
  const t = String(p.type || 'pay');
  if (t === 'penalty' || t === 'deduction' || t === 'bonus' || t === 'allowance') return false;
  if (p.status === 'accrued') return false;
  return true;
}
/** فلوس رجعت من الشخص (استرداد سلفة، أو زيادة كان واخدها): متخزنة بالموجب، وبتتحسب بالسالب في كل أرقام المدفوع والسلفة */
export const isRefund = (p: J): boolean => p?.type === 'refund';
export const signedPay = (p: J): J => (isRefund(p) ? { ...p, amount: -toInt(p.amount) } : p);
export const isBonusEntitlement = (p: J) => !!p && (String(p.type || '') === 'bonus' || String(p.type || '') === 'allowance');
const isPenalty = (p: J) => p.type === 'penalty' || p.type === 'deduction';
/** الصرف بتاع الشخص: العامل بـ workerId أو (personType عامل وpersonId) — paymentBelongsToWorker؛ والباقي بالنوع والمعرّف */
function belongs(p: J, kind: PKind, id: string): boolean {
  if (!p || !id) return false;
  if (kind === 'worker') return p.workerId === id || (p.personType === 'worker' && p.personId === id);
  return p.personType === kind && p.personId === id;
}

// ---------------- اليوميات في الفترة
export function attOf(c: Ctx, kind: DKind, id: string, F?: string, T?: string): J[] {
  const pp = { worker: c.people.worker, supervisor: c.people.supervisor, driver: c.people.driver };
  return attFor(c, id).filter((a) => {
    if (attType(a, pp) !== kind) return false;
    if (kind === 'worker' ? (a.workerId || a.personId) !== id : attPersonId(a) !== id) return false;
    return inRange(a.date, F, T);
  });
}
const daysOf = (list: J[]) => Math.round(list.reduce((s, a) => s + daysCredit(a), 0) * 100) / 100;
const absentOf = (list: J[]) => new Set(list.filter((a) => String(a.status || '').toLowerCase() === 'absent').map((a) => a.date || '')).size;
/** أجر الأيام: القديم (toInt(Σ attendanceNetPay)) والجديد (Σ newNet) */
function dayDue(c: Ctx, list: J[], owner: J | undefined): { legacy: number; next: Money } {
  return {
    legacy: toInt(list.reduce((s, a) => s + legacyNet(a, owner), 0)),
    next: Money.sum(list.map((a) => newNet(a, owner, c.flags.get(a.id) || []).net)),
  };
}

/** 11.8: يوميات الشخص في الفترة وأجرها — مرة واحدة لكل (سياق، نوع، شخص، فترة): العامل بيتحسب في جدول العمال وتاني في كشف مشرفه */
const ATT_DUE = new WeakMap<Ctx, Map<string, { list: J[]; base: { legacy: number; next: Money } }>>();
function attDue(c: Ctx, kind: DKind, p: J, F?: string, T?: string) {
  let m = ATT_DUE.get(c);
  if (!m) ATT_DUE.set(c, (m = new Map()));
  const k = `${kind}|${p.id}|${F ?? ''}|${T ?? ''}`;
  let r = m.get(k);
  if (!r) {
    const list = attOf(c, kind, p.id, F, T);
    // نفس السجلات (بنفس الترتيب) = نفس المستحق — فالفترات اللي بتختار نفس الأيام بتتحسب مرة (زي «لحد النهارده» و«من غير نهاية»)
    const byList = `${kind}|${p.id}#${list.map((a) => a.id).join(',')}`;
    const same = m.get(byList);
    r = { list, base: same ? same.base : dayDueAcross(c, kind, p, list) };
    if (!same) m.set(byList, r);
    m.set(k, r);
  }
  return r;
}

/**
 * 12.5ج (D-0025): أجر الأيام بيتساب زي ما هو بين نسخ البيانات لو صاحبها وسجلاتها (بالهوية، بنفس الترتيب) وأسباب مراجعتها هي هي.
 * الصفوف ثابتة الهوية لحد ما تتغير (stableMap في duesCtx)، فأي تعديل بيغيّر المدخلات ويتحسب من جديد.
 */
const DAY_DUE = new Map<string, { deps: unknown[]; v: { legacy: number; next: Money } }>();
function dayDueAcross(c: Ctx, kind: DKind, p: J, list: J[]): { legacy: number; next: Money } {
  const deps: unknown[] = [p];
  for (const a of list) deps.push(a, (c.flags.get(a.id) || []).join(','));
  const k = `${kind}|${p.id}#${list.map((a) => a.id).join(',')}`;
  const hit = DAY_DUE.get(k);
  if (hit && sameList(hit.deps, deps)) { DAY_DUE.delete(k); DAY_DUE.set(k, hit); return hit.v; }
  const v = dayDue(c, list, p);
  DAY_DUE.set(k, { deps, v });
  if (DAY_DUE.size > ACROSS_MAX) DAY_DUE.delete(DAY_DUE.keys().next().value as string);
  return v;
}
const ACROSS_MAX = 20000;
const sameList = (a: unknown[], b: unknown[]) => a.length === b.length && a.every((x, i) => x === b[i]);

// ---------------- المدفوع والخصم والبدلات والتكاليف والمصاريف
/** المدفوع في فترة: الشيك المرتد بيتعدّ يوم إصداره وبيرجع يوم ارتداده (chequeBounced — إشعار الشيك هو اللي بيكتبه)، زي قيوده بالظبط */
const paidIn = (xs: J[], F?: string, T?: string) => toInt(sumInt(xs.filter((p) => inRange(p.date, F, T)), (p) => p.amount) - sumInt(xs.filter((p) => p.chequeBounced && inRange(p.chequeBounced, F, T)), (p) => p.amount));
export const paidTotal = (c: Ctx, kind: PKind, id: string, F?: string, T?: string) => paidIn(paysFor(c, id).filter((p) => belongs(p, kind, id) && isActualPayment(p)), F, T);
export const penaltiesOf = (c: Ctx, kind: PKind, id: string, F?: string, T?: string) => paysFor(c, id).filter((p) => belongs(p, kind, id) && isPenalty(p) && inRange(p.date, F, T));
export const penaltyTotal = (c: Ctx, kind: PKind, id: string, F?: string, T?: string) => sumInt(penaltiesOf(c, kind, id, F, T), (p) => p.amount);
export const employeePenaltiesOf = (c: Ctx, id: string, F?: string, T?: string) => byEmployee(c.empPens, id).filter((p) => p.employeeId === id && inRange(p.date, F, T));
export const employeePenaltyTotal = (c: Ctx, id: string, F?: string, T?: string) => sumInt(employeePenaltiesOf(c, id, F, T), (p) => p.amount);
export const costsOf = (c: Ctx, kind: PKind, id: string, F?: string, T?: string) => costsFor(c, id).filter((x) => x && x.personKind === kind && x.personId === id && inRange(x.date, F, T)).sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')));
export const costsTotal = (c: Ctx, kind: PKind, id: string, F?: string, T?: string) => sumInt(costsOf(c, kind, id, F, T), (x) => x.amount);
/** البدلات والمكافآت المستحقة للشخص (bonus/allowance) */
export function bonusesOf(c: Ctx, kind: PKind, id: string, F?: string, T?: string): J[] {
  return paysFor(c, id).filter((p) => {
    if (!isBonusEntitlement(p)) return false;
    const pt = p.personType || (p.workerId ? 'worker' : '');
    const pid = p.personId || p.workerId || '';
    if (kind === 'worker') { if (!(pt === 'worker' || (!p.personType && p.workerId))) return false; if (pid !== id && p.workerId !== id) return false; }
    else if (pt !== kind || pid !== id) return false;
    return inRange(p.date, F, T);
  });
}
/** personExtrasTotal: التكاليف + المكافآت المستحقة (bonus/allowance) */
export function extrasTotal(c: Ctx, kind: PKind, id: string, F?: string, T?: string): number {
  return toInt(costsTotal(c, kind, id, F, T) + bonusesOf(c, kind, id, F, T).reduce((s, p) => s + toInt(p.amount || p.extrasAmount), 0));
}
/** personExpensesList */
export function expensesOf(c: Ctx, kind: PKind, id: string, F?: string, T?: string): J[] {
  return expensesFor(c, id).filter((e) => {
    if (!e) return false;
    const pid = e.personId || e.equipmentId || '';
    if (!(pid === id || e.equipmentId === id)) return false;
    const ek = e.personKind || (e.equipmentId ? 'equipment' : '');
    if (kind && ek && ek !== kind) return false;
    return inRange(e.date, F, T);
  });
}
/** مبلغ المصروف: سطور، أو مبالغ بالبند، أو المبلغ */
export function expenseAmount(e: J): number {
  if (Array.isArray(e.lines) && e.lines.length) return e.lines.reduce((a: number, l: J) => a + toInt(l.amount), 0);
  if (e.amounts && typeof e.amounts === 'object') return Object.keys(e.amounts).reduce((a, k) => a + toInt(e.amounts[k]), 0);
  return toInt(e.amount || e.total || 0);
}
/** personExpensesTotal */
export function expensesTotal(c: Ctx, kind: PKind, id: string, F?: string, T?: string): number {
  return toInt(expensesOf(c, kind, id, F, T).reduce((s, e) => s + expenseAmount(e), 0));
}
/** 13م.4أ (صفحة الشخص، personFinData): سجل الصرف والاستلام الفعلي للشخص في الفترة، الأحدث الأول */
export function paymentsOf(c: Ctx, kind: PKind, id: string, F?: string, T?: string): J[] {
  return paysFor(c, id).filter((p) => belongs(p, kind, id) && isActualPayment(p) && inRange(p.date, F, T)).sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
}
/** personUnpaidBonuses (للنافذة) */
export function unpaidBonuses(c: Ctx, kind: PKind, id: string): J[] {
  return paysFor(c, id).filter((p) => {
    if (!isBonusEntitlement(p) || p.status === 'paid') return false;
    const pt = p.personType || (p.workerId ? 'worker' : '');
    const pid = p.personId || p.workerId || '';
    if (kind === 'worker') { if (!(pt === 'worker' || (!p.personType && p.workerId))) return false; if (pid !== id && p.workerId !== id) return false; }
    else if (pt !== kind || pid !== id) return false;
    return toInt(p.amount || p.extrasAmount) > 0;
  }).sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')));
}

// ---------------- المعدات (تكلفة معدات المشرف)
export function equipmentDailyCost(log: J, eq: J | undefined): number {
  if (!log) return 0;
  let days = Number(log.days); if (!Number.isFinite(days) || days < 0) days = 0;
  let hours = Number(log.hours); if (!Number.isFinite(hours) || hours < 0) hours = 0;
  if (log.cost != null && log.cost !== '' && Number.isFinite(Number(log.cost))) return toInt(log.cost);
  const dailyRate = toInt(log.dailyCost != null ? log.dailyCost : eq && eq.dailyCost);
  const hourRate = toInt(log.hourlyCost != null ? log.hourlyCost : eq && (eq.hourlyCost || eq.hourRate));
  let total = 0;
  if (days > 0 && dailyRate > 0) total += round2(days * dailyRate);
  else if (hours > 0 && hourRate > 0) total += round2(hours * hourRate);
  else if (days > 0 && hourRate > 0) total += round2(days * 8 * hourRate);
  else if (hours > 0 && dailyRate > 0) total += round2((hours / 8) * dailyRate);
  const fuel = Number(log.fuelLiters) || 0;
  const fuelPrice = toInt(log.fuelPrice != null && log.fuelPrice !== '' ? log.fuelPrice : eq && (eq.fuelPrice != null && eq.fuelPrice !== '' ? eq.fuelPrice : eq.fuelPricePerLiter));
  if (fuel > 0 && fuelPrice > 0) total += round2(fuel * fuelPrice);
  return toInt(total);
}

// ---------------- الموظف (employeeDueAmount، helpers.js:5024)
function ymd(s: string): [number, number] | null { const x = String(s || '').match(/^(\d{4})-(\d{1,2})-(\d{1,2})/); return x ? [Number(x[1]), Number(x[2])] : null; }
export function monthsInRange(from?: string, to?: string): number {
  if (!from || !to) return 1;
  const a = ymd(from), b = ymd(to);
  if (!a || !b || to.slice(0, 10) < from.slice(0, 10)) return 1;
  return (b[0] - a[0]) * 12 + (b[1] - a[1]) + 1;
}
export function employeeDue(c: Ctx, e: J | undefined, F?: string, T?: string): number {
  if (!e) return 0;
  const legacy = byEmployee(c.payroll, e.id).filter((p) => {
    if (p.employeeId !== e.id) return false;
    if (F || T) {
      const ym = p.year != null && p.month != null ? `${p.year}-${String(p.month).padStart(2, '0')}` : '';
      if (ym) { if (F && ym < String(F).slice(0, 7)) return false; if (T && ym > String(T).slice(0, 7)) return false; }
    }
    return true;
  });
  const legacySum = toInt(legacy.reduce((s, p) => s + toInt(p.netSalary || p.net || p.paid), 0));
  if (legacySum) return legacySum;
  const salary = toInt(e.salary || e.basicSalary);
  if (!salary) return 0;
  let f = F, t = T;
  const hire = String(e.hireDate || '').slice(0, 10), res = String(e.resignedAt || '').slice(0, 10);
  if (f && t) { if (hire && hire > f) f = hire; if (res && res < t) t = res; if (f > t) return 0; }
  let due = salary * monthsInRange(f, t);
  // طريقة الخصم وأيام الشهر حسب يوم الغياب نفسه (تاريخ السريان): تغيير الإعداد مابيغيّرش غياب شهور قبله
  const deducted = empAtt(c, e.id, f, t).filter((a) => salaryModeAt(c.settings, a.date) === 'deductAbsence');
  if (deducted.length) {
    const byRate = new Map<number, J[]>();
    for (const a of deducted) { const w = workDaysAt(c.settings, a.date); byRate.set(w, [...(byRate.get(w) ?? []), a]); }
    due = Math.max(0, due - round2([...byRate].reduce((s, [wdm, list]) => s + (salary / wdm) * absentOf(list), 0)));
  }
  return round2(due);
}
const empAtt = (c: Ctx, id: string, F?: string, T?: string) => byEmployee(c.empAtt, id).filter((a) => a.employeeId === id && inRange(a.date, F, T));
export function empDays(c: Ctx, id: string, F?: string, T?: string): number {
  let d = 0;
  empAtt(c, id, F, T).forEach((a) => { const st = String(a.status || 'present').toLowerCase(); if (st === 'absent' || st === 'holiday') return; d += daysCredit(a); });
  return Math.round(d * 100) / 100;
}
export const empAbsent = (c: Ctx, id: string, F?: string, T?: string) => absentOf(empAtt(c, id, F, T));
/** الراتب المسجّل (سقف دفع الراتب — getPersonConfiguredSalary) */
export function configuredSalary(c: Ctx, kind: PKind, id: string): number { const p = getP(c, kind, id); if (!p) return 0; const s = toInt(p.salary != null ? p.salary : p.basicSalary); return s > 0 ? s : 0; }

// ---------------- صفوف الجداول
export interface Bal { legacy: number; next: string }
export interface DuesRow { id: string; code: string; name: string; [k: string]: any }
const badge = (due: number | string, paid: number, bal: number | string) => {
  const d = Number(due), b = Number(bal);
  return (paid > 0 && b <= 0) || (d > 0 && b <= 0 && paid >= d);
};
/** صف عامل أو سواق (renderDuesWorkers / renderDuesDrivers + workerBalance / driverBalance) */
function laborRowCalc(c: Ctx, kind: 'worker' | 'driver', p: J, F?: string, T?: string, supName = ''): DuesRow {
  const { list, base } = attDue(c, kind, p, F, T);
  const extras = extrasTotal(c, kind, p.id, F, T), paid = paidTotal(c, kind, p.id, F, T), penalty = penaltyTotal(c, kind, p.id, F, T), expenses = expensesTotal(c, kind, p.id, F, T);
  const legacyDue = toInt(base.legacy + extras), legacyBal = toInt(base.legacy + extras - paid - penalty - expenses);
  const due = base.next.plus(String(extras)), bal = due.minus(String(paid)).minus(String(penalty)).minus(String(expenses));
  return { id: p.id, code: p.code || '', name: p.name || '', supervisorName: supName, dailyWage: p.dailyWage ?? null, days: daysOf(list), absent: kind === 'worker' ? toInt(absentOf(list)) : 0,
    extras, penalty, expenses, paid, baseDue: m(base.next), due: m(due), bal: m(bal), legacyBaseDue: base.legacy, legacyDue, legacyBal, paidBadge: badge(m(due), paid, m(bal)) };
}
/** صف موظف (renderDuesEmployees): الخصم = employeePenalties + خصومات workerPayments للموظف */
function employeeRowCalc(c: Ctx, e: J, F?: string, T?: string, deptName = '', salaryTo = T): DuesRow {
  const base = F && salaryTo && salaryTo < F ? 0 : employeeDue(c, e, F, salaryTo);
  const paid = paidTotal(c, 'employee', e.id, F, T);
  const penalty = toInt(employeePenaltyTotal(c, e.id, F, T) + penaltyTotal(c, 'employee', e.id, F, T));
  const extras = extrasTotal(c, 'employee', e.id, F, T), expenses = expensesTotal(c, 'employee', e.id, F, T);
  const due = toInt(base + extras), bal = toInt(due - paid - penalty - expenses);
  return { id: e.id, code: e.code || '', name: e.name || '', departmentName: deptName, salary: e.salary ?? null, days: empDays(c, e.id, F, T), absent: empAbsent(c, e.id, F, T),
    extras, penalty, expenses, paid, baseDue: String(base), due: String(due), bal: String(bal), legacyBaseDue: base, legacyDue: due, legacyBal: bal, paidBadge: badge(due, paid, bal) };
}
/** كشف المشرف من غير مشروع (supervisorWageStatement، helpers.js:2119) — بالحساب القديم والجديد */
function supervisorStatementCalc(c: Ctx, s: J, from?: string, T?: string, ownOnly = false) {
  const opened = isOpened(c, from, T), F = opened ? c.opening!.date : from, whole = !(from || T);
  const openOf = (kind: PKind, id: string) => (opened ? openingOf(c, kind, id) : Money.zero());
  // ownOnly (11.8): أرقام المشرف نفسه بس (own*) — مابتعتمدش على عماله، فبنتخطّى حساب العمال (الاستحقاق والمطابقة)
  const workers = ownOnly ? [] : c.people.worker.filter((w) => w.supervisorId === s.id).sort((a, b) => arBase(a.name || '', b.name || ''));
  const rows = workers.map((w) => {
    const { list, base } = attDue(c, 'worker', w, F, T);
    const extras = extrasTotal(c, 'worker', w.id, F, T), costs = costsTotal(c, 'worker', w.id, F, T);
    const paid = paidTotal(c, 'worker', w.id, F, T), penalty = penaltyTotal(c, 'worker', w.id, F, T), expenses = expensesTotal(c, 'worker', w.id, F, T);
    return { id: w.id, days: daysOf(list), base, extras, costs, paid, penalty, expenses, open: openOf('worker', w.id) };
  }).filter((r) => whole || r.days > 0 || r.base.legacy > 0 || !r.open.isZero());
  const sum = (f: (r: (typeof rows)[number]) => number) => toInt(rows.reduce((a, r) => a + (Number(f(r)) || 0), 0));
  const wBaseL = sum((r) => r.base.legacy), wBaseN = Money.sum(rows.map((r) => r.base.next.toFixed()));
  const wExtras = sum((r) => r.extras), wCosts = sum((r) => r.costs), wPaid = sum((r) => r.paid), wPen = sum((r) => r.penalty), wExp = sum((r) => r.expenses);
  const wDueL = sum((r) => toInt(r.base.legacy + r.extras));
  const wDueN = wBaseN.plus(String(wExtras));
  const { list: own, base: ownBase } = attDue(c, 'supervisor', s, F, T);
  const ownExtras = extrasTotal(c, 'supervisor', s.id, F, T), ownCosts = costsTotal(c, 'supervisor', s.id, F, T);
  const ownPaid = paidTotal(c, 'supervisor', s.id, F, T), ownPen = penaltyTotal(c, 'supervisor', s.id, F, T);
  const legacySup = c.supExpenses.filter((e) => e && e.supervisorId === s.id && inRange(e.date, F, T));
  const unified = expensesFor(c, s.id).filter((e) => e && e.personKind === 'supervisor' && e.personId === s.id && inRange(e.date, F, T) && !legacySup.some((x) => x.id === e.id));
  const ownExp = toInt([...legacySup, ...unified].reduce((a, e) => a + toInt(e.amount), 0));
  const ownDueL = toInt(ownBase.legacy + ownExtras), ownDueN = ownBase.next.plus(String(ownExtras));
  const eqIds = new Set(c.people.equipment.filter((q) => q.supervisorId === s.id).map((q) => q.id));
  const equipCost = toInt(c.eqDaily.filter((d) => eqIds.has(d.equipmentId) && inRange(d.date, F, T)).reduce((a, d) => a + equipmentDailyCost(d, c.people.equipment.find((q) => q.id === d.equipmentId)), 0));
  const equipPaid = paidIn(c.pays.filter((p) => p.personType === 'equipment' && eqIds.has(p.personId) && isActualPayment(p)), F, T);
  const totalPenalty = toInt(wPen + ownPen), totalExpenses = toInt(wExp + ownExp), totalPaid = toInt(wPaid + ownPaid + equipPaid);
  const totalDueL = toInt(wDueL + ownDueL + equipCost), totalDueN = wDueN.plus(ownDueN).plus(String(equipCost));
  const wOpen = Money.sum(rows.map((r) => r.open.toFixed()).concat(['0'])), ownOpen = openOf('supervisor', s.id), eqOpen = ownOnly ? Money.zero() : Money.sum([...eqIds].map((id) => openOf('equipment', id).toFixed()).concat(['0']));
  const totalOpen = wOpen.plus(ownOpen).plus(eqOpen), num = (v: Money) => Number(m(v));
  const workersBalN = wOpen.plus(wDueN).minus(String(wPen)).minus(String(wExp)).minus(String(wPaid));
  const ownBalN = ownOpen.plus(ownDueN).minus(String(ownPen)).minus(String(ownExp)).minus(String(ownPaid));
  return {
    workersBaseDue: m(wBaseN), workersExtras: wExtras, workersCosts: wCosts, workersDue: m(wDueN), workersPenalty: wPen, workersExpenses: wExp, workersPaid: wPaid, workersBal: m(workersBalN),
    ownDays: daysOf(own), ownBaseDue: m(ownBase.next), ownExtras, ownCosts, ownDue: m(ownDueN), ownPenalty: ownPen, ownExpenses: ownExp, ownPaid, ownBal: m(ownBalN),
    equipCost, equipPaid, equipBal: toInt(equipCost - equipPaid + num(eqOpen)),
    workersOpening: m(wOpen), ownOpening: m(ownOpen), equipOpening: m(eqOpen), totalOpening: m(totalOpen),
    totalDue: m(totalDueN), totalPenalty, totalExpenses, totalPaid, totalBal: m(totalOpen.plus(totalDueN).minus(String(totalPenalty)).minus(String(totalExpenses)).minus(String(totalPaid))),
    totalDays: Math.round((rows.reduce((a, r) => a + (Number(r.days) || 0), 0) + daysOf(own)) * 100) / 100,
    legacy: { workersBaseDue: wBaseL, workersDue: wDueL, workersBal: toInt(wDueL - wPen - wExp - wPaid + num(wOpen)), ownBaseDue: ownBase.legacy, ownDue: ownDueL, ownBal: toInt(ownDueL - ownPen - ownExp - ownPaid + num(ownOpen)),
      totalDue: totalDueL, totalBal: toInt(totalDueL - totalPenalty - totalExpenses - totalPaid + num(totalOpen)) },
    workers: rows.map((r) => ({ id: r.id, bal: m(r.open.plus(r.base.next).plus(String(r.extras)).minus(String(r.penalty)).minus(String(r.expenses)).minus(String(r.paid))), legacyBal: toInt(toInt(r.base.legacy + r.extras) - r.penalty - r.expenses - r.paid + num(r.open)) })),
  };
}
export function supervisorRow(c: Ctx, s: J, F?: string, T?: string): DuesRow {
  const st = supervisorStatement(c, s, F, T);
  return { id: s.id, code: s.code || '', name: s.name || '', dailyWage: s.dailyWage ?? null, days: st.ownDays, extras: st.ownExtras, due: st.ownDue, workersDue: st.workersDue,
    expenses: st.totalExpenses, equipCost: st.equipCost, penalty: st.totalPenalty, paid: st.totalPaid, bal: st.totalBal, totalDue: st.totalDue, ...(isOpened(c, F, T) ? { opening: st.totalOpening } : {}),
    legacyDue: st.legacy.ownDue, legacyWorkersDue: st.legacy.workersDue, legacyBal: st.legacy.totalBal, legacyTotalDue: st.legacy.totalDue, paidBadge: badge(m(Money.of(st.totalDue).plus(st.totalOpening)), st.totalPaid, st.totalBal) };
}

/**
 * صف معدة (renderDuesEquipment): التكلفة القديمة (equipmentDailyCost) والجديدة (DEC-0140)، و«أيام التشغيل» = **مجموع الأيام** (DEC-0139 د-3)
 * والقديمة (عدد السجلات) جنبها.
 */
function equipmentRowCalc(c: Ctx, eq: J, F?: string, T?: string, supName = ''): DuesRow {
  const logs = eqDailyFor(c, eq.id).filter((d) => d.equipmentId === eq.id && inRange(d.date, F, T));
  const hours = logs.reduce((s, d) => s + (Number(d.hours) || 0), 0);
  const baseL = toInt(logs.reduce((s, d) => s + equipmentDailyCost(d, eq), 0)), baseN = Money.sum(logs.map((d) => newCost(d, eq, idleAt(c.idlePercent ?? 50, d.date))).concat(['0']));
  const paid = paidTotal(c, 'equipment', eq.id, F, T), penalty = penaltyTotal(c, 'equipment', eq.id, F, T), expenses = expensesTotal(c, 'equipment', eq.id, F, T), extras = extrasTotal(c, 'equipment', eq.id, F, T);
  const legacyDue = toInt(baseL + extras), legacyBal = toInt(legacyDue - paid - penalty - expenses);
  const due = baseN.plus(String(extras)), bal = due.minus(String(paid)).minus(String(penalty)).minus(String(expenses));
  return { id: eq.id, code: eq.code || '', name: eq.name || '', supervisorName: supName, hourlyCost: toInt(eq.hourlyCost), days: Math.round(logs.reduce((s, d) => s + (Number(d.days) > 0 ? Number(d.days) : 1), 0) * 100) / 100,
    legacyDays: logs.length, hours: Math.round(hours * 10) / 10, extras, penalty, expenses, paid, baseDue: m(baseN), due: m(due), bal: m(bal), legacyBaseDue: baseL, legacyDue, legacyBal, paidBadge: badge(m(due), paid, m(bal)) };
}

// ---------------- سجل الصرف والخصومات (renderDuesPaymentsList)
export function paymentsLog(c: Ctx, kind: PKind, F: string | undefined, T: string | undefined, nameOf: (k: string, id: string) => string): J[] {
  let list: J[] = [];
  if (kind === 'employee') {
    c.pays.forEach((p) => { if (p.personType === 'employee' && p.personId && inRange(p.date, F, T)) list.push({ ...p, _src: 'pay', _name: nameOf('employee', p.personId) }); });
    c.empPens.forEach((p) => { if (p.employeeId && inRange(p.date, F, T)) list.push({ id: p.id, date: p.date, amount: p.amount, notes: p.notes || '', type: 'penalty', payCategory: p.reason || 'خصم', reason: p.reason, personType: 'employee', personId: p.employeeId, _src: 'empPen', _name: nameOf('employee', p.employeeId), rev: p.rev }); });
  } else {
    list = c.pays.filter((p) => (kind === 'worker' ? p.personType === 'worker' || (!p.personType && p.workerId) : p.personType === kind) && inRange(p.date, F, T))
      .map((p) => ({ ...p, _src: 'pay', _name: nameOf(p.personType || 'worker', p.personType === 'worker' || !p.personType ? p.workerId || p.personId : p.personId) }));
  }
  return list.sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
}
/** أعمدة السجل: نوع المستحق، والبند، والراتب، والبدلات، والنطاق */
export function logView(p: J) {
  const pen = p.type === 'penalty' || p.type === 'deduction', bonus = p.type === 'bonus' || p.type === 'allowance';
  const k = p.payKind || '';
  const typeLabel = p.chequeBounced ? 'شيك مرتد' : isRefund(p) ? 'استرداد' : pen ? 'خصم / جزاء' : bonus ? 'إضافة / مكافأة' : k === 'advance' ? 'سلفة' : k === 'salary' ? 'راتب' : k === 'salary_bonus' ? 'راتب مع إضافات' : k === 'daily' ? 'يومية' : 'دفع مستحق';
  const item = p.payCategory || p.reason || (p.type === 'penalty' ? 'خصم' : 'دفع مستحقات');
  const salary = pen ? 0 : p.salaryAmount != null && p.salaryAmount !== '' ? toInt(p.salaryAmount) : k === 'salary' || (p.payCategory === 'راتب' && !p.isExtra) ? toInt(p.amount) : 0;
  const extras = pen ? 0 : p.extrasAmount != null && p.extrasAmount !== '' ? toInt(p.extrasAmount) : p.isExtra || (k === 'salary_bonus' && p.payCategory !== 'راتب') ? toInt(p.amount) : 0;
  const scope = p.scope === 'self' ? 'للشخص فقط' : p.scope === 'workers' ? 'توزيع على العمال' : p.scope === 'close_account' ? 'إقفال حساب كامل' : '—';
  return { typeLabel, tone: pen ? 'pen' : bonus ? 'bonus' : 'pay', item, salary, extras, scope };
}
export function logTotals(list: J[]) {
  return {
    count: list.length,
    pay: toInt(list.filter((p) => !['penalty', 'deduction', 'bonus', 'allowance'].includes(p.type) && !p.chequeBounced).reduce((s, p) => s + toInt(p.amount), 0)),
    penalty: toInt(list.filter((p) => p.type === 'penalty' || p.type === 'deduction').reduce((s, p) => s + toInt(p.amount), 0)),
  };
}
export { smartMatch } from '../common/smart-search';

/**
 * 12.5ج (D-0025): صف الشخص (العامل والسواق والموظف والمعدة، وأرقام المشرف نفسه) **بين نسخ البيانات**: بيترجع زي ما هو لو كل مدخلاته هي هي
 * بالهوية (personSig)، فحفظ يومية أو دفعة لشخص مابيعيدش حساب باقي الناس (في المستحقات والاستحقاق والمطابقة).
 * **personSig لازم تغطي كل حاجة الحساب بيقراها للشخص ده** — والاختبار بيقارن بالحساب المباشر بعد تغييرات عشوائية.
 */
const SIGS = new WeakMap<Ctx, Map<string, unknown[]>>();
function personSig(c: Ctx, kind: PKind, p: J): unknown[] {
  let m = SIGS.get(c);
  if (!m) SIGS.set(c, (m = new Map()));
  const key = `${kind}|${p.id}`;
  const hit = m.get(key);
  if (hit && hit[0] === p) return hit;
  const id = p.id, pp = { worker: c.people.worker, supervisor: c.people.supervisor, driver: c.people.driver };
  // الإعدادات: الحقلين اللي employeeDue بيقراهم بس (مش كائن الإعدادات كله، عشان أي حفظ لمستند تاني مايلغيش المحفوظ)
  const d: unknown[] = [p, `${String(c.settings.employeeSalaryMode || 'fixed')}|${JSON.stringify(c.settings.employeeSalaryModeHistory ?? '')}`, `${String(c.settings.workDaysPerMonth)}|${JSON.stringify(c.settings.workDaysPerMonthHistory ?? '')}`, idleKey(c.idlePercent), c.opening?.date, c.opening?.today, c.opening?.balances.get(`${kind}:${id}`), '|a'];
  for (const a of attFor(c, id)) d.push(a, a && attType(a, pp), a ? (c.flags.get(a.id) || []).join(',') : '');
  const add = (tag: string, xs: J[]) => { d.push(tag); for (const x of xs) d.push(x); };
  add('|p', paysFor(c, id)); add('|c', costsFor(c, id)); add('|e', expensesFor(c, id)); add('|q', eqDailyFor(c, id));
  add('|ep', byEmployee(c.empPens, id)); add('|ea', byEmployee(c.empAtt, id)); add('|pr', byEmployee(c.payroll, id));
  if (kind === 'supervisor') {
    add('|se', c.supExpenses.filter((e) => e && e.supervisorId === id));
    for (const q of c.people.equipment) if (q && q.supervisorId === id) { d.push('|eq', q); add('|eqd', eqDailyFor(c, q.id)); add('|eqp', paysFor(c, q.id)); }
  }
  m.set(key, d);
  return d;
}
const ROWS = new Map<string, { sig: unknown[]; v: unknown }>();
export function acrossPerson<T>(c: Ctx, fn: string, kind: PKind, p: J, F: string | undefined, T: string | undefined, extra: string, f: () => T): T {
  if (!p || typeof p !== 'object' || !p.id) return f();
  const k = `${fn}|${kind}|${p.id}|${F ?? ''}|${T ?? ''}|${extra}`;
  const sig = personSig(c, kind, p);
  const hit = ROWS.get(k);
  if (hit && (hit.sig === sig || sameList(hit.sig, sig))) { ROWS.delete(k); ROWS.set(k, { sig, v: hit.v }); return hit.v as T; }
  const v = f();
  ROWS.set(k, { sig, v });
  if (ROWS.size > ACROSS_MAX) ROWS.delete(ROWS.keys().next().value as string);
  return v;
}
const frozen = <T>(v: T): T => deepFreeze(v);
export function laborRow(c: Ctx, kind: 'worker' | 'driver', p: J, F?: string, T?: string, supName = ''): DuesRow {
  return acrossPerson(c, 'labor', kind, p, F, T, supName, () => frozen(isOpened(c, F, T) ? withOpening(c, kind, laborRowCalc(c, kind, p, c.opening!.date, T, supName)) : laborRowCalc(c, kind, p, F, T, supName)));
}
export function employeeRow(c: Ctx, e: J, F?: string, T?: string, deptName = ''): DuesRow {
  return acrossPerson(c, 'employee', 'employee', e, F, T, deptName, () => frozen(isOpened(c, F, T) ? withOpening(c, 'employee', employeeRowCalc(c, e, c.opening!.date, T, deptName, T ?? c.opening!.today)) : employeeRowCalc(c, e, F, T, deptName)));
}
export function equipmentRow(c: Ctx, eq: J, F?: string, T?: string, supName = ''): DuesRow {
  return acrossPerson(c, 'equipment', 'equipment', eq, F, T, supName, () => frozen(isOpened(c, F, T) ? withOpening(c, 'equipment', equipmentRowCalc(c, eq, c.opening!.date, T, supName)) : equipmentRowCalc(c, eq, F, T, supName)));
}
/** أرقام المشرف نفسه (ownOnly) بتتحفظ بين النسخ؛ والكشف الكامل (معاه عماله) بيتحسب كل مرة (وأجر أيام العمال محفوظ في attDue) */
export function supervisorStatement(c: Ctx, s: J, F?: string, T?: string, ownOnly = false): ReturnType<typeof supervisorStatementCalc> {
  if (!ownOnly) return supervisorStatementCalc(c, s, F, T, false);
  return acrossPerson(c, 'supOwn', 'supervisor', s, F, T, '', () => frozen(supervisorStatementCalc(c, s, F, T, true)));
}
/**
 * شهور الموظف اللي ليه فيها سجل فعلي لحد تاريخ (حضور، أو صرف، أو خصم، أو مرتب متسجّل، …) — الشهر اللي مالوش أي سجل مابيتفترضش عليه مرتب.
 * monthOfPay: شهر الصرف لو بيتحسب على شهر غير شهر تاريخه (كشف الشهر).
 */
export function employeeMonths(c: Ctx, e: J, to: string, monthOfPay?: (p: J) => string): Set<string> {
  const months = new Set<string>(), last = to.slice(0, 7);
  const add = (ym: string) => { if (ym && ym <= last) months.add(ym); };
  const byDate = (x: J) => (/^\d{4}-\d{2}-/.test(String(x?.date || '')) && x.date <= to ? String(x.date).slice(0, 7) : '');
  for (const p of paysFor(c, e.id)) add(monthOfPay && isActualPayment(p) ? monthOfPay(p) : byDate(p));
  for (const x of [...costsFor(c, e.id), ...expensesFor(c, e.id), ...byEmployee(c.empPens, e.id), ...byEmployee(c.empAtt, e.id)]) add(byDate(x));
  for (const x of byEmployee(c.payroll, e.id)) { const ym = `${x.year}-${String(x.month).padStart(2, '0')}`; if (/^\d{4}-\d{2}$/.test(ym)) add(ym); }
  return months;
}
/** رصيد الموظف من سجلاته لحد تاريخ (قبل الافتتاحي): المرتب بيتحسب للشهور اللي ليه فيها سجل فعلي بس */
export function employeeBalance(c: Ctx, e: J, to: string): string {
  return m(Money.sum(['0', ...[...employeeMonths(c, e, to)].map((ym) => String(employeeRow(c, e, `${ym}-01`, `${ym}-31` < to ? `${ym}-31` : to).bal))]));
}
/** للاختبار بس: الحساب المباشر من غير حفظ بين النسخ */
export const duesDirect = { laborRow: laborRowCalc, employeeRow: employeeRowCalc, equipmentRow: equipmentRowCalc, supervisorStatement: supervisorStatementCalc };
