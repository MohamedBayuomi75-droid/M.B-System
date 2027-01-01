import type { AuthUser } from '../auth/auth.types';
import { hasPagePermission } from '../authz/effective-permissions';
import type { PageAction } from '../authz/roles';
import type { LogPart, LogRow, Paper } from './payments-log.repository';

/** نوع المستند ← جزؤه في السجل (والجزء هو اللي عليه الصلاحية) */
export const PART_OF: Readonly<Record<string, LogPart>> = { 'client-collection': 'collections', 'revenue-invoice': 'revenue', 'supplier-payment': 'suppliers', 'subcontractor-payment': 'subs', 'worker-payment': 'dues', 'worker-refund': 'dues',
  'expense-item': 'expenses', 'expense-payment': 'expenses', 'asset-payment': 'assets', 'asset-acquisition': 'assets', voucher: 'vouchers' };

export interface PaperRights { cancel: boolean; link: boolean; edit: boolean; classify: boolean }
/** يقدر يلغي الحركة دي؟ نفس شرط مسار الإلغاء بتاع كل نوع (والسيرفر بيفحصه تاني وقت التنفيذ) */
export function mayCancel(u: AuthUser, row: LogRow): boolean {
  if (row.state === 'cancelled' || row.state === 'waiting') return false;
  const on = (page: string, action: PageAction) => hasPagePermission(u.permissions, page, action), all = u.permissions.manageUsers, act = u.docActions;
  const rule: Record<string, () => boolean> = {
    'client-collection': () => all || (on('clients.collections', 'edit') && row.by === u.id),
    'revenue-invoice': () => on('gl.journals', 'edit'),
    'supplier-payment': () => on('ledger.payments', 'delete'),
    'subcontractor-payment': () => all || on('subcontractors.home', 'edit'),
    'worker-payment': () => on('workerDues', 'delete'),
    'worker-refund': () => on('workerDues', 'delete'),
    'expense-item': () => (all || on('expenses', 'edit')) && !!act?.cancel,
    'expense-payment': () => (all || on('expenses', 'view')) && !!act?.pay,
    'asset-payment': () => on('gl.assets', 'edit') && !!act?.cancel,
    'asset-acquisition': () => on('gl.assets', 'edit') && !!act?.cancel,
    voucher: () => on('gl.journals', 'add') && !row.locked,
  };
  return rule[row.sourceType]();
}
/** ومعاه في ورقة دفعة المورد: ربطها بفاتورة لو على الحساب، وتعديلها لو لسه مالهاش قيد، وتحديد اتجاهها لو قديمة من غير اتجاه */
export function rightsOn(u: AuthUser, row: LogRow, p: Paper): PaperRights {
  const edits = row.state !== 'cancelled' && row.sourceType === 'supplier-payment' && hasPagePermission(u.permissions, 'ledger.payments', 'edit');
  return { cancel: mayCancel(u, row), link: edits && p.onAccount && row.state !== 'bounced', edit: edits && !p.journals.length, classify: edits && p.unclassified };
}
