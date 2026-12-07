import { CORE_DEPTS_OF, entityDepartmentId, J } from '../workers/worker-rules';
import { CORE_EQ_DEPTS } from '../equipment/equipment-rules';

/** 13م.4أ: قواعد صفحة الشخص ولوحات الموارد البشرية — منقولة من pages-person-detail.js وboards.js وhelpers.js (departmentsForKind) */
export type PKind = 'worker' | 'supervisor' | 'driver' | 'employee';
export const PERIODS = ['month', 'prev', 'year', 'all', 'custom'] as const;

const pad = (n: number) => String(n).padStart(2, '0');
const lastDay = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate(); // m من 1 لـ 12
/** personFinRange: الفترة بتوقيت القاهرة (today = YYYY-MM-DD) */
export function periodRange(period: (typeof PERIODS)[number], today: string, from?: string, to?: string) {
  const y = Number(today.slice(0, 4)), m = Number(today.slice(5, 7));
  if (period === 'month') return { period, from: `${y}-${pad(m)}-01`, to: `${y}-${pad(m)}-${pad(lastDay(y, m))}`, label: 'الشهر الحالي' };
  if (period === 'prev') { const py = m === 1 ? y - 1 : y, pm = m === 1 ? 12 : m - 1; return { period, from: `${py}-${pad(pm)}-01`, to: `${py}-${pad(pm)}-${pad(lastDay(py, pm))}`, label: 'الشهر السابق' }; }
  if (period === 'year') return { period, from: `${y}-01-01`, to: `${y}-12-31`, label: 'السنة الحالية' };
  if (period === 'custom') return { period, from: from || '', to: to || '', label: '' };
  return { period, from: '', to: '', label: 'كل الفترات' };
}

/** الملاحظات اليدوية: notesLog، ولو مفيش والسجل فيه notes قديمة = سطر واحد (id «legacy») */
export function notesLogOf(p: J): { id: string; text: string; at: string }[] {
  if (Array.isArray(p.notesLog)) return p.notesLog.filter((n: J) => n && typeof n === 'object').map((n: J) => ({ id: String(n.id || ''), text: String(n.text || ''), at: String(n.at || '') }));
  return p.notes ? [{ id: 'legacy', text: String(p.notes), at: '' }] : [];
}

/** personDocsCardHtml: مرفقات سجلات المستندات (أو السجل نفسه)، وبعدها مرفقات الشخص المباشرة اللي اسمها مش مكرر */
export function personDocsList(personDocuments: J[], p: J) {
  const items: { name: string; src: string; date: string; expiry: string; fileId?: string }[] = [];
  const seen = new Set<string>();
  const add = (name: unknown, src: unknown, date: unknown, expiry: unknown, fileId?: unknown) => {
    const n = String(name || '').trim(), key = `${n}|${String(src || '').trim()}`;
    if (!n || seen.has(key)) return;
    seen.add(key); items.push({ name: String(name), src: String(src || ''), date: String(date || ''), expiry: String(expiry || ''), ...(fileId ? { fileId: String(fileId) } : {}) });
  };
  for (const d of personDocuments.filter((x) => x.personId === p.id)) {
    const atts: J[] = Array.isArray(d.attachments) ? d.attachments : [];
    if (atts.length) atts.forEach((a) => add(a.name || d.title || d.docType || 'ملف', d.title || d.docType || 'مستند', a.addedAt || d.date || '', d.expiryDate || '', a.fileId));
    else add(d.title || d.docType || 'مستند', 'سجل مستند', d.date || '', d.expiryDate || '');
  }
  for (const a of (Array.isArray(p.attachments) ? p.attachments : []) as J[]) {
    const nm = a.name || a.storedName || 'ملف';
    if ([...seen].some((k) => k.startsWith(`${String(nm).trim()}|`))) continue;
    add(nm, a.fromDoc || 'مرفق مباشر', a.addedAt || '', '', a.fileId);
  }
  return items;
}

/** HR_HOME_BOARDS بنفس الترتيب */
const BOARDS: { page: string; icon: string; label: string; arr: string; dept?: true; unit?: string }[] = [
  { page: 'employees', icon: '👔', label: 'الموظفون', arr: 'employees', dept: true },
  { page: 'supervisors', icon: '👷', label: 'المشرفون', arr: 'supervisors', dept: true },
  { page: 'workers', icon: '🧑‍🔧', label: 'العمال', arr: 'workers', dept: true },
  { page: 'drivers', icon: '🧑‍🚒', label: 'السائقون', arr: 'drivers', dept: true },
  { page: 'equipment', icon: '🛻', label: 'معدات ومركبات', arr: 'equipment', dept: true },
  { page: 'attendance', icon: '🕒', label: 'حضور الموظفين', arr: 'attendance', unit: 'سجل' },
  { page: 'workerAttendance', icon: '📅', label: 'اليوميات', arr: 'workerAttendance', unit: 'سجل' },
  { page: 'leaves', icon: '🏖️', label: 'الإجازات', arr: 'leaves', unit: 'إجازة' },
  { page: 'performance', icon: '⭐', label: 'تقييم الأداء', arr: 'performanceReviews', unit: 'تقييم' },
];
const CORE: Record<string, { id: string }[]> = { employees: CORE_DEPTS_OF.employee, workers: CORE_DEPTS_OF.worker, supervisors: CORE_DEPTS_OF.supervisor, drivers: CORE_DEPTS_OF.driver, equipment: CORE_EQ_DEPTS };

/** departmentsForKind: أقسام النوع + الأقسام اللي فيها حد منه؛ للأشخاص والمعدات الأقسام الثابتة بس (system ومش jobDept) بترتيبها */
export function departmentsForKind(departments: J[], kind: string, list: J[]): J[] {
  const matched = departments.filter((d) => d && (!d.kind || d.kind === '' || d.kind === 'all' || d.kind === kind || (Array.isArray(d.kinds) && d.kinds.includes(kind))));
  const used = new Set(list.map((p) => p && (p.departmentId || p.categoryId || '')).filter(Boolean));
  for (const d of departments) if (d && used.has(d.id) && !matched.some((x) => x.id === d.id)) matched.push(d);
  const order = CORE[kind].map((c) => c.id);
  const rank = (d: J) => { const i = order.indexOf(d.id); return i < 0 ? (d.jobDept ? 50 : 99) : i; };
  return matched.filter((d) => d && d.system && !d.jobDept).sort((a, b) => (rank(a) - rank(b)) || String(a.name || '').localeCompare(String(b.name || ''), 'ar'));
}

/** renderHrHomePage: الكارت بالعدد، ولكروت الأقسام: النشطين، وأول 4 أقسام بالعدد، و«+N أقسام»، و«بدون قسم». المجموعة اللي null = مالوش صلاحية عليها */
export function hrHomeCards(departments: J[], lists: Record<string, J[] | null>) {
  return BOARDS.filter((b) => lists[b.arr]).map((b) => {
    const list = lists[b.arr] as J[];
    if (!b.dept) return { page: b.page, icon: b.icon, label: b.label, count: list.length, sub: b.unit || '', depts: null };
    const active = list.filter((x) => x.status !== 'inactive' && x.status !== 'retired').length;
    const deps = departmentsForKind(departments, b.arr, list).map((d) => ({ id: String(d.id), name: String(d.name || ''), count: list.filter((x) => entityDepartmentId(x) === String(d.id)).length }))
      .filter((d) => d.count > 0).sort((a, c) => c.count - a.count);
    const none = list.filter((x) => !entityDepartmentId(x)).length;
    return { page: b.page, icon: b.icon, label: b.label, count: list.length, sub: `${active} نشط`, depts: { top: deps.slice(0, 4), more: Math.max(0, deps.length - 4), none } };
  });
}
