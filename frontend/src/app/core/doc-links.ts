/** المستند الأصلي وراء القيد: صفحته ومعامِلات فتحه. `open` بيفتح المستند نفسه، و`focus` بيعلّم على صفّه في القايمة */
export interface DocLink { path: string; queryParams?: Record<string, string> }
export interface JournalSource { sourceType?: string | null; sourceId?: string | null; sourceParentId?: string | null; lines?: { partyType?: string | null; partyId?: string | null }[] }
const DUES_TAB: Record<string, string> = { worker: 'workers', supervisor: 'supervisors', driver: 'drivers', employee: 'employees', equipment: 'equipment' };

export function docLink(j: JournalSource): DocLink | null {
  const type = (j.sourceType ?? '').replace(/-reversal$/, ''), id = j.sourceId ?? '';
  if (!type || !id) return null;
  const party = (kinds: string[]) => (j.lines ?? []).find((l) => l.partyId && kinds.includes(l.partyType ?? ''));
  const open = (path: string, key = id): DocLink => ({ path, queryParams: { open: key } });
  const focus = (path: string, extra: Record<string, string> = {}): DocLink => ({ path, queryParams: { ...extra, focus: id } });
  switch (type) {
    case 'supplier-invoice': return open('/supplier-invoices');
    case 'supplier-return': return open('/supplier-returns');
    case 'supplier-payment': return open('/supplier-payments');
    case 'client-certificate': return open('/client-certificates');
    case 'client-collection': return focus('/client-collections');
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
    case 'worker-payment': case 'labor-accrual': case 'equipment-accrual': {
      // رقم الاستحقاق فيه صاحبه: «نوع:رقم:شهر»، فالتبويب والشخص بيتعرفوا حتى من غير سطور القيد
      const p = party(Object.keys(DUES_TAB)), [k, who] = id.split(':');
      const kind = DUES_TAB[p?.partyType ?? k] ?? (type === 'equipment-accrual' ? 'equipment' : 'workers'), person = p?.partyId ?? who;
      return type === 'worker-payment' ? focus('/worker-dues', { kind }) : { path: '/worker-dues', queryParams: person ? { kind, focus: person } : { kind } };
    }
    case 'opening': return { path: '/accounting/opening' };
    case 'year-closing': return { path: '/accounting/periods' };
    default: return null;
  }
}

/** سطر في الدفتر ← مستنده، وللقيد اليدوي أو سند الصرف والقبض أو لو صفحة المستند مقفولة على المستخدم: القيد نفسه */
export function ledgerLink(l: { source: string; sourceId?: string | null; journalId: string }, canOpen: (path: string) => boolean): DocLink | null {
  const journal: DocLink = { path: '/accounting/journals', queryParams: { open: l.journalId } };
  return [docLink({ sourceType: l.source, sourceId: l.sourceId }), journal].find((x) => x && canOpen(x.path)) ?? null;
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
