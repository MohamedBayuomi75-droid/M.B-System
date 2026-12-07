/**
 * 13م.4ج (DEC-0156 م-2): قواعد «المصاريف» منقولة من renderer/modules/hr/pages-ops.js (renderExpensesPage، openExpenseModal،
 * openVehicleExpenseModal، initExpensesEvents، ensureExpensesUnified، expenseItemSuggestions) — دوال صافية.
 */
import { smartMatch } from '../common/smart-search';
import { toInt } from '../dailies/dailies-rules';
import { VEHICLE_EXPENSE_CATALOG } from './vehicle-catalog';

/* eslint-disable @typescript-eslint/no-explicit-any */
export type J = Record<string, any>;
const s = (v: unknown) => String(v ?? '').trim();
const arAr = (a: string, b: string) => a.localeCompare(b, 'ar');

export const EXP_KINDS = ['employee', 'supervisor', 'worker', 'driver', 'equipment'] as const;
export type EKind = (typeof EXP_KINDS)[number];
/** EXPENSE_KIND_TABS */
export const EXP_TABS: { id: string; label: string; kind: EKind; icon: string }[] = [
  { id: 'employees', label: 'الموظفين', kind: 'employee', icon: '👔' },
  { id: 'supervisors', label: 'المشرفون', kind: 'supervisor', icon: '👷' },
  { id: 'workers', label: 'العمال', kind: 'worker', icon: '🧑‍🔧' },
  { id: 'drivers', label: 'السائقون', kind: 'driver', icon: '🧑‍🚒' },
  { id: 'equipment', label: 'المعدات والمركبات', kind: 'equipment', icon: '🛻' },
];
export const EXP_COLL: Record<EKind, string> = { employee: 'employees', supervisor: 'supervisors', worker: 'workers', driver: 'drivers', equipment: 'equipment' };
export const PERSON_LABEL: Record<EKind, string> = { employee: 'الموظف', supervisor: 'المشرف', worker: 'العامل', driver: 'السائق', equipment: 'المعدة / المركبة' };
export const KIND_LABEL: Record<EKind, string> = { employee: 'موظف', supervisor: 'مشرف', worker: 'عامل', driver: 'سائق', equipment: 'معدة / مركبة' };
export const SECTION_ICONS: Record<string, string> = { 'تراخيص وتجديد': '📋', 'مستندات وشهادات': '📄', 'مخالفات وغرامات': '⚠️', تأمين: '🛡️', تشغيل: '🔧', 'استخدام وطريق': '🅿️' };
export const tabOf = (kind: string) => EXP_TABS.find((t) => t.kind === kind);

/** expenseTypeLabel (helpers.js) */
const TYPE_CODES: Record<string, string> = { food: 'أكل / إعاشة', housing: 'سكن', transport: 'انتقالات', tools: 'أدوات / معدات', medical: 'علاج', other: 'أخرى', rent: 'إيجار' };
export function typeLabel(v: unknown): string {
  const t = s(v);
  if (!t) return '—';
  return TYPE_CODES[t] || TYPE_CODES[t.toLowerCase()] || t;
}

/** مجموع ترخيص قديم (licenseExpenses) زي ensureExpensesUnified */
export function licenseTotal(e: J): number {
  const a = e.amounts || {};
  if (e.total != null) return toInt(e.total);
  const custom = (Array.isArray(e.customFields) ? e.customFields : []).reduce((acc: number, c: J) => acc + toInt(c && c.value), 0);
  return toInt(toInt(a.renewal || e.renewal) + toInt(a.annualTax) + toInt(a.inspection || e.inspection) + toInt(a.mandatoryIns || e.insurance) + toInt(a.violations || e.violations)
    + toInt(a.lateFine) + toInt(a.plates) + toInt(a.transfer) + toInt(a.replaceLost) + toInt(a.adminFees) + toInt(a.envFees) + toInt(a.other || e.other) + custom);
}

/**
 * ensureExpensesUnified: مصاريف المشرفين القديمة (supervisorExpenses) ومصاريف التراخيص (licenseExpenses) اللي لسه مااتنقلتش لـ expenses
 * بتظهر في القايمة بنفس الشكل. `virtual: true` = لسه مش في expenses (أول حفظ ليها بيكتبها هناك بنفس المعرّف، زي القديمة).
 */
export function unify(expenses: J[], supervisorExpenses: J[], licenseExpenses: J[]): J[] {
  const out = expenses.filter(Boolean).slice();
  const ids = new Set(out.map((e) => e.id));
  for (const e of supervisorExpenses) {
    if (!e || !e.id || ids.has(e.id)) continue;
    ids.add(e.id);
    out.push({ id: e.id, personKind: 'supervisor', personId: e.supervisorId || '', date: e.date || '', type: typeLabel(e.type) === '—' ? '' : typeLabel(e.type), amount: toInt(e.amount), project: e.project || '', section: e.section || '', notes: e.notes || '', virtual: true });
  }
  for (const e of licenseExpenses) {
    if (!e || !e.id || ids.has(e.id)) continue;
    ids.add(e.id);
    out.push({ id: e.id, personKind: 'equipment', personId: e.equipmentId || '', date: e.date || '', type: e.type || 'ترخيص / مصروف معدة', amount: licenseTotal(e), project: e.project || '', section: e.section || '', notes: e.notes || '', amounts: e.amounts || {}, customFields: e.customFields || [], isLicense: true, virtual: true });
  }
  return out;
}

/** expensePersonName: الموظف والعامل والسائق والمعدة name || code || id، والمشرف name */
export function personName(kind: string, id: string, rec: J | undefined): string {
  if (!id) return '—';
  if (!rec) return kind === 'supervisor' ? '' : id;
  if (kind === 'supervisor') return s(rec.name);
  return s(rec.name) || s(rec.code) || id;
}

/** allCatalogItemLabels + defaultExpenseItemsForKind */
const PERSON_DEFAULTS = ['أكل / إعاشة', 'سكن', 'انتقالات', 'أدوات', 'سلفة', 'جزاء / خصم', 'حوافز', 'أخرى', 'وجبات', 'مياه', 'مواصلات', 'علاج', 'حافز', 'مكافأة'];
export function defaultItems(kind: string): string[] {
  if (kind !== 'equipment') return PERSON_DEFAULTS.slice();
  const out: string[] = [];
  for (const list of Object.values(VEHICLE_EXPENSE_CATALOG)) for (const it of list) if (it && !out.includes(it)) out.push(it);
  for (const it of PERSON_DEFAULTS) if (!out.includes(it)) out.push(it);
  return out;
}
export const kindOrSupervisor = (k: string) => ((EXP_KINDS as readonly string[]).includes(k) ? k : 'supervisor');
/** expenseItemSuggestions = seedExpenseItemPool (الافتراضي + المحفوظ + أنواع وبنود مصاريف الفئة) − المخفي، بالترتيب العربي */
export function itemSuggestions(kind: string, pools: J, hidden: J, expenses: J[]): string[] {
  const k = kindOrSupervisor(kind);
  const set = new Set<string>(defaultItems(k));
  for (const x of Array.isArray(pools[k]) ? pools[k] : []) if (s(x)) set.add(s(x));
  for (const e of expenses) {
    if (!e || e.personKind !== k) continue;
    if (e.type) set.add(String(e.type));
    for (const l of Array.isArray(e.lines) ? e.lines : []) { const it = (l && (l.item || l.label)) || ''; if (it) set.add(String(it)); }
  }
  const hid = new Set((Array.isArray(hidden[k]) ? hidden[k] : []).map(String));
  return [...set].filter((x) => !hid.has(x)).sort(arAr);
}
/** saveExpenseItemSuggestion */
export function addItem(pools: J, hidden: J, kind: string, label: string) {
  const k = kindOrSupervisor(kind), v = s(label);
  const p: string[] = (Array.isArray(pools[k]) ? pools[k] : []).slice(), h: string[] = (Array.isArray(hidden[k]) ? hidden[k] : []).slice();
  if (!v) return { pools: p, hidden: h };
  if (!p.includes(v)) p.push(v);
  return { pools: p, hidden: h.filter((x) => x !== v) };
}
/** removeExpenseItemSuggestion: بيتشال من القايمة ويتخفى (عشان مايرجعش من الافتراضي) */
export function removeItem(pools: J, hidden: J, kind: string, label: string) {
  const k = kindOrSupervisor(kind), v = s(label);
  const p: string[] = (Array.isArray(pools[k]) ? pools[k] : []).filter((x: string) => x !== v), h: string[] = (Array.isArray(hidden[k]) ? hidden[k] : []).slice();
  if (v && !h.includes(v)) h.push(v);
  return { pools: p, hidden: h };
}
/** renameExpenseItemSuggestion: في القايمة، وفي مصاريف نفس الفئة (النوع والبنود) */
export function renameItem(pools: J, kind: string, o: string, n: string, expenses: J[]) {
  const k = kindOrSupervisor(kind);
  const p: string[] = (Array.isArray(pools[k]) ? pools[k] : []).slice();
  const i = p.indexOf(o);
  if (i >= 0) p[i] = n; else if (!p.includes(n)) p.push(n);
  const changes: { id: string; set: J; virtual?: boolean }[] = [];
  for (const e of expenses) {
    if (!e || e.personKind !== k) continue;
    const set: J = {};
    if (e.type === o) set.type = n;
    if (Array.isArray(e.lines) && e.lines.some((l: J) => l && (l.item === o || l.label === o))) set.lines = e.lines.map((l: J) => (l && (l.item === o || l.label === o) ? { ...l, item: n, label: n } : l));
    if (Object.keys(set).length) changes.push({ id: e.id, set, virtual: !!e.virtual });
  }
  return { pools: p, changes };
}

export interface ExpForm { personKind: string; personId: string; date?: string; section?: string; project?: string; notes?: string; departmentId?: string; lines: { item?: string; amount?: unknown }[] }
/**
 * doSaveExpense / doSaveVexp: السطور اللي فيها بند ومبلغ > 0، والإجمالي مجموعها. النوع = البند لو واحد، وإلا «N بنود»
 * (والمعدة «القسم (N بنود)»). القسم في الشخص = نوع المصاريف (exDept مش موجود)، وفي المعدة = قسم المعدة.
 */
export function expensePayload(f: ExpForm, today: string): J | string {
  const kind = f.personKind as EKind;
  if (!s(f.personId)) return kind === 'equipment' ? 'اختر المعدة / المركبة من القائمة' : 'اختر الشخص من القائمة';
  const lines = (f.lines || []).map((l) => ({ item: s(l.item), amount: toInt(l.amount) })).filter((l) => l.item && l.amount > 0);
  if (!lines.length) return kind === 'equipment' ? 'أضف بنداً واحداً على الأقل بمبلغ' : 'أضف بنداً واكتب المبلغ (أكبر من صفر)';
  const amount = lines.reduce((acc, l) => acc + toInt(l.amount), 0);
  const section = s(f.section);
  const type = lines.length === 1 ? lines[0].item : kind === 'equipment' ? `${section} (${lines.length} بنود)` : `${lines.length} بنود`;
  const dept = kind === 'equipment' ? s(f.departmentId) : section;
  const out: J = { personKind: kind, personId: s(f.personId), date: s(f.date) || today, type, amount, section, departmentId: dept, categoryId: dept, project: s(f.project), notes: s(f.notes), lines };
  if (kind === 'equipment') { out.isVehicleExpense = true; out.isLicense = section.includes('تراخيص'); }
  return out;
}
/** نسخة مصاريف المشرفين القديمة (supervisorExpenses) زي ما القديمة بتحدّثها */
export const supervisorMirror = (id: string, p: J): J => ({ id, supervisorId: p.personId, date: p.date, type: p.type, amount: p.amount, project: p.project, notes: p.notes, section: p.section });
/** نسخة licenseExpenses للتوافق (مصروف معدة في قسم تراخيص) */
export const licenseMirror = (id: string, p: J): J => ({ id, equipmentId: p.personId, date: p.date, section: p.section, total: p.amount, notes: p.notes, amounts: {}, customFields: (p.lines as J[]).map((l) => ({ label: l.item, value: l.amount })) });

export interface ExpFilters { section?: string; qName?: string; qType?: string; from?: string; to?: string }
/** جدول المصاريف جوه قسم أو «الكل»: الأحدث أولًا */
export function filterExpenses(list: J[], kind: string, f: ExpFilters, nameOf: (e: J) => string): J[] {
  let out = list.filter((e) => e && e.personKind === kind);
  if (f.section) out = out.filter((e) => (e.section || '') === f.section);
  if (f.from) out = out.filter((e) => s(e.date) >= (f.from as string));
  if (f.to) out = out.filter((e) => s(e.date) <= (f.to as string));
  const qn = s(f.qName).toLowerCase(), qt = s(f.qType).toLowerCase();
  if (qn) out = out.filter((e) => smartMatch(nameOf(e), qn) || smartMatch(e.personId, qn));
  if (qt) out = out.filter((e) => smartMatch(e.type, qt) || smartMatch(e.notes, qt));
  return out.sort((a, b) => s(b.date).localeCompare(s(a.date)));
}
export const sumAmount = (xs: J[]) => toInt(xs.reduce((acc, e) => acc + toInt(e.amount), 0));

/** تفصيل البنود في «تفاصيل المصروف»: السطور، أو مبالغ الترخيص القديمة (LICENSE_EXPENSE_FIELDS) والخانات المخصّصة */
export const LICENSE_FIELDS: [string, string][] = [
  ['renewal', 'رسوم تجديد الترخيص'], ['annualTax', 'الضريبة السنوية'], ['inspection', 'رسوم الفحص الفني'], ['mandatoryIns', 'التأمين الإجباري'], ['violations', 'مخالفات مرورية'],
  ['lateFine', 'غرامات تأخير التجديد'], ['plates', 'رسوم اللوحات المعدنية'], ['transfer', 'رسوم نقل الملكية'], ['replaceLost', 'رسوم بدل فاقد/تالف'], ['adminFees', 'رسوم إدارية'], ['envFees', 'رسوم بيئة'], ['other', 'أخرى'],
];
export function detailLines(e: J): { item: string; amount: number }[] {
  if (Array.isArray(e.lines) && e.lines.length) return e.lines.map((l: J) => ({ item: s(l.item || l.label), amount: toInt(l.amount) }));
  const out: { item: string; amount: number }[] = [];
  if (e.amounts && typeof e.amounts === 'object') for (const [k, lab] of LICENSE_FIELDS) { const v = toInt(e.amounts[k]); if (v) out.push({ item: lab, amount: v }); }
  for (const c of Array.isArray(e.customFields) ? e.customFields : []) out.push({ item: s(c && c.label), amount: toInt(c && c.value) });
  return out;
}
