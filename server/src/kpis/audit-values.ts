import { DOC_ACTIONS } from '../authz/doc-actions';
import { ROLE_LABELS } from '../authz/roles';

/**
 * سجل التدقيق: القيمة قبل ← القيمة بعد لكل حقل اتغيّر، بشكل يتقري.
 * المصدر: changes.diff ({ set, unset, before } أو { add, remove } للقوايم)، وdetails.before/after لتعديلات المستخدمين.
 */
export interface AuditValue { field: string; label: string; before: string; after: string }
type J = Record<string, unknown>;
const MAX = 400;

const FIELD: Record<string, string> = {
  companyName: 'اسم الشركة', companyNameEn: 'الاسم الإنجليزي', companyChairman: 'رئيس مجلس الإدارة', companyManager: 'مدير الشركة', companyEmail: 'إيميل الشركة', companyPhone: 'هاتف الشركة', companyTaxId: 'الرقم الضريبي',
  companyCommercialRegister: 'السجل التجاري', companyAddress: 'عنوان الشركة', companyPrintFooter: 'تذييل الطباعة', workDaysPerMonth: 'أيام العمل الشهرية', workDaysPerMonthHistory: 'أيام العمل الشهرية (بتاريخ السريان)',
  nextPaymentNo: 'عدّاد أرقام الدفعات', png: 'صورة اللوجو', jobTitles: 'الوظائف', attachThreshold: 'حد المرفق الإجباري', alertSoonDays: 'تنبيه قرب انتهاء الورق (يوم)', alertBudgetWarnPct: 'تحذير الميزانية (%)', alertSupplierAgeDays: 'عمر مستحق المورد (يوم)', alertApprovalDays: 'تأخير طلب الاعتماد (يوم)', alertArchiveSoonDays: 'قرب انتهاء مستندات الأرشيف (يوم)',
  alertArchiveLaterDays: 'التنبيه المبكر للأرشيف (يوم)', alertGuaranteeSoonDays: 'قرب انتهاء خطاب الضمان (يوم)', alertChequeSoonDays: 'قرب استحقاق الشيك (يوم)', alertInvoiceDueDays: 'مهلة سداد الفاتورة (يوم)',
  employeeSalaryMode: 'طريقة حساب الغياب', employeeSalaryModeHistory: 'طريقة حساب الغياب (بتاريخ السريان)', equipmentIdlePercent: 'نسبة توقف المعدة (%)', equipmentIdlePercentHistory: 'نسبة توقف المعدة (بتاريخ السريان)',
  defaultLeaveDays: 'رصيد الإجازات السنوي', leaveExcludeFridays: 'استبعاد الجمعة من الإجازة', retirementAge: 'سن المعاش', defaultFuelPrice: 'سعر الوقود الافتراضي',
  employee: 'أوراق الموظفين', worker: 'أوراق العمال', supervisor: 'أوراق المشرفين', driver: 'أوراق السائقين', equipment: 'أوراق المعدات', resigned: 'أوراق المستقيلين',
  name: 'الاسم', role: 'الدور', active: 'الحالة', canEditData: 'تعديل البيانات', canDeleteData: 'حذف البيانات', canManageUsers: 'إدارة المستخدمين', projectScope: 'المشاريع المسموحة',
  approve: 'اعتماد', reject: 'رفض', print: 'طباعة', export: 'تصدير', pay: 'صرف', cancel: 'إلغاء', post: 'ترحيل',
};
const ACT: Record<string, string> = { view: 'عرض', add: 'إضافة', edit: 'تعديل', delete: 'حذف' };
const dmy = (d: string) => d.replace(/^(\d{4})-(\d{2})-(\d{2})$/, '$3/$2/$1');

function show(field: string, v: unknown): string {
  if (v === null || v === undefined || v === '') return '—';
  if (field === 'png') return 'صورة';
  if (field === 'role') return ROLE_LABELS[v as keyof typeof ROLE_LABELS] ?? String(v);
  if (field === 'active') return v ? 'نشط' : 'موقوف';
  if (typeof v === 'boolean') return (DOC_ACTIONS as readonly string[]).includes(field) ? (v ? 'مسموح' : 'ممنوع') : v ? 'نعم' : 'لا';
  let s: string;
  if (Array.isArray(v)) {
    s = !v.length ? 'فاضية' : v.map((x) => {
      if (x === null || typeof x !== 'object') return String(x);
      const o = x as J;
      return typeof o.from === 'string' && 'value' in o ? `من ${dmy(o.from)}: ${String(o.value)}` : o.label ? String(o.label) : JSON.stringify(x);
    }).join('، ');
  } else if (typeof v === 'object') s = JSON.stringify(v);
  else s = dmy(String(v));
  return s.length > MAX ? `${s.slice(0, MAX)}…` : s;
}
const row = (field: string, before: unknown, after: unknown): AuditValue => ({ field, label: FIELD[field] ?? field, before: show(field, before), after: show(field, after) });
const obj = (v: unknown): J => (v && typeof v === 'object' && !Array.isArray(v) ? (v as J) : {});

/** تعديلات البيانات: التعديل = الحقول قبل وبعد. الإضافة والحذف مالهمش «قبل/بعد» (اسم العملية كفاية) إلا مستند إعدادات جديد */
export function dataChanges(c: { op: string; collection: string; record_id?: string; diff: J | null } | undefined): AuditValue[] {
  const d = c?.diff;
  if (!c || !d) return [];
  if (Array.isArray(d.add) || Array.isArray(d.remove)) return [row('القايمة', (d.remove as unknown[])?.length ? d.remove : null, (d.add as unknown[])?.length ? d.add : null)];
  const isDoc = c.collection === '$doc';
  if (c.op !== 'update' && !(isDoc && c.op === 'insert')) return [];
  const before = obj(d.before), set = obj(d.set), unset = Array.isArray(d.unset) ? (d.unset as string[]) : [];
  if (obj(d.before).truncated) return [row(c.record_id ?? '', 'قيمة كبيرة (محفوظة كبصمة)', 'اتغيّرت')];
  if (isDoc && 'set' in d && (Array.isArray(d.set) || typeof d.set !== 'object')) return [row('القايمة', d.before, d.set)];
  return [...new Set([...Object.keys(set), ...unset])].filter((k) => JSON.stringify(before[k] ?? null) !== JSON.stringify(unset.includes(k) ? null : set[k] ?? null)).map((k) => row(k, before[k], unset.includes(k) ? null : set[k]));
}

/** تعديلات المستخدمين والصلاحيات (audit_log.details.before/after) — صلاحيات كل صفحة في سطر */
export function securityChanges(details: J | null): AuditValue[] {
  if (!details?.before && !details?.after) return [];
  const b = obj(details.before), a = obj(details.after), out: AuditValue[] = [];
  const acts = (v: unknown) => String(v || '').split(',').filter(Boolean).map((x) => ACT[x] ?? x).join('، ') || 'ممنوع';
  for (const k of new Set([...Object.keys(b), ...Object.keys(a)])) {
    if (k === 'pages') { const pb = obj(b.pages), pa = obj(a.pages); for (const p of Object.keys({ ...pb, ...pa })) out.push({ field: `page:${p}`, label: p, before: acts(pb[p]), after: acts(pa[p]) }); }
    else if (k === 'projectScope') { const t = (v: unknown) => (v === null || v === undefined ? 'كل المشاريع' : show(k, v)); out.push({ field: k, label: FIELD[k], before: t(b[k]), after: t(a[k]) }); }
    else out.push(row(k, b[k], a[k]));
  }
  return out;
}
