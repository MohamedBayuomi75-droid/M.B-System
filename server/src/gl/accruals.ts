import { memoOn, stableMap } from '../common/coalesce';
import { Money } from '../common/money';
import type { PersonOpening } from '../common/person-opening';
import { idlePercentOf } from '../common/work-rules';
import { flagsOf, newNet } from '../dailies/dailies-rules';
import { acrossPerson, attOf, Ctx, employeeRow, equipmentRow, laborRow, signedPay, supervisorStatement, expenseAmount, costsOf } from '../dues/dues-rules';
import { toInt } from '../dailies/dailies-rules';
import type { J } from './gl-rules';

/**
 * استحقاق المستحقات (10.5، DEC-0148 د-7/د-9) — **من نفس محرك المستحقات** (dues-rules بالحساب الجديد)، فالرقم = اللي في شاشة المستحقات.
 * مستند «افتراضي» لكل شخص ولكل شهر: `kind:id:YYYY-MM` — الصافي = المستحق (الأيام + البدلات المستحقة) − الخصومات − المصاريف.
 * سطور التكلفة بمراكز تكلفة المشاريع حسب أجر أيام كل مشروع (الأيام من غير مشروع والبدلات على الإدارة العامة).
 */
export type AccKind = 'worker' | 'driver' | 'supervisor' | 'employee' | 'equipment';
export const LABOR_KINDS: AccKind[] = ['worker', 'driver', 'supervisor', 'employee'];
export interface AccrualDoc { advances: Money;
  id: string; kind: AccKind; personId: string; name: string; month: string; date: string; from: string; to: string;
  net: Money; base: Money; extras: Money; deductions: Money;
  /** أجر الأيام لكل مشروع (اسم المشروع ← المبلغ) */
  byProject: Map<string, Money>; costsByProject: Map<string, Money>;
}

export function duesCtx(rows: Record<string, { id: string; data: J; rev: number }[]>, settings: J): Ctx {
  // 12.5ج: نفس الصف ← نفس الكائن (stableMap)، عشان صفوف المستحقات المحفوظة بين النسخ (personSig) تفضل صالحة للي ماتغيرش
  const flat = (n: string) => stableMap(rows[n] || [], 'dues:flat', (x) => ({ ...x.data, id: x.id, rev: x.rev }) as J);
  const people = { worker: flat('workers'), supervisor: flat('supervisors'), driver: flat('drivers'), employee: flat('employees'), equipment: flat('equipment') };
  const att = flat('workerAttendance');
  return {
    people, att, empAtt: flat('attendance'), pays: stableMap(rows.workerPayments || [], 'dues:pays', (x) => signedPay({ ...x.data, id: x.id, rev: x.rev })), empPens: flat('employeePenalties'), costs: flat('costs'), expenses: flat('expenses'),
    supExpenses: flat('supervisorExpenses'), eqDaily: flat('equipmentDaily'), payroll: flat('payroll'), settings, departments: flat('departments'),
    idlePercent: idlePercentOf(settings),
    flags: memoOn('flags', [rows.workerAttendance || [], rows.workers || [], rows.supervisors || [], rows.drivers || []], () => flagsOf(att, { worker: people.worker, supervisor: people.supervisor, driver: people.driver })),
  };
}
const NO_OPENING = {};
/**
 * 11.8: سياق المستحقات واحد للمصفوفات المشتركة (sharedRows) — شاشة المستحقات (والمؤشرات) والمطابقة والاستحقاق بيستخدموا نفس الكائن،
 * فالفهارس والحسابات المحفوظة عليه (attDue …) بتتعمل مرة. لو المصفوفات اتحمّلت لوحدها (جوه transaction) بيتبني سياق جديد.
 */
export function sharedDuesCtx(rows: Record<string, { id: string; data: J; rev: number }[]>, settingsDoc: { data: unknown } | null, opening: PersonOpening | null = null): Ctx {
  return memoOn('duesCtx', [...DUES_COLLECTIONS.map((n) => rows[n] || []), settingsDoc ?? {}, opening ?? NO_OPENING], () => ({ ...duesCtx(rows, ((settingsDoc?.data as J) || {}) as J), opening }));
}
export const DUES_COLLECTIONS = ['workers', 'supervisors', 'drivers', 'employees', 'equipment', 'workerAttendance', 'attendance', 'workerPayments', 'employeePenalties', 'costs', 'expenses', 'supervisorExpenses', 'equipmentDaily', 'payroll', 'departments'];

const pad = (n: number) => String(n).padStart(2, '0');
export const monthEnd = (ym: string) => { const [y, m] = ym.split('-').map(Number); return `${ym}-${pad(new Date(Date.UTC(y, m, 0)).getUTCDate())}`; };
/** الشهور من شهر لشهر (YYYY-MM) */
export function monthsBetween(fromYm: string, toYm: string): string[] {
  const out: string[] = []; let [y, m] = fromYm.split('-').map(Number); const [ty, tm] = toYm.split('-').map(Number);
  while (y < ty || (y === ty && m <= tm)) { out.push(`${y}-${pad(m)}`); m += 1; if (m > 12) { m = 1; y += 1; } }
  return out;
}
/** أول شهر فيه بيانات مستحقات (أيام، أو صرف، أو خصم، أو تكلفة على شخص، …) */
export function firstMonth(c: Ctx): string | null {
  const dates = [...c.att, ...c.empAtt, ...c.pays, ...c.empPens, ...c.costs.filter((x) => x?.personId), ...c.expenses, ...c.supExpenses, ...c.eqDaily].map((x) => String(x?.date || '')).filter((d) => /^\d{4}-\d{2}/.test(d)).sort();
  return dates.length ? dates[0].slice(0, 7) : null;
}

/** استحقاق شخص في فترة (من الشهر لحد `to`) — أو null لو مفيش حاجة */
/** 12.5ج (D-0025): استحقاق الشخص في الشهر بيتساب زي ما هو بين نسخ البيانات لو مدخلات الشخص ماتغيرتش (acrossPerson / personSig). للقراية بس */
export function accrualOf(c: Ctx, kind: AccKind, p: J, month: string, to: string): AccrualDoc | null {
  return acrossPerson(c, 'accrual', kind, p, `${month}-01`, to, '', () => { const d = accrualCalc(c, kind, p, month, to); return d ? Object.freeze(d) : d; });
}
/** للاختبار بس: الحساب المباشر من غير حفظ بين النسخ */
export const accrualDirect = (c: Ctx, kind: AccKind, p: J, month: string, to: string) => accrualCalc(c, kind, p, month, to);
function accrualCalc(c: Ctx, kind: AccKind, p: J, month: string, to: string): AccrualDoc | null {
  const from = c.opening?.date.startsWith(month) ? c.opening.date : `${month}-01`; // شهر القطع بيبدأ من تاريخ القطع نفسه
  let base = Money.zero(), extras = Money.zero(), deductions = Money.zero(), advances = Money.zero();
  const byProject = new Map<string, Money>();
  const days = (k: 'worker' | 'driver' | 'supervisor') => {
    for (const a of attOf(c, k, p.id, from, to)) {
      const n = Money.of(newNet(a, p, c.flags.get(a.id) || []).net);
      const pr = String(a.project || '').trim();
      byProject.set(pr, (byProject.get(pr) ?? Money.zero()).plus(n));
    }
  };
  if (kind === 'worker' || kind === 'driver') {
    const r = laborRow(c, kind, p, from, to);
    base = Money.of(r.baseDue); extras = Money.of(String(r.extras)); advances = Money.of(String(r.expenses)); deductions = Money.of(String(r.penalty)).plus(advances);
    days(kind);
  } else if (kind === 'supervisor') {
    const st = supervisorStatement(c, p, from, to, true);
    base = Money.of(st.ownBaseDue); extras = Money.of(String(st.ownExtras)); deductions = Money.of(String(st.ownPenalty)).plus(String(st.ownExpenses));
    // اللي ليه قيد سلفة هو المسجّل في expenses بس (مصاريف المشرف القديمة supervisorExpenses مالهاش قيد صرف)
    const own = c.expenses.filter((e) => e && e.personKind === 'supervisor' && e.personId === p.id && String(e.date || '') >= from && String(e.date || '') <= to);
    advances = Money.sum(own.map((e) => String(expenseAmount(e))).concat(['0']));
    days('supervisor');
  } else if (kind === 'employee') {
    const r = employeeRow(c, p, from, to);
    base = Money.of(r.baseDue); extras = Money.of(String(r.extras)); advances = Money.of(String(r.expenses)); deductions = Money.of(String(r.penalty)).plus(advances);
  } else {
    const r = equipmentRow(c, p, from, to);
    base = Money.of(r.baseDue); extras = Money.of(String(r.extras)); deductions = Money.of(String(r.penalty)).plus(String(r.expenses));
  }
  const costsByProject = new Map<string, Money>();
  if (kind !== 'equipment') for (const x of costsOf(c, kind, p.id, from, to)) {
    const pr = String(x.project || '').trim();
    costsByProject.set(pr, (costsByProject.get(pr) ?? Money.zero()).plus(String(toInt(x.amount))));
  }
  const net = base.plus(extras).minus(deductions);
  if (base.isZero() && extras.isZero() && deductions.isZero()) return null;
  return { id: `${kind}:${p.id}:${month}`, kind, personId: p.id, name: String(p.name || p.code || p.id), month, date: to, from, to, net, base, extras, deductions, advances, byProject, costsByProject };
}
