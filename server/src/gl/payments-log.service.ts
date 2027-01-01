import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type { AuthUser } from '../auth/auth.types';
import { hasPagePermission } from '../authz/effective-permissions';
import { Money } from '../common/money';
import { DocumentOwners } from '../files/document-owners';
import type { PaymentsLogQuery } from './gl.dto';
import { labelOf } from './gl-rules';
import { JOURNAL_STATUSES } from './journals.service';
import { mayCancel, PART_OF, rightsOn } from './payments-log-rules';
import { LOG_PARTS, LogPart, LogRow, Named, OpenSum, PartAccess, PaymentsLogRepository } from './payments-log.repository';

const PART_LABELS: Record<LogPart, string> = { collections: 'العملاء', revenue: 'إيرادات نقدية', suppliers: 'الموردون', subs: 'مقاولو الباطن', dues: 'الأفراد والمعدات', expenses: 'المصروفات والتكاليف', assets: 'الأصول الثابتة', vouchers: 'سندات القبض والصرف' };
const KIND_LABELS: Record<string, string> = { collection: 'تحصيل من عميل', revenue: 'إيراد نقدي', supplier: 'دفعة لمورد', 'supplier-old': 'دفعة مورد قديمة من غير اتجاه', 'supplier-back': 'استرداد من مورد', sub: 'دفعة لمقاول باطن', 'sub-retention': 'رد محتجز لمقاول', 'sub-back': 'استرداد من مقاول', dues: 'صرف مستحقات', advance: 'سلفة', 'dues-back': 'استرداد زيادة', 'advance-back': 'استرداد سلفة',
  expense: 'مصروف', cost: 'تكلفة', asset: 'سداد أصل ثابت', 'asset-buy': 'شراء أصل ثابت', rv: 'سند قبض', pv: 'سند صرف' };
/** نفس صلاحيات الذمم: تقارير المحاسبة بتشوف الكل، وغيرها كل واحد بيشوف الجزء اللي صفحته عنده */
const PAGES: Record<LogPart, readonly string[]> = { collections: ['clients.collections', 'clients.accounts'], revenue: [], suppliers: ['ledger.payments', 'ledger.suppliers'], subs: ['subcontractors.home'], dues: ['workerDues'], expenses: ['expenses'], assets: ['gl.assets'], vouchers: ['gl.treasury'] };
/** صفحة الخزائن بتشوف اللي شاشتي الشيكات والتحويلات بيعرضوه بس: تحويلات وشيكات العملاء والموردين والمقاولين، وشيكات باقي الأطراف */
const TREASURY_SEES: PartAccess = { collections: 'bank', suppliers: 'bank', subs: 'bank', dues: 'cheque', expenses: 'cheque', assets: 'cheque' };
export const PAYMENTS_LOG_PAGES = [...new Set(['gl.reports', ...Object.values(PAGES).flat()])];
const PAGE_SIZE = 100;
const money = (x: string) => Money.of(x).toFixed();
const byName = (x: Named[]) => [...x].sort((a, b) => a.name.localeCompare(b.name, 'ar'));

/** السطر زي ما بيتعرض: من غير أعمدة السيرفر (by وlocked)، ومعاه يقدر يلغي الحركة ولا لأ */
const shown = (u: AuthUser, r: LogRow) => ({ ...r, by: undefined, locked: undefined, amount: money(r.amount), fee: money(r.fee), kindLabel: KIND_LABELS[r.kind] ?? r.kind, cancel: mayCancel(u, r) });

@Injectable()
export class PaymentsLogService {
  constructor(private readonly repo: PaymentsLogRepository, private readonly owners: DocumentOwners) {}

  private access(u: AuthUser): PartAccess {
    const can = (p: string) => hasPagePermission(u.permissions, p, 'view'), all = can('gl.reports'), treasury = can('gl.treasury');
    const out: PartAccess = {};
    for (const p of LOG_PARTS) if (all || PAGES[p].some(can)) out[p] = 'all'; else if (treasury && TREASURY_SEES[p]) out[p] = TREASURY_SEES[p];
    return out;
  }

  async internal() { return { rows: (await this.repo.internal()).map((r) => ({ ...r, amount: Money.of(r.amount).toFixed(), statusLabel: labelOf(JOURNAL_STATUSES, r.status) })) }; }

  async list(u: AuthUser, q: PaymentsLogQuery) {
    const access = this.access(u), mine = LOG_PARTS.filter((p) => access[p]);
    if (!mine.length) throw this.denied();
    const page = q.page ?? 1;
    const { rows, totals: t } = await this.repo.page(q.part ? { [q.part]: access[q.part] } : access, { ...q, status: q.status || 'live', projects: this.scope(u), limit: PAGE_SIZE, offset: (page - 1) * PAGE_SIZE });
    return { rows: rows.map((r) => shown(u, r)), count: t.n, page, pages: Math.max(1, Math.ceil(t.n / PAGE_SIZE)),
      totals: { in: money(t.in), out: money(t.out), net: Money.of(t.in).minus(t.out).toFixed(), pendingIn: money(t.pendingIn), pendingOut: money(t.pendingOut), fees: money(t.fees) }, parts: mine.map((id) => ({ id, label: PART_LABELS[id] })), treasuries: byName(t.treasuries), projects: byName(t.projects) };
  }

  /** لشريط المركز: الشيكات اللي لسه ماتصرفتش (واردة وصادرة)، والمستندات المستنية الاعتماد — من سجل المستخدم نفسه */
  async open(u: AuthUser) {
    const found = await this.repo.open(this.access(u), this.scope(u));
    const of = (state: OpenSum['state'], direction: OpenSum['direction']) => { const x = found.find((r) => r.state === state && r.direction === direction); return { count: x?.n ?? 0, total: money(x?.amount ?? '0') }; };
    const [back, out] = [of('waiting', 'in'), of('waiting', 'out')];
    return { cheques: { in: of('pending', 'in'), out: of('pending', 'out') }, waiting: { count: back.count + out.count, in: back.total, out: out.total } };
  }

  /** ورقة حركة واحدة: اللي ظاهر في سجل المستخدم بس، ومعاها اللي اتدفعت فيه وقيدها ومرفقاتها واللي يقدر يعمله */
  async one(u: AuthUser, type: string, id: string) {
    const access = this.access(u), part = PART_OF[type];
    if (!Object.keys(access).length || (part && !access[part])) throw this.denied();
    if (!part) throw new BadRequestException({ statusCode: 400, code: 'BAD_TYPE', message: 'نوع الحركة غير معروف' });
    const [row] = (await this.repo.page({ [part]: access[part] }, { type, id, status: 'any', projects: this.scope(u), limit: 1, offset: 0 })).rows;
    if (!row) throw new NotFoundException({ statusCode: 404, code: 'NOT_FOUND', message: 'الحركة غير موجودة في السجل' });
    const p = await this.repo.paper(row), o = p.owner, file = o ? (await this.owners.load(u, o.collection, [o.id])).get(o.id) : undefined;
    return { row: shown(u, row), total: money(p.total), deducted: p.deducted && money(p.deducted), docs: p.docs.map((d) => ({ ...d, amount: money(d.amount) })), extra: p.extra, notes: p.notes, chequeBank: p.chequeBank, chequeDue: p.chequeDue, projectName: p.projectName,
      createdBy: p.createdByName, createdAt: p.createdAt, journals: p.journals.map((j) => ({ ...j, statusLabel: labelOf(JOURNAL_STATUSES, j.status) })), rev: p.rev, can: rightsOn(u, row, p),
      files: o && this.owners.allows(u, o.collection, file, 'read') ? { collection: o.collection, recordId: o.id, canEdit: this.owners.allows(u, o.collection, file, 'write') } : null };
  }
  private scope(u: AuthUser) { return u.role !== 'admin' && u.projectScope ? u.projectScope : null; }
  private denied() { return new ForbiddenException({ statusCode: 403, code: 'FORBIDDEN', message: '🔒 ماعندكش صلاحية على سجل المدفوعات والمقبوضات' }); }
}
