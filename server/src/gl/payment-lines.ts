import { Money } from '../common/money';
import type { J } from './gl-rules';
import type { PostCtx, TLine } from './posting-templates';

/**
 * السطور المشتركة بين كل سندات الدفع (الدفعة 4): حساب الشخص، والجهة اللي الفلوس خرجت منها (خزنة أو بنك أو شيك)، وعمولة التحويل.
 * الشيك الصادر بيقعد على «أوراق الدفع» (2214) باسم الطرف لحد إشعار البنك.
 */
export const CHEQUE = 'شيك';
export const TRANSFER = 'تحويل بنكي';
export type AccountRef = Pick<TLine, 'key' | 'accountId'>;

const s = (v: unknown) => String(v ?? '').trim();
/** مبلغ من المستند بـ 6 خانات؛ الفاضي أو اللي مش رقم = صفر */
export const moneyOf = (v: unknown): Money => (Number.isFinite(Number(v)) && s(v) !== '' ? Money.of(s(v)).round() : Money.zero());
export const positive = (x: Money) => x.cmp('0') > 0;

export const advanceAccount = (kind: string) => (kind === 'employee' ? 'advances.employees' : 'advances.workers');
/** حساب الشخص اللي بيتقفل بالدفع: مستحقاته حسب نوعه، أو حساب السلف لو الدفعة سلفة */
export const personAccount = (kind: string, advance: unknown) => (advance ? advanceAccount(kind) : kind === 'employee' ? 'payroll.employees_payable' : kind === 'equipment' ? 'payroll.equipment_payable' : 'payroll.workers_payable');

const side = (sign: 1 | -1, out: boolean, m: Money) => (out === (sign === 1) ? { credit: m } : { debit: m });
/** اللي خرج من الخزنة أو البنك (أو الشيك)، وبعده عمولة التحويل في سطرين لوحدهم: البنك بيخصمها سطر لوحده في كشفه */
export function outLines(d: J, ctx: PostCtx, from: AccountRef, amount: Money, text: string, party?: TLine['party'], sign: 1 | -1 = 1, cheque = d.method === CHEQUE): TLine[] {
  if (!positive(amount)) return [];
  if (cheque) return [{ key: 'cheques.payable', ...side(sign, true, amount), description: `شيك صادر تحت الصرف — ${text}`, ...(party ? { party } : {}) }];
  const fee = moneyOf(d.bankFee);
  return [{ ...from, ...side(sign, true, amount), description: text }, ...(positive(fee) ? [
    { key: 'expense.bank_charges', cc: ctx.adminCc, ...side(sign, false, fee), description: `عمولة تحويل بنكي — ${text}` },
    { ...from, ...side(sign, true, fee), description: `عمولة تحويل بنكي — ${text}` }] : [])];
}

/** حساب التزام الطرف اللي الشيك المرتد بيرجّعه: نفس الحساب اللي الدفعة قفلته. null = المصروف مالوش حساب التزام */
export function liabilityOf(d: J): AccountRef | null {
  switch (d.sourceType) {
    case 'supplier-payment': return { key: 'ap.control' };
    case 'subcontractor-payment': return { key: d.payKind === 'retention' ? 'ap.retention' : 'ap.subcontractors' };
    case 'worker-payment': return { key: personAccount(s(d.partyType) || 'worker', d.isAdvance) };
    case 'asset-payment': return { key: 'ap.assets' };
    case 'expense-payment': return s(d.liabilityAccountId) ? { accountId: s(d.liabilityAccountId) } : null;
    default: return null;
  }
}

/**
 * الحسابات المسموحة لإقفال فرق التحصيل — قايمة مقفولة. الدمغات على مشروع المستخلص، والباقي على الإدارة العامة،
 * وضريبة الخصم أصل (1248) من غير مركز تكلفة، والسيرفر بيرفضها لو متخصومة في المستخلص نفسه.
 */
export const DIFFERENCE_KINDS = ['stamps', 'bank', 'discount', 'withholding'] as const;
export type DifferenceKind = (typeof DIFFERENCE_KINDS)[number];
export const DIFFERENCES: Record<DifferenceKind, { key: string; label: string; cc: 'project' | 'admin' | null }> = {
  stamps: { key: 'cost.certificate_stamps', label: 'دمغات ورسوم', cc: 'project' },
  bank: { key: 'expense.bank_charges', label: 'عمولات ومصاريف بنكية', cc: 'admin' },
  discount: { key: 'expense.discount_allowed', label: 'خصم مسموح به', cc: 'admin' },
  withholding: { key: 'tax.wht_receivable', label: 'ضريبة خصم من المنبع', cc: null },
};
