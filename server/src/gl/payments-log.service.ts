import { ForbiddenException, Injectable } from '@nestjs/common';
import type { AuthUser } from '../auth/auth.types';
import { hasPagePermission } from '../authz/effective-permissions';
import { Money } from '../common/money';
import type { PaymentsLogQuery } from './gl.dto';
import { labelOf } from './gl-rules';
import { JOURNAL_STATUSES } from './journals.service';
import { LOG_PARTS, LogPart, PartAccess, PaymentsLogRepository } from './payments-log.repository';

const PART_LABELS: Record<LogPart, string> = { collections: 'تحصيلات العملاء', revenue: 'إيرادات نقدية', suppliers: 'الموردون', subs: 'مقاولو الباطن', dues: 'الأفراد والمعدات', expenses: 'المصروفات والتكاليف', assets: 'الأصول الثابتة', vouchers: 'سندات القبض والصرف' };
const KIND_LABELS: Record<string, string> = { collection: 'تحصيل من عميل', revenue: 'إيراد نقدي', supplier: 'دفعة لمورد', 'supplier-back': 'مردود من مورد', sub: 'دفعة لمقاول باطن', 'sub-retention': 'رد محتجز لمقاول', dues: 'صرف مستحقات', advance: 'سلفة',
  expense: 'مصروف', cost: 'تكلفة', asset: 'سداد أصل ثابت', 'asset-buy': 'شراء أصل ثابت', rv: 'سند قبض', pv: 'سند صرف' };
/** نفس صلاحيات الذمم: تقارير المحاسبة بتشوف الكل، وغيرها كل واحد بيشوف الجزء اللي صفحته عنده */
const PAGES: Record<LogPart, readonly string[]> = { collections: ['clients.collections', 'clients.accounts'], revenue: [], suppliers: ['ledger.payments', 'ledger.suppliers'], subs: ['subcontractors.home'], dues: ['workerDues'], expenses: ['expenses'], assets: ['gl.assets'], vouchers: ['gl.treasury'] };
/** صفحة الخزائن بتشوف اللي شاشتي الشيكات والتحويلات بيعرضوه بس: تحويلات وشيكات العملاء والموردين والمقاولين، وشيكات باقي الأطراف */
const TREASURY_SEES: PartAccess = { collections: 'bank', suppliers: 'bank', subs: 'bank', dues: 'cheque', expenses: 'cheque', assets: 'cheque' };
export const PAYMENTS_LOG_PAGES = [...new Set(['gl.reports', ...Object.values(PAGES).flat()])];
const PAGE_SIZE = 100;

@Injectable()
export class PaymentsLogService {
  constructor(private readonly repo: PaymentsLogRepository) {}

  private access(u: AuthUser): PartAccess {
    const can = (p: string) => hasPagePermission(u.permissions, p, 'view'), all = can('gl.reports'), treasury = can('gl.treasury');
    const out: PartAccess = {};
    for (const p of LOG_PARTS) if (all || PAGES[p].some(can)) out[p] = 'all'; else if (treasury && TREASURY_SEES[p]) out[p] = TREASURY_SEES[p];
    return out;
  }

  async internal() { return { rows: (await this.repo.internal()).map((r) => ({ ...r, amount: Money.of(r.amount).toFixed(), statusLabel: labelOf(JOURNAL_STATUSES, r.status) })) }; }

  async list(u: AuthUser, q: PaymentsLogQuery) {
    const access = this.access(u), mine = LOG_PARTS.filter((p) => access[p]);
    if (!mine.length) throw new ForbiddenException({ statusCode: 403, code: 'FORBIDDEN', message: '🔒 ماعندكش صلاحية على سجل المدفوعات والمقبوضات' });
    const page = q.page ?? 1, projects = u.role !== 'admin' && u.projectScope ? u.projectScope : null;
    const { rows, totals: t } = await this.repo.page(q.part ? { [q.part]: access[q.part] } : access, { ...q, projects, limit: PAGE_SIZE, offset: (page - 1) * PAGE_SIZE });
    const money = (x: string) => Money.of(x).toFixed();
    return { rows: rows.map((r) => ({ ...r, amount: money(r.amount), fee: money(r.fee), kindLabel: KIND_LABELS[r.kind] ?? r.kind })), count: t.n, page, pages: Math.max(1, Math.ceil(t.n / PAGE_SIZE)),
      totals: { in: money(t.in), out: money(t.out), net: Money.of(t.in).minus(t.out).toFixed(), pendingIn: money(t.pendingIn), pendingOut: money(t.pendingOut), fees: money(t.fees) }, parts: mine.map((id) => ({ id, label: PART_LABELS[id] })) };
  }
}
