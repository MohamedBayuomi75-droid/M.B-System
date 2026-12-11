import { Money } from '../common/money';
import type { J } from './gl-rules';

/**
 * قوالب الترحيل (10.4، DEC-0148 د-7) — **مقترحة** ومكتوبة بمفاتيح الحسابات (coa-template `key`)، فتغيير الكود أو الاسم في الدليل مابيبوظهاش.
 * كل قالب ليه نسخة: أي تعديل في القالب = نسخة جديدة لازم تتعتمد تاني (gl_posting_templates). مفيش توليد بقالب مش معتمد.
 * القالب بيرجّع سطور القيد أو سبب التخطي (المستند مالوش أثر محاسبي، أو ناقص بيانات) — والسطور لازم تتوازن.
 */
export interface PostCtx {
  /** مركز تكلفة المشروع (بالاسم أو بالمعرّف)، أو null */
  ccByProjectName: (name: string) => string | null;
  ccByProjectId: (id: string) => string | null;
  adminCc: string | null;
  /** مركز تكلفة المعدات (للاستحقاق) */
  equipmentCc: string | null;
  /** حساب الخزنة (معرّف الحساب) — الدفعات القديمة من غير خزنة = الخزنة الرئيسية (cash.main) */
  treasuryAccount: (treasuryId: string | null | undefined) => string | null;
  /**
   * D-0019 (DEC-0153): الفاتورة الأصلية ملغاة (بمرتجع كامل) **ومالهاش قيد شغّال** ← مرتجعها مايترحّلش (أثرهم مع بعض صفر، زي الرصيد).
   * لو الفاتورة اترحّلت قبل الإلغاء، المرتجع بيترحّل عشان يرجّع الأستاذ صفر.
   */
  voidedUnposted?: (invoiceId: string) => boolean;
}
/** سطر بمفتاح حساب (أو معرّف حساب مباشر للخزاين) */
/** `party`: الطرف (مورد / عامل / …) على سطور حسابات المراقبة — عشان مطابقة الحساب الفرعي بالأستاذ (10.5، د-9) */
export interface TLine { key?: string; accountId?: string; cc?: string | null; debit?: Money; credit?: Money; description: string; party?: { type: string; id: string } }
export interface Built { date: string; description: string; lines: TLine[] }
export interface Template {
  docType: string; version: number; label: string; source: string;
  /** وصف السطور للمحاسب (بيظهر في الشاشة للاعتماد) */
  spec: string[];
  /** مفاتيح الحسابات اللي القالب بيستخدمها (بتتأكد إنها موجودة وتحليلية قبل التوليد) */
  keys: string[];
  build: (doc: J, ctx: PostCtx) => Built | { skip: string };
}

const amt = (v: unknown) => { const n = Number(v); return Number.isFinite(n) ? Money.of(String(v)).round() : Money.zero(); };
const pos = (m: Money) => !m.isZero() && !m.isNegative();
const s = (v: unknown) => String(v ?? '').trim();

/** فاتورة / مرتجع مورد: المصروف = الصافي + الخصم − الضريبة (فبيشيل الدمغة والخصم التجاري)، والضريبة مدخلات، والمورد بالصافي، والخصم من المنبع مستحق */
function invoiceLines(d: J, ctx: PostCtx, sign: 1 | -1): Built | { skip: string } {
  if (d.cancelled) return { skip: 'فاتورة ملغاة — مالهاش أثر' };
  const net = amt(d.netInvoice), vat = amt(d.vat), wht = amt(d.withheld);
  const expense = net.plus(wht).minus(vat);
  if (!pos(net)) return { skip: 'الصافي صفر أو سالب' };
  if (expense.isNegative()) return { skip: 'الضريبة أكبر من الصافي + الخصم — راجع الفاتورة' };
  const cc = ctx.ccByProjectName(s(d.project)) ?? ctx.adminCc;
  const no = s(d.invoiceNo) || s(d.internalNo);
  const party = d.supplierId ? { type: 'supplier', id: s(d.supplierId) } : undefined;
  const L = (key: string, m: Money, debitSide: boolean, description: string, withCc = false): TLine | null => (pos(m) ? { key, cc: withCc ? cc : null, ...(debitSide === (sign === 1) ? { debit: m } : { credit: m }), description, ...(key === 'ap.control' && party ? { party } : {}) } : null);
  const lines = [
    L('cost.direct_purchases', expense, true, `${sign === 1 ? 'فاتورة' : 'مرتجع'} مورد ${no}`, true),
    L('tax.vat_input', vat, true, `ضريبة القيمة المضافة — ${no}`),
    L('ap.control', net, false, `المورد — ${no}`),
    L('tax.wht_payable', wht, false, `خصم من المنبع — ${no}`),
  ].filter(Boolean) as TLine[];
  return { date: s(d.date), description: `${sign === 1 ? 'فاتورة' : 'مرتجع'} مورد ${no}${d.project ? ` — ${s(d.project)}` : ''}`, lines };
}

/** مفتاح حساب القناة لطريقة التحصيل (باك لوج #9) — الطرق اللي قناتها مش معروفة بتتخطّى */
const COLLECTION_CHANNEL: Record<string, string> = { 'نقدي': 'cash.main', 'تحويل بنكي': 'bank.current', 'شيك': 'cheques.receivable' };
/** تحصيل عميل (sign=1) أو عكسه (sign=-1): مدين القناة / دائن العملاء، والعكس للعكس. المبلغ بـ Money 6 خانات */
function collectionLines(d: J, sign: 1 | -1): Built | { skip: string } {
  const st = s(d.status);
  if (sign === 1 && st !== 'مسجّل') return { skip: 'تحصيل ملغي — مالوش قيد' };
  if (sign === -1 && st !== 'ملغي') return { skip: 'التحصيل مش ملغي' };
  const a = amt(d.amount);
  if (!pos(a)) return { skip: 'المبلغ صفر' };
  const channel = COLLECTION_CHANNEL[s(d.method)];
  if (!channel) return { skip: `طريقة «${s(d.method)}» قناتها مش معروفة — قيد يدوي` };
  const ref = s(d.code) || s(d.id);
  const party = { type: 'customer', id: s(d.customerId) };
  const rev = sign === -1;
  return { date: s(d.date), description: `${rev ? 'عكس تحصيل' : 'تحصيل'} عميل ${ref}`, lines: [
    { key: channel, ...(rev ? { credit: a } : { debit: a }), description: `${rev ? 'عكس ' : ''}تحصيل ${ref}` },
    { key: 'ar.control', ...(rev ? { debit: a } : { credit: a }), description: `العميل — ${ref}`, party },
  ] };
}
export const POSTING_TEMPLATES: Template[] = [
  {
    docType: 'supplier-invoice', version: 2, label: 'فاتورة مورد', source: 'ledger.invoices (مش مرتجع)',
    spec: ['مدين: مشتريات مباشرة للمواقع (5112) بمركز تكلفة المشروع (أو الإدارة العامة) = الصافي + الخصم من المنبع − الضريبة', 'مدين: ضريبة القيمة المضافة على المشتريات (1247)', 'دائن: الموردين (2211) بالصافي — وعليه المورد كطرف (ن2)', 'دائن: ضرائب الخصم والإضافة المستحقة (2232)', 'الفاتورة الملغاة مالهاش أثر'],
    keys: ['cost.direct_purchases', 'tax.vat_input', 'ap.control', 'tax.wht_payable'],
    build: (d, ctx) => (d.isReturn ? { skip: 'مرتجع — قالبه لوحده' } : invoiceLines(d, ctx, 1)),
  },
  {
    docType: 'supplier-return', version: 3, label: 'مرتجع مورد', source: 'ledger.invoices (مرتجع)',
    spec: ['عكس قيد الفاتورة: مدين الموردين بالصافي ومدين الخصم من المنبع، ودائن المشتريات والضريبة',
      'مرتجع فاتورة ملغاة مالهاش قيد مالوش أثر (الاتنين صفر مع بعض)، ولو الفاتورة اترحّلت قبل الإلغاء المرتجع بيترحّل (D-0019)'],
    keys: ['cost.direct_purchases', 'tax.vat_input', 'ap.control', 'tax.wht_payable'],
    build: (d, ctx) => (!d.isReturn ? { skip: 'مش مرتجع' }
      : d.linkedInvoiceId && ctx.voidedUnposted?.(s(d.linkedInvoiceId)) ? { skip: 'مرتجع فاتورة ملغاة مالهاش قيد — أثرهم مع بعض صفر' }
      : invoiceLines(d, ctx, -1)),
  },
  {
    docType: 'supplier-payment', version: 2, label: 'دفعة مورد', source: 'ledger.payments',
    spec: ['سداد للمورد: مدين الموردين (2211) / دائن حساب الخزنة (الخزنة الرئيسية 1211 لو الدفعة من غير خزنة)', 'تحصيل من المورد: العكس'],
    keys: ['ap.control', 'cash.main'],
    build: (d, ctx) => {
      const a = amt(d.amount);
      if (!pos(a)) return { skip: 'المبلغ صفر' };
      if (d.direction !== 'pay' && d.direction !== 'collect') return { skip: 'دفعة من غير اتجاه (B-53) — تتراجع الأول' };
      const tr = ctx.treasuryAccount(d.treasuryId);
      if (!tr) return { skip: 'الخزنة مش مربوطة بحساب' };
      const ref = s(d.internalNo) || `#${s(d.paymentNo)}`;
      const pay = d.direction === 'pay';
      return { date: s(d.date), description: `${pay ? 'سداد لمورد' : 'تحصيل من مورد'} ${ref}`, lines: [
        { key: 'ap.control', ...(pay ? { debit: a } : { credit: a }), description: `المورد — ${ref}`, party: { type: 'supplier', id: s(d.supplierId) } },
        { accountId: tr, ...(pay ? { credit: a } : { debit: a }), description: `الخزنة — ${ref}` },
      ] };
    },
  },
  {
    docType: 'worker-payment', version: 2, label: 'صرف مستحقات', source: 'workerPayments (الصرف الفعلي بس)',
    spec: ['مدين: مستحقات العمال / الموظفين / المعدات حسب نوع الشخص (2221 / 2222 / 2223)، أو سلف العمال / الموظفين (1241 / 1242) لو الصرف سلفة', 'دائن: حساب الخزنة (الخزنة الرئيسية لو من غير خزنة)', 'الإضافات المستحقة والخصومات مش حركة نقدية — مالهاش قيد هنا'],
    keys: ['payroll.workers_payable', 'payroll.employees_payable', 'payroll.equipment_payable', 'advances.workers', 'advances.employees', 'cash.main'],
    build: (d, ctx) => {
      if (d.type !== 'pay') return { skip: 'مش صرف فعلي (إضافة مستحقة أو خصم)' };
      const a = amt(d.amount);
      if (!pos(a)) return { skip: 'المبلغ صفر' };
      const tr = ctx.treasuryAccount(d.treasuryId);
      if (!tr) return { skip: 'الخزنة مش مربوطة بحساب' };
      const pt = s(d.personType) || 'worker';
      const key = d.isAdvance ? (pt === 'employee' ? 'advances.employees' : 'advances.workers') : pt === 'employee' ? 'payroll.employees_payable' : pt === 'equipment' ? 'payroll.equipment_payable' : 'payroll.workers_payable';
      return { date: s(d.date), description: `صرف ${d.isAdvance ? 'سلفة' : 'مستحقات'} — ${s(d.payCategory) || pt}`, lines: [
        { key, debit: a, description: s(d.payCategory) || 'صرف', party: { type: pt, id: s(d.personId || d.workerId) } },
        { accountId: tr, credit: a, description: 'الخزنة' },
      ] };
    },
  },
  {
    docType: 'cost', version: 1, label: 'تكلفة / مصروف', source: 'costs',
    spec: ['مدين: مصروفات تشغيل المواقع (5153) بمركز تكلفة المشروع (أو الإدارة العامة) = المبلغ بكل السطور (TR-10)', 'دائن: خزاين المواقع (العُهد) (1212)'],
    keys: ['cost.site_misc', 'cash.sites'],
    build: (d, ctx) => {
      const lines = Array.isArray(d.lines) && d.lines.length ? d.lines : null;
      const a = lines ? Money.sum(lines.map((l: J) => String(Math.round(Number(l && l.amount) || 0)))) : amt(Math.round(Number(d.amount) || 0));
      if (!pos(a)) return { skip: 'المبلغ صفر' };
      const cc = (d.projectId ? ctx.ccByProjectId(s(d.projectId)) : null) ?? ctx.ccByProjectName(s(d.project)) ?? ctx.adminCc;
      const item = s(d.item) || (lines ? lines.map((l: J) => s(l.item)).filter(Boolean).join(' + ') : '') || 'مصروف';
      return { date: s(d.date), description: `تكلفة: ${item}${d.project ? ` — ${s(d.project)}` : ''}`, lines: [
        { key: 'cost.site_misc', cc, debit: a, description: item },
        { key: 'cash.sites', credit: a, description: 'العُهدة' },
      ] };
    },
  },
  {
    docType: 'client-collection', version: 1, label: 'تحصيل من عميل', source: 'client_collections (التحصيلات المسجّلة)',
    spec: ['مدين: حساب القناة حسب طريقة التحصيل — نقدي: الخزينة الرئيسية (1211)، تحويل بنكي: البنوك (1213)، شيك: شيكات تحت التحصيل (1214)', 'دائن: العملاء (حساب مراقبة 1221) بنفس المبلغ — وعليه العميل كطرف',
      'طريقة «دفعة مقدمة» أو «أخرى»: بتتخطّى ومش بتتولّد (القناة مش معروفة) — تتسجّل بقيد يدوي', 'المبلغ بدقة 6 خانات (HALF_UP)؛ التحصيل الملغي قبل الترحيل مالوش قيد'],
    keys: ['ar.control', 'cash.main', 'bank.current', 'cheques.receivable'],
    build: (d) => collectionLines(d, 1),
  },
  {
    docType: 'client-collection-reversal', version: 1, label: 'عكس تحصيل عميل ملغي', source: 'client_collections (الملغي بعد ما اترحّل)',
    spec: ['عكس قيد التحصيل المرحّل: مدين العملاء (1221) وعليه العميل، ودائن حساب القناة بنفس المبلغ', 'بتاريخ الإلغاء — القيد الأصلي ما بيتعدّلش ولا بيتمسح (عكس مش تعديل)'],
    keys: ['ar.control', 'cash.main', 'bank.current', 'cheques.receivable'],
    build: (d) => collectionLines(d, -1),
  },
  {
    docType: 'labor-accrual', version: 1, label: 'استحقاق أجور العمالة والموظفين', source: 'المستحقات (لكل شخص ولكل شهر) — نفس محرك شاشة المستحقات',
    spec: ['مدين: أجور العمال (5121) بمركز تكلفة كل مشروع حسب أجر أيامه فيه (العمال والسواقين والمشرفين)، أو رواتب الموظفين الإداريين (5211) على الإدارة العامة',
      'مدين: البدلات والمكافآت المستحقة على الإدارة العامة', 'دائن: نفس حساب التكلفة بالخصومات والمصاريف على الشخص (تخفيض)',
      'دائن: مستحقات العمال / الموظفين (2221 / 2222) بالصافي — وعليه الشخص كطرف', 'الشهر بيتولّد بعد ما يخلص (قيد واحد لكل شخص في الشهر)'],
    keys: ['cost.labor', 'expense.admin_salaries', 'payroll.workers_payable', 'payroll.employees_payable'],
    build: (d, ctx) => accrualLines(d, ctx),
  },
  {
    docType: 'equipment-accrual', version: 1, label: 'استحقاق المعدات والسيارات المؤجرة', source: 'مستحقات المعدات (لكل معدة ولكل شهر)',
    spec: ['مدين: تشغيل المعدات (5131) على مركز تكلفة المعدات = المستحق − الخصومات − المصاريف', 'دائن: مستحقات المعدات والسيارات المؤجرة (2223) — وعليه المعدة كطرف'],
    keys: ['cost.equipment', 'payroll.equipment_payable'],
    build: (d, ctx) => accrualLines(d, ctx),
  },
];
/** سطور الاستحقاق من مستند الاستحقاق (accruals.ts) */
function accrualLines(d: J, ctx: PostCtx): Built | { skip: string } {
  const net = d.net as Money, base = d.base as Money, extras = d.extras as Money, ded = d.deductions as Money;
  if (net.isNegative() || net.isZero()) return { skip: 'الصافي صفر أو سالب (الخصومات أكبر من المستحق)' };
  const party = { type: String(d.kind), id: String(d.personId) };
  const label = `استحقاق ${d.month} — ${d.name}`;
  if (d.kind === 'equipment') {
    return { date: d.date, description: label, lines: [
      { key: 'cost.equipment', cc: ctx.equipmentCc ?? ctx.adminCc, debit: net, description: label },
      { key: 'payroll.equipment_payable', credit: net, description: label, party },
    ] };
  }
  const emp = d.kind === 'employee';
  const costKey = emp ? 'expense.admin_salaries' : 'cost.labor';
  const lines: TLine[] = [];
  if (emp) { if (pos(base)) lines.push({ key: costKey, cc: ctx.adminCc, debit: base, description: 'الراتب' }); }
  else {
    // أجر الأيام بمركز تكلفة كل مشروع؛ الفرق بين مجموع الأيام والمستحق (تقريب) على آخر سطر
    const parts = [...(d.byProject as Map<string, Money>).entries()].filter(([, m]) => pos(m));
    let left = base;
    parts.forEach(([pr, m], i) => {
      const amount = i === parts.length - 1 ? left : m.round();
      left = left.minus(amount);
      if (pos(amount)) lines.push({ key: costKey, cc: (pr ? ctx.ccByProjectName(pr) : null) ?? ctx.adminCc, debit: amount, description: pr ? `أيام — ${pr}` : 'أيام من غير مشروع' });
    });
    if (!parts.length && pos(base)) lines.push({ key: costKey, cc: ctx.adminCc, debit: base, description: 'أيام' });
  }
  if (pos(extras)) lines.push({ key: costKey, cc: ctx.adminCc, debit: extras, description: 'بدلات ومكافآت مستحقة' });
  if (pos(ded)) lines.push({ key: costKey, cc: ctx.adminCc, credit: ded, description: 'خصومات ومصاريف على الشخص' });
  lines.push({ key: emp ? 'payroll.employees_payable' : 'payroll.workers_payable', credit: net, description: label, party });
  return { date: d.date, description: label, lines };
}
export const templateOf = (docType: string) => POSTING_TEMPLATES.find((t) => t.docType === docType) || null;
/** المجموعة المصدر لكل نوع */
/** مصادر علائقية (مش legacy_records): التحصيلات من جدول client_collections */
export const RELATIONAL_TYPES: readonly string[] = ['client-collection', 'client-collection-reversal'];
export const SOURCE_COLLECTION: Record<string, string> = { 'supplier-invoice': 'ledger.invoices', 'supplier-return': 'ledger.invoices', 'supplier-payment': 'ledger.payments', 'worker-payment': 'workerPayments', cost: 'costs' };
/** قوالب الاستحقاق: مستنداتها افتراضية (شخص × شهر) من محرك المستحقات */
export const ACCRUAL_TYPES: Record<string, readonly string[]> = { 'labor-accrual': ['worker', 'driver', 'supervisor', 'employee'], 'equipment-accrual': ['equipment'] };
