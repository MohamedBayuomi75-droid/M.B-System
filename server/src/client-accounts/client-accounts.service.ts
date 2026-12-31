import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type { AuthUser } from '../auth/auth.types';
import { hasPagePermission } from '../authz/effective-permissions';
import { Money } from '../common/money';
import { DIFFERENCES, DifferenceKind } from '../gl/payment-lines';
import { balancesByProject, buildStatement, Move, retainedByCustomer, sum } from './client-accounts-rules';
import { ClientAccountsRepository, CollRow } from './client-accounts.repository';

const err = (s: number, code: string, message: string) => ({ statusCode: s, code, message });
/** اللي اتقفل من حساب العميل بالتحصيل: الفلوس والفرق اللي اتقفل معاها */
const settled = (c: CollRow) => Money.of(c.amount).plus(c.difference).toFixed();

/**
 * حسابات العملاء وتقاريرهم (13م.6و) — قراءة بس من مستندات م-4 المعتمدة: المستخلص المعتمد = مدين (المطلوب تحصيله)، والتحصيل المسجّل = دائن،
 * والمحتجز رصيد منفصل (آخر مستخلص معتمد لكل عقد). الرصيد الافتتاحي من بطاقة العميل (بيتعلّم «غير معتمد محاسبيًا» لحد اعتماد الأرصدة الافتتاحية).
 * نطاق المشروع بيتطبّق على كل مستند؛ التحصيل من غير مشروع بيظهر للمدير/من غير نطاق بس.
 */
@Injectable()
export class ClientAccountsService {
  constructor(private readonly repo: ClientAccountsRepository) {}

  private assert(u: AuthUser, page: string) {
    if (!u.permissions.manageUsers && !hasPagePermission(u.permissions, page, 'view')) throw new ForbiddenException(err(403, 'FORBIDDEN', 'مالكش صلاحية على الصفحة دي'));
  }
  private inScope(u: AuthUser, projectId: string | null) { return u.role === 'admin' || !u.projectScope || (!!projectId && u.projectScope.includes(projectId)); }
  /** العميل مرئي لمحدود النطاق لو عنده أي مستند في نطاقه (أو مفيش تقييد) */
  private scoped(u: AuthUser) { return !(u.role === 'admin' || !u.projectScope); }

  /** التحصيلات المسجّلة بالمشروع (للوحة التكلفة) — القراية عبر الخدمة مش المستودع */
  projectCollections() { return this.repo.collections(); }

  async summary(u: AuthUser) {
    this.assert(u, 'clients.accounts');
    const [custs, certs, colls] = await Promise.all([this.repo.customers(), this.repo.certs(), this.repo.collections()]);
    const cs = certs.filter((c) => this.inScope(u, c.project_id)); const ls = colls.filter((c) => this.inScope(u, c.project_id));
    const retained = retainedByCustomer(cs);
    const rows = custs.map((c) => {
      const billed = sum(cs.filter((x) => x.customer_id === c.id).map((x) => x.payable));
      const collected = sum(ls.filter((x) => x.customer_id === c.id).map(settled));
      const opening = this.scoped(u) ? '0.000000' : Money.of(c.opening).round().toFixed(); // الافتتاحي مش مربوط بمشروع: المدير/غير المقيّد بس
      return { customerId: c.id, name: c.name, opening, billed, collected, balance: Money.of(opening).plus(billed).minus(collected).round().toFixed(), retained: retained.get(c.id) ?? '0.000000' };
    }).filter((r) => !this.scoped(u) || Number(r.billed) || Number(r.collected));
    rows.sort((a, b) => Math.abs(Number(b.balance)) - Math.abs(Number(a.balance)));
    return { rows, totals: { opening: sum(rows.map((r) => r.opening)), billed: sum(rows.map((r) => r.billed)), collected: sum(rows.map((r) => r.collected)), balance: sum(rows.map((r) => r.balance)), retained: sum(rows.map((r) => r.retained)) } };
  }

  /** أرصدة العملاء حسب المشروع (مستخلصات معتمدة − تحصيلات) + المحتجز؛ «من غير مشروع» للمدير/غير المقيّد بس */
  async byProject(u: AuthUser, projectId?: string) {
    this.assert(u, 'clients.reports');
    const [custs, certs, colls, projects] = await Promise.all([this.repo.customers(), this.repo.certs(), this.repo.collections(), this.repo.projectNames()]);
    const cn = new Map(custs.map((c) => [c.id, c.name])); const pn = new Map(projects.map((p) => [p.id, p.name]));
    const rows = balancesByProject(certs.filter((c) => this.inScope(u, c.project_id)), colls.filter((c) => this.inScope(u, c.project_id)).map((c) => ({ ...c, amount: settled(c) })))
      .filter((r) => !projectId || r.projectId === projectId)
      .map((r) => ({ ...r, customerName: cn.get(r.customerId) ?? r.customerId, projectName: r.projectId ? (pn.get(r.projectId) ?? r.projectId) : 'من غير مشروع' }))
      .sort((a, b) => a.projectName.localeCompare(b.projectName, 'ar') || a.customerName.localeCompare(b.customerName, 'ar'));
    return { rows, totals: { billed: sum(rows.map((r) => r.billed)), collected: sum(rows.map((r) => r.collected)), balance: sum(rows.map((r) => r.balance)), retained: sum(rows.map((r) => r.retained)) } };
  }

  async statement(u: AuthUser, customerId: string, from?: string, to?: string) {
    this.assert(u, 'clients.accounts');
    const c = await this.repo.customer(customerId);
    if (!c) throw new NotFoundException(err(404, 'NOT_FOUND', 'العميل غير موجود'));
    const [certs, colls] = await Promise.all([this.repo.certs(customerId), this.repo.collections(customerId)]);
    const cs = certs.filter((x) => this.inScope(u, x.project_id)); const ls = colls.filter((x) => this.inScope(u, x.project_id));
    if (this.scoped(u) && !cs.length && !ls.length) throw new NotFoundException(err(404, 'NOT_FOUND', 'العميل غير موجود'));
    const moves: Move[] = [
      ...cs.map((x): Move => ({ date: String(x.cert_date).slice(0, 10), type: 'مستخلص', ref: x.code, desc: `مستخلص ${x.code}`, debit: Money.of(x.payable).round().toFixed(), credit: '0.000000', projectId: x.project_id })),
      ...ls.map((x): Move => ({ date: String(x.collection_date).slice(0, 10), type: 'تحصيل', ref: x.code, desc: `تحصيل ${x.method} ${x.code}`, debit: '0.000000', credit: Money.of(x.amount).round().toFixed(), projectId: x.project_id })),
      ...ls.filter((x) => x.difference_kind).map((x): Move => ({ date: String(x.collection_date).slice(0, 10), type: 'فرق تحصيل', ref: x.code, desc: `${DIFFERENCES[x.difference_kind as DifferenceKind].label} — فرق تحصيل ${x.code}`, debit: '0.000000', credit: Money.of(x.difference).round().toFixed(), projectId: x.project_id })),
    ];
    const cardOpening = this.scoped(u) ? '0' : c.opening;
    const st = buildStatement(cardOpening, moves, from, to);
    return { customer: { id: c.id, name: c.name }, openingFromCard: Money.of(cardOpening).round().toFixed(), openingApproved: false, ...st, retained: retainedByCustomer(cs).get(c.id) ?? '0.000000' };
  }

  async reports(u: AuthUser) {
    this.assert(u, 'clients.reports');
    const [custs, certs, colls, contracts, boqs, surveys] = await Promise.all([this.repo.customers(), this.repo.certs(), this.repo.collections(), this.repo.contracts(), this.repo.boqs(), this.repo.surveys()]);
    const cs = certs.filter((c) => this.inScope(u, c.project_id)); const ls = colls.filter((c) => this.inScope(u, c.project_id));
    const ks = contracts.filter((c) => this.inScope(u, c.project_id));
    const bq = boqs.filter((c) => this.inScope(u, c.project_id)); const sv = surveys.filter((c) => this.inScope(u, c.project_id));
    const retained = retainedByCustomer(cs);
    const rows = custs.map((c) => {
      const billed = sum(cs.filter((x) => x.customer_id === c.id).map((x) => x.payable));
      const collected = sum(ls.filter((x) => x.customer_id === c.id).map(settled));
      return { customerId: c.id, name: c.name, contracts: ks.filter((x) => x.customer_id === c.id).length, contractValue: sum(ks.filter((x) => x.customer_id === c.id).map((x) => x.current_value)),
        certificates: cs.filter((x) => x.customer_id === c.id).length, billed, collected, outstanding: Money.of(billed).minus(collected).round().toFixed(), retained: retained.get(c.id) ?? '0.000000' };
    }).filter((r) => !this.scoped(u) || r.contracts || r.certificates || Number(r.collected));
    rows.sort((a, b) => Number(b.outstanding) - Number(a.outstanding));
    const billed = sum(rows.map((r) => r.billed)); const collected = sum(rows.map((r) => r.collected));
    return { counts: { customers: rows.length, boqs: bq.length, surveys: sv.length, contracts: ks.length, certificates: cs.length, collections: ls.length },
      totals: { contractValue: sum(ks.map((x) => x.current_value)), billed, collected, outstanding: Money.of(billed).minus(collected).round().toFixed(), retained: sum(rows.map((r) => r.retained)) }, rows };
  }
}
