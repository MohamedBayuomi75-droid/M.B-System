import { Money } from '../common/money';
import { outLines } from './payment-lines';
import type { Template } from './posting-templates';

/**
 * قالب المصروف العام بالبند (v1) — متسجّل في POSTING_TEMPLATES (مرحلة ب) ومصدره جدول general_expenses (المعتمد بس)، ومحتاج اعتماد المدير المالي للقالب قبل أي توليد.
 * المدين = حساب البند نفسه (أو 1246 مدفوع مقدماً)، والدائن حسب طريقة الدفع: خزنة / عُهدة / بنك بمفاتيحهم، والآجل بحساب التزام يتحدد في المستند.
 * مركز التكلفة: اللي في المستند، وإلا مركز المشروع، وإلا الإدارة العامة.
 */
const CREDIT_KEY: Record<string, string> = { cash: 'cash.main', sites: 'cash.sites', bank: 'bank.current' };
const s = (v: unknown) => String(v ?? '').trim();

export const EXPENSE_ITEM_TEMPLATE: Template = {
  docType: 'expense-item', version: 1, label: 'مصروف عام ببند من الدليل', source: 'مستند المصروف العام (مرحلة ب)',
  spec: ['مدين: حساب البند المختار (أو مصروفات مدفوعة مقدماً 1246) بمركز تكلفة المشروع أو الإدارة', 'دائن: الخزنة الرئيسية / خزاين المواقع (العُهد) / البنك الجاري حسب طريقة الدفع، أو حساب الالتزام للآجل'],
  keys: ['cash.main', 'cash.sites', 'bank.current'],
  build: (d, ctx) => {
    const debitAccountId = s(d.debitAccountId);
    if (!debitAccountId) return { skip: 'مفيش حساب بند' };
    let amount: Money;
    try { amount = Money.of(s(d.amount)).round(); } catch { return { skip: 'المبلغ غير صالح' }; }
    if (amount.isZero() || amount.isNegative()) return { skip: 'المبلغ صفر أو سالب' };
    const method = s(d.payMethod);
    const allocs = Array.isArray(d.allocations) ? (d.allocations as { costCenterId?: unknown; amount?: unknown }[]) : [];
    let debits: { cc: string | null; amount: Money }[] | null = null;
    if (allocs.length) {
      try { debits = allocs.map((a) => ({ cc: s(a.costCenterId) || null, amount: Money.of(s(a.amount)).round() })); } catch { return { skip: 'مبلغ توزيع غير صالح' }; }
      if (debits.some((x) => !x.cc || x.amount.isZero() || x.amount.isNegative())) return { skip: 'سطر توزيع من غير مركز تكلفة أو بمبلغ غير صالح' };
      if (!Money.sum(debits.map((x) => x.amount.toFixed())).eq(amount)) return { skip: 'مجموع التوزيع مايساويش إجمالي المصروف' };
    }
    const cc = s(d.costCenterId) || (d.projectId ? ctx.ccByProjectId(s(d.projectId)) : null) || ctx.adminCc;
    const description = s(d.description) || 'مصروف';
    let credit: { key?: string; accountId?: string };
    if (method === 'credit') {
      const creditAccountId = s(d.creditAccountId);
      if (!creditAccountId) return { skip: 'المصروف الآجل محتاج حساب الالتزام' };
      credit = { accountId: creditAccountId };
    } else if (CREDIT_KEY[method] && s(d.payAccountId)) credit = { accountId: s(d.payAccountId) };
    else if (CREDIT_KEY[method]) credit = { key: CREDIT_KEY[method] };
    else return { skip: 'طريقة دفع غير معروفة' };
    return { date: s(d.date), description: `مصروف: ${description}`, lines: [
      ...(debits ? debits.map((x) => ({ accountId: debitAccountId, cc: x.cc, debit: x.amount, description })) : [{ accountId: debitAccountId, cc, debit: amount, description }]),
      { ...credit, credit: amount, description: method === 'credit' ? 'التزام' : 'سداد المصروف' },
    ] };
  },
};

/**
 * إطفاء المصروف المدفوع مقدماً (v1): قسط شهري لكل مصروف مرحَّل على 1246 — مدين: حساب البند الأصلي بمركز تكلفته، دائن: 1246.
 * الأقساط بتتحسب في الريبو بـ Money (آخر قسط بياخد باقي التقريب)، والمستند هو «رقم المصروف:رقم القسط»، والتاريخ آخر يوم في الشهر.
 */
export const EXPENSE_PREPAID_TEMPLATE: Template = {
  docType: 'expense-prepaid', version: 1, label: 'إطفاء مصروف مدفوع مقدماً', source: 'مستند المصروف العام (مدفوع مقدماً، مرحَّل)',
  spec: ['مدين: حساب البند الأصلي بمركز تكلفة المصروف', 'دائن: مصروفات مدفوعة مقدماً (1246)', 'قسط لكل شهر لحد نهاية المدة، وآخر قسط بياخد باقي التقريب'],
  keys: [],
  build: (d) => {
    const debitAccountId = s(d.debitAccountId), prepaidAccountId = s(d.prepaidAccountId);
    if (!debitAccountId || !prepaidAccountId) return { skip: 'حساب البند أو 1246 مش موجود' };
    let amount: Money;
    try { amount = Money.of(s(d.amount)).round(); } catch { return { skip: 'المبلغ غير صالح' }; }
    if (amount.isZero() || amount.isNegative()) return { skip: 'القسط صفر أو سالب' };
    const cc = s(d.costCenterId) || null;
    const description = `إطفاء ${s(d.description) || 'مصروف'} — قسط ${s(d.n)} من ${s(d.of)}`;
    return { date: s(d.date), description, lines: [
      { accountId: debitAccountId, cc, debit: amount, description },
      { accountId: prepaidAccountId, cc, credit: amount, description: 'إطفاء مدفوع مقدماً' },
    ] };
  },
};

/**
 * سداد مصروف آجل (v2): تسوية التزام مش مصروف جديد — مدين: حساب الالتزام اللي اختاره المصروف (مثلاً 2242)، دائن: خزنة / عُهدة / بنك بمفتاحه، أو «أوراق الدفع» للشيك.
 * بيتولّد بس لدفعة مسجّلة على مصروف معتمد قيده الأصلي مرحَّل.
 */
export const EXPENSE_PAYMENT_TEMPLATE: Template = {
  docType: 'expense-payment', version: 2, label: 'سداد مصروف آجل', source: 'دفعات المصروف العام (على مصروف آجل مرحَّل)',
  spec: ['مدين: حساب الالتزام المختار في المصروف (تسوية، مش مصروف جديد)', 'دائن: الخزنة الرئيسية / خزاين المواقع / البنك حسب طريقة السداد، أو «أوراق الدفع» (2214) لو الدفع بشيك لحد ما البنك يصرفه', 'عمولة التحويل البنكي (لو فيه): مدين عمولات بنكية (6124) على الإدارة العامة / دائن البنك في سطر لوحده'],
  keys: ['cash.main', 'cash.sites', 'bank.current', 'cheques.payable', 'expense.bank_charges'],
  build: (d, ctx) => {
    const liabilityId = s(d.liabilityAccountId);
    if (!liabilityId) return { skip: 'مفيش حساب التزام' };
    let amount: Money;
    try { amount = Money.of(s(d.amount)).round(); } catch { return { skip: 'المبلغ غير صالح' }; }
    if (amount.isZero() || amount.isNegative()) return { skip: 'المبلغ صفر أو سالب' };
    const key = CREDIT_KEY[s(d.payMethod)];
    if (!key) return { skip: 'طريقة سداد غير معروفة' };
    const description = `سداد ${s(d.description) || 'مصروف'}`;
    return { date: s(d.date), description, lines: [
      { accountId: liabilityId, debit: amount, description },
      ...outLines(d, ctx, s(d.payAccountId) ? { accountId: s(d.payAccountId) } : { key }, amount, description),
    ] };
  },
};
