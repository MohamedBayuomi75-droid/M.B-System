/**
 * «تفاصيل المشروع» (projectStatement في project-statement.js): دفتر الحركات والأشخاص والمعدات.
 * الدفتر بنفس شروط ومعادلات الحساب الجديد (newSummaryCalc) سطر بسطر، فمجموعه = تكلفة المشروع في الداشبورد بالظبط.
 * اختلاف مقصود عن القديمة: المصروف اللي على شخص سلفة (isPersonAdvance) فبيتعرض لوحده برّه التكلفة.
 */
import { firstById } from '../common/indexed';
import { Money } from '../common/money';
import { idleAt } from '../common/work-rules';
import { newNet, ownerOf, toInt } from '../dailies/dailies-rules';
import { daysCredit } from '../dailies/dailies-rules';
import { newCost } from '../equipment/equipment-rules';
import { CostCtx, costItemText, expenseAmount, isPersonAdvance, J, supplyLines } from './cost-rules';

export interface LedgerRow { date: string; type: string; who: string; kind: string; refId?: string; status?: string; days?: number; hours?: number; note: string; amount: string }
type Kind = 'worker' | 'supervisor' | 'driver';
const s = (v: unknown) => String(v ?? '').trim();
const m = (v: Money) => v.toFixed().replace(/\.?0+$/, '') || '0';
const sum = (xs: (string | number)[]) => m(Money.sum(['0', ...xs.map(String)]));
const inRange = (d: unknown, from?: string, to?: string) => !((from && s(d) < from) || (to && s(d) > to));
const round = (n: number) => Math.round(n * 100) / 100;
const byDate = <T extends { date: string }>(a: T, b: T) => a.date.localeCompare(b.date);
const ar = (a: string, b: string) => a.localeCompare(b, 'ar');
const attKind = (a: J): string => a.personType || 'worker';
const attPerson = (a: J): string => (attKind(a) === 'worker' ? a.workerId || a.personId : a.personId) || '';

function nameOf(c: CostCtx) {
  const all: J = { worker: c.people.worker, supervisor: c.people.supervisor, driver: c.people.driver, employee: c.employees, equipment: c.equipment };
  return (kind: string, id: string): string => { const p = id ? firstById((all[kind] || []) as J[]).get(id) : undefined; return p ? p.name || p.code || id : ''; };
}
const lineText = (e: J) => (Array.isArray(e.lines) && e.lines.length ? e.lines.map((l: J) => s(l.item)).filter(Boolean).join(' + ') : s(e.item || e.type));
const expenseRow = (e: J, who: ReturnType<typeof nameOf>): LedgerRow => {
  const kind = e.personKind || (e.equipmentId ? 'equipment' : '');
  return { date: s(e.date), type: 'expense', who: who(kind, e.personId || e.equipmentId || ''), kind, refId: e.personId || e.equipmentId || '', note: [lineText(e), s(e.notes)].filter(Boolean).join(' — '), amount: m(Money.of(String(expenseAmount(e)))) };
};

export function projectLedger(c: CostCtx, name: string, from?: string, to?: string): { ledger: LedgerRow[]; advances: LedgerRow[] } {
  const who = nameOf(c), eqById = firstById(c.equipment);
  const mine = (xs: J[]) => xs.filter((x) => !!x && s(x.project) === name && inRange(x.date, from, to));
  const money = (v: unknown) => m(Money.zero().plus(v as string));
  const ledger: LedgerRow[] = [];
  for (const a of mine(c.att)) {
    const amount = money(newNet(a, ownerOf(a, c.people), c.flags.get(a.id) || []).net);
    if (amount === '0' && !daysCredit(a)) continue;
    ledger.push({ date: s(a.date), type: 'labor', who: who(attKind(a), attPerson(a)), kind: attKind(a), refId: attPerson(a), status: a.status || 'present', days: daysCredit(a), note: s(a.notes), amount });
  }
  for (const d of mine(c.eqDaily)) ledger.push({ date: s(d.date), type: 'equip', who: who('equipment', d.equipmentId), kind: 'equipment', days: Number(d.days) || 0, hours: Number(d.hours) || 0, note: Number(d.fuelLiters) ? `وقود ${Number(d.fuelLiters)} ل` : '', amount: money(newCost(d, eqById.get(d.equipmentId), idleAt(c.idlePercent, d.date))) });
  for (const f of mine(c.fuelLogs)) ledger.push({ date: s(f.date), type: 'fuel', who: who('equipment', f.equipmentId), kind: 'equipment', note: [Number(f.liters) ? `${Number(f.liters)} لتر` : '', s(f.notes)].filter(Boolean).join(' — '), amount: money(String(toInt(f.cost))) });
  for (const l of mine(c.equipmentLogs)) ledger.push({ date: s(l.date), type: 'maint', who: who('equipment', l.equipmentId), kind: 'equipment', note: [s(l.type) || 'صيانة', s(l.notes)].filter(Boolean).join(' — '), amount: money(String(toInt(l.cost))) });
  for (const pd of mine(c.projectDaily)) ledger.push({ date: s(pd.date), type: 'daily', who: '', kind: '', note: [`عمالة ${toInt(pd.laborCost)} · معدات ${toInt(pd.equipCost)} · وقود ${toInt(pd.fuelCost)}`, s(pd.notes)].filter(Boolean).join(' — '), amount: sum([toInt(pd.laborCost), toInt(pd.equipCost), toInt(pd.fuelCost)]) });
  for (const e of mine(c.expenses)) if (!isPersonAdvance(e)) ledger.push(expenseRow(e, who));
  for (const x of mine(c.costs)) ledger.push({ date: s(x.date), type: 'cost', who: who(x.personKind, x.personId), kind: x.personKind || '', refId: x.personId || '', note: [costItemText(x, (n) => String(n)), s(x.notes)].filter(Boolean).join(' — '), amount: money(String(toInt(x.amount))) });
  for (const x of mine(c.subcontract ?? [])) ledger.push({ date: s(x.date), type: 'subcontract', who: s(x.party || x.name), kind: '', note: s(x.notes || x.ref), amount: money(String(x.amount)) });
  for (const x of mine(c.general ?? [])) ledger.push({ date: s(x.date), type: 'expense', who: s(x.party), kind: '', note: [s(x.code), s(x.note)].filter(Boolean).join(' — '), amount: m(Money.of(String(x.amount))) });
  for (const l of supplyLines(c, name, from, to, 'new')) ledger.push({ date: s(l.date), type: l.source, who: s(l.party), kind: '', note: l.source === 'supplier' ? `${l.desc} ${l.ref}` : `صرف ${l.qty} × ${l.unit} (${l.ref})`, amount: money(String(l.amount)) });
  ledger.sort((a, b) => byDate(a, b) || a.type.localeCompare(b.type));
  return { ledger, advances: mine(c.expenses).filter(isPersonAdvance).map((e) => expenseRow(e, who)).sort(byDate) };
}

/** الأشخاص على المشروع بتاريخ الانضمام (من حركة الموارد، أو «تاريخ الانضمام»، أو أول يوم حضور)، والمهندسين، والمعدات */
export function projectMembers(c: CostCtx, transfers: J[], name: string, rows: { ledger: LedgerRow[]; advances: LedgerRow[] }, from?: string, to?: string, kinds: Kind[] = ['worker', 'supervisor', 'driver']) {
  const same = (v: unknown) => s(v) === name;
  const moves = transfers.filter((t) => t && (same(t.toProject) || same(t.fromProject)));
  const onProject = c.att.filter((a) => !!a && same(a.project));
  const joinDates = (id: string, p: J | undefined, kind: string, first?: string) => {
    const mv = moves.filter((t) => t.kind === kind && (t.refId || t.personId) === id);
    const current = !!p && same(p.project);
    const join = [...mv.filter((t) => same(t.toProject)).map((t) => s(t.date)), current ? s(p.projectSince) : '', first || ''].filter(Boolean).sort()[0] || '';
    return { current, join, outs: mv.filter((t) => same(t.fromProject)).map((t) => s(t.date)).filter(Boolean).sort(), ids: mv };
  };

  const people = kinds.flatMap((kind) => {
    const list = c.people[kind] as J[];
    const ids = new Set<string>([
      ...list.filter((p) => same(p.project)).map((p) => p.id), ...moves.filter((t) => t.kind === kind).map((t) => t.refId || t.personId),
      ...onProject.filter((a) => attKind(a) === kind).map(attPerson),
    ]);
    return [...ids].flatMap((id) => {
      const p = firstById(list).get(id);
      if (!p) return [];
      const att = onProject.filter((a) => attKind(a) === kind && attPerson(a) === id).sort((a, b) => s(a.date).localeCompare(s(b.date)));
      const j = joinDates(id, p, kind, att[0] && s(att[0].date));
      const leave = j.current ? '' : j.outs[j.outs.length - 1] || s(att[att.length - 1]?.date);
      const inPeriod = att.filter((a) => inRange(a.date, from, to));
      if (!inPeriod.length && !((!to || !j.join || j.join <= to) && (!from || j.current || !leave || leave >= from))) return [];
      const own = (xs: LedgerRow[], type: string) => sum(xs.filter((r) => r.type === type && r.kind === kind && r.refId === id).map((r) => r.amount));
      return [{
        kind, id, name: String(p.name || ''), code: String(p.code || ''), join: j.join, leave, current: j.current,
        days: round(inPeriod.reduce((n, a) => n + daysCredit(a), 0)), absent: new Set(inPeriod.filter((a) => s(a.status).toLowerCase() === 'absent').map((a) => a.date)).size,
        labor: sum(inPeriod.map((a) => m(Money.zero().plus(newNet(a, ownerOf(a, c.people), c.flags.get(a.id) || []).net)))),
        costs: own(rows.ledger, 'cost'), advances: own(rows.advances, 'expense'),
      }];
    });
  }).sort((a, b) => (a.join || '9999').localeCompare(b.join || '9999') || ar(a.name, b.name));

  const engineers = c.employees.filter((e) => same(e.project) && /مهندس/.test([e.position, e.jobTitle, e.skill, e.section].join(' ')))
    .map((e) => ({ id: e.id, name: String(e.name || ''), code: String(e.code || ''), title: s(e.position || e.jobTitle || e.skill), since: s(e.projectSince) }));

  const daily = c.eqDaily.filter((d) => !!d && same(d.project));
  const eqIds = new Set<string>([...c.equipment.filter((q) => same(q.project)).map((q) => q.id), ...moves.filter((t) => t.kind === 'equipment').map((t) => t.refId || t.personId), ...daily.map((d) => d.equipmentId)]);
  const equipment = [...eqIds].flatMap((id) => {
    const q = firstById(c.equipment).get(id);
    if (!q) return [];
    const logs = daily.filter((d) => d.equipmentId === id).sort((a, b) => s(a.date).localeCompare(s(b.date)));
    const j = joinDates(id, q, 'equipment', logs[0] && s(logs[0].date));
    const used = logs.filter((d) => inRange(d.date, from, to));
    if (!used.length && !j.current) return [];
    return [{
      id, name: String(q.name || q.code || ''), code: String(q.code || ''), join: j.join, current: j.current,
      days: round(used.reduce((n, d) => n + (Number(d.days) || (Number(d.hours) ? Number(d.hours) / 8 : 0)), 0)),
      cost: sum(used.map((d) => m(Money.zero().plus(newCost(d, q, idleAt(c.idlePercent, d.date)) as unknown as string)))),
    }];
  }).sort((a, b) => ar(a.name, b.name));

  return { people, engineers, equipment };
}
