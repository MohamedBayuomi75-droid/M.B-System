import { Money } from '../common/money';
/**
 * خصائص بنود المصروفات على شجرة الحسابات (مرحلة أ): الحساب التحليلي تحت 5 (التكاليف) و61 و62 و64 (المصروفات) هو «البند».
 * القواعد هنا افتراضية بتتحط عند المزامنة، والمحاسب يعدّلها بعد كده.
 */
export const COST_TYPES = [
  { code: 'material', label: 'مواد' },
  { code: 'labor', label: 'عمالة' },
  { code: 'equipment', label: 'معدات' },
  { code: 'subcontract', label: 'مقاولو باطن' },
  { code: 'site', label: 'مصروفات مواقع' },
  { code: 'admin', label: 'إدارية وعمومية' },
  { code: 'finance', label: 'تمويلية وأخرى' },
] as const;
export const COST_TYPE_CODES: string[] = COST_TYPES.map((c) => c.code);

/** الفروع اللي ينفع حساباتها التحليلية تبقى بنود مصروف (الإهلاك والمخصصات 63 بيتولّدوا من النظام والقيود) */
const BRANCHES: Record<string, string> = { '511': 'material', '512': 'labor', '513': 'equipment', '514': 'subcontract', '515': 'site', '516': 'site', '517': 'material', '52': 'site', '61': 'admin', '62': 'admin', '64': 'finance', '65': 'finance' };

/** حسابات بتتغذّى تلقائياً من مصدر تاني (مستحقات، مخزن، وقود، فواتير…) — الإدخال اليدوي عليها يعمل عدّ مزدوج */
export const AUTO_FED_KEYS: readonly string[] = [
  'cost.materials', 'cost.direct_purchases', 'cost.labor', 'cost.site_staff', 'cost.equipment', 'cost.fuel', 'cost.maintenance', 'cost.supply',
  'cost.subcontractors', 'cost.depreciation', 'cost.labor_office', 'cost.contracting_insurance', 'cost.inventory_variance',
  'expense.admin_salaries', 'expense.social_insurance', 'expense.discount_allowed',
];

export function costTypeOf(code: string): string | null {
  for (const p of [code.slice(0, 3), code.slice(0, 2)]) if (BRANCHES[p]) return BRANCHES[p];
  return null;
}
/** حساب مصروف تحليلي نشط تحت فرع مسموح (ماعدا الإهلاك) */
export function isExpenseItemAccount(a: { type: string; code: string; active: boolean; child_count: number }): boolean {
  return a.type === 'expense' && a.active && a.child_count === 0 && costTypeOf(a.code) !== null;
}
export function itemDefaults(a: { code: string; system_key: string | null }) {
  const costType = costTypeOf(a.code) as string;
  const direct = a.code.startsWith('51');
  const cost = a.code.startsWith('5');
  return { costType, manualEntry: !(a.system_key && AUTO_FED_KEYS.includes(a.system_key)), requiresProject: direct, requiresAttachment: false, splittable: cost, maxAmount: null as string | null };
}

const pad = (n: number) => String(n).padStart(2, '0');
/** أقساط الإطفاء الشهرية: أول قسط في شهر prepaidFrom، وكل قسط تاريخه آخر يوم في الشهر. آخر قسط بياخد باقي التقريب (الإجمالي بيتطابق بالظبط). */
export function amortSchedule(total: string, prepaidFrom: string, months: number): { n: number; date: string; amount: string }[] {
  const y0 = Number(prepaidFrom.slice(0, 4)), m0 = Number(prepaidFrom.slice(5, 7)) - 1;
  const base = Money.of(total).div(String(months)).round();
  const out: { n: number; date: string; amount: string }[] = [];
  let used = Money.zero();
  for (let i = 0; i < months; i++) {
    const idx = m0 + i, y = y0 + Math.floor(idx / 12), m = (idx % 12) + 1;
    const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const amt = i === months - 1 ? Money.of(total).minus(used) : base;
    used = used.plus(amt);
    out.push({ n: i + 1, date: `${y}-${pad(m)}-${pad(last)}`, amount: amt.toFixed() });
  }
  return out;
}
