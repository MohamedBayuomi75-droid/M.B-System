import { Money } from '../common/money';

/** حالات مستند المصروف العام */
export const GX_STATUS = { draft: 'مسودة', submitted: 'بانتظار الاعتماد', approved: 'معتمد', rejected: 'مرفوض', cancelled: 'ملغي' } as const;
export const PAY_METHODS = [
  { code: 'cash', label: 'خزينة رئيسية' }, { code: 'sites', label: 'عُهدة موقع' }, { code: 'bank', label: 'بنك' }, { code: 'credit', label: 'آجل (التزام)' },
] as const;
export const PAY_METHOD_CODES: string[] = PAY_METHODS.map((m) => m.code);
export const DOC_TYPES = [{ code: 'invoice', label: 'فاتورة' }, { code: 'receipt', label: 'إيصال' }, { code: 'none', label: 'بدون مستند' }] as const;
export const DOC_TYPE_CODES: string[] = DOC_TYPES.map((d) => d.code);

export interface LineIn { description: string; quantity: string; unit?: string; unitPrice: string; discount?: string }
/** إجمالي السطر = الكمية × السعر − الخصم (Money، 6 خانات HALF_UP). null لو الخصم أكبر من قيمة السطر */
export function lineTotal(l: LineIn): Money | null {
  const gross = Money.of(l.quantity).times(l.unitPrice).round();
  const net = gross.minus(l.discount || '0').round();
  return net.isNegative() ? null : net;
}
export function sumLines(totals: Money[]): Money { return totals.reduce((a, b) => a.plus(b), Money.zero()).round(); }

/** النطاق: المدير أو من غير نطاق مشاريع، أو المشروع جوه النطاق */
export function inScope(u: { role: string; projectScope?: string[] | null }, projectId: string | null | undefined): boolean {
  if (u.role === 'admin' || !u.projectScope) return true;
  return !!projectId && u.projectScope.includes(projectId);
}
export const codeOf = (year: number, n: number) => `GX-${year}-${String(n).padStart(5, '0')}`;

/** عقدة في شجرة المصروفات: مبالغ كل حالة مجمّعة لتحت (الأب = مجموع أولاده) */
export interface TreeNode { id: string; code: string; name: string; level: number; leaf: boolean; count: number; draft: string; pending: string; approved: string; rejected: string; committed: string; ledger: string; attention: number; children: TreeNode[] }
export interface TreeAcc { id: string; parent_id: string | null; code: string; name: string }
export interface TreeAgg { account_id: string; status: string; n: number; sum: string; attention: number }
/** حالة المجاميع الجاية من القيود المرحّلة مش من سندات المصروفات */
export const LEDGER_AGG = 'ledger';
/** بيبني الشجرة من الحسابات والمجاميع الفعلية: العقدة اللي ملهاش حركة (ولا أولاد ليهم حركة) بتتشال، إلا اللي keep بيبقّيها. «الملتزم» = بانتظار الاعتماد + معتمد. الملغي مابيتعدّش */
export function buildExpenseTree(accounts: TreeAcc[], aggs: TreeAgg[], keep: (a: TreeAcc) => boolean = () => false): { roots: TreeNode[]; total: TreeNode } {
  const kids = new Map<string | null, TreeAcc[]>();
  for (const a of accounts) { const k = a.parent_id && accounts.some((x) => x.id === a.parent_id) ? a.parent_id : null; (kids.get(k) ?? kids.set(k, []).get(k)!).push(a); }
  const mk = (a: TreeAcc, level: number): TreeNode | null => {
    const own = aggs.filter((g) => g.account_id === a.id && g.status !== GX_STATUS.cancelled);
    const sub = (kids.get(a.id) ?? []).map((c) => mk(c, level + 1)).filter((x): x is TreeNode => !!x);
    if (!own.length && !sub.length && !keep(a)) return null;
    const by = (st: string) => own.filter((g) => g.status === st).reduce((m, g) => m.plus(g.sum), Money.zero());
    const sum = (f: (n: TreeNode) => string, base: Money) => sub.reduce((m, n) => m.plus(f(n)), base);
    const draft = sum((n) => n.draft, by(GX_STATUS.draft)), pending = sum((n) => n.pending, by(GX_STATUS.submitted)), approved = sum((n) => n.approved, by(GX_STATUS.approved)), rejected = sum((n) => n.rejected, by(GX_STATUS.rejected)), ledger = sum((n) => n.ledger, by(LEDGER_AGG));
    return {
      id: a.id, code: a.code, name: a.name, level, leaf: !sub.length, count: own.reduce((m, g) => m + g.n, 0) + sub.reduce((m, n) => m + n.count, 0),
      draft: draft.toFixed(), pending: pending.toFixed(), approved: approved.toFixed(), rejected: rejected.toFixed(), committed: pending.plus(approved).toFixed(), ledger: ledger.toFixed(),
      attention: own.reduce((m, g) => m + g.attention, 0) + sub.reduce((m, n) => m + n.attention, 0), children: sub,
    };
  };
  const roots = (kids.get(null) ?? []).map((a) => mk(a, 0)).filter((x): x is TreeNode => !!x);
  const z = Money.zero();
  const add = (f: (n: TreeNode) => string) => roots.reduce((m, n) => m.plus(f(n)), z).toFixed();
  const total: TreeNode = { id: 'total', code: '', name: 'الإجمالي', level: 0, leaf: false, count: roots.reduce((m, n) => m + n.count, 0), draft: add((n) => n.draft), pending: add((n) => n.pending), approved: add((n) => n.approved), rejected: add((n) => n.rejected), committed: add((n) => n.committed), ledger: add((n) => n.ledger), attention: roots.reduce((m, n) => m + n.attention, 0), children: [] };
  return { roots, total };
}

/** التأمين الابتدائي مبلغ مسترد (أصل) مش مصروف. عمولة ورسوم خطاب الضمان مصروف عادي */
export function isBidBond(texts: string[]): boolean {
  const s = texts.join(' ');
  return /تأمين\s+(ال)?(ابتدائ[يى]|مناقص[ةه]|عطاء|مزايد[ةه])/.test(s) && !/مصاريف|مصروف|عمول[ةه]|رسوم|أتعاب/.test(s);
}
