import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type { Request } from 'express';
import { AuditService } from '../audit/audit.service';
import type { AuthUser } from '../auth/auth.types';
import { Money } from '../common/money';
import { TransactionRunner } from '../common/transaction';
import { AutoPostingService } from '../gl/auto-posting.service';
import { GlService } from '../gl/gl.service';
import { InventoryService } from '../inventory/inventory.service';
import { NumberingService } from '../numbering/numbering.service';
import { PartyStatusService } from '../party-status/party-status.service';
import type { CreateRevenueInvoiceDto, RevenueInvoiceActionDto, RevenueKind } from './revenue-invoices.dto';
import { InvoiceRow, RevenueInvoicesRepository } from './revenue-invoices.repository';

export const REVENUE_DOC_TYPE = 'revenue-invoice';
/** كل نوع ← فرع إيراده في الدليل */
export const FAMILY: Record<RevenueKind, string> = { equipment_rent: '412', material_sale: '413', supervision: '414', misc: '421' };
const err = (s: number, code: string, message: string) => ({ statusCode: s, code, message });
const bad = (code: string, message: string) => new BadRequestException(err(400, code, message));
const inScope = (u: AuthUser, projectId: string | null) => u.role === 'admin' || !u.projectScope || (!!projectId && u.projectScope.includes(projectId));

/** إيرادات غير المقاولات: مسودة ← اعتماد (بفصل المهام) وقيدها بيترحّل معاه. بيع الخامات بيصرف من المخزن وقت الاعتماد */
@Injectable()
export class RevenueInvoicesService {
  constructor(private readonly repo: RevenueInvoicesRepository, private readonly tx: TransactionRunner, private readonly numbering: NumberingService,
    private readonly audit: AuditService, private readonly gl: GlService, private readonly inventory: InventoryService, private readonly party: PartyStatusService, private readonly auto: AutoPostingService) {}

  private dto(r: InvoiceRow) {
    const amount = Money.of(r.amount).round(), collected = r.settlement === 'cash' ? amount : Money.of(r.collected ?? '0').round();
    return {
      id: r.id, code: r.code, kind: r.kind, customerId: r.customer_id, customerName: r.customer_name ?? '', projectId: r.project_id, projectName: r.project_name ?? '',
      date: r.invoice_date, dueDate: r.due_date, description: r.description, amount: amount.toFixed(), settlement: r.settlement, treasuryId: r.treasury_id,
      accountId: r.account_id, accountName: r.account_name ?? '', itemId: r.item_id, qty: r.qty, cost: Money.of(r.cost).round().toFixed(),
      collected: collected.toFixed(), remaining: amount.minus(collected.toFixed()).round().toFixed(), status: r.status, cancelReason: r.cancel_reason, posted: !!r.posted, rev: r.rev,
    };
  }

  async list(u: AuthUser) { return { rows: (await this.repo.list()).filter((r) => inScope(u, r.project_id)).map((r) => this.dto(r)) }; }

  async options() {
    const accounts = await Promise.all(Object.entries(FAMILY).map(async ([kind, prefix]) => [kind, await this.repo.revenueAccounts(prefix)] as const));
    const [customers, items, locations] = await Promise.all(['clients.customers', 'warehouses.items', 'warehouses.locations'].map((c) => this.repo.names(c)));
    return { accounts: Object.fromEntries(accounts), customers, items, locations };
  }

  async create(u: AuthUser, d: CreateRevenueInvoiceDto, req: Request) {
    if (!inScope(u, d.projectId ?? null)) throw new ForbiddenException(err(403, 'OUT_OF_PROJECT_SCOPE', 'المشروع خارج نطاق مشروعاتك'));
    const date = d.date, dueDate = d.dueDate ?? null;
    if (Number.isNaN(Date.parse(date)) || (dueDate && Number.isNaN(Date.parse(dueDate)))) throw bad('BAD_DATE', 'التاريخ غير صالح');
    if (dueDate && dueDate < date) throw bad('BAD_DATE', 'تاريخ الاستحقاق قبل تاريخ الفاتورة');
    if (!(await this.repo.exists('clients.customers', d.customerId))) throw bad('UNKNOWN_CUSTOMER', 'العميل غير موجود');
    await this.party.assertActive('customer', d.customerId);
    if (d.projectId && !(await this.repo.exists('projects', d.projectId))) throw bad('UNKNOWN_PROJECT', 'المشروع غير موجود');
    const amount = Money.of(d.amount).round();
    if (amount.cmp('0') <= 0) throw bad('BAD_AMOUNT', 'المبلغ لازم يكون أكبر من صفر');
    const accounts = await this.repo.revenueAccounts(FAMILY[d.kind]);
    const account = d.accountId ? accounts.find((a) => a.id === d.accountId) : accounts[0];
    if (!account) throw bad('BAD_ACCOUNT', `حساب الإيراد لازم يكون حساب تحليلي شغّال تحت ${FAMILY[d.kind]}`);
    const stock = d.kind === 'material_sale';
    if (stock && !(d.itemId && d.locationId && d.qty && Money.of(d.qty).cmp('0') > 0)) throw bad('STOCK_REQUIRED', 'بيع الخامات لازم صنف ومخزن وكمية');
    const treasuryId = d.settlement === 'cash' ? await this.gl.resolveTreasury(d.treasuryId) : null;
    if (d.settlement === 'cash' && !treasuryId) throw bad('TREASURY_REQUIRED', 'اختار الخزنة أو البنك اللي استلم الفلوس');
    const id = await this.tx.run(async (em) => {
      await this.auto.assertAfterOpening(em, date);
      const id = await this.repo.newId(em), y = date.slice(0, 4);
      const n = await this.numbering.issue(em, `${REVENUE_DOC_TYPE}:${y}`, REVENUE_DOC_TYPE, id, u.id);
      await this.repo.insert(em, { id, code: `RI-${y}-${String(n).padStart(5, '0')}`, kind: d.kind, customer_id: d.customerId, project_id: d.projectId ?? null, invoice_date: date, due_date: dueDate,
        description: d.description.trim(), amount: amount.toFixed(), settlement: d.settlement, treasury_id: treasuryId, account_id: account.id,
        item_id: stock ? d.itemId : null, location_id: stock ? d.locationId : null, qty: stock ? d.qty : null, created_by: u.id });
      return id;
    });
    await this.audit.record({ action: 'revenue-invoice.create', userId: u.id, username: u.username, entity: 'revenue_invoices', entityId: id, details: { kind: d.kind, amount: amount.toFixed() }, req });
    return this.dto((await this.repo.get(id))!);
  }

  private async locked(u: AuthUser, id: string, rev: number, em: Parameters<Parameters<TransactionRunner['run']>[0]>[0]): Promise<InvoiceRow> {
    await this.repo.lock(id, em);
    const r = await this.repo.get(id, em);
    if (!r || !inScope(u, r.project_id)) throw new NotFoundException(err(404, 'NOT_FOUND', 'الفاتورة غير موجودة'));
    if (r.rev !== rev) throw new ConflictException(err(409, 'CONFLICT', 'الفاتورة اتعدّلت من مستخدم تاني — حدّث الصفحة'));
    return r;
  }

  async approve(u: AuthUser, id: string, d: RevenueInvoiceActionDto, req: Request) {
    const r = await this.tx.run(async (em) => {
      const r = await this.locked(u, id, d.rev, em);
      if (r.status !== 'مسودة') throw new ConflictException(err(409, 'NOT_DRAFT', 'الفاتورة مش مسودة'));
      if (r.created_by === u.id) throw new ForbiddenException(err(403, 'SEPARATION_OF_DUTIES', 'اللي سجّل الفاتورة مايعتمدهاش (فصل المهام)'));
      await this.auto.assertPeriodOpen(em, r.invoice_date);
      // قبل ما البضاعة تتصرف: القيد هيتعمل؟ التكلفة بتتعرف وقت الصرف، فرقم مؤقت عشان حسابي التكلفة والمخزون يتفحصوا
      if (r.kind === 'material_sale') await this.auto.assertPostable(em, 'revenue-invoice', id, { cost: '1' });
      await this.repo.update(em, id, { status: 'معتمد', approved_by: u.id, approved_at: new Date() });
      if (r.kind !== 'material_sale') await this.auto.post(em, 'revenue-invoice', id, u);
      return r;
    });
    if (r.kind === 'material_sale') {
      try {
        // من غير مشروع على الحركة: تكلفة البيع مش تكلفة تنفيذ مشروع
        let moved = await this.repo.movementOf(id);
        if (!moved) { const x = await this.inventory.issue(u, { itemId: r.item_id!, locationId: r.location_id!, qty: r.qty!, date: r.invoice_date, notes: `بيع خامات ${r.code}` }, req, { revenueInvoiceId: id });
          moved = { id: x.id, unit_cost: x.unitCost, qty: x.qty }; }
        await this.tx.run(async (em) => {
          await this.repo.update(em, id, { movement_id: moved.id, cost: Money.of(moved.qty).times(moved.unit_cost).round().toFixed() });
          await this.auto.post(em, 'revenue-invoice', id, u);
        });
      } catch (e) {
        // الصرف اترفض (رصيد سالب مثلاً): الفاتورة ترجع مسودة
        if (!(await this.repo.movementOf(id))) await this.tx.run((em) => this.repo.update(em, id, { status: 'مسودة', approved_by: null, approved_at: null }));
        throw e;
      }
    }
    await this.audit.record({ action: 'revenue-invoice.approve', userId: u.id, username: u.username, entity: 'revenue_invoices', entityId: id, details: { code: r.code }, req });
    return this.dto((await this.repo.get(id))!);
  }

  async cancel(u: AuthUser, id: string, d: RevenueInvoiceActionDto, req: Request) {
    if (!d.reason?.trim()) throw bad('REASON_REQUIRED', 'سبب الإلغاء إلزامي');
    const reason = d.reason.trim();
    const undo = async (em: Parameters<Parameters<TransactionRunner['run']>[0]>[0]) => {
      const r = await this.locked(u, id, d.rev, em);
      if (r.status === 'ملغي') throw new ConflictException(err(409, 'NOT_CANCELLABLE', 'الفاتورة ملغاة'));
      if (Money.of(r.collected ?? '0').cmp('0') > 0) throw new ConflictException(err(409, 'HAS_COLLECTIONS', 'الفاتورة عليها تحصيل — ألغي التحصيل الأول'));
      if (r.status === 'معتمد') await this.auto.assertNotInOpening(em, r.invoice_date);
      await this.repo.update(em, id, { status: 'ملغي', cancel_reason: reason });
      await this.numbering.cancel(em, REVENUE_DOC_TYPE, id, u.id, reason);
      await this.auto.reverse(em, 'revenue-invoice', id, u, reason);
      return r.code;
    };
    // بيع خامات اتصرف: البضاعة بترجع المخزن بنفس تكلفتها، والإلغاء والقيد العكسي في نفس المعاملة
    const pre = await this.repo.get(id);
    const moved = pre?.status === 'معتمد' && pre.kind === 'material_sale' ? await this.repo.movementOf(id) : null;
    let code = pre?.code ?? '';
    if (moved) await this.inventory.takeBack(u, { itemId: pre!.item_id!, locationId: pre!.location_id!, qty: moved.qty, unitCost: moved.unit_cost, notes: `مرتجع بيع ملغي ${pre!.code}` }, req, { revenueInvoiceId: id }, async (em) => { await undo(em); });
    else code = await this.tx.run(undo);
    await this.audit.record({ action: 'revenue-invoice.cancel', userId: u.id, username: u.username, entity: 'revenue_invoices', entityId: id, details: { code, reason: d.reason }, req });
    return this.dto((await this.repo.get(id))!);
  }
}
