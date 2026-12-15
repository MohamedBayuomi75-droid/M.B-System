import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import type { Request } from 'express';
import { AuditService } from '../audit/audit.service';
import type { AuthUser } from '../auth/auth.types';
import { hasPagePermission } from '../authz/effective-permissions';
import { Money } from '../common/money';
import { TransactionRunner } from '../common/transaction';
import { DataService } from '../data/data.service';
import { NumberingService } from '../numbering/numbering.service';
import { StockService } from '../stock/stock.service';
import { PartyStatusService } from '../party-status/party-status.service';
import { CancelCountDto, CreateCountDto, AddCountLineDto, IssueDto, ReceiptDto, SaveCountLinesDto } from './inventory.dto';
import { CountRow, InventoryRepository, LineRow } from './inventory.repository';
import { codeOf, costOf, fifoStock, issueCost, remainingAverage, stockValue, todayISO, valueOf, varianceOf, year } from './inventory-rules';

const err = (s: number, code: string, message: string) => ({ statusCode: s, code, message });
const s = (v: unknown) => (v == null ? '' : String(v));
/** رقم JSON لقيمة عشرية نصية — بس لو بيتمثّل بدقة (15 رقم معنوي) */
function jsonNumber(v: string): number {
  const n = Number(v);
  if (!Number.isFinite(n) || v.replace(/[.-]/g, '').replace(/^0+/, '').length > 15) throw new UnprocessableEntityException(err(422, 'PRECISION_LIMIT', 'القيمة أطول من اللي يتخزّن بدقة'));
  return n;
}
const inScope = (u: AuthUser, projectId: string) => u.role === 'admin' || !u.projectScope || u.projectScope.includes(projectId);

/**
 * تكلفة المخزون والجرد (13م.8أ — B-50/B-20).
 *  - الاستلام: متوسط متحرك على السيرفر بدقة 6 خانات HALF_UP؛ الصرف بيثبّت تكلفة المتوسط وقت الحركة (تكلفة المشروع ماتتغيّرش بعدين).
 *  - كل الكتابة جوه قفل الكتابة العام لمحرك المزامنة (الحركة + تحديث تكلفة الصنف معاملة واحدة)، والرصيد السالب ممنوع بقيد قاعدة البيانات B-50.
 *  - الجرد مستند بترقيم SC-سنة-nnnnn بدون فجوات؛ فروقه بتتحوّل لتسويات B-51 (اعتماد بفصل مهام)، مفيش تعديل مباشر للرصيد.
 */
@Injectable()
export class InventoryService {
  constructor(private readonly repo: InventoryRepository, private readonly data: DataService, private readonly tx: TransactionRunner, private readonly numbering: NumberingService,
    private readonly audit: AuditService, private readonly stock: StockService, private readonly partyStatus: PartyStatusService) {}

  private assert(u: AuthUser, action: 'view' | 'add' | 'edit') {
    const ok = u.permissions.manageUsers || (action === 'view'
      ? hasPagePermission(u.permissions, 'warehouses.home', 'view') || hasPagePermission(u.permissions, 'warehouses.reports', 'view')
      : hasPagePermission(u.permissions, 'warehouses.home', action));
    if (!ok) throw new ForbiddenException(err(403, 'FORBIDDEN', 'ليس لديك صلاحية على المخازن'));
  }
  private mapConflict(c: { fields?: unknown[]; reason?: string } | undefined) {
    const f = s(c?.fields?.[0]);
    if (f.startsWith('negative_stock')) return new ConflictException(err(409, 'NEGATIVE_STOCK', 'الرصيد المتاح مايكفيش — ممنوع الرصيد المخزني السالب (B-50). كمّل الاستلام أو اعمل تسوية معتمدة الأول'));
    if (f.startsWith('invalid_movement')) return new BadRequestException(err(400, 'INVALID_MOVEMENT', 'بيانات الحركة غير صحيحة'));
    return new ConflictException({ ...err(409, 'CONFLICT', 'السجل اتعدّل من مستخدم تاني — حاول تاني'), reason: c?.reason });
  }

  async options(u: AuthUser) {
    this.assert(u, 'view');
    const [items, locations, projects] = await Promise.all([this.repo.items(), this.repo.locations(), this.repo.projects()]);
    return {
      items: items.map((i) => ({ id: i.id, code: s(i.data.code), name: s(i.data.name), unit: s(i.data.unit), avgCost: s(i.data.avgCost ?? ''), lastCost: s(i.data.lastCost ?? '') })),
      locations, projects: projects.filter((p) => inScope(u, p.id)),
      can: { add: u.permissions.manageUsers || hasPagePermission(u.permissions, 'warehouses.home', 'add'), edit: u.permissions.manageUsers || hasPagePermission(u.permissions, 'warehouses.home', 'edit') },
    };
  }

  /** كتابة حركة + تحديث تكلفة الصنف في معاملة المزامنة نفسها (تحت قفل الكتابة العام) */
  private async post(u: AuthUser, kind: 'receipt' | 'issue', dto: ReceiptDto | IssueDto, req: Request) {
    const qty = Money.of(dto.qty);
    if (qty.cmp('0') <= 0) throw new BadRequestException(err(400, 'BAD_QTY', 'الكمية لازم تكون أكبر من صفر'));
    if (kind === 'receipt' && Money.of((dto as ReceiptDto).unitCost).isNegative()) throw new BadRequestException(err(400, 'BAD_COST', 'تكلفة الوحدة لا تكون سالبة'));
    if (!(await this.repo.item(dto.itemId))) throw new BadRequestException(err(400, 'UNKNOWN_ITEM', 'الصنف غير موجود'));
    await this.partyStatus.assertActive('item', dto.itemId);
    if (!(await this.repo.locationExists(dto.locationId))) throw new BadRequestException(err(400, 'UNKNOWN_LOCATION', 'المخزن غير موجود'));
    let project: { id: string; name: string } | null = null;
    const pid = (dto as IssueDto).projectId;
    if (kind === 'issue' && pid) {
      project = await this.repo.project(pid);
      if (!project) throw new BadRequestException(err(400, 'UNKNOWN_PROJECT', 'المشروع غير موجود'));
      if (!inScope(u, project.id)) throw new ForbiddenException(err(403, 'OUT_OF_PROJECT_SCOPE', 'المشروع خارج نطاق مشروعاتك'));
    }
    const out: { id: string; unitCost: string; avgCost: string; lastCost: string } = { id: '', unitCost: '', avgCost: '', lastCost: '' };
    await this.data.sync(u, { changes: [] }, {
      before: async (qr) => {
        const item = await this.repo.item(dto.itemId, qr);
        if (!item) throw new BadRequestException(err(400, 'UNKNOWN_ITEM', 'الصنف غير موجود'));
        const cur = costOf(s(item.data.avgCost) || null, s(item.data.lastCost) || null);
        const prefix = await this.repo.movementPrefix(qr);
        const id = prefix + String(await this.repo.nextMovementNo(qr)).padStart(4, '0');
        const date = dto.date ?? todayISO();
        const changes: { collection: string; id: string; op: 'upsert'; baseRev: number; set: Record<string, unknown> }[] = [];
        if (kind === 'receipt') {
          const r = dto as ReceiptDto;
          out.unitCost = Money.of(r.unitCost).round().toFixed(); out.lastCost = out.unitCost;
          const added = { type: 'in', item_id: dto.itemId, qty: dto.qty, location_id: dto.locationId, to_location_id: '', unit_cost: out.unitCost };
          out.avgCost = remainingAverage([...(await this.repo.itemMovements(dto.itemId, qr)), added], dto.itemId, cur).toFixed();
          changes.push({ collection: 'warehouses.movements', id, op: 'upsert', baseRev: 0, set: { id, type: 'in', itemId: dto.itemId, qty: jsonNumber(dto.qty), locationId: dto.locationId, date, unitCost: jsonNumber(out.unitCost),
            ...(r.supplierName ? { supplierName: r.supplierName } : {}), ...(r.supplierInvoiceId ? { supplierInvoiceId: r.supplierInvoiceId } : {}), notes: r.notes?.trim() ?? '' } });
          changes.push({ collection: 'warehouses.items', id: item.id, op: 'upsert', baseRev: item.rev, set: { avgCost: jsonNumber(out.avgCost), lastCost: jsonNumber(out.lastCost) } });
        } else {
          const avail = Money.of(await this.repo.locationQty(dto.itemId, dto.locationId, qr));
          if (qty.cmp(avail) > 0) throw this.mapConflict({ fields: ['negative_stock'] });
          const moves = await this.repo.itemMovements(dto.itemId, qr);
          out.unitCost = issueCost(fifoStock(moves), dto.itemId, dto.locationId, dto.qty, cur).unitCost.toFixed();
          const taken = { type: 'out', item_id: dto.itemId, qty: dto.qty, location_id: dto.locationId, to_location_id: '', unit_cost: null };
          out.avgCost = remainingAverage([...moves, taken], dto.itemId, cur).toFixed();
          changes.push({ collection: 'warehouses.items', id: item.id, op: 'upsert', baseRev: item.rev, set: { avgCost: jsonNumber(out.avgCost) } });
          changes.push({ collection: 'warehouses.movements', id, op: 'upsert', baseRev: 0, set: { id, type: 'out', itemId: dto.itemId, qty: jsonNumber(dto.qty), locationId: dto.locationId, date, unitCost: jsonNumber(out.unitCost),
            ...(project ? { project: project.name, projectId: project.id } : {}), ...((dto as IssueDto).workItem?.trim() ? { workItem: (dto as IssueDto).workItem!.trim() } : {}), notes: (dto as IssueDto).notes?.trim() ?? '' } });
        }
        out.id = id;
        return changes as never;
      },
      after: async (_qr, res) => { if (res.conflicts.length) throw this.mapConflict(res.conflicts[0]); },
    });
    await this.audit.record({ action: `inventory.${kind}`, userId: u.id, username: u.username, entity: 'warehouses.movements', entityId: out.id,
      details: { itemId: dto.itemId, locationId: dto.locationId, qty: Money.of(dto.qty).toFixed(5), unitCost: out.unitCost, avgCost: out.avgCost, projectId: project?.id ?? null }, req });
    return { id: out.id, itemId: dto.itemId, qty: Money.of(dto.qty).toFixed(5), unitCost: out.unitCost, avgCost: out.avgCost, lastCost: out.lastCost || null, value: valueOf(dto.qty, Money.of(out.unitCost)).toFixed() };
  }
  receive(u: AuthUser, dto: ReceiptDto, req: Request) { this.assert(u, 'add'); return this.post(u, 'receipt', dto, req); }
  issue(u: AuthUser, dto: IssueDto, req: Request) { this.assert(u, 'add'); return this.post(u, 'issue', dto, req); }

  /** تقييم المخزون: كمية × متوسط التكلفة لكل صنف (إجمالي المخازن أو مخزن واحد) + إجمالي بـ Money */
  async valuation(u: AuthUser, locationId?: string, category?: string, asOf?: string) {
    this.assert(u, 'view');
    if (locationId && !(await this.repo.locationExists(locationId))) throw new BadRequestException(err(400, 'UNKNOWN_LOCATION', 'المخزن غير موجود'));
    const today = todayISO();
    if (asOf !== undefined && asOf !== '') {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(asOf) || Number.isNaN(Date.parse(asOf))) throw new BadRequestException(err(400, 'BAD_DATE', 'تاريخ التقييم غير صالح (YYYY-MM-DD)'));
      if (asOf > today) throw new BadRequestException(err(400, 'FUTURE_DATE', 'مينفعش تقييم لتاريخ مستقبلي'));
      if (asOf < today) return this.valuationAsOf(locationId, category, asOf);
    }
    const [items, bal, moves] = await Promise.all([this.repo.items(), this.repo.balancesByItem(locationId || null), this.repo.movementsUpTo('9999-12-31')]);
    const qtyOf = new Map(bal.map((b) => [b.item_id, b.qty]));
    const stock = fifoStock(moves);
    const rows = items.filter((i) => !category || s(i.data.category) === category).map((i) => {
      const qty = Money.of(qtyOf.get(i.id) ?? '0');
      const fallback = costOf(s(i.data.avgCost) || null, s(i.data.lastCost) || null);
      const v = stockValue(stock, i.id, locationId || null, fallback);
      const cost = v.qty.isZero() ? fallback : v.value.div(v.qty).round();
      return { itemId: i.id, code: s(i.data.code), name: s(i.data.name), unit: s(i.data.unit), category: s(i.data.category), qty: qty.toFixed(5), avgCost: cost.toFixed(), lastCost: s(i.data.lastCost ?? ''),
        value: v.value.toFixed(), noCost: qty.cmp('0') > 0 && cost.isZero() };
    }).filter((r) => !Money.of(r.qty).isZero());
    return { asOf: today, locationId: locationId ?? null, rows, totals: { value: Money.sum(rows.map((r) => r.value)).round().toFixed(), items: rows.length, withoutCost: rows.filter((r) => r.noCost).length,
      byCategory: [...new Set(rows.map((r) => r.category))].map((cat) => ({ category: cat, value: Money.sum(rows.filter((r) => r.category === cat).map((r) => r.value)).round().toFixed() })).sort((a, b) => Money.of(b.value).cmp(a.value)) },
      note: 'الوارد أولاً يصرف أولاً (FIFO)؛ الأصناف بدون تكلفة بتتقيّم بصفر وبتتعلّم.' };
  }

  /** تقييم لتاريخ سابق (باك لوج #5): إعادة تشغيل حركات المخازن لحد التاريخ بنفس قاعدة المتوسط المتحرك (6 خانات HALF_UP). قراءة فقط — مفيش كتابة ولا تعديل لأي سجل. */
  private async valuationAsOf(locationId: string | undefined, category: string | undefined, asOf: string) {
    const [items, moves] = await Promise.all([this.repo.items(), this.repo.movementsUpTo(asOf)]);
    const stock = fifoStock(moves);
    const rows = items.filter((i) => !category || s(i.data.category) === category).map((i) => {
      const fallback = costOf(s(i.data.avgCost) || null, s(i.data.lastCost) || null);
      const v = stockValue(stock, i.id, locationId || null, fallback);
      const cost = v.qty.isZero() ? fallback : v.value.div(v.qty).round();
      return { itemId: i.id, code: s(i.data.code), name: s(i.data.name), unit: s(i.data.unit), category: s(i.data.category), qty: v.qty.toFixed(5), avgCost: cost.toFixed(), lastCost: s(i.data.lastCost ?? ''),
        value: v.value.toFixed(), noCost: v.qty.cmp('0') > 0 && cost.isZero(), costEstimated: v.estimated && !cost.isZero() };
    }).filter((r) => !Money.of(r.qty).isZero());
    return { asOf, locationId: locationId ?? null, rows, totals: { value: Money.sum(rows.map((r) => r.value)).round().toFixed(), items: rows.length, withoutCost: rows.filter((r) => r.noCost).length, estimatedCost: rows.filter((r) => r.costEstimated).length },
      note: 'تقييم تاريخي بإعادة تشغيل الحركات المسجّلة لحد التاريخ (الوارد أولاً يصرف أولاً). الأصناف اللي حركاتها من غير تكلفة بتاخد تكلفة الصنف الحالية وبتتعلّم «تقديرية»؛ ومبيعكسش تعديلات حركات اتعدلت بعد التاريخ.' };
  }

  // ---------------- الجرد
  private async mustCount(id: string, em?: Parameters<InventoryRepository['count']>[1], lock = false): Promise<CountRow> {
    const c = /^[0-9a-f-]{36}$/i.test(id) ? await this.repo.count(id, em, lock) : null;
    if (!c) throw new NotFoundException(err(404, 'NOT_FOUND', 'مستند الجرد غير موجود'));
    return c;
  }
  private async countDto(c: CountRow, withLines = true) {
    const [locs, lines, items] = await Promise.all([this.repo.locations(), withLines ? this.repo.lines(c.id) : Promise.resolve([] as LineRow[]), withLines ? this.repo.items() : Promise.resolve([])]);
    const im = new Map(items.map((i) => [i.id, i]));
    const ls = lines.map((l) => {
      const it = im.get(l.item_id);
      const cost = costOf(s(it?.data.avgCost) || null, s(it?.data.lastCost) || null);
      const variance = l.counted_qty == null ? null : varianceOf(l.counted_qty, l.system_qty);
      return { id: l.id, itemId: l.item_id, code: s(it?.data.code), name: s(it?.data.name) || l.item_id, unit: s(it?.data.unit), systemQty: Money.of(l.system_qty).toFixed(5), countedQty: l.counted_qty == null ? null : Money.of(l.counted_qty).toFixed(5),
        variance: variance ? variance.toFixed(5) : null, varianceValue: variance ? valueOf(variance.toFixed(5), cost).toFixed() : null, adjustmentId: l.adjustment_id, adjustmentStatus: l.adjustment_status };
    });
    return { id: c.id, code: c.code, locationId: c.location_id, locationName: locs.find((x) => x.id === c.location_id)?.name ?? c.location_id, date: c.count_date, status: c.status, notes: c.notes, cancelReason: c.cancel_reason, rev: c.rev,
      createdAt: c.created_at, submittedAt: c.submitted_at, lines: ls,
      totals: { lines: ls.length, counted: ls.filter((l) => l.countedQty != null).length, withVariance: ls.filter((l) => l.variance && !Money.of(l.variance).isZero()).length,
        varianceValue: Money.sum(ls.map((l) => l.varianceValue ?? '0')).round().toFixed() } };
  }

  async listCounts(u: AuthUser) {
    this.assert(u, 'view');
    const locs = new Map((await this.repo.locations()).map((l) => [l.id, l.name]));
    return (await this.repo.counts()).map((c) => ({ id: c.id, code: c.code, locationId: c.location_id, locationName: locs.get(c.location_id) ?? c.location_id, date: c.count_date, status: c.status, lines: c.lines, counted: c.counted, rev: c.rev }));
  }
  async getCount(u: AuthUser, id: string) { this.assert(u, 'view'); return this.countDto(await this.mustCount(id)); }

  async createCount(u: AuthUser, dto: CreateCountDto, req: Request) {
    this.assert(u, 'add');
    if (!(await this.repo.locationExists(dto.locationId))) throw new BadRequestException(err(400, 'UNKNOWN_LOCATION', 'المخزن غير موجود'));
    const bal = (await this.repo.balancesByItem(dto.locationId)).filter((b) => !Money.of(b.qty).isZero() && b.item_id);
    const id = await this.tx.run(async (em) => {
      const id = await this.repo.newId(em);
      const y = year();
      const n = await this.numbering.issue(em, `stock-count:${y}`, 'stock-count', id, u.id);
      await this.repo.insertCount(em, id, { code: codeOf(y, n), location: dto.locationId, date: todayISO(), notes: dto.notes?.trim() || null, by: u.id });
      for (const b of bal) await this.repo.insertLine(em, id, b.item_id, Money.of(b.qty).toFixed(5));
      return id;
    });
    await this.audit.record({ action: 'stock-count.create', userId: u.id, username: u.username, entity: 'stock_counts', entityId: id, details: { locationId: dto.locationId, lines: bal.length }, req });
    return this.countDto(await this.mustCount(id));
  }

  private editable(c: CountRow, rev: number) {
    if (c.status !== 'draft') throw new ConflictException(err(409, 'NOT_DRAFT', 'مستند الجرد اتبعت للاعتماد أو اتلغى — مابيتعدّلش'));
    if (rev !== c.rev) throw new ConflictException(err(409, 'CONFLICT', 'مستند الجرد اتعدّل — حدّث الصفحة'));
  }
  /** إدخال الكميات الفعلية (مسودة بس) */
  async saveLines(u: AuthUser, id: string, dto: SaveCountLinesDto, req: Request) {
    this.assert(u, 'edit');
    const c = await this.mustCount(id);
    this.editable(c, dto.rev);
    await this.tx.run(async (em) => {
      const cur = await this.mustCount(id, em, true);
      this.editable(cur, dto.rev);
      for (const l of dto.lines) {
        if (!(await this.repo.setCounted(em, id, l.itemId, Money.of(l.countedQty).toFixed(5)))) throw new BadRequestException(err(400, 'UNKNOWN_LINE', 'الصنف مش في مستند الجرد — أضفه الأول'));
      }
      await this.repo.bumpRev(em, id);
    });
    await this.audit.record({ action: 'stock-count.save-lines', userId: u.id, username: u.username, entity: 'stock_counts', entityId: id, details: { lines: dto.lines.length }, req });
    return this.countDto(await this.mustCount(id));
  }
  /** إضافة صنف رصيده الدفتري صفر في المخزن (لقيته فعليًا) */
  async addLine(u: AuthUser, id: string, dto: AddCountLineDto, req: Request) {
    this.assert(u, 'edit');
    const c = await this.mustCount(id);
    this.editable(c, dto.rev);
    if (!(await this.repo.item(dto.itemId))) throw new BadRequestException(err(400, 'UNKNOWN_ITEM', 'الصنف غير موجود'));
    if ((await this.repo.lines(id)).some((l) => l.item_id === dto.itemId)) throw new ConflictException(err(409, 'DUPLICATE_LINE', 'الصنف موجود في المستند'));
    const sys = await this.repo.locationQty(dto.itemId, c.location_id);
    await this.tx.run(async (em) => {
      const cur = await this.mustCount(id, em, true);
      this.editable(cur, dto.rev);
      await this.repo.insertLine(em, id, dto.itemId, Money.of(sys).toFixed(5));
      await this.repo.bumpRev(em, id);
    });
    await this.audit.record({ action: 'stock-count.add-line', userId: u.id, username: u.username, entity: 'stock_counts', entityId: id, details: { itemId: dto.itemId }, req });
    return this.countDto(await this.mustCount(id));
  }

  /**
   * إرسال الجرد للاعتماد: كل فرق (فعلي − دفتري ≠ 0) بيتحوّل لتسوية B-51 من نوع «نتيجة جرد» وبتتبعت لمحرك الاعتمادات.
   * العملية قابلة للإعادة: الأصناف اللي ليها تسوية بالفعل مابتتكررش، ولو مفيش مسار اعتماد معرّف (NO_WORKFLOW) بتقف والمنشأ يتحفظ.
   */
  async submit(u: AuthUser, id: string, req: Request) {
    this.assert(u, 'edit');
    const c = await this.mustCount(id);
    if (!['draft', 'submitted'].includes(c.status)) throw new ConflictException(err(409, 'NOT_SUBMITTABLE', 'مستند الجرد اتلغى'));
    const lines = await this.repo.lines(id);
    const missing = lines.filter((l) => l.counted_qty == null);
    if (missing.length) throw new BadRequestException({ ...err(400, 'UNCOUNTED', `لسه ${missing.length} صنف من غير كمية فعلية`), items: missing.map((l) => l.item_id).slice(0, 50) });
    for (const l of lines) {
      const v = varianceOf(l.counted_qty!, l.system_qty);
      if (v.isZero()) continue;
      let adjId = l.adjustment_id;
      if (!adjId) {
        const adj = await this.stock.create(u, { kind: 'stocktake', direction: v.isNegative() ? 'out' : 'in', itemId: l.item_id, locationId: c.location_id, qty: v.abs().toFixed(5), reason: `نتيجة جرد ${c.code}` }, req);
        adjId = adj.id;
        await this.tx.run((em) => this.repo.linkAdjustment(em, l.id, adj.id));
      }
      if (!l.adjustment_status || l.adjustment_status === 'draft' || l.adjustment_status === 'returned') await this.stock.submit(u, adjId, req);
    }
    if (c.status === 'draft') await this.tx.run((em) => this.repo.updateCount(em, id, { status: 'submitted', submitted_at: new Date() }));
    await this.audit.record({ action: 'stock-count.submit', userId: u.id, username: u.username, entity: 'stock_counts', entityId: id, details: { lines: lines.length }, req });
    return this.countDto(await this.mustCount(id));
  }

  /** إلغاء مسودة جرد بسبب (الرقم بيفضل محجوز للمستند) */
  async cancel(u: AuthUser, id: string, dto: CancelCountDto, req: Request) {
    this.assert(u, 'edit');
    const c = await this.mustCount(id);
    this.editable(c, dto.rev);
    if (!dto.reason.trim()) throw new BadRequestException(err(400, 'REASON_REQUIRED', 'سبب الإلغاء إلزامي'));
    await this.tx.run(async (em) => {
      const cur = await this.mustCount(id, em, true);
      this.editable(cur, dto.rev);
      await this.repo.updateCount(em, id, { status: 'cancelled', cancel_reason: dto.reason.trim() });
      await this.numbering.cancel(em, 'stock-count', id, u.id, dto.reason);
    });
    await this.audit.record({ action: 'stock-count.cancel', userId: u.id, username: u.username, entity: 'stock_counts', entityId: id, details: { reason: dto.reason.trim() }, req });
    return this.countDto(await this.mustCount(id));
  }
}
