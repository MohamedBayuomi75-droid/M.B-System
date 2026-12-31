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

/** الشاشة اللي بتسجّل البند. مقفول = مستندها بيرحّل على نفس الحساب فالإدخال هنا يحسبه مرتين، ومفتوح = تنبيه بس */
export interface ItemGuide { locked: boolean; screen: string | null; path: string | null; note: string }
const DUES = ['مستحقات الأفراد والمعدات', '/worker-dues'], ASSETS = ['الأصول الثابتة وخطابات الضمان', '/accounting/assets'], STORES = ['المخازن', '/warehouses'], COLLECTIONS = ['التحصيلات', '/client-collections'], CERTS = ['المستخلصات', '/client-certificates'];
const closed = ([screen, path]: string[], note: string): ItemGuide => ({ locked: true, screen, path, note });
const open = ([screen, path]: (string | null)[], note: string): ItemGuide => ({ locked: false, screen, path, note });
const GUIDES: Record<string, ItemGuide> = {
  'cost.labor': closed(DUES, 'أجور العمال بتتحسب من اليوميات في «مستحقات الأفراد والمعدات»، وبتتدفع من هناك.'),
  'cost.site_staff': closed(DUES, 'رواتب المشرفين والسواقين بتتحسب في «مستحقات الأفراد والمعدات»، وبتتدفع من هناك.'),
  'cost.equipment': closed(DUES, 'أيام المعدات والسيارات المؤجرة بتتحسب في «مستحقات الأفراد والمعدات»، وبتتدفع من هناك.'),
  'expense.admin_salaries': closed(DUES, 'رواتب الموظفين بتتحسب في «مستحقات الأفراد والمعدات»، وبتتدفع من هناك.'),
  'cost.depreciation': closed(ASSETS, 'إهلاك المعدات بيتحسب كل شهر من «الأصول الثابتة وخطابات الضمان».'),
  'expense.depreciation': closed(ASSETS, 'الإهلاك بيتحسب كل شهر من «الأصول الثابتة وخطابات الضمان».'),
  'expense.asset_loss': closed(ASSETS, 'خسارة بيع الأصل بتتحسب لوحدها لما تسجّل البيع من «الأصول الثابتة وخطابات الضمان».'),
  'cost.materials': closed(STORES, 'الخامات بتتحسب على المشروع لما تتصرف له من «المخازن».'),
  'cost.inventory_variance': closed(STORES, 'العجز والتلف بيتسجّل بتسوية جرد من «المخازن».'),
  'cost.supply': closed(['التوريدات', '/warehouses/supply'], 'تكلفة الخامات المباعة بتتحسب من مستخلص التوريد في «التوريدات».'),
  'cost.subcontractors': closed(['مستخلصات مقاولي الباطن', '/subcontractor-certificates'], 'شغل مقاول الباطن بيتسجّل بمستخلص من «مستخلصات مقاولي الباطن».'),
  'cost.direct_purchases': open(['فواتير الموردين', '/supplier-invoices'], 'فاتورة المورد بتنزل على البند ده لوحدها من «فواتير الموردين». سجّل هنا المشتريات الصغيرة اللي من غير فاتورة مورد بس.'),
  'cost.fuel': open(['صرف الوقود', '/fuel-logs'], 'اللي بيتسجّل في «صرف الوقود» محسوب في تكلفة المشروع لوحده. تسجيل نفس المبلغ هنا على المشروع يحسبه مرتين.'),
  'cost.labor_office': open(CERTS, 'خصم مكتب العمل بينزل لوحده مع مستخلص العميل من «المستخلصات». سجّل هنا اللي مش مخصوم في مستخلص بس.'),
  'cost.contracting_insurance': open(CERTS, 'التأمينات المخصومة بتنزل لوحدها مع مستخلص العميل من «المستخلصات». سجّل هنا اللي مش مخصوم في مستخلص بس.'),
  'cost.guarantee_fees': open(ASSETS, 'عمولة إصدار الخطاب وتجديده بتنزل لوحدها من حركته في «الأصول الثابتة وخطابات الضمان». سجّل هنا الرسوم التانية بس.'),
  'cost.certificate_stamps': open(COLLECTIONS, 'الدمغات والرسوم اللي العميل خصمها وقت التحصيل بتنزل لوحدها لما تقفل بيها الفرق من «التحصيلات». سجّل هنا اللي انت دفعته بس.'),
  'expense.social_insurance': open([null, null], 'استحقاق الرواتب مش محسوب فيه حصة الشركة في التأمينات، فسجّلها هنا.'),
  'expense.bank_charges': open([null, null], 'عمولة التحويل اللي بتتكتب مع الدفعة أو التحصيل بتنزل هنا لوحدها. سجّل هنا باقي مصاريف البنك بس.'),
  'expense.discount_allowed': open(COLLECTIONS, 'الخصم المسموح به للعميل بينزل لوحده لما تقفل بيه الفرق من «التحصيلات». سجّل هنا الباقي بس.'),
};
export const guideOf = (systemKey?: string | null): ItemGuide | null => (systemKey && GUIDES[systemKey]) || null;
export const lockedMessage = (item: string, g: ItemGuide): string => `«${item}» بيتسجّل من شاشة «${g.screen}» وبينزل الدفتر لوحده. تسجيله هنا كمان يحسب نفس المبلغ مرتين.`;

/** المزامنة القديمة حفظت على البنود دي «مقفول» من غير ما يتطبّق، والقفل بقى من GUIDES بس، فعلامتهم المحفوظة مابتتقريش */
const FLAG_IGNORED: readonly string[] = ['cost.direct_purchases', 'cost.fuel', 'cost.maintenance', 'cost.labor_office', 'cost.contracting_insurance', 'expense.social_insurance', 'expense.discount_allowed'];
/** مسموح يتسجّل هنا؟ المقفول من القاعدة، والباقي بإعداد المحاسب على البند */
export function manualEntryOf(a: { system_key: string | null; manual_entry?: boolean | null }): boolean {
  if (guideOf(a.system_key)?.locked) return false;
  return FLAG_IGNORED.includes(a.system_key ?? '') || (a.manual_entry ?? true);
}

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
  return { costType, manualEntry: manualEntryOf({ system_key: a.system_key }), requiresProject: direct, requiresAttachment: false, splittable: cost, maxAmount: null as string | null };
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
