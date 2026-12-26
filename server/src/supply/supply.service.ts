import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type { Request } from 'express';
import { AuditService } from '../audit/audit.service';
import type { AuthUser } from '../auth/auth.types';
import { Money } from '../common/money';
import { TransactionRunner } from '../common/transaction';
import { AutoPostingService } from '../gl/auto-posting.service';
import { NumberingService } from '../numbering/numbering.service';
import { CancelSupplyExtractDto, CreateSupplyExtractDto, CreateSupplyPriceDto } from './supply.dto';
import { ExtractRow, SupplyRepository } from './supply.repository';

export const EXTRACT_DOC_TYPE = 'supply-extract';
const year = () => new Date().getUTCFullYear();
const pad = (n: number) => String(n).padStart(5, '0');
const inScope = (u: AuthUser, projectId: string) => u.role === 'admin' || !u.projectScope || u.projectScope.includes(projectId);
const err = (s: number, code: string, message: string) => ({ statusCode: s, code, message });

/** أسعار التوريد للعملاء (G8): سعر الصنف لكل عميل بتاريخ سريان؛ الصرف «توريد لعميل» بيسحب السعر الساري يوم الصرف. الإنهاء مش حذف */
@Injectable()
export class SupplyService {
  constructor(private readonly repo: SupplyRepository, private readonly audit: AuditService, private readonly tx: TransactionRunner, private readonly numbering: NumberingService, private readonly auto: AutoPostingService) {}

  private extractDto(r: ExtractRow) {
    return { id: r.id, code: r.code, customerId: r.customer_id, projectId: r.project_id, date: r.extract_date, count: r.movement_ids.length, revenue: Money.of(r.revenue).round().toFixed(), cost: Money.of(r.cost).round().toFixed(),
      haulFee: Money.of(r.haul_fee).round().toFixed(), margin: Money.of(r.revenue).minus(r.cost).minus(r.haul_fee).round().toFixed(), status: r.status, cancelReason: r.cancel_reason, notes: r.notes, rev: r.rev };
  }
  async extracts(u: AuthUser) { return { rows: (await this.repo.extracts()).filter((r) => inScope(u, r.project_id)).map((r) => this.extractDto(r)) }; }
  /** الصرفات غير المفوترة لعميل ومشروع (للمعاينة قبل إنشاء المستخلص) */
  async unbilled(u: AuthUser, customerId: string, projectId: string, to: string) {
    if (!inScope(u, projectId)) throw new ForbiddenException(err(403, 'OUT_OF_PROJECT_SCOPE', 'المشروع خارج نطاق مشروعاتك'));
    const rows = await this.repo.unbilled(customerId, projectId, to);
    return { rows: rows.map((m) => ({ id: m.id, date: m.date, itemId: m.item_id, qty: m.qty, cost: Money.of(m.qty).times(m.unit_cost).round().toFixed(), revenue: Money.of(m.client_total).round().toFixed(), haulFee: m.haul_fee ?? '0' })) };
  }

  /** مستخلص توريد (مسودة) من الصرفات غير المفوترة: الإيراد = إجمالي العميل، التكلفة = FIFO المثبّتة وقت الصرف */
  async createExtract(u: AuthUser, dto: CreateSupplyExtractDto, req: Request) {
    if (!inScope(u, dto.projectId)) throw new ForbiddenException(err(403, 'OUT_OF_PROJECT_SCOPE', 'المشروع خارج نطاق مشروعاتك'));
    if (!(await this.repo.customerExists(dto.customerId))) throw new BadRequestException(err(400, 'UNKNOWN_CUSTOMER', 'العميل غير موجود'));
    if (!(await this.repo.projectExists(dto.projectId))) throw new BadRequestException(err(400, 'UNKNOWN_PROJECT', 'المشروع غير موجود'));
    const out = await this.tx.run(async (em) => {
      await this.auto.assertAfterOpening(em, dto.date);
      let moves = await this.repo.unbilled(dto.customerId, dto.projectId, dto.date, em);
      if (dto.movementIds?.length) {
        const want = new Set(dto.movementIds);
        if (want.size !== dto.movementIds.length) throw new BadRequestException(err(400, 'DUP_ITEM', 'نفس الصرف مكرر'));
        moves = moves.filter((m) => want.has(m.id));
        if (moves.length !== want.size) throw new ConflictException(err(409, 'NOT_UNBILLED', 'فيه صرف مش من توريد العميل/المشروع ده، أو متفوتر، أو بعد التاريخ'));
      }
      if (!moves.length) throw new ConflictException(err(409, 'NOTHING_TO_BILL', 'مفيش صرفات توريد غير مفوترة'));
      const revenue = Money.sum(moves.map((m) => m.client_total)).round().toFixed();
      const cost = Money.sum(moves.map((m) => Money.of(m.qty).times(m.unit_cost).round())).round().toFixed();
      const haulFee = Money.sum(moves.map((m) => m.haul_fee ?? '0')).round().toFixed();
      const y = year(); const id0 = await this.repo.newId(em);
      const n = await this.numbering.issue(em, `${EXTRACT_DOC_TYPE}:${y}`, EXTRACT_DOC_TYPE, id0, u.id);
      const code = `TSE-${y}-${pad(n)}`;
      const id = await this.repo.insertExtract(em, u.id, id0, { code, customerId: dto.customerId, projectId: dto.projectId, date: dto.date, movementIds: moves.map((m) => m.id), revenue, cost, haulFee, notes: dto.notes?.trim() || null });
      return { id, code, count: moves.length, revenue, cost, haulFee };
    });
    await this.audit.record({ action: 'supply.extract.create', userId: u.id, username: u.username, entity: 'supply_extracts', entityId: out.id, details: { code: out.code, count: out.count, revenue: out.revenue }, req });
    return { ...out, status: 'مسودة' };
  }

  /** تقارير التوريد الثمانية بنفس الشكل العام (عنوان + أعمدة + صفوف) — الفترة من/إلى، ونطاق المشروع بيتطبّق على الصرفات والمستخلصات */
  async reports(u: AuthUser, from: string, to: string) {
    const [moves, exts, prices, customers, items, projects] = await Promise.all([this.repo.reportMoves(from, to), this.repo.extracts(), this.repo.prices(), this.repo.names('clients.customers'), this.repo.names('warehouses.items'), this.repo.names('projects')]);
    const cn = new Map(customers.map((c) => [c.id, c.name])); const inm = new Map(items.map((i) => [i.id, i.name])); const pn = new Map(projects.map((p) => [p.id, p.name]));
    const ms = moves.filter((m) => !m.data.projectId || inScope(u, m.data.projectId));
    const f = (v: unknown) => Money.of(String(v ?? '0')).round().toFixed();
    const cost = (d: Record<string, string>) => Money.of(String(d.qty ?? '0')).times(String(d.unitCost ?? '0')).round();
    const group = <T,>(rows: typeof ms, key: (d: Record<string, string>) => string, make: (list: typeof ms) => T) => { const g = new Map<string, typeof ms>(); for (const r of rows) { const k = key(r.data); g.set(k, [...(g.get(k) ?? []), r]); } return [...g].map(([k, l]) => [k, make(l)] as const); };
    const sum = (l: typeof ms, fn: (d: Record<string, string>) => Money | string) => Money.sum(l.map((r) => fn(r.data))).round().toFixed();
    const exIn = exts.filter((x) => inScope(u, x.project_id) && x.extract_date >= from && x.extract_date <= to);
    const reports = [
      { key: 'daily-issues', title: 'يومية صرف التوريد', head: ['التاريخ', 'رقم الصرف', 'العميل', 'المشروع', 'الصنف', 'السيارة', 'مقاول النقل', 'الكمية', 'سعر العميل', 'إجمالي العميل', 'التكلفة'],
        rows: ms.map((r) => [r.data.date, r.id, cn.get(r.data.supplyCustomerId) ?? '', pn.get(r.data.projectId) ?? '', inm.get(r.data.itemId) ?? '', r.data.vehicleNo ?? '', r.data.haulier ?? '', f(r.data.qty), f(r.data.clientPrice), f(r.data.clientTotal), cost(r.data).toFixed()]) },
      { key: 'daily-extracts', title: 'يومية مستخلصات التوريد', head: ['التاريخ', 'الرقم', 'العميل', 'المشروع', 'صرفات', 'الإيراد', 'التكلفة', 'أجرة النقل', 'الحالة'],
        rows: exIn.map((x) => [x.extract_date, x.code, cn.get(x.customer_id) ?? '', pn.get(x.project_id) ?? '', String(x.movement_ids.length), f(x.revenue), f(x.cost), f(x.haul_fee), x.status]) },
      { key: 'customer-totals', title: 'إجمالي توريد الخامات للعملاء', head: ['العميل', 'صرفات', 'الإيراد', 'التكلفة FIFO', 'أجرة النقل', 'الهامش'],
        rows: group(ms, (d) => d.supplyCustomerId, (l) => { const rev = sum(l, (d) => f(d.clientTotal)), c = sum(l, cost), h = sum(l, (d) => f(d.haulFee)); return [String(l.length), rev, c, h, Money.of(rev).minus(c).minus(h).round().toFixed()]; }).map(([k, v]) => [cn.get(k) ?? k, ...v]) },
      { key: 'customer-qty', title: 'إجمالي البونات للعملاء (كميات)', head: ['العميل', 'الصنف', 'الكمية', 'التكعيب', 'النقلات'],
        rows: group(ms, (d) => `${d.supplyCustomerId}\u0000${d.itemId}`, (l) => [sum(l, (d) => f(d.qty)), sum(l, (d) => f(d.cubic)), sum(l, (d) => f(d.trips))]).map(([k, v]) => { const [c, i] = k.split('\u0000'); return [cn.get(c) ?? c, inm.get(i) ?? i, ...v]; }) },
      { key: 'vehicle-totals', title: 'إجمالي توريد السيارات', head: ['السيارة', 'مقاول النقل', 'صرفات', 'الكمية', 'النقلات', 'أجرة النقل'],
        rows: group(ms.filter((r) => r.data.vehicleNo), (d) => d.vehicleNo, (l) => [l[0].data.haulier ?? '', String(l.length), sum(l, (d) => f(d.qty)), sum(l, (d) => f(d.trips)), sum(l, (d) => f(d.haulFee))]).map(([k, v]) => [k, ...v]) },
      { key: 'customer-prices', title: 'أسعار التوريد للعملاء', head: ['العميل', 'الصنف', 'السعر', 'ساري من', 'الحالة'],
        rows: prices.map((p) => [cn.get(p.customer_id) ?? p.customer_id, inm.get(p.item_id) ?? p.item_id, f(p.price), p.valid_from, p.status]) },
      { key: 'item-costs', title: 'أسعار المورد (تكلفة الأصناف)', head: ['الصنف', 'متوسط التكلفة', 'آخر تكلفة'],
        rows: items.filter((i) => i.avg || i.last).map((i) => [i.name, f(i.avg), f(i.last)]) },
      { key: 'haulier-balances', title: 'أرصدة مقاولي السيارات (أجرة النقل)', head: ['مقاول النقل', 'صرفات', 'أجرة مفوترة', 'أجرة غير مفوترة', 'الإجمالي'],
        rows: group(ms.filter((r) => r.data.haulier), (d) => d.haulier, (l) => {
          const billed = new Set(exts.filter((x) => x.status !== 'ملغي').flatMap((x) => x.movement_ids));
          const b = Money.sum(l.filter((r) => billed.has(r.id)).map((r) => f(r.data.haulFee))).round().toFixed(), tot = sum(l, (d) => f(d.haulFee));
          return [String(l.length), b, Money.of(tot).minus(b).round().toFixed(), tot];
        }).map(([k, v]) => [k, ...v]) },
    ];
    return { from, to, reports };
  }

  async approveExtract(u: AuthUser, id: string, req: Request) {
    const r = await this.tx.run(async (em) => {
      const x = await this.repo.extract(id, em, true);
      if (!x) throw new NotFoundException(err(404, 'NOT_FOUND', 'المستخلص غير موجود'));
      if (!inScope(u, x.project_id)) throw new ForbiddenException(err(403, 'OUT_OF_PROJECT_SCOPE', 'المشروع خارج نطاق مشروعاتك'));
      if (x.status !== 'مسودة') throw new ConflictException(err(409, 'NOT_DRAFT', 'المستخلص مش مسودة'));
      await this.auto.assertAfterOpening(em, x.extract_date);
      await this.repo.setStatus(em, id, 'معتمد');
      await this.auto.post(em, 'supply-extract', id, u);
      return x;
    });
    await this.audit.record({ action: 'supply.extract.approve', userId: u.id, username: u.username, entity: 'supply_extracts', entityId: id, details: { code: r.code }, req });
    return this.extractDto({ ...r, status: 'معتمد', rev: r.rev + 1 });
  }

  /** إلغاء مستخلص: قيده بيتعكس معاه، والصرفات بترجع «غير مفوترة» */
  async cancelExtract(u: AuthUser, id: string, dto: CancelSupplyExtractDto, req: Request) {
    await this.tx.run(async (em) => {
      const x = await this.repo.extract(id, em, true);
      if (!x) throw new NotFoundException(err(404, 'NOT_FOUND', 'المستخلص غير موجود'));
      if (!inScope(u, x.project_id)) throw new ForbiddenException(err(403, 'OUT_OF_PROJECT_SCOPE', 'المشروع خارج نطاق مشروعاتك'));
      if (x.status === 'ملغي') throw new ConflictException(err(409, 'NOT_CANCELLABLE', 'المستخلص ملغي'));
      if (x.status === 'معتمد') await this.auto.assertNotInOpening(em, x.extract_date);
      await this.repo.setStatus(em, id, 'ملغي', dto.reason.trim());
      await this.numbering.cancel(em, EXTRACT_DOC_TYPE, id, u.id, dto.reason);
      await this.auto.reverse(em, 'supply-extract', id, u, dto.reason.trim());
    });
    await this.audit.record({ action: 'supply.extract.cancel', userId: u.id, username: u.username, entity: 'supply_extracts', entityId: id, details: { reason: dto.reason }, req });
    return this.extractDto((await this.repo.extract(id))!);
  }

  list() { return this.repo.prices().then((rows) => rows.map((r) => ({ id: r.id, customerId: r.customer_id, itemId: r.item_id, price: Money.of(r.price).round().toFixed(), validFrom: r.valid_from, notes: r.notes, status: r.status, rev: r.rev }))); }

  async createPrice(u: AuthUser, dto: CreateSupplyPriceDto, req: Request) {
    if (!(await this.repo.customerExists(dto.customerId))) throw new BadRequestException(err(400, 'UNKNOWN_CUSTOMER', 'العميل غير موجود'));
    if (!(await this.repo.itemExists(dto.itemId))) throw new BadRequestException(err(400, 'UNKNOWN_ITEM', 'الصنف غير موجود'));
    const price = Money.of(dto.price).round().toFixed();
    let row;
    try { row = await this.repo.insertPrice(u.id, dto.customerId, dto.itemId, price, dto.validFrom, dto.notes?.trim() || null); }
    catch (e) { if ((e as { code?: string }).code === '23505') throw new ConflictException(err(409, 'DUPLICATE_PRICE', 'فيه سعر ساري لنفس العميل والصنف وتاريخ السريان')); throw e; }
    await this.audit.record({ action: 'supply.price.create', userId: u.id, username: u.username, entity: 'supply_prices', entityId: row.id, details: { customerId: dto.customerId, itemId: dto.itemId, price, validFrom: dto.validFrom }, req });
    return { id: row.id, customerId: row.customer_id, itemId: row.item_id, price, validFrom: row.valid_from, status: row.status, rev: row.rev };
  }

  async expirePrice(u: AuthUser, id: string, req: Request) {
    const r = await this.repo.price(id);
    if (!r) throw new NotFoundException(err(404, 'NOT_FOUND', 'السعر غير موجود'));
    await this.repo.expire(id);
    await this.audit.record({ action: 'supply.price.expire', userId: u.id, username: u.username, entity: 'supply_prices', entityId: id, details: {}, req });
    return { id, status: 'منتهية' };
  }
}
