/** المستند الأصلي وراء القيد: صفحته ومعامِلات فتحه. `open` بيفتح المستند نفسه، و`focus` بيعلّم على صفّه في القايمة. `pages`: مكانه جوه «الذمم والمدفوعات»، وبيتفتح للي عنده أي صفحة منهم (نفس شرط السيرفر) */
export interface DocLink { path: string; queryParams?: Record<string, string>; pages?: readonly string[] }
export interface JournalSource { sourceType?: string | null; sourceId?: string | null; sourceParentId?: string | null; lines?: { partyType?: string | null; partyId?: string | null }[] }
const PEOPLE = ['worker', 'supervisor', 'driver', 'employee', 'equipment'];

export function docLink(j: JournalSource): DocLink | null {
  const type = (j.sourceType ?? '').replace(/-reversal$/, ''), id = j.sourceId ?? '';
  if (!type || !id) return null;
  const party = (kinds: string[]) => (j.lines ?? []).find((l) => l.partyId && kinds.includes(l.partyType ?? ''));
  const open = (path: string, key = id): DocLink => ({ path, queryParams: { open: key } });
  const focus = (path: string, extra: Record<string, string> = {}): DocLink => ({ path, queryParams: { ...extra, focus: id } });
  /** حركة في سجل المدفوعات والمقبوضات: ورقتها بتتفتح فيه */
  const inLog = (...pages: string[]): DocLink => ({ path: '/receivables', queryParams: { tab: 'log', show: `${type}:${id}` }, pages: ['gl.reports', ...pages] });
  switch (type) {
    case 'supplier-invoice': return open('/supplier-invoices');
    case 'supplier-return': return open('/supplier-returns');
    case 'supplier-payment': return inLog('ledger.payments', 'ledger.suppliers');
    case 'client-certificate': return open('/client-certificates');
    case 'client-collection': return inLog('clients.collections', 'clients.accounts');
    case 'subcontractor-certificate': return open('/subcontractor-certificates');
    case 'subcontractor-payment': { const p = party(['subcontractor']); return p ? focus('/subcontractors', { open: p.partyId!, tab: 'payments' }) : { path: '/subcontractors' }; }
    case 'expense-item': return open('/expenses');
    case 'expense-prepaid': return open('/expenses', id.split(':')[0]);
    case 'expense-payment': return j.sourceParentId ? open('/expenses', j.sourceParentId) : { path: '/expenses' };
    case 'asset-acquisition': return open('/accounting/assets');
    case 'asset-payment': return j.sourceParentId ? open('/accounting/assets', j.sourceParentId) : { path: '/accounting/assets' };
    case 'asset-depreciation': case 'asset-disposal': return { path: '/accounting/assets', queryParams: { tab: 'assets' } };
    case 'guarantee-event': return { path: '/accounting/assets', queryParams: { tab: 'issued' } };
    case 'expense-general': case 'expense-advance': return focus('/expenses');
    case 'cost': return open('/costs');
    case 'cheque-settlement': return focus('/accounting/treasury', { tab: 'cheques' });
    case 'voucher': return open('/accounting/journals');
    case 'supply-extract': return focus('/warehouses/supply');
    case 'revenue-invoice': return focus('/revenue', { tab: 'other' });
    case 'stock-receipt': case 'stock-issue': case 'stock-adjustment': return focus('/warehouses', { tab: 'movements', q: id });
    case 'worker-payment': case 'worker-refund': return inLog('workerDues');
    case 'labor-accrual': case 'equipment-accrual': {
      // رقم الاستحقاق فيه صاحبه وشهره: «نوع:رقم:شهر»، فالكشف بيتفتح عليهم حتى من غير سطور القيد
      const p = party(PEOPLE), [k, who, month] = id.split(':'), kind = [p?.partyType, k].find((x) => PEOPLE.includes(x ?? '')), person = p?.partyId ?? who;
      return { path: '/receivables', queryParams: { tab: 'payable', type: 'people', ...(kind ? { only: kind } : {}), ...(kind && person ? { person: `${kind}:${person}` } : {}), ...(month ? { month } : {}) }, pages: ['workerDues'] };
    }
    case 'opening': return { path: '/accounting/opening' };
    case 'year-closing': return { path: '/accounting/periods' };
    default: return null;
  }
}

/** سطر في الدفتر ← مستنده، وللقيد اليدوي أو سند الصرف والقبض أو لو صفحة المستند مقفولة على المستخدم: القيد نفسه */
export function ledgerLink(l: { source: string; sourceId?: string | null; journalId: string }, canFollow: (link: DocLink) => boolean): DocLink | null {
  const journal: DocLink = { path: '/accounting/journals', queryParams: { open: l.journalId } };
  return [docLink({ sourceType: l.source, sourceId: l.sourceId }), journal].find((x) => x && canFollow(x)) ?? null;
}

/** بعد فتح صفحة بـ `?focus=<id>`: يستنى صف المستند ويعلّم عليه. بترجع false لو ماظهرش */
export async function focusRow(id: string, stillHere: () => boolean, timeout = 8000): Promise<boolean> {
  const key = CSS.escape(id), sel = ['data-doc', 'data-id', 'data-co', 'data-ledger'].map((a) => `tr[${a}="${key}"]`).join(',');
  for (const end = Date.now() + timeout; Date.now() < end && stillHere(); await new Promise((r) => setTimeout(r, 200))) {
    const row = document.querySelector<HTMLElement>(sel);
    if (!row) continue;
    row.scrollIntoView({ block: 'center' });
    row.classList.add('row-focus'); row.style.outline = '2px solid var(--accent, #2563eb)'; row.style.outlineOffset = '-2px';
    return true;
  }
  return !stillHere();
}
