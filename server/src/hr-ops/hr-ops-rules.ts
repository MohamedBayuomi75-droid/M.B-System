/**
 * 13م.4ب (DEC-0156 م-2): قواعد «حركة ونقل الموارد» و«تقييم الأداء» منقولة من renderer/modules/hr/pages-ops.js — دوال صافية.
 */
import { smartMatch } from '../common/smart-search';
import { toInt } from '../dailies/dailies-rules';

/* eslint-disable @typescript-eslint/no-explicit-any */
export type J = Record<string, any>;

export const TR_KINDS = ['worker', 'supervisor', 'driver', 'employee', 'equipment'] as const;
export type TrKind = (typeof TR_KINDS)[number];
export const TR_COLL: Record<TrKind, string> = { worker: 'workers', supervisor: 'supervisors', driver: 'drivers', employee: 'employees', equipment: 'equipment' };
/** transferKindLabel */
export const TR_LABEL: Record<TrKind, string> = { worker: 'عامل', supervisor: 'مشرف', driver: 'سائق', employee: 'موظف', equipment: 'معدة / مركبة' };
export const trKindLabel = (k: string) => (TR_LABEL as Record<string, string>)[k] || k || '';

export const PERF_KINDS = ['employee', 'worker', 'supervisor', 'driver'] as const;
export type PerfKind = (typeof PERF_KINDS)[number];
export const PERF_COLL: Record<PerfKind, string> = { employee: 'employees', worker: 'workers', supervisor: 'supervisors', driver: 'drivers' };
/** عناوين الأقسام بنفس ترتيب renderPerformancePage */
export const PERF_SECTIONS: { kind: PerfKind; title: string; stat: string }[] = [
  { kind: 'employee', title: '👔 الموظفين', stat: 'تقييمات موظفين' },
  { kind: 'worker', title: '🧑‍🔧 العمال', stat: 'تقييمات عمال' },
  { kind: 'supervisor', title: '🧑‍💼 المشرفون', stat: 'تقييمات مشرفين' },
  { kind: 'driver', title: '🧑‍🚒 السائقون', stat: 'تقييمات سائقين' },
];

/** transferRefName: الاسم، والمعدة typeLabel || name || code */
export function refName(kind: string, rec: J | undefined): string {
  if (!rec) return '';
  if (kind === 'equipment') return String(rec.typeLabel || rec.name || rec.code || '');
  return String(rec.name || '');
}

/** renderTransfersPage: الأحدث أولًا، وفلتر النوع، والبحث في الاسم والمشروعين والسبب (smartMatch) */
export function filterTransfers<T extends J>(list: T[], kind: string, q: string, nameOf: (t: T) => string): T[] {
  let out = list.slice().sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
  if (kind) out = out.filter((t) => t.kind === kind);
  const s = String(q || '').trim().toLowerCase();
  if (s) out = out.filter((t) => smartMatch(nameOf(t).toLowerCase(), s) || smartMatch(t.fromProject, s) || smartMatch(t.toProject, s) || smartMatch(t.reason, s));
  return out;
}

/** score(r): الالتزام + الحضور + الإنتاجية + الجودة + تقييم المدير − المخالفات */
export function perfScore(r: J): number {
  return toInt(r.commitment) + toInt(r.attendanceScore) + toInt(r.productivity) + toInt(r.quality) + toInt(r.managerScore) - toInt(r.violations);
}

/** تقسيم التقييمات: الأحدث أولًا، والنوع المش معروف بيروح للعمال (زي القديمة) */
export function groupPerf<T extends J>(list: T[]): Record<PerfKind, T[]> {
  const by: Record<PerfKind, T[]> = { employee: [], worker: [], supervisor: [], driver: [] };
  for (const r of list.slice().sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')))) {
    const k = (r.kind || 'worker') as PerfKind;
    (by[k] ?? by.worker).push(r);
  }
  return by;
}

/** نفس اسم المشروع (بعد الـ trim) لمشروع واحد بس — وإلا مفيش معرّف (زي القديمة اللي بتكتب الاسم بس) */
export function projectIdByName(projects: J[], name: string): string {
  const n = String(name || '').trim();
  if (!n) return '';
  const hits = projects.filter((p) => String(p.name || '').trim() === n);
  return hits.length === 1 ? String(hits[0].id) : '';
}
