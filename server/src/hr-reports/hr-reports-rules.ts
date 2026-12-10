import { Money } from '../common/money';
import { refName } from '../hr-ops/hr-ops-rules';

/**
 * 13م.4هـ (DEC-0156 م-2، ق-4): تقارير الموارد البشرية بتتحسب في السيرفر من نفس سجلات `legacy_records`. دوال صافية (من غير قاعدة بيانات) عشان الاختبار.
 * المبالغ نصوص بـ Money (6 خانات HALF_UP). الأعداد القديمة (Number) بتتحوّل بـ fromNumberUnsafe لأنها جاية من سجلات قديمة.
 */
export type J = Record<string, any>;
export const REPORT_TABS = ['expenses', 'projects', 'departments', 'performance', 'transfers', 'penalties', 'leaves', 'attendance', 'daily'] as const;
export type ReportTab = (typeof REPORT_TABS)[number];
export const TAB_LABEL: Record<ReportTab, string> = {
  expenses: 'المصاريف', projects: 'المشاريع', departments: 'الأقسام', performance: 'تقييم الأداء', transfers: 'حركة الموارد',
  penalties: 'خصومات وجزاءات', leaves: 'الإجازات', attendance: 'حضور الموظفين', daily: 'اليوميات',
};
export const KIND_LABEL: Record<string, string> = { employee: 'موظف', supervisor: 'مشرف', worker: 'عامل', driver: 'سائق', equipment: 'معدة' };
export const MAX_ROWS = 300;

export interface RepFilter { from: string; to: string; kind?: string; q?: string; type?: string; project?: string; status?: string }
export interface RepColumn { key: string; label: string; money?: boolean }
export interface RepStat { label: string; value: string; money?: boolean }
export interface RepResult { tab: ReportTab; label: string; stats: RepStat[]; columns: RepColumn[]; rows: J[]; total: number; truncated: boolean; options: { types: string[]; statuses: string[]; projects: string[] } }

/** مبلغ قديم (رقم) → نص بـ 6 خانات */
export function amt(v: unknown): string {
  const n = Number(v);
  return Money.fromNumberUnsafe(Number.isFinite(n) ? n : 0).round().toFixed();
}
const sumStr = (list: J[], f: (x: J) => unknown) => Money.sum(list.map((x) => amt(f(x)))).round().toFixed();

/** الفترة: السنة والشهر أو من/إلى (repRange) */
export function repRange(year: number, month: number, from?: string, to?: string): { from: string; to: string; label: string } {
  if (from && to) return { from, to, label: `${from} ← ${to}` };
  const y = year || new Date().getUTCFullYear();
  if (month >= 1 && month <= 12) {
    const last = new Date(Date.UTC(y, month, 0)).getUTCDate();
    const mm = String(month).padStart(2, '0');
    return { from: `${y}-${mm}-01`, to: `${y}-${mm}-${String(last).padStart(2, '0')}`, label: `${mm}/${y}` };
  }
  return { from: `${y}-01-01`, to: `${y}-12-31`, label: `سنة ${y}` };
}
const inRange = (d: unknown, f: RepFilter) => { const s = String(d || ''); return !(f.from && s < f.from) && !(f.to && s > f.to); };
const qHit = (name: string, q?: string) => !q || String(name || '').toLowerCase().includes(q.trim().toLowerCase());
const kindHit = (k: string, kind?: string) => !kind || k === kind;
const uniq = (xs: string[]) => Array.from(new Set(xs.filter(Boolean))).sort((a, b) => a.localeCompare(b, 'ar'));
const cap = (rows: J[]) => ({ rows: rows.slice(0, MAX_ROWS), total: rows.length, truncated: rows.length > MAX_ROWS });

export interface RepData {
  expenses: J[]; projects: J[]; departments: J[]; performanceReviews: J[]; resourceTransfers: J[]; leaves: J[]; attendance: J[];
  workerAttendance: J[]; equipmentLogs: J[]; workerPenalties: J[]; employeePenalties: J[]; workerPayments: J[];
  employees: J[]; workers: J[]; supervisors: J[]; drivers: J[]; equipment: J[];
}
const PEOPLE_BY_KIND: Record<string, keyof RepData> = { employee: 'employees', worker: 'workers', supervisor: 'supervisors', driver: 'drivers', equipment: 'equipment' };
export function nameOf(d: RepData, kind: string, id: string): string {
  const k = PEOPLE_BY_KIND[kind]; if (!k) return '';
  return refName(kind, (d[k] as J[]).find((x) => x.id === id));
}

export function buildReport(tab: ReportTab, d: RepData, f: RepFilter): RepResult {
  const base = { tab, label: TAB_LABEL[tab] };
  if (tab === 'expenses') {
    const inPeriod = d.expenses.filter((e) => inRange(e.date, f));
    const typeOf = (e: J) => String(e.type || e.item || e.section || '');
    const list = inPeriod.filter((e) => kindHit(String(e.personKind || ''), f.kind) && qHit(nameOf(d, e.personKind, e.personId) || e.personName, f.q) && (!f.type || typeOf(e) === f.type) && (!f.project || String(e.project || '') === f.project));
    const byKind: Record<string, J[]> = {}; list.forEach((e) => { (byKind[e.personKind || 'أخرى'] ||= []).push(e); });
    const c = cap(list.map((e) => ({ date: e.date || '', kind: KIND_LABEL[e.personKind] || e.personKind || '', name: nameOf(d, e.personKind, e.personId) || e.personName || '', type: typeOf(e), amount: amt(e.amount), section: e.section || '', project: e.project || '' })));
    return { ...base, ...c,
      stats: [{ label: 'عدد المصروفات', value: String(list.length) }, { label: 'إجمالي المصاريف', value: sumStr(list, (e) => e.amount), money: true }, ...Object.keys(byKind).map((k) => ({ label: KIND_LABEL[k] || k, value: sumStr(byKind[k], (e) => e.amount), money: true }))],
      columns: [{ key: 'date', label: 'التاريخ' }, { key: 'kind', label: 'الفئة' }, { key: 'name', label: 'الاسم' }, { key: 'type', label: 'النوع' }, { key: 'amount', label: 'المبلغ', money: true }, { key: 'section', label: 'القسم' }, { key: 'project', label: 'المشروع' }],
      options: { types: uniq(inPeriod.map(typeOf)), statuses: [], projects: uniq(inPeriod.map((e) => String(e.project || ''))) } };
  }
  if (tab === 'projects') {
    const c = cap(d.projects.map((p) => ({ name: p.name || '', code: p.code || '', location: p.location || '', status: p.status || '', budget: amt(p.budget) })));
    return { ...base, ...c, stats: [{ label: 'مشاريع', value: String(d.projects.length) }],
      columns: [{ key: 'name', label: 'الاسم' }, { key: 'code', label: 'الكود' }, { key: 'location', label: 'الموقع' }, { key: 'status', label: 'الحالة' }, { key: 'budget', label: 'الميزانية', money: true }],
      options: { types: [], statuses: [], projects: [] } };
  }
  if (tab === 'departments') {
    const cnt = (kind: string, id: string) => (d[PEOPLE_BY_KIND[kind]] as J[]).filter((x) => (x.departmentId || x.categoryId) === id).length;
    const c = cap(d.departments.map((x) => ({ name: x.name || '', kind: x.kind || '', employee: cnt('employee', x.id), worker: cnt('worker', x.id), supervisor: cnt('supervisor', x.id), driver: cnt('driver', x.id), equipment: cnt('equipment', x.id) })));
    return { ...base, ...c, stats: [{ label: 'أقسام', value: String(d.departments.length) }],
      columns: [{ key: 'name', label: 'الاسم' }, { key: 'kind', label: 'النوع' }, { key: 'employee', label: 'موظفين' }, { key: 'worker', label: 'عمال' }, { key: 'supervisor', label: 'مشرفين' }, { key: 'driver', label: 'سائقين' }, { key: 'equipment', label: 'معدات' }],
      options: { types: [], statuses: [], projects: [] } };
  }
  if (tab === 'performance') {
    const list = d.performanceReviews.filter((p) => inRange(p.date, f) && kindHit(String(p.personKind || p.kind || ''), f.kind) && qHit(String(p.personName || p.name || ''), f.q));
    const c = cap(list.map((p) => ({ date: p.date || '', kind: KIND_LABEL[p.personKind || p.kind] || p.personKind || '', name: p.personName || p.name || '', score: String(p.score ?? p.rating ?? ''), notes: p.notes || '' })));
    return { ...base, ...c, stats: [{ label: 'عدد التقييمات', value: String(list.length) }],
      columns: [{ key: 'date', label: 'التاريخ' }, { key: 'kind', label: 'النوع' }, { key: 'name', label: 'الاسم' }, { key: 'score', label: 'الدرجة' }, { key: 'notes', label: 'ملاحظات' }],
      options: { types: [], statuses: [], projects: [] } };
  }
  if (tab === 'transfers') {
    const inPeriod = d.resourceTransfers.filter((t) => inRange(t.date, f));
    const from = (t: J) => String(t.fromProject || t.from || ''); const to = (t: J) => String(t.toProject || t.to || '');
    const list = inPeriod.filter((t) => kindHit(String(t.entityKind || t.kind || t.personKind || ''), f.kind) && qHit(String(t.entityName || t.name || ''), f.q) && (!f.project || from(t) === f.project || to(t) === f.project));
    const c = cap(list.map((t) => ({ date: t.date || '', kind: KIND_LABEL[t.entityKind || t.kind] || t.entityKind || '', name: t.entityName || t.name || '', from: from(t), to: to(t), reason: t.reason || '' })));
    return { ...base, ...c, stats: [{ label: 'عدد الحركات', value: String(list.length) }],
      columns: [{ key: 'date', label: 'التاريخ' }, { key: 'kind', label: 'النوع' }, { key: 'name', label: 'الاسم' }, { key: 'from', label: 'من' }, { key: 'to', label: 'إلى' }, { key: 'reason', label: 'السبب' }],
      options: { types: [], statuses: [], projects: uniq(inPeriod.flatMap((t) => [from(t), to(t)])) } };
  }
  if (tab === 'penalties') {
    const rows: J[] = [];
    d.workerPenalties.filter((p) => inRange(p.date, f)).forEach((p) => rows.push({ kind: 'worker', name: nameOf(d, 'worker', p.workerId) || p.workerId || '', date: p.date || '', amount: amt(p.amount), reason: p.reason || '' }));
    d.employeePenalties.filter((p) => inRange(p.date, f)).forEach((p) => rows.push({ kind: 'employee', name: nameOf(d, 'employee', p.employeeId) || p.employeeId || '', date: p.date || '', amount: amt(p.amount), reason: p.reason || '' }));
    d.workerPayments.filter((p) => (p.type === 'penalty' || p.type === 'deduction') && inRange(p.date, f)).forEach((p) => {
      const kind = String(p.personType || 'worker');
      rows.push({ kind, name: nameOf(d, kind, p.personId || p.workerId) || p.personName || '', date: p.date || '', amount: amt(p.amount), reason: p.payCategory || p.reason || '' });
    });
    const list = rows.filter((x) => kindHit(x.kind, f.kind) && qHit(x.name, f.q) && (!f.type || String(x.reason) === f.type));
    const c = cap(list.map((x) => ({ ...x, kind: KIND_LABEL[x.kind] || x.kind })));
    return { ...base, ...c, stats: [{ label: 'عدد البنود', value: String(list.length) }, { label: 'الإجمالي', value: sumStr(list, (x) => x.amount), money: true }],
      columns: [{ key: 'kind', label: 'النوع' }, { key: 'name', label: 'الاسم' }, { key: 'date', label: 'التاريخ' }, { key: 'amount', label: 'المبلغ', money: true }, { key: 'reason', label: 'السبب' }],
      options: { types: uniq(rows.map((x) => String(x.reason))), statuses: [], projects: [] } };
  }
  if (tab === 'leaves') {
    const inPeriod = d.leaves.filter((l) => !(f.from && String(l.to || l.from || '') < f.from) && !(f.to && String(l.from || '') > f.to));
    const nm = (l: J) => nameOf(d, 'employee', l.employeeId || l.personId) || l.personName || '';
    const list = inPeriod.filter((l) => qHit(nm(l), f.q) && (!f.type || String(l.type || '') === f.type) && (!f.status || String(l.status || '') === f.status));
    const c = cap(list.map((l) => ({ name: nm(l), type: l.type || '', from: l.from || '', to: l.to || '', days: String(Number(l.days) || 0), status: l.status || '' })));
    return { ...base, ...c, stats: [{ label: 'عدد الإجازات', value: String(list.length) }],
      columns: [{ key: 'name', label: 'الموظف' }, { key: 'type', label: 'النوع' }, { key: 'from', label: 'من' }, { key: 'to', label: 'إلى' }, { key: 'days', label: 'أيام' }, { key: 'status', label: 'الحالة' }],
      options: { types: uniq(inPeriod.map((l) => String(l.type || ''))), statuses: uniq(inPeriod.map((l) => String(l.status || ''))), projects: [] } };
  }
  if (tab === 'attendance') {
    const list = d.attendance.filter((a) => inRange(a.date, f) && qHit(nameOf(d, 'employee', a.employeeId), f.q));
    const c = cap(list.map((a) => ({ name: nameOf(d, 'employee', a.employeeId) || a.employeeId || '', date: a.date || '', status: a.status || '' })));
    return { ...base, ...c, stats: [{ label: 'سجلات الحضور', value: String(list.length) }],
      columns: [{ key: 'name', label: 'الموظف' }, { key: 'date', label: 'التاريخ' }, { key: 'status', label: 'الحالة' }],
      options: { types: [], statuses: [], projects: [] } };
  }
  // daily
  const people = d.workerAttendance.filter((a) => inRange(a.date, f));
  const eqLogs = d.equipmentLogs.filter((a) => inRange(a.date, f));
  const rows = [
    ...people.map((a) => { const kind = String(a.personType || a.kind || 'worker'); return { date: a.date || '', kind: KIND_LABEL[kind] || kind, name: nameOf(d, kind, a.personId || a.workerId || a.supervisorId || a.driverId) || '', status: a.status || '', days: String(Number(a.days) || 1), project: a.project || '' }; }),
    ...eqLogs.map((l) => ({ date: l.date || '', kind: 'معدة', name: nameOf(d, 'equipment', l.equipmentId), status: '—', days: String(Number(l.days) || 1), project: l.project || '' })),
  ].filter((r) => qHit(r.name, f.q));
  const c = cap(rows);
  return { ...base, ...c, stats: [{ label: 'يوميات أشخاص', value: String(people.length) }, { label: 'يوميات معدات', value: String(eqLogs.length) }],
    columns: [{ key: 'date', label: 'التاريخ' }, { key: 'kind', label: 'النوع' }, { key: 'name', label: 'الاسم' }, { key: 'status', label: 'الحالة' }, { key: 'days', label: 'أيام' }, { key: 'project', label: 'المشروع' }],
    options: { types: [], statuses: [], projects: [] } };
}
