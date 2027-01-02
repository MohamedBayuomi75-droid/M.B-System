import { Money } from '../common/money';
import { expenseAmount } from '../dues/dues-rules';
import { EXPENSE_ITEM_TEMPLATE, EXPENSE_PAYMENT_TEMPLATE, EXPENSE_PREPAID_TEMPLATE } from './expense-item-template';
import { ASSET_TEMPLATES } from './asset-templates';
import type { J } from './gl-rules';
import { advanceAccount, CHEQUE, DIFFERENCES, DifferenceKind, liabilityOf, outLines, personAccount } from './payment-lines';
import { need, NO_TREASURY, Skip } from './template-result';

/**
 * قوالب الترحيل (10.4، DEC-0148 د-7) — **مقترحة** ومكتوبة بمفاتيح الحسابات (coa-template `key`)، فتغيير الكود أو الاسم في الدليل مابيبوظهاش.
 * القوالب كلها شغّالة من غير اعتماد. كل قالب ليه نسخة: أي تعديل فيه = نسخة جديدة بتاريخها (template-history.ts).
 * القالب بيرجّع سطور القيد، أو سبب إنه ماطلّعش قيد: المستند مالوش أثر محاسبي، أو ناقصه حاجة (need) فمايتقبلش — والسطور لازم تتوازن.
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
  /** فاتورة المورد بمعرّفها — لاستلام المخزن المربوط بيها */
  invoice?: (invoiceId: string) => J | null;
}
/** سطر بمفتاح حساب (أو معرّف حساب مباشر للخزاين؛ null = الخزنة مش مربوطة بحساب) */
/** `party`: الطرف (مورد / عامل / …) على سطور حسابات المراقبة — عشان مطابقة الحساب الفرعي بالأستاذ (10.5، د-9) */
export interface TLine { key?: string; accountId?: string | null; cc?: string | null; debit?: Money; credit?: Money; description: string; party?: { type: string; id: string } }
export interface Built { date: string; description: string; lines: TLine[] }
export interface Template {
  docType: string; version: number; label: string; source: string;
  /** وصف السطور للمحاسب (بيظهر في الشاشة للاعتماد) */
  spec: string[];
  /** مفاتيح الحسابات اللي القالب بيستخدمها (بتتأكد إنها موجودة وتحليلية قبل التوليد) */
  keys: string[];
  build: (doc: J, ctx: PostCtx) => Built | Skip;
}

const amt = (v: unknown) => { const n = Number(v); return Number.isFinite(n) ? Money.of(String(v)).round() : Money.zero(); };
const pos = (m: Money) => !m.isZero() && !m.isNegative();
const s = (v: unknown) => String(v ?? '').trim();
/** مبلغ مش موجب: الصفر مالوش أثر، والسالب غلطة في المستند */
const noAmount = (m: Money): Skip => (m.isNegative() ? need('المبلغ بالسالب — راجع مبالغ المستند') : { skip: 'المبلغ صفر' });

/** فاتورة / مرتجع مورد: المصروف = الصافي + الخصم − الضريبة (فبيشيل الدمغة والخصم التجاري)، والضريبة مدخلات، والمورد بالصافي، والخصم من المنبع مستحق */
function invoiceLines(d: J, ctx: PostCtx, sign: 1 | -1): Built | Skip {
  if (d.cancelled) return { skip: 'فاتورة ملغاة — مالهاش أثر' };
  const net = amt(d.netInvoice), vat = amt(d.vat), wht = amt(d.withheld);
  const expense = net.plus(wht).minus(vat);
  if (net.isNegative()) return need('صافي الفاتورة بالسالب — راجع مبالغها');
  if (net.isZero()) return { skip: 'الصافي صفر' };
  if (expense.isNegative()) return need('الضريبة أكبر من الصافي + الخصم — راجع مبالغ الفاتورة');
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
/** عكس مستند ملغي: نفس سطور القيد الأصلي المرحَّل بالظبط (الحسابات ومراكز التكلفة والأطراف) مدين ↔ دائن */
const mirrorTemplate = (docType: string, label: string, source: string): Template => ({
  docType, version: 1, label, source,
  spec: ['نفس سطور القيد الأصلي المرحَّل معكوسة: نفس الحسابات ومراكز التكلفة والأطراف والمبالغ', 'التاريخ = تاريخ الإلغاء (ومايبقاش قبل تاريخ القيد الأصلي)', 'مستند اتلغى قبل ما يترحّل مالوش قيد عكسي'],
  keys: [],
  build: (d) => {
    if (!Array.isArray(d.lines) || !d.lines.length) return { skip: 'القيد الأصلي مش موجود' };
    return { date: s(d.date), description: `${label} — ${s(d.number)}: ${s(d.description)}`, lines: d.lines.map((l: J): TLine => ({ accountId: s(l.accountId), cc: l.costCenterId ?? null, debit: Money.of(s(l.credit)), credit: Money.of(s(l.debit)),
      description: `عكس: ${s(l.description)}`, ...(l.partyId ? { party: { type: s(l.partyType), id: s(l.partyId) } } : {}) })) };
  },
});
const COLLECTION_CHANNEL: Record<string, string> = { 'نقدي': 'cash.main', 'تحويل بنكي': 'bank.current', 'شيك': 'cheques.receivable', 'دفعة مقدمة': 'cash.main' };
/** تحصيل عميل (sign=1) أو عكسه (sign=-1): مدين القناة / دائن العملاء، والعكس للعكس. المبلغ بـ Money 6 خانات */
function collectionLines(d: J, ctx: PostCtx, sign: 1 | -1): Built | Skip {
  const st = s(d.status);
  if (sign === 1 && st !== 'مسجّل') return { skip: 'تحصيل ملغي — مالوش قيد' };
  if (sign === -1 && st !== 'ملغي') return { skip: 'التحصيل مش ملغي' };
  const a = amt(d.amount);
  if (!pos(a)) return noAmount(a);
  const method = s(d.method), advance = method === 'دفعة مقدمة';
  const channel = COLLECTION_CHANNEL[method];
  if (!channel) return need(`طريقة التحصيل «${method}» مالهاش حساب معروف — اختار طريقة تانية`);
  // v2: الخزنة أو البنك المختار؛ والتحصيل القديم من غير خزنة على نفس حسابه (الخزنة الرئيسية / البنك الجاري)
  const treasury = d.treasuryId && method !== CHEQUE ? ctx.treasuryAccount(s(d.treasuryId)) : null;
  const ref = s(d.code) || s(d.id);
  const party = { type: 'customer', id: s(d.customerId) };
  const rev = sign === -1;
  // v3: فرق التحصيل اللي اتقفل (دمغات / عمولة / خصم مسموح به / ضريبة خصم) — العميل بيتقفل بالمحصّل + الفرق
  const gap = amt(d.difference), diff = DIFFERENCES[s(d.differenceKind) as DifferenceKind];
  if (pos(gap) && !diff) return need('فرق التحصيل من غير حساب معروف — اختار سبب الفرق من القايمة');
  const closed = pos(gap) ? a.plus(gap) : a;
  const cc = diff?.cc === 'project' ? (d.projectId ? ctx.ccByProjectId(s(d.projectId)) : null) ?? ctx.adminCc : diff?.cc === 'admin' ? ctx.adminCc : null;
  return { date: s(d.date), description: `${rev ? 'عكس تحصيل' : 'تحصيل'} عميل ${ref}`, lines: [
    { ...(treasury ? { accountId: treasury } : { key: channel }), ...(rev ? { credit: a } : { debit: a }), description: `${rev ? 'عكس ' : ''}تحصيل ${ref}` },
    ...(pos(gap) ? [{ key: diff.key, cc, ...(rev ? { credit: gap } : { debit: gap }), description: `${rev ? 'عكس ' : ''}${diff.label} — فرق تحصيل ${ref}` }] : []),
    { key: advance ? 'ar.advances' : 'ar.control', ...(rev ? { debit: closed } : { credit: closed }), description: `${advance ? 'دفعة مقدمة من العميل' : 'العميل'} — ${ref}`, party },
  ] };
}
/**
 * مستخلص عميل معتمد (sign=1) أو عكس الملغي (sign=-1). المبالغ = الفرق عن المستخلص السابق (التراكمي ده − التراكمي السابق)،
 * والمبلغ السالب (رد محتجز مثلاً) بيتقلب للناحية التانية.
 */
function certificateLines(d: J, ctx: PostCtx, sign: 1 | -1): Built | Skip {
  const ref = s(d.code) || s(d.id);
  const party = { type: 'customer', id: s(d.customerId) };
  const cc = (d.projectId ? ctx.ccByProjectId(s(d.projectId)) : null) ?? ctx.adminCc;
  const label = `${sign === 1 ? '' : 'عكس '}مستخلص ${ref}`;
  const lines: TLine[] = [];
  const add = (key: string, v: unknown, debitSide: boolean, what: string, extra: Partial<TLine> = {}) => {
    const m = amt(v);
    if (m.isZero()) return;
    const debit = (debitSide !== m.isNegative()) === (sign === 1);
    lines.push({ key, ...(debit ? { debit: m.abs() } : { credit: m.abs() }), description: `${what} — ${label}`, ...extra });
  };
  add('ar.control', d.payable, true, 'العميل', { party });
  add('ar.retention', d.retention, true, 'محتجز ضمان الأعمال', { party });
  add('tax.wht_receivable', d.withholding, true, 'خصم من المنبع');
  add('ar.advances', d.advance, true, 'استهلاك دفعة مقدمة', { party });
  add('revenue.certificates', d.deductions, true, 'استقطاعات أخرى', { cc });
  add('cost.labor_office', d.laborOffice, true, 'خصم مكتب العمل', { cc });
  add('cost.contracting_insurance', d.insurance, true, 'خصم التأمينات', { cc });
  add('revenue.certificates', d.gross, false, 'إيراد الأعمال', { cc });
  add('tax.vat_output', d.vat, false, 'ضريبة القيمة المضافة');
  if (!lines.length) return { skip: 'المستخلص مالوش مبالغ في الفترة' };
  return { date: s(d.date), description: label, lines };
}
const CERT_KEYS = ['ar.control', 'ar.retention', 'tax.wht_receivable', 'ar.advances', 'revenue.certificates', 'tax.vat_output', 'cost.labor_office', 'cost.contracting_insurance'];
/** المقاول كطرف على سطور حسابه (2212 / المحتجز) — عشان مطابقة حساب كل مقاول بالأستاذ */
const subParty = (d: J) => (d.partyId ? { party: { type: 'subcontractor', id: s(d.partyId) } } : {});
/** مستخلص مقاول باطن معتمد (sign=1) أو عكس الملغي (sign=-1) */
function subcontractLines(d: J, ctx: PostCtx, sign: 1 | -1): Built | Skip {
  const label = `${sign === 1 ? '' : 'عكس '}مستخلص باطن ${s(d.code) || s(d.id)} — ${s(d.party)}`;
  const cc = (d.projectId ? ctx.ccByProjectId(s(d.projectId)) : null) ?? ctx.adminCc;
  const lines: TLine[] = [];
  const add = (key: string, v: unknown, debitSide: boolean, what: string, extra: Partial<TLine> = {}) => {
    const m = amt(v);
    if (m.isZero()) return;
    lines.push({ key, ...(debitSide === (sign === 1) ? { debit: m } : { credit: m }), description: `${what} — ${label}`, ...extra });
  };
  add('cost.subcontractors', d.works, true, 'أعمال', { cc });
  add('tax.vat_input', d.vat, true, 'ضريبة القيمة المضافة');
  add('ap.subcontractors', d.payable, false, 'مستحق المقاول', subParty(d));
  add('ap.retention', d.retention, false, 'محتجز ضمان الأعمال', subParty(d));
  add('tax.wht_payable', d.withholding, false, 'خصم تحت الحساب');
  if (!lines.length) return { skip: 'المستخلص مالوش مبالغ' };
  return { date: s(d.date), description: label, lines };
}
const SUB_KEYS = ['cost.subcontractors', 'tax.vat_input', 'ap.subcontractors', 'ap.retention', 'tax.wht_payable'];
/** دفعة مقاول باطن: مدين المقاول (أو المحتجز) / دائن الخزنة، والعكس للملغاة */
function subPaymentLines(d: J, ctx: PostCtx, sign: 1 | -1): Built | Skip {
  const a = amt(d.amount);
  if (!pos(a)) return noAmount(a);
  const tr = ctx.treasuryAccount(d.treasuryId);
  if (!tr) return need(NO_TREASURY);
  if (d.kind === 'refund') {
    const back = `${sign === 1 ? '' : 'عكس '}استرداد من مقاول باطن ${s(d.code) || s(d.id)} — ${s(d.party)}`;
    return { date: s(d.date), description: back, lines: [{ key: 'ap.subcontractors', ...(sign === 1 ? { credit: a } : { debit: a }), description: back, ...subParty(d) }, { accountId: tr, ...(sign === 1 ? { debit: a } : { credit: a }), description: back }] };
  }
  const release = d.kind === 'retention';
  const label = `${sign === 1 ? '' : 'عكس '}${release ? 'رد محتجز' : 'سداد'} مقاول باطن ${s(d.code) || s(d.id)} — ${s(d.party)}`;
  // الشيك بيتسجّل على «أوراق الدفع» من الإصدار 2؛ وعكس دفعة اترحّلت بإصدار 1 بيعكس اللي اتسجّل فعلًا (البنك)
  const viaPayable = d.method === CHEQUE && (sign === 1 || Number(d.origVersion) >= 2);
  return { date: s(d.date), description: label, lines: [
    { key: release ? 'ap.retention' : 'ap.subcontractors', ...(sign === 1 ? { debit: a } : { credit: a }), description: label, ...subParty(d) },
    ...outLines(d, ctx, { accountId: tr }, a, label, subParty(d).party, sign, viaPayable),
  ] };
}
/** إشعار شيك: اتجاه (in/out) × نتيجة (cleared/bounced) — الدفعة الصادرة المرحّلة قبل نظام الشيكات مرفوضة وقت الإشعار فمش هتوصل هنا */
function chequeLines(d: J, ctx: PostCtx): Built | Skip {
  const a = amt(d.amount);
  if (!pos(a)) return noAmount(a);
  const label = `${d.direction === 'in' ? 'شيك وارد' : 'شيك صادر'} ${s(d.sourceCode)} — ${d.outcome === 'cleared' ? (d.direction === 'in' ? 'اتحصّل' : 'اتصرف') : 'ارتد'} (إشعار ${s(d.code)})${d.partyName ? ` — ${s(d.partyName)}` : ''}`;
  const party = d.partyId && d.partyType ? { type: s(d.partyType), id: s(d.partyId) } : undefined;
  const bank = ctx.treasuryAccount(d.treasuryId);
  if (d.outcome === 'cleared' && !bank) return need(NO_TREASURY);
  let lines: TLine[];
  if (d.direction === 'in') {
    lines = d.outcome === 'cleared'
      ? [{ accountId: bank as string, debit: a, description: `البنك — ${label}` }, { key: 'cheques.receivable', credit: a, description: label }]
      : [{ key: 'ar.control', debit: a, description: label, ...(party ? { party } : {}) }, { key: 'cheques.receivable', credit: a, description: label }];
  } else {
    const liability = liabilityOf(d), waiting: TLine = { key: 'cheques.payable', debit: a, description: label, ...(party ? { party } : {}) };
    if (d.outcome !== 'cleared' && !liability) return need('حساب التزام صاحب الشيك مش معروف — راجع السداد اللي الشيك طالع منه');
    lines = d.outcome === 'cleared'
      ? [waiting, { accountId: bank as string, credit: a, description: `البنك — ${label}` }]
      : [waiting, { ...liability, credit: a, description: label, ...(party ? { party } : {}) }];
  }
  return { date: s(d.date), description: label, lines };
}
const SUB_PAY_KEYS = ['ap.subcontractors', 'ap.retention', 'cash.main', 'cheques.payable', 'expense.bank_charges'];
const COLLECTION_KEYS = ['ar.control', 'ar.advances', 'cash.main', 'bank.current', 'cheques.receivable', ...Object.values(DIFFERENCES).map((x) => x.key)];
const FEE_SPEC = 'عمولة التحويل البنكي (لو فيه): مدين عمولات بنكية (6124) على الإدارة العامة / دائن البنك في سطر لوحده';
const movementValue = (d: J) => Money.of(String(d.qty ?? 0)).times(String(d.unitCost ?? 0)).round();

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
    docType: 'supplier-payment', version: 4, label: 'دفعة مورد', source: 'ledger.payments',
    spec: ['سداد للمورد: مدين الموردين (2211) / دائن حساب الخزنة (الخزنة الرئيسية 1211 لو الدفعة من غير خزنة)', 'سداد بشيك: الدائن «أوراق الدفع» (2214) بدل البنك لحد ما البنك يصرف الشيك (إشعار الشيكات الصادرة)', FEE_SPEC, 'تحصيل من المورد: العكس'],
    keys: ['ap.control', 'cash.main', 'cheques.payable', 'expense.bank_charges'],
    build: (d, ctx) => {
      const a = amt(d.amount);
      if (!pos(a)) return noAmount(a);
      if (d.direction !== 'pay' && d.direction !== 'collect') return need('الدفعة مش محدد فيها سداد للمورد ولا تحصيل منه');
      const tr = ctx.treasuryAccount(d.treasuryId);
      if (!tr) return need(NO_TREASURY);
      const ref = s(d.internalNo) || `#${s(d.paymentNo)}`;
      const pay = d.direction === 'pay', party = { type: 'supplier', id: s(d.supplierId) };
      return { date: s(d.date), description: `${pay ? 'سداد لمورد' : 'تحصيل من مورد'} ${ref}`, lines: [
        { key: 'ap.control', ...(pay ? { debit: a } : { credit: a }), description: `المورد — ${ref}`, party },
        ...(pay ? outLines(d, ctx, { accountId: tr }, a, ref, party) : [{ accountId: tr, debit: a, description: `الخزنة — ${ref}` }]),
      ] };
    },
  },
  mirrorTemplate('supplier-payment-reversal', 'عكس دفعة مورد ملغاة', 'ledger.payments (الملغاة بعد ما اترحّلت)'),
  {
    docType: 'worker-payment', version: 3, label: 'صرف مستحقات', source: 'workerPayments (الصرف الفعلي بس)',
    spec: ['مدين: مستحقات العمال / الموظفين / المعدات حسب نوع الشخص (2221 / 2222 / 2223) = المنصرف + المخصوم من السلفة، أو سلف العمال / الموظفين (1241 / 1242) لو الصرف سلفة',
      'دائن: سلف العمال / الموظفين (1241 / 1242) باللي اتخصم من السلفة في الدفعة دي بس — وباقي السلفة بيفضل مفتوح', 'دائن: الخزنة أو البنك بالصافي المنصرف (الخزنة الرئيسية لو من غير خزنة)، أو «أوراق الدفع» (2214) لو الدفع بشيك', FEE_SPEC, 'الإضافات المستحقة والخصومات مش حركة نقدية — مالهاش قيد هنا'],
    keys: ['payroll.workers_payable', 'payroll.employees_payable', 'payroll.equipment_payable', 'advances.workers', 'advances.employees', 'cash.main', 'cheques.payable', 'expense.bank_charges'],
    build: (d, ctx) => {
      if (d.type !== 'pay') return { skip: 'مش صرف فعلي (إضافة مستحقة أو خصم)' };
      const a = amt(d.amount), deducted = d.isAdvance ? Money.zero() : amt(d.advanceDeduction);
      if (a.isNegative() || (!pos(a) && !pos(deducted))) return noAmount(a);
      const tr = ctx.treasuryAccount(d.treasuryId);
      if (!tr) return need(NO_TREASURY);
      const pt = s(d.personType) || 'worker', party = { type: pt, id: s(d.personId || d.workerId) }, what = s(d.payCategory) || 'صرف';
      return { date: s(d.date), description: `صرف ${d.isAdvance ? 'سلفة' : 'مستحقات'} — ${s(d.payCategory) || pt}`, lines: [
        { key: personAccount(pt, d.isAdvance), debit: a.plus(deducted), description: what, party },
        ...(pos(deducted) ? [{ key: advanceAccount(pt), credit: deducted, description: 'خصم من السلفة', party }] : []),
        ...outLines(d, ctx, { accountId: tr }, a, what, party),
      ] };
    },
  },
  mirrorTemplate('worker-payment-reversal', 'عكس صرف مستحقات ملغي', 'workerPayments (الملغي بعد ما اترحّل)'),
  {
    docType: 'worker-refund', version: 1, label: 'استرداد سلفة أو زيادة', source: 'workerPayments (اللي الشخص رجّعه)',
    spec: ['مدين: الخزنة أو البنك اللي الفلوس دخلته (الخزنة الرئيسية لو من غير خزنة)', 'دائن: سلف العمال / الموظفين (1241 / 1242) بالجزء اللي من السلفة، أو مستحقات العمال / الموظفين / المعدات (2221 / 2222 / 2223) بالزيادة اللي كان واخدها فوق مستحقاته'],
    keys: ['cash.main', 'advances.workers', 'advances.employees', 'payroll.workers_payable', 'payroll.employees_payable', 'payroll.equipment_payable'],
    build: (d, ctx) => {
      if (d.type !== 'refund') return { skip: 'مش استرداد' };
      const a = amt(d.amount);
      if (!pos(a)) return noAmount(a);
      const tr = ctx.treasuryAccount(d.treasuryId);
      if (!tr) return need(NO_TREASURY);
      const pt = s(d.personType) || 'worker', what = s(d.payCategory) || 'استرداد';
      return { date: s(d.date), description: what, lines: [
        { accountId: tr, debit: a, description: what },
        { key: personAccount(pt, d.isAdvance), credit: a, description: what, party: { type: pt, id: s(d.personId) } },
      ] };
    },
  },
  mirrorTemplate('worker-refund-reversal', 'عكس استرداد ملغي', 'workerPayments (الاسترداد الملغي بعد ما اترحّل)'),
  {
    docType: 'cost', version: 3, label: 'تكلفة / مصروف', source: 'costs',
    spec: ['مدين: مصروفات تشغيل المواقع (5153) بمركز تكلفة المشروع (أو الإدارة العامة) = المبلغ بكل السطور (TR-10)', 'دائن: خزاين المواقع (العُهد) (1212)'],
    keys: ['cost.site_misc', 'cash.sites'],
    build: (d, ctx) => {
      // v3: التكلفة اللي على شخص أو معدة جزء من مستحقاته — قيد الاستحقاق الشهري بيسجّلها، ومفيش فلوس خرجت لسه
      if (d.personId) return { skip: 'تكلفة على شخص أو معدة — بتتسجّل ضمن الاستحقاق الشهري' };
      const lines = Array.isArray(d.lines) && d.lines.length ? d.lines : null;
      // v2: المبلغ بالكسور (6 خانات HALF_UP) بدل التقريب لأقرب جنيه (كان v1: Math.round)
      const a = lines ? Money.sum(lines.map((l: J) => amt(l && l.amount))) : amt(d.amount);
      if (!pos(a)) return noAmount(a);
      const cc = (d.projectId ? ctx.ccByProjectId(s(d.projectId)) : null) ?? ctx.ccByProjectName(s(d.project)) ?? ctx.adminCc;
      const item = s(d.item) || (lines ? lines.map((l: J) => s(l.item)).filter(Boolean).join(' + ') : '') || 'مصروف';
      return { date: s(d.date), description: `تكلفة: ${item}${d.project ? ` — ${s(d.project)}` : ''}`, lines: [
        { key: 'cost.site_misc', cc, debit: a, description: item },
        { key: 'cash.sites', credit: a, description: 'العُهدة' },
      ] };
    },
  },
  mirrorTemplate('cost-reversal', 'عكس تكلفة ملغاة', 'costs (الملغاة بعد ما اترحّلت)'),
  {
    docType: 'expense-general', version: 1, label: 'مصروف عام (نثريات / مصروفات مواقع)', source: 'expenses (المصاريف من غير شخص أو معدة)',
    spec: ['مدين: مصروفات تشغيل المواقع (5153) بمركز تكلفة المشروع (أو الإدارة العامة) = مبلغ المصروف', 'دائن: خزاين المواقع (العُهد) (1212)', 'المصروف المسجّل على شخص (سلفة) أو معدة قالبه لوحده'],
    keys: ['cost.site_misc', 'cash.sites'],
    build: (d, ctx) => {
      if (d.personId || d.equipmentId || d.personKind) return { skip: 'مصروف على شخص أو معدة — قالبه لوحده' };
      const a = Money.of(String(expenseAmount(d)));
      if (!pos(a)) return noAmount(a);
      const cc = (d.projectId ? ctx.ccByProjectId(s(d.projectId)) : null) ?? ctx.ccByProjectName(s(d.project)) ?? ctx.adminCc;
      const item = s(d.type) || s(d.item) || 'مصروف';
      return { date: s(d.date), description: `مصروف: ${item}${d.project ? ` — ${s(d.project)}` : ''}`, lines: [
        { key: 'cost.site_misc', cc, debit: a, description: item },
        { key: 'cash.sites', credit: a, description: 'العُهدة' },
      ] };
    },
  },
  {
    docType: 'expense-advance', version: 1, label: 'سلفة (مصاريف على شخص)', source: 'expenses (المصاريف المسجّلة على شخص)',
    spec: ['مدين: سلف العمال / الموظفين (1241 / 1242) — وعليه الشخص كطرف', 'دائن: خزاين المواقع (العُهد) (1212)', 'السلفة بتفضل مفتوحة على الشخص لحد ما تتخصم من مستحقاته وقت الصرف («خصم من السلفة الآن»)', 'مصروف المعدة أو المصروف اللي مش على شخص مش سلفة — مالوش قيد هنا'],
    keys: ['advances.workers', 'advances.employees', 'cash.sites'],
    build: (d) => {
      const kind = s(d.personKind) || (d.equipmentId ? 'equipment' : '');
      if (!d.personId && !kind) return { skip: 'مصروف عام — قالبه لوحده' };
      if (!d.personId || kind === 'equipment') return { skip: 'مش سلفة على شخص' };
      // نفس مبلغ الخصم في المستحقات (expenseAmount) عشان المطابقة تتقفل بالظبط
      const a = Money.of(String(expenseAmount(d)));
      if (!pos(a)) return noAmount(a);
      const type = kind || 'worker';
      return { date: s(d.date), description: 'صرف سلفة (مصاريف على الشخص)', lines: [
        { key: type === 'employee' ? 'advances.employees' : 'advances.workers', debit: a, description: 'سلفة', party: { type, id: s(d.personId) } },
        { key: 'cash.sites', credit: a, description: 'العُهدة' },
      ] };
    },
  },
  {
    docType: 'client-collection', version: 3, label: 'تحصيل من عميل', source: 'client_collections (التحصيلات المسجّلة)',
    spec: ['مدين: حساب الخزنة أو البنك المختار في التحصيل. تحصيل قديم من غير خزنة: نقدي ودفعة مقدمة على الخزينة الرئيسية (1211)، وتحويل بنكي على البنوك (1213). والشيك: شيكات تحت التحصيل (1214)', 'دائن: العملاء (حساب مراقبة 1221) بنفس المبلغ — وعليه العميل كطرف',
      'طريقة «دفعة مقدمة»: الدائن «دفعات مقدمة من العملاء» (2241) بدل العملاء — وعليه العميل كطرف، وبتتخصم بعد كده من المستخلصات', 'التحصيلات القديمة بطريقة «أخرى»: بتتخطّى (مفيش حساب محدد) — تتسجّل بقيد يدوي', 'فرق التحصيل اللي اتقفل: مدين دمغات ورسوم المستخلصات (5164) على المشروع، أو عمولات بنكية (6124)، أو خصم مسموح به (6412)، أو ضريبة خصم من المنبع (1248) — والعميل بيتقفل بالمحصّل + الفرق', 'المبلغ بدقة 6 خانات (HALF_UP)؛ التحصيل الملغي قبل الترحيل مالوش قيد'],
    keys: COLLECTION_KEYS,
    build: (d, ctx) => collectionLines(d, ctx, 1),
  },
  {
    docType: 'client-collection-reversal', version: 3, label: 'عكس تحصيل عميل ملغي', source: 'client_collections (الملغي بعد ما اترحّل)',
    spec: ['عكس قيد التحصيل المرحّل: مدين العملاء (1221) أو الدفعات المقدمة (2241) وعليه العميل، ودائن نفس الخزنة أو البنك بنفس المبلغ، ودائن حساب فرق التحصيل لو كان متقفل', 'بتاريخ الإلغاء — القيد الأصلي ما بيتعدّلش ولا بيتمسح (عكس مش تعديل)'],
    keys: COLLECTION_KEYS,
    build: (d, ctx) => collectionLines(d, ctx, -1),
  },
  {
    docType: 'labor-accrual', version: 4, label: 'استحقاق أجور العمالة والموظفين', source: 'المستحقات (لكل شخص ولكل شهر) — نفس محرك شاشة المستحقات',
    spec: ['مدين: أجور العمال (5121) للعامل، ورواتب المشرفين والفنيين في المواقع (5122) للمشرف والسائق، بمركز تكلفة كل مشروع حسب أجر أيامه فيه؛ ورواتب الموظفين الإداريين (6111) للموظف على الإدارة العامة',
      'مدين: البدلات والمكافآت المستحقة على الإدارة العامة', 'دائن: نفس حساب التكلفة بالخصومات (تخفيض)',
      'دائن: مستحقات العمال / الموظفين (2221 / 2222) بالمستحق كله قبل السلفة — وعليه الشخص كطرف. السلفة بتفضل مفتوحة على حسابها (1241 / 1242) وبتتقفل وقت الصرف باللي اتخصم بس', 'الشهر بيتولّد بعد ما يخلص (قيد واحد لكل شخص في الشهر)'],
    keys: ['cost.labor', 'cost.site_staff', 'expense.admin_salaries', 'payroll.workers_payable', 'payroll.employees_payable'],
    build: (d, ctx) => accrualLines(d, ctx),
  },
  {
    docType: 'equipment-accrual', version: 1, label: 'استحقاق المعدات والسيارات المؤجرة', source: 'مستحقات المعدات (لكل معدة ولكل شهر)',
    spec: ['مدين: تشغيل المعدات (5131) على مركز تكلفة المعدات = المستحق − الخصومات − المصاريف', 'دائن: مستحقات المعدات والسيارات المؤجرة (2223) — وعليه المعدة كطرف'],
    keys: ['cost.equipment', 'payroll.equipment_payable'],
    build: (d, ctx) => accrualLines(d, ctx),
  },
  {
    docType: 'client-certificate', version: 2, label: 'مستخلص عميل', source: 'client_certificates (المعتمدة والمحصّلة)',
    spec: ['مدين: العملاء (1221) بالمستحق، ومحتجز ضمان الأعمال (1223)، وخصم المنبع لنا (1248)، واستهلاك الدفعة المقدمة (2241)، والاستقطاعات الأخرى من الإيراد (4111)، وخصم مكتب العمل (5154) والتأمينات (5155)',
      'دائن: إيرادات المستخلصات (4111) بأعمال الفترة على مركز تكلفة المشروع، وضريبة القيمة المضافة على المبيعات (2231)',
      'كل مبلغ = الفرق عن المستخلص السابق؛ والسالب بيتقلب. نسب الضرائب هي المسجّلة على المستخلص المعتمد'],
    keys: CERT_KEYS,
    build: (d, ctx) => certificateLines(d, ctx, 1),
  },
  {
    docType: 'client-certificate-reversal', version: 2, label: 'عكس مستخلص عميل ملغي', source: 'client_certificates (الملغي بعد ما اترحّل)',
    spec: ['عكس قيد المستخلص المرحّل بتاريخ الإلغاء — القيد الأصلي ما بيتعدّلش'],
    keys: CERT_KEYS,
    build: (d, ctx) => certificateLines(d, ctx, -1),
  },
  {
    docType: 'subcontractor-certificate', version: 2, label: 'مستخلص مقاول باطن', source: 'subcontractor_certificates (المعتمدة)',
    spec: ['مدين: أعمال مقاولي الباطن (5141) بمركز تكلفة المشروع، وض.ق.م على المشتريات (1247) لو فيه',
      'دائن: مقاولي الباطن (2212) بالمستحق، ومحتجزات مقاولي الباطن (2213)، وضرائب الخصم والإضافة المستحقة (2232)'],
    keys: SUB_KEYS,
    build: (d, ctx) => subcontractLines(d, ctx, 1),
  },
  {
    docType: 'subcontractor-certificate-reversal', version: 2, label: 'عكس مستخلص مقاول باطن ملغي', source: 'subcontractor_certificates (الملغي بعد ما اترحّل)',
    spec: ['عكس قيد المستخلص المرحّل بتاريخ الإلغاء — القيد الأصلي ما بيتعدّلش'],
    keys: SUB_KEYS,
    build: (d, ctx) => subcontractLines(d, ctx, -1),
  },
  {
    docType: 'subcontractor-payment', version: 5, label: 'دفعة مقاول باطن', source: 'subcontractor_payments (السارية)',
    spec: ['سداد: مدين مقاولي الباطن (2212) / دائن حساب الخزنة', 'رد محتجز: مدين محتجزات مقاولي الباطن (2213) / دائن حساب الخزنة', 'استرداد من المقاول: مدين حساب الخزنة / دائن مقاولي الباطن (2212)', 'الدفع بشيك: الدائن «أوراق الدفع» (2214) بدل البنك لحد ما البنك يصرف الشيك', FEE_SPEC],
    keys: SUB_PAY_KEYS,
    build: (d, ctx) => subPaymentLines(d, ctx, 1),
  },
  {
    docType: 'subcontractor-payment-reversal', version: 5, label: 'عكس دفعة مقاول باطن ملغاة', source: 'subcontractor_payments (الملغاة بعد ما اترحّلت)',
    spec: ['عكس قيد الدفعة المرحّل بتاريخ الإلغاء — القيد الأصلي ما بيتعدّلش'],
    keys: SUB_PAY_KEYS,
    build: (d, ctx) => subPaymentLines(d, ctx, -1),
  },
  {
    docType: 'cheque-settlement', version: 3, label: 'إشعار شيكات (تحصيل/صرف أو ارتداد)', source: 'cheque_settlements (الإشعارات المسجّلة)',
    spec: ['وارد اتحصّل: مدين حساب البنك المختار / دائن شيكات تحت التحصيل (1214)', 'وارد ارتد: مدين العملاء (1221) وعليه العميل / دائن شيكات تحت التحصيل (1214)',
      'صادر اتصرف: مدين أوراق الدفع (2214) / دائن حساب البنك', 'صادر ارتد: مدين أوراق الدفع (2214) / دائن نفس الحساب اللي الدفعة قفلته — الموردين (2211)، ومقاولي الباطن (2212) أو محتجزاتهم (2213)، ومستحقات الأشخاص والمعدات (2221 / 2222 / 2223) أو سلفهم (1241 / 1242)، ودائنو شراء الأصول (2216)، والتزام المصروف الآجل',
      'الإشعار مالوش حذف: الملغي قبل ما يتولّد له قيد مالوش أثر، وبعد الترحيل التصحيح بقيد عكسي'],
    keys: ['cheques.receivable', 'cheques.payable', 'ar.control', 'ap.control', 'ap.subcontractors', 'ap.retention', 'ap.assets', 'payroll.workers_payable', 'payroll.employees_payable', 'payroll.equipment_payable', 'advances.workers', 'advances.employees', 'cash.main'],
    build: (d, ctx) => chequeLines(d, ctx),
  },
  {
    docType: 'supply-extract', version: 1, label: 'مستخلص توريد خامات لعميل', source: 'supply_extracts (المعتمدة)',
    spec: ['إيراد: مدين العملاء (1221) وعليه العميل / دائن إيرادات توريد الخامات (4131) بمركز تكلفة المشروع = إجمالي العميل',
      'تكلفة: مدين تكلفة مبيعات الخامات (5171) بمركز المشروع / دائن مخزون مواد البناء (1231) = تكلفة FIFO المثبّتة وقت الصرف',
      'أجرة النقل (لو فيه): مدين 5171 / دائن مستحقات المعدات والسيارات المؤجرة (2223)',
      'الصرف نفسه من غير قيد (قالب الصرف بيتخطّاه). الضريبة والاستقطاع مش محسوبين لحد المراجعة الموثقة'],
    keys: ['ar.control', 'revenue.supply', 'cost.supply', 'inventory.materials', 'payroll.equipment_payable'],
    build: (d, ctx) => {
      const rev = amt(d.revenue), cost = amt(d.cost), haul = amt(d.haulFee);
      if (!pos(rev) && !pos(cost) && !pos(haul)) return { skip: 'المستخلص من غير مبالغ' };
      const cc = ctx.ccByProjectId(s(d.projectId)) ?? ctx.adminCc;
      const label = `مستخلص توريد ${s(d.code)}${d.customerName ? ` — ${s(d.customerName)}` : ''}`;
      const party = d.customerId ? { type: 'customer', id: s(d.customerId) } : undefined;
      const lines: TLine[] = [];
      if (pos(rev)) lines.push({ key: 'ar.control', debit: rev, description: label, ...(party ? { party } : {}) }, { key: 'revenue.supply', cc, credit: rev, description: label });
      if (pos(cost)) lines.push({ key: 'cost.supply', cc, debit: cost, description: `تكلفة ${label}` }, { key: 'inventory.materials', credit: cost, description: `تكلفة ${label}` });
      if (pos(haul)) lines.push({ key: 'cost.supply', cc, debit: haul, description: `أجرة نقل ${label}` }, { key: 'payroll.equipment_payable', credit: haul, description: `أجرة نقل ${label}` });
      return { date: s(d.date), description: label, lines };
    },
  },
  {
    docType: 'revenue-invoice', version: 1, label: 'فاتورة إيراد غير مقاولات', source: 'revenue_invoices (المعتمدة)',
    spec: ['آجل: مدين العملاء (1221) وعليه العميل / دائن حساب الإيراد المختار (412 / 413 / 414 / 421) بمركز تكلفة المشروع',
      'نقدي أو بنكي: مدين حساب الخزنة أو البنك المختار / دائن حساب الإيراد',
      'بيع خامات: كمان مدين تكلفة مبيعات الخامات (5171) / دائن مخزون مواد البناء (1231) = تكلفة FIFO وقت الصرف. الضريبة مش محسوبة لحد المراجعة الموثقة'],
    keys: ['ar.control', 'cost.supply', 'inventory.materials'],
    build: (d, ctx) => {
      const rev = amt(d.amount), cost = amt(d.cost);
      if (!pos(rev)) return { skip: 'الفاتورة من غير مبلغ' };
      const cc = (d.projectId ? ctx.ccByProjectId(s(d.projectId)) : null) ?? ctx.adminCc;
      const label = `فاتورة إيراد ${s(d.code)} — ${s(d.description)}`;
      const lines: TLine[] = [];
      if (d.settlement === 'cash') {
        const tr = ctx.treasuryAccount(d.treasuryId);
        if (!tr) return need(NO_TREASURY);
        lines.push({ accountId: tr, debit: rev, description: label });
      } else lines.push({ key: 'ar.control', debit: rev, description: label, party: { type: 'customer', id: s(d.customerId) } });
      lines.push({ accountId: s(d.accountId), cc, credit: rev, description: label });
      if (pos(cost)) lines.push({ key: 'cost.supply', cc, debit: cost, description: `تكلفة ${label}` }, { key: 'inventory.materials', credit: cost, description: `تكلفة ${label}` });
      return { date: s(d.date), description: label, lines };
    },
  },
  {
    docType: 'stock-receipt', version: 1, label: 'استلام مخزني بفاتورة مورد', source: 'warehouses.movements (الوارد المربوط بفاتورة)',
    spec: ['مدين: مخزون مواد البناء (1231) = الكمية × تكلفة الوحدة', 'دائن: مشتريات مباشرة للمواقع (5112) — بيعكس تحميل الفاتورة على المشروع لحد ما الصنف يتصرف',
      'استلام من غير فاتورة مسجّلة بيتخطّى (قيد يدوي)'],
    keys: ['inventory.materials', 'cost.direct_purchases'],
    build: (d, ctx) => {
      if (d.type !== 'in' && d.type !== 'adjust_in') return { skip: 'مش استلام — قالبه لوحده' };
      if (!d.supplierInvoiceId) return { skip: 'استلام من غير فاتورة مورد — قيد يدوي' };
      const inv = ctx.invoice?.(s(d.supplierInvoiceId));
      if (!inv || inv.cancelled || inv.isReturn) return { skip: 'رقم الفاتورة مش مربوط بفاتورة مورد سارية' };
      const a = movementValue(d);
      if (!pos(a)) return { skip: 'الاستلام من غير تكلفة' };
      const cc = ctx.ccByProjectName(s(inv.project)) ?? ctx.adminCc;
      const ref = s(inv.invoiceNo) || s(d.supplierInvoiceId);
      return { date: s(d.date), description: `استلام مخزني — فاتورة ${ref}`, lines: [
        { key: 'inventory.materials', debit: a, description: `وارد — ${ref}` },
        { key: 'cost.direct_purchases', cc, credit: a, description: `تحويل للمخزون — ${ref}` },
      ] };
    },
  },
  {
    docType: 'stock-issue', version: 6, label: 'صرف مخزني', source: 'warehouses.movements (المنصرف)',
    spec: ['مدين: مواد بناء مستهلكة (5111) بمركز تكلفة المشروع (أو الإدارة العامة) = الكمية × تكلفة الصرف المثبّتة', 'دائن: مخزون مواد البناء (1231)', 'التحويل بين المخازن مالوش قيد، والتسويات قيد يدوي'],
    keys: ['cost.materials', 'inventory.materials', 'ap.subcontractors', 'cost.direct_purchases'],
    build: (d, ctx) => {
      if (d.type !== 'out') return { skip: 'مش صرف — قالبه لوحده' };
      if (d.supplierReturnId) { // مرتجع للمورد: البضاعة بتطلع من المخزون لحساب المشتريات اللي المرتجع اتعكس عليه
        const v = movementValue(d);
        if (!pos(v)) return { skip: 'الصرف من غير تكلفة' };
        const inv = ctx.invoice?.(s(d.supplierInvoiceId));
        const cc = (inv ? ctx.ccByProjectName(s(inv.project)) : null) ?? ctx.adminCc;
        const label = 'خروج مرتجع للمورد';
        return { date: s(d.date), description: label, lines: [{ key: 'cost.direct_purchases', cc, debit: v, description: label }, { key: 'inventory.materials', credit: v, description: label }] };
      }
      if (d.revenueInvoiceId) return { skip: 'بيع خامات — قيده مع فاتورة الإيراد (قالبها لوحده)' };
      if (d.supplyCustomerId) return { skip: 'توريد لعميل — قيده مع مستخلص التوريد (قالبه لوحده)' };
      if (d.conversionId) return { skip: 'تحويل خامات لصنف — مخزون لمخزون من غير قيد (قالبه لوحده)' };
      if (d.subcontractorId) { // خامات لمقاول باطن: بتقلّل مستحقه بدل ما تتحمّل مصروف (قيمتها جوه أعمال مستخلصه)
        const v = movementValue(d);
        if (!pos(v)) return { skip: 'الصرف من غير تكلفة' };
        const label = `خامات مصروفة لمقاول باطن${d.workItem ? ` — ${s(d.workItem)}` : ''}`;
        return { date: s(d.date), description: label, lines: [{ key: 'ap.subcontractors', debit: v, description: label, party: { type: 'subcontractor', id: s(d.subcontractorId) } }, { key: 'inventory.materials', credit: v, description: label }] };
      }
      const a = movementValue(d);
      if (!pos(a)) return { skip: 'الصرف من غير تكلفة' };
      const cc = (d.projectId ? ctx.ccByProjectId(s(d.projectId)) : null) ?? ctx.ccByProjectName(s(d.project)) ?? ctx.adminCc;
      const label = `صرف مخزني${d.project ? ` — ${s(d.project)}` : ''}${d.workItem ? ` — ${s(d.workItem)}` : ''}`;
      return { date: s(d.date), description: label, lines: [
        { key: 'cost.materials', cc, debit: a, description: label },
        { key: 'inventory.materials', credit: a, description: label },
      ] };
    },
  },
  {
    docType: 'stock-adjustment', version: 1, label: 'تسوية جرد مخزني (عجز / زيادة / تلف)', source: 'warehouses.movements (حركات التسوية المعتمدة)',
    spec: ['عجز أو تلف: مدين عجز وتلف مخزون (5156) بمركز الإدارة العامة / دائن مخزون مواد البناء (1231) = الكمية × تكلفة التسوية المثبّتة', 'زيادة: العكس (مدين مخزون / دائن نفس الحساب)', 'تحويل بين مخازن مش بيتقيّد (مخزون لمخزون)'],
    keys: ['cost.inventory_variance', 'inventory.materials'],
    build: (d, ctx) => {
      if (d.type !== 'adjust_in' && d.type !== 'adjust_out') return { skip: 'مش تسوية — قالبها لوحده' };
      if (d.supplierInvoiceId) return { skip: 'استلام بفاتورة مورد — قالبه لوحده' };
      const a = movementValue(d);
      if (!pos(a)) return { skip: 'التسوية من غير تكلفة' };
      const kinds: Record<string, string> = { increase: 'زيادة', deficit: 'عجز', damage: 'تلف', correction: 'تصحيح', stocktake: 'جرد' };
      const label = `تسوية مخزنية — ${kinds[s(d.adjustmentKind)] || (d.type === 'adjust_out' ? 'عجز' : 'زيادة')}`;
      const out = d.type === 'adjust_out';
      return { date: s(d.date), description: label, lines: out
        ? [{ key: 'cost.inventory_variance', cc: ctx.adminCc, debit: a, description: label }, { key: 'inventory.materials', credit: a, description: label }]
        : [{ key: 'inventory.materials', debit: a, description: label }, { key: 'cost.inventory_variance', cc: ctx.adminCc, credit: a, description: label }] };
    },
  },
  EXPENSE_ITEM_TEMPLATE,
  EXPENSE_PREPAID_TEMPLATE,
  EXPENSE_PAYMENT_TEMPLATE,
  ...ASSET_TEMPLATES,
];
/** حساب التكلفة لكل نوع شخص: المشرف والسائق على 5122، والعامل على 5121، والموظف على 6111 */
const ACCRUAL_COST: Record<string, string> = { worker: 'cost.labor', driver: 'cost.site_staff', supervisor: 'cost.site_staff', employee: 'expense.admin_salaries' };
/** سطور الاستحقاق من مستند الاستحقاق (accruals.ts) */
function accrualLines(d: J, ctx: PostCtx): Built | Skip {
  const net = d.net as Money, base = d.base as Money, extras = d.extras as Money, ded = d.deductions as Money;
  const advances = d.kind === 'equipment' ? Money.zero() : (d.advances as Money | undefined) ?? Money.zero();
  const available = net.plus(advances);
  if (!pos(available)) return { skip: 'الصافي صفر أو سالب (الخصومات أكبر من المستحق)' };
  const party = { type: String(d.kind), id: String(d.personId) };
  const label = `استحقاق ${d.month} — ${d.name}`;
  if (d.kind === 'equipment') {
    return { date: d.date, description: label, lines: [
      { key: 'cost.equipment', cc: ctx.equipmentCc ?? ctx.adminCc, debit: net, description: label },
      { key: 'payroll.equipment_payable', credit: net, description: label, party },
    ] };
  }
  const emp = d.kind === 'employee';
  const costKey = ACCRUAL_COST[String(d.kind)];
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
  // التكاليف المسجّلة على الشخص على مركز تكلفة مشروعها؛ والباقي (بدلات ومكافآت) على الإدارة العامة
  let bonus = extras;
  for (const [pr, m] of (d.costsByProject as Map<string, Money> | undefined) ?? []) {
    const amount = m.cmp(bonus.toFixed()) > 0 ? bonus : m;
    bonus = bonus.minus(amount);
    if (pos(amount)) lines.push({ key: costKey, cc: (pr && !emp ? ctx.ccByProjectName(pr) : null) ?? ctx.adminCc, debit: amount, description: pr ? `تكاليف — ${pr}` : 'تكاليف' });
  }
  if (pos(bonus)) lines.push({ key: costKey, cc: ctx.adminCc, debit: bonus, description: 'بدلات ومكافآت مستحقة' });
  const penalties = ded.minus(advances);
  if (pos(penalties)) lines.push({ key: costKey, cc: ctx.adminCc, credit: penalties, description: 'خصومات على الشخص' });
  // v4: المستحق كله قبل السلفة — السلفة بتتخصم وقت الصرف بالمبلغ المختار (worker-payment)
  lines.push({ key: personAccount(String(d.kind), false), credit: available, description: label, party });
  return { date: d.date, description: label, lines };
}
export const templateOf = (docType: string) => POSTING_TEMPLATES.find((t) => t.docType === docType) || null;
/** اسم المستند اللي القيد طالع منه («عكس …» لقيد الإلغاء)؛ فاضي للقيد اليدوي */
export function sourceLabel(sourceType?: string | null): string {
  if (!sourceType) return '';
  if (sourceType === 'opening') return 'الأرصدة الافتتاحية';
  if (sourceType === 'year-closing') return 'إقفال السنة';
  const label = templateOf(sourceType)?.label;
  if (label) return label;
  const base = sourceType.replace(/-reversal$/, '');
  return base === sourceType ? sourceType : `عكس ${templateOf(base)?.label ?? base}`;
}
/** المجموعة المصدر لكل نوع */
/** مصادر علائقية (مش legacy_records): جدولا client_collections و client_certificates */
/** قالب العكس ← المستند الأصلي (السجلات اللي اتلغت بعد ما اترحّلت) */
export const CANCELLED_TYPES: Record<string, string> = { 'supplier-payment-reversal': 'supplier-payment', 'worker-payment-reversal': 'worker-payment', 'worker-refund-reversal': 'worker-refund', 'cost-reversal': 'cost' };
export const RELATIONAL_TYPES: readonly string[] = [...Object.keys(CANCELLED_TYPES), 'asset-acquisition', 'asset-depreciation', 'asset-disposal', 'asset-payment', 'guarantee-event', 'expense-item', 'expense-prepaid', 'expense-payment', 'cheque-settlement', 'supply-extract', 'revenue-invoice', 'client-collection', 'client-collection-reversal', 'client-certificate', 'client-certificate-reversal', 'subcontractor-certificate', 'subcontractor-certificate-reversal', 'subcontractor-payment', 'subcontractor-payment-reversal'];
export const SOURCE_COLLECTION: Record<string, string> = { 'supplier-invoice': 'ledger.invoices', 'supplier-return': 'ledger.invoices', 'supplier-payment': 'ledger.payments', 'worker-payment': 'workerPayments', 'worker-refund': 'workerPayments', cost: 'costs', 'expense-advance': 'expenses', 'expense-general': 'expenses', 'stock-receipt': 'warehouses.movements', 'stock-issue': 'warehouses.movements', 'stock-adjustment': 'warehouses.movements' };
/** قوالب الاستحقاق: مستنداتها افتراضية (شخص × شهر) من محرك المستحقات */
export const ACCRUAL_TYPES: Record<string, readonly string[]> = { 'labor-accrual': ['worker', 'driver', 'supervisor', 'employee'], 'equipment-accrual': ['equipment'] };
