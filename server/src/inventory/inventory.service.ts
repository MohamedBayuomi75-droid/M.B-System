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
import { CancelCountDto, ConversionDto, CreateCountDto, AddCountLineDto, InvoiceReceiptDto, IssueDto, ReceiptDto, SupplierReturnOutDto, SaveCountLinesDto, TransferDocDto } from './inventory.dto';
import { CountRow, InventoryRepository, LineRow, type Tx } from './inventory.repository';
import { codeOf, costLayers, costOf, fifoStock, invoiceLines, issueCost, itemMatcher, stockLines, remainingAverage, stockValue, todayISO, valueOf, varianceOf, year } from './inventory-rules';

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
 *  - الجرد مستند بترقيم STK-سنة-nnnnn بدون فجوات؛ فروقه بتتحوّل لتسويات B-51 (اعتماد بفصل مهام)، مفيش تعديل مباشر للرصيد.
 */
/** اتصال المعاملة، بنوعه من المستودع (الخدمات ماتستوردش typeorm) */
type Qr = NonNullable<Parameters<InventoryRepository['receivedByLine']>[1]>;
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
    const [items, locations, projects, subcontractors, customers] = await Promise.all([this.repo.items(), this.repo.locations(true), this.repo.projects(), this.repo.subcontractors(), this.repo.customers()]);
    return {
      subcontractors, customers,
      items: items.map((i) => ({ id: i.id, code: s(i.data.code), name: s(i.data.name), unit: s(i.data.unit), avgCost: s(i.data.avgCost ?? ''), lastCost: s(i.data.lastCost ?? '') })),
      locations, projects: projects.filter((p) => inScope(u, p.id)),
      can: { add: u.permissions.manageUsers || hasPagePermission(u.permissions, 'warehouses.home', 'add'), edit: u.permissions.manageUsers || hasPagePermission(u.permissions, 'warehouses.home', 'edit') },
    };
  }

  /** خروج بضاعة مرتجع للمورد: من المستلم على الفاتورة الأصلية بس، وفي حدود قيمة مستند المرتجع */
  async supplierReturn(u: AuthUser, dto: SupplierReturnOutDto, req: Request) {
    this.assert(u, 'add');
    const issue = { itemId: dto.itemId, locationId: dto.locationId, qty: dto.qty, date: dto.date, notes: dto.notes } as IssueDto;
    return this.post(u, 'issue', issue, req, undefined, dto);
  }
  private async returnable(r: SupplierReturnOutDto, qr: Qr) {
    const ret = await this.repo.invoice(r.returnId, qr);
    const orig = ret?.data.isReturn && s(ret.data.linkedInvoiceId) ? await this.repo.invoice(s(ret.data.linkedInvoiceId), qr) : null;
    if (!ret || !orig) throw new ConflictException(err(409, 'NOT_A_LINKED_RETURN', 'لازم مستند مرتجع مربوط بفاتورة أصلية'));
    const all = await this.repo.invoiceMovements(orig.id, qr);
    const zero = Money.of('0');
    const ins = all.filter((m) => m.type === 'in' && m.itemId === r.itemId);
    const inQty = ins.reduce<Money>((v, m) => v.plus(m.qty), zero);
    const outQty = all.filter((m) => m.type === 'out' && m.returnId && m.itemId === r.itemId).reduce<Money>((v, m) => v.plus(m.qty), zero);
    if (outQty.plus(r.qty).cmp(inQty) > 0) throw new ConflictException(err(409, 'OVER_RETURN', 'الكمية أكبر من المستلم على الفاتورة (بعد المرتجع السابق)'));
    const price = ins.reduce<Money>((v, m) => v.plus(Money.of(m.qty).times(m.unitCost)), zero).div(inQty).round();
    const used = all.filter((m) => m.type === 'out' && m.returnId === ret.id).reduce<Money>((v, m) => v.plus(Money.of(m.qty).times(m.invoicePrice ?? m.unitCost)), zero);
    const total = s(ret.data.totalInvoice ?? ret.data.baseValue);
    if (total && used.plus(price.times(r.qty)).round().cmp(total) > 0) throw new ConflictException(err(409, 'OVER_RETURN', 'قيمة الخارج أكبر من قيمة مستند المرتجع'));
    return { supplierReturnId: ret.id, supplierInvoiceId: orig.id, invoicePrice: jsonNumber(price.toFixed()) };
  }

  /** استلام مربوط بفاتورة: جوه المعاملة وتحت قفل الكتابة، فمستلمين في نفس الوقت مايعدّوش الفاتورة */
  private async assertReceivable(r: ReceiptDto, line: number | undefined, qr: Qr) {
    const inv = await this.repo.invoice(r.supplierInvoiceId!, qr);
    if (!inv || inv.data.isReturn || inv.data.cancelled) throw new ConflictException(err(409, 'INVOICE_NOT_RECEIVABLE', 'الفاتورة مرتجع أو ملغية — مينفعش استلام منها'));
    const lines = invoiceLines(inv.data).filter((l) => l.qty);
    if (lines.length) {
      if (line === undefined) throw new ConflictException(err(409, 'RECEIVE_BY_LINE', 'الفاتورة ليها بنود — استلم من «استلام من فاتورة» عشان الكمية تتحسب على البند'));
      const got = (await this.repo.receivedByLine(inv.id, qr)).get(line) ?? '0';
      if (Money.of(got).plus(r.qty).cmp(lines.find((l) => l.index === line)?.qty ?? '0') > 0) throw new ConflictException(err(409, 'OVER_RECEIPT', 'الكمية أكبر من الباقي في بند الفاتورة'));
      return;
    }
    const total = String(inv.data.totalInvoice ?? inv.data.baseValue ?? '');
    if (!total) return; // فاتورة قديمة من غير قيمة: مفيش حد نقيس عليه
    const got = await this.repo.receivedValue(inv.id, qr);
    if (Money.of(got).plus(Money.of(r.qty).times(r.unitCost)).round().cmp(total) > 0) throw new ConflictException(err(409, 'OVER_RECEIPT', 'قيمة المستلم هتعدّي قيمة الفاتورة'));
  }

  /** رجوع بضاعة مستند ملغي للمخزن بنفس تكلفة صرفها — و`within` (إلغاء المستند نفسه) في نفس المعاملة */
  takeBack(u: AuthUser, dto: ReceiptDto, req: Request, tag: Record<string, unknown>, within: (em: Tx) => Promise<void>) {
    return this.post(u, 'receipt', dto, req, undefined, undefined, tag, within);
  }

  /** كتابة حركة + تحديث تكلفة الصنف في معاملة المزامنة نفسها (تحت قفل الكتابة العام) */
  private async post(u: AuthUser, kind: 'receipt' | 'issue', dto: ReceiptDto | IssueDto, req: Request, invoiceLine?: number, ret?: SupplierReturnOutDto, tag?: Record<string, unknown>, within?: (em: Tx) => Promise<void>) {
    const back: Record<string, unknown> = {};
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
    const subId = kind === 'issue' ? (dto as IssueDto).subcontractorId?.trim() || '' : '';
    if (subId) {
      if (!project) throw new BadRequestException(err(400, 'PROJECT_REQUIRED', 'صرف المقاول لازم يتحدد له مشروع'));
      if (!(await this.repo.subcontractorActive(subId))) throw new BadRequestException(err(400, 'UNKNOWN_SUBCONTRACTOR', 'مقاول الباطن غير موجود أو موقوف'));
    }
    const sup = kind === 'issue' ? (dto as IssueDto) : null;
    if (sup?.supplyCustomerId) {
      if (!project) throw new BadRequestException(err(400, 'PROJECT_REQUIRED', 'التوريد لعميل لازم يتحدد له مشروع'));
      if (subId) throw new BadRequestException(err(400, 'BAD_SUPPLY', 'التوريد لعميل مايتخلطش بصرف مقاول باطن'));
      if (!(await this.repo.customerExists(sup.supplyCustomerId))) throw new BadRequestException(err(400, 'UNKNOWN_CUSTOMER', 'العميل غير موجود'));
    } else if (sup && (sup.vehicleNo || sup.haulier || sup.cubic || sup.trips || sup.clientPrice || sup.haulFee)) throw new BadRequestException(err(400, 'SUPPLY_FIELDS', 'بيانات التوريد محتاجة العميل'));
    const supply: Record<string, unknown> = {};
    if (sup?.supplyCustomerId) {
      const date = sup.date ?? todayISO();
      const price = sup.clientPrice ?? (await this.repo.supplyPrice(sup.supplyCustomerId, dto.itemId, date));
      if (price === null) throw new BadRequestException(err(400, 'NO_SUPPLY_PRICE', 'مفيش سعر توريد ساري للعميل والصنف — حدد سعر أو سجّل سعر في أسعار التوريد'));
      supply.supplyCustomerId = sup.supplyCustomerId; supply.clientPrice = Money.of(price).round().toFixed(); supply.priceSource = sup.clientPrice ? 'manual' : 'price-list';
      supply.clientTotal = Money.of(dto.qty).times(price).round().toFixed();
      if (sup.vehicleNo?.trim()) supply.vehicleNo = sup.vehicleNo.trim();
      if (sup.haulier?.trim()) supply.haulier = sup.haulier.trim();
      if (sup.cubic) supply.cubic = sup.cubic; if (sup.trips) supply.trips = sup.trips;
      if (sup.haulFee) supply.haulFee = Money.of(sup.haulFee).round().toFixed();
    }
    const out: { id: string; unitCost: string; avgCost: string; lastCost: string } = { id: '', unitCost: '', avgCost: '', lastCost: '' };
    await this.data.sync(u, { changes: [] }, {
      before: async (qr) => {
        if (ret) Object.assign(back, await this.returnable(ret, qr));
        const item = await this.repo.item(dto.itemId, qr);
        if (!item) throw new BadRequestException(err(400, 'UNKNOWN_ITEM', 'الصنف غير موجود'));
        const cur = costOf(s(item.data.avgCost) || null, s(item.data.lastCost) || null);
        const prefix = await this.repo.movementPrefix(qr);
        const id = prefix + String(await this.repo.nextMovementNo(qr)).padStart(4, '0');
        const date = dto.date ?? todayISO();
        const changes: { collection: string; id: string; op: 'upsert'; baseRev: number; set: Record<string, unknown> }[] = [];
        if (kind === 'receipt' && (dto as ReceiptDto).supplierInvoiceId) await this.assertReceivable(dto as ReceiptDto, invoiceLine, qr);
        if (kind === 'receipt') {
          const r = dto as ReceiptDto;
          out.unitCost = Money.of(r.unitCost).round().toFixed(); out.lastCost = out.unitCost;
          const added = { type: 'in', item_id: dto.itemId, qty: dto.qty, location_id: dto.locationId, to_location_id: '', unit_cost: out.unitCost };
          out.avgCost = remainingAverage([...(await this.repo.itemMovements(dto.itemId, qr)), added], dto.itemId, cur).toFixed();
          changes.push({ collection: 'warehouses.movements', id, op: 'upsert', baseRev: 0, set: { ...tag, id, type: 'in', itemId: dto.itemId, qty: jsonNumber(dto.qty), locationId: dto.locationId, date, unitCost: jsonNumber(out.unitCost),
            ...(r.supplierName ? { supplierName: r.supplierName } : {}), ...(r.supplierInvoiceId ? { supplierInvoiceId: r.supplierInvoiceId } : {}), ...(invoiceLine !== undefined ? { invoiceLine } : {}), notes: r.notes?.trim() ?? '' } });
          changes.push({ collection: 'warehouses.items', id: item.id, op: 'upsert', baseRev: item.rev, set: { avgCost: jsonNumber(out.avgCost), lastCost: jsonNumber(out.lastCost) } });
        } else {
          const avail = Money.of(await this.repo.locationQty(dto.itemId, dto.locationId, qr));
          if (qty.cmp(avail) > 0) throw this.mapConflict({ fields: ['negative_stock'] });
          const moves = await this.repo.itemMovements(dto.itemId, qr);
          out.unitCost = issueCost(fifoStock(moves), dto.itemId, dto.locationId, dto.qty, cur).unitCost.toFixed();
          const taken = { type: 'out', item_id: dto.itemId, qty: dto.qty, location_id: dto.locationId, to_location_id: '', unit_cost: null };
          out.avgCost = remainingAverage([...moves, taken], dto.itemId, cur).toFixed();
          changes.push({ collection: 'warehouses.items', id: item.id, op: 'upsert', baseRev: item.rev, set: { avgCost: jsonNumber(out.avgCost) } });
          changes.push({ collection: 'warehouses.movements', id, op: 'upsert', baseRev: 0, set: { ...tag, id, type: 'out', itemId: dto.itemId, qty: jsonNumber(dto.qty), locationId: dto.locationId, date, unitCost: jsonNumber(out.unitCost),
            ...(subId ? { projectId: project!.id, subcontractorId: subId } : project ? { project: project.name, projectId: project.id } : {}), ...((dto as IssueDto).workItem?.trim() ? { workItem: (dto as IssueDto).workItem!.trim() } : {}), ...supply, ...back, notes: (dto as IssueDto).notes?.trim() ?? '' } });
        }
        out.id = id;
        return changes as never;
      },
      after: async (qr, res) => { if (res.conflicts.length) throw this.mapConflict(res.conflicts[0]); await within?.(qr.manager); },
    });
    await this.audit.record({ action: `inventory.${kind}`, userId: u.id, username: u.username, entity: 'warehouses.movements', entityId: out.id,
      details: { itemId: dto.itemId, locationId: dto.locationId, qty: Money.of(dto.qty).toFixed(5), unitCost: out.unitCost, avgCost: out.avgCost, projectId: project?.id ?? null }, req });
    return { id: out.id, itemId: dto.itemId, qty: Money.of(dto.qty).toFixed(5), unitCost: out.unitCost, avgCost: out.avgCost, lastCost: out.lastCost || null, value: valueOf(dto.qty, Money.of(out.unitCost)).toFixed() };
  }
  async receive(u: AuthUser, dto: ReceiptDto, req: Request) {
    this.assert(u, 'add');
    if (dto.supplierInvoiceId?.trim()) { // الخانة لازم تشاور على فاتورة مورد موجودة — رقم الفاتورة بيتحوّل لمعرّفها
      const ref = dto.supplierInvoiceId.trim();
      let inv = await this.repo.invoice(ref);
      if (!inv) { const byNo = await this.repo.invoiceByNo(ref); if (byNo.length > 1) throw new ConflictException(err(409, 'AMBIGUOUS_INVOICE', 'رقم الفاتورة متكرر — اختار الفاتورة من القايمة')); inv = byNo[0] ?? null; }
      if (!inv) throw new BadRequestException(err(400, 'UNKNOWN_INVOICE', 'فاتورة المورد غير موجودة'));
      dto = { ...dto, supplierInvoiceId: inv.id };
    }
    return this.post(u, 'receipt', dto, req);
  }

  /** تحويل خامات لصنف: الخامات بتتصرف بتكلفة الأقدم والصنف الناتج بيدخل بإجمالي تكلفتها — كله أو لا شيء (محاولة واحدة تحت قفل المزامنة) */
  async convert(u: AuthUser, dto: ConversionDto, req: Request) {
    this.assert(u, 'add');
    if (!dto.inputs.length) throw new BadRequestException(err(400, 'NO_INPUTS', 'ضيف خامة واحدة على الأقل'));
    const ids = dto.inputs.map((i) => i.itemId);
    if (new Set(ids).size !== ids.length) throw new BadRequestException(err(400, 'DUP_INPUT', 'نفس الخامة مكررة'));
    if (ids.includes(dto.outputItemId)) throw new BadRequestException(err(400, 'SAME_ITEM', 'الصنف الناتج مايبقاش من الخامات'));
    if (Money.of(dto.outputQty).cmp('0') <= 0 || dto.inputs.some((i) => Money.of(i.qty).cmp('0') <= 0)) throw new BadRequestException(err(400, 'BAD_QTY', 'الكميات لازم تكون أكبر من صفر'));
    const toLoc = dto.toLocationId || dto.locationId;
    for (const l of new Set([dto.locationId, toLoc])) if (!(await this.repo.locationExists(l))) throw new BadRequestException(err(400, 'UNKNOWN_LOCATION', 'المخزن غير موجود'));
    for (const id of [...ids, dto.outputItemId]) { if (!(await this.repo.item(id))) throw new BadRequestException(err(400, 'UNKNOWN_ITEM', 'صنف غير موجود')); await this.partyStatus.assertActive('item', id); }
    const out = { id: '', totalCost: '', unitCost: '' };
    await this.data.sync(u, { changes: [] }, {
      before: async (qr) => {
        const prefix = await this.repo.movementPrefix(qr);
        let no = await this.repo.nextMovementNo(qr);
        const mid = () => prefix + String(no++).padStart(4, '0');
        const date = dto.date ?? todayISO();
        const outId = mid(); const conv = outId;
        const changes: { collection: string; id: string; op: 'upsert'; baseRev: number; set: Record<string, unknown> }[] = [];
        let total = Money.zero();
        for (const inp of dto.inputs) {
          const item = await this.repo.item(inp.itemId, qr);
          if (!item) throw new BadRequestException(err(400, 'UNKNOWN_ITEM', 'صنف غير موجود'));
          const cur = costOf(s(item.data.avgCost) || null, s(item.data.lastCost) || null);
          if (Money.of(inp.qty).cmp(Money.of(await this.repo.locationQty(inp.itemId, dto.locationId, qr))) > 0) throw this.mapConflict({ fields: ['negative_stock'] });
          const moves = await this.repo.itemMovements(inp.itemId, qr);
          const unit = issueCost(fifoStock(moves), inp.itemId, dto.locationId, inp.qty, cur).unitCost;
          total = total.plus(valueOf(inp.qty, unit));
          const taken = { type: 'out', item_id: inp.itemId, qty: inp.qty, location_id: dto.locationId, to_location_id: '', unit_cost: null };
          changes.push({ collection: 'warehouses.items', id: item.id, op: 'upsert', baseRev: item.rev, set: { avgCost: jsonNumber(remainingAverage([...moves, taken], inp.itemId, cur).toFixed()) } });
          const id = mid();
          changes.push({ collection: 'warehouses.movements', id, op: 'upsert', baseRev: 0, set: { id, type: 'out', itemId: inp.itemId, qty: jsonNumber(inp.qty), locationId: dto.locationId, date, unitCost: jsonNumber(unit.toFixed()), conversionId: conv, notes: dto.notes?.trim() ?? '' } });
        }
        const unitCost = total.div(dto.outputQty).round();
        const outItem = await this.repo.item(dto.outputItemId, qr);
        if (!outItem) throw new BadRequestException(err(400, 'UNKNOWN_ITEM', 'صنف غير موجود'));
        const curOut = costOf(s(outItem.data.avgCost) || null, s(outItem.data.lastCost) || null);
        const added = { type: 'in', item_id: dto.outputItemId, qty: dto.outputQty, location_id: toLoc, to_location_id: '', unit_cost: unitCost.toFixed() };
        const outAvg = remainingAverage([...(await this.repo.itemMovements(dto.outputItemId, qr)), added], dto.outputItemId, curOut).toFixed();
        changes.push({ collection: 'warehouses.items', id: outItem.id, op: 'upsert', baseRev: outItem.rev, set: { avgCost: jsonNumber(outAvg), lastCost: jsonNumber(unitCost.toFixed()) } });
        changes.push({ collection: 'warehouses.movements', id: outId, op: 'upsert', baseRev: 0, set: { id: outId, type: 'in', itemId: dto.outputItemId, qty: jsonNumber(dto.outputQty), locationId: toLoc, date, unitCost: jsonNumber(unitCost.toFixed()), conversionId: conv, notes: dto.notes?.trim() ?? '' } });
        out.id = outId; out.totalCost = total.round().toFixed(); out.unitCost = unitCost.toFixed();
        return changes as never;
      },
      after: async (_qr, res) => { if (res.conflicts.length) throw this.mapConflict(res.conflicts[0]); },
    });
    await this.audit.record({ action: 'inventory.conversion', userId: u.id, username: u.username, entity: 'warehouses.movements', entityId: out.id,
      details: { outputItemId: dto.outputItemId, outputQty: Money.of(dto.outputQty).toFixed(5), totalCost: out.totalCost, inputs: dto.inputs.map((i) => ({ itemId: i.itemId, qty: Money.of(i.qty).toFixed(5) })) }, req });
    return out;
  }
  /** تحويل متعدد الأصناف بين مخزنين: مستند واحد (transferId = رقم أول حركة)، كله أو لا شيء، ومنع الرصيد السالب على المخزن المصدر. التكلفة مابتتغيّرش (الطبقات بتنتقل) */
  async transferMany(u: AuthUser, dto: TransferDocDto, req: Request) {
    this.assert(u, 'add');
    if (!dto.lines.length) throw new BadRequestException(err(400, 'NO_LINES', 'ضيف صنف واحد على الأقل'));
    if (dto.fromLocationId === dto.toLocationId) throw new BadRequestException(err(400, 'BAD_TRANSFER', 'اختر مخزناً مختلفاً للتحويل'));
    const ids = dto.lines.map((l) => l.itemId);
    if (new Set(ids).size !== ids.length) throw new BadRequestException(err(400, 'DUP_ITEM', 'نفس الصنف مكرر — اجمع الكميات في سطر واحد'));
    if (dto.lines.some((l) => Money.of(l.qty).cmp('0') <= 0)) throw new BadRequestException(err(400, 'BAD_QTY', 'الكميات لازم تكون أكبر من صفر'));
    for (const l of [dto.fromLocationId, dto.toLocationId]) if (!(await this.repo.locationExists(l))) throw new BadRequestException(err(400, 'UNKNOWN_LOCATION', 'المخزن غير موجود'));
    for (const id of ids) { if (!(await this.repo.item(id))) throw new BadRequestException(err(400, 'UNKNOWN_ITEM', 'صنف غير موجود')); await this.partyStatus.assertActive('item', id); }
    const out = { id: '', count: 0, movements: [] as string[] };
    await this.data.sync(u, { changes: [] }, {
      before: async (qr) => {
        const prefix = await this.repo.movementPrefix(qr);
        let no = await this.repo.nextMovementNo(qr);
        const date = dto.date ?? todayISO();
        const changes: { collection: string; id: string; op: 'upsert'; baseRev: number; set: Record<string, unknown> }[] = [];
        const doc = prefix + String(no).padStart(4, '0');
        for (const l of dto.lines) {
          if (Money.of(l.qty).cmp(Money.of(await this.repo.locationQty(l.itemId, dto.fromLocationId, qr))) > 0) throw this.mapConflict({ fields: ['negative_stock'] });
          const id = prefix + String(no++).padStart(4, '0');
          changes.push({ collection: 'warehouses.movements', id, op: 'upsert', baseRev: 0, set: { id, type: 'transfer', itemId: l.itemId, qty: jsonNumber(l.qty), locationId: dto.fromLocationId, toLocationId: dto.toLocationId, date, transferId: doc, notes: dto.notes?.trim() ?? '' } });
          out.movements.push(id);
        }
        out.id = doc; out.count = dto.lines.length;
        return changes as never;
      },
      after: async (_qr, res) => { if (res.conflicts.length) throw this.mapConflict(res.conflicts[0]); },
    });
    await this.audit.record({ action: 'inventory.transfer', userId: u.id, username: u.username, entity: 'warehouses.movements', entityId: out.id,
      details: { fromLocationId: dto.fromLocationId, toLocationId: dto.toLocationId, lines: dto.lines.map((l) => ({ itemId: l.itemId, qty: Money.of(l.qty).toFixed(5) })) }, req });
    return out;
  }
  /** دفاتر المخازن: purchases | transfers | conversions | item (حركة صنف برصيد جاري) */
  async journals(u: AuthUser, q: { kind?: string; from?: string; to?: string; locationId?: string; itemId?: string }) {
    this.assert(u, 'view');
    const kind = q.kind ?? '';
    if (!['purchases', 'transfers', 'conversions', 'item', 'items'].includes(kind)) throw new BadRequestException(err(400, 'BAD_KIND', 'نوع الدفتر غير معروف'));
    const D = /^\d{4}-\d{2}-\d{2}$/;
    for (const d of [q.from, q.to]) if (d && (!D.test(d) || Number.isNaN(Date.parse(d)))) throw new BadRequestException(err(400, 'BAD_DATE', 'التاريخ غير صالح (YYYY-MM-DD)'));
    if (kind === 'item' && !q.itemId) throw new BadRequestException(err(400, 'ITEM_REQUIRED', 'اختار الصنف'));
    const [items, locs] = await Promise.all([this.repo.items(), this.repo.locations()]);
    const iName = new Map(items.map((i) => [i.id, { name: s(i.data.name) || i.id, code: s(i.data.code) }]));
    const lName = new Map(locs.map((l) => [l.id, l.name]));
    const from = q.from || '0000-01-01', to = q.to || '9999-12-31', loc = q.locationId || '';
    const moves = await this.repo.journalMoves(to, kind === 'item' ? null : from, kind === 'item' ? q.itemId! : null);
    const base = (m: (typeof moves)[number]) => ({ id: m.id, date: m.date, itemId: m.item_id, code: iName.get(m.item_id)?.code ?? '', name: iName.get(m.item_id)?.name ?? m.item_id, fromName: lName.get(m.location_id) ?? '', toName: m.to_location_id ? lName.get(m.to_location_id) ?? '' : '', notes: m.notes });
    const value = (m: (typeof moves)[number]) => (m.unit_cost == null ? Money.zero() : valueOf(m.qty, Money.of(m.unit_cost)));
    if (kind === 'purchases') {
      const rows = moves.filter((m) => m.type === 'in' && !m.conversion_id && (!loc || m.location_id === loc)).map((m) => ({ ...base(m), qty: Money.of(m.qty).toFixed(5), unitCost: m.unit_cost == null ? '' : Money.of(m.unit_cost).toFixed(), value: value(m).toFixed(), supplier: m.supplier, invoice: m.invoice }));
      return { kind, rows, totals: { value: Money.sum(rows.map((r) => r.value)).round().toFixed(), count: rows.length } };
    }
    if (kind === 'transfers') {
      const rows = moves.filter((m) => m.type === 'transfer' && (!loc || m.location_id === loc || m.to_location_id === loc)).map((m) => ({ ...base(m), qty: Money.of(m.qty).toFixed(5) }));
      return { kind, rows, totals: { count: rows.length } };
    }
    if (kind === 'conversions') {
      const all = (await this.conversions(u)).rows.filter((c: { date: string }) => c.date >= from && c.date <= to);
      // الإجماليات المجمّعة: لكل صنف ناتج (كمية وتكلفة) ولكل خام اتصرف (كمية وقيمة)
      const agg = (pairs: { id: string; name: string; qty: string; value: Money }[]) => {
        const m = new Map<string, { id: string; name: string; qty: Money; value: Money; count: number }>();
        for (const p of pairs) { const e = m.get(p.id) ?? { id: p.id, name: p.name, qty: Money.zero(), value: Money.zero(), count: 0 }; e.qty = e.qty.plus(p.qty); e.value = e.value.plus(p.value); e.count += 1; m.set(p.id, e); }
        return [...m.values()].map((e) => ({ id: e.id, name: e.name, qty: e.qty.toFixed(5), value: e.value.round().toFixed(), count: e.count }));
      };
      type Cv = { outputItemId: string; outputName: string; qty: string; unitCost: string; inputs: { itemId: string; name: string; qty: string; unitCost: string }[] };
      const cv = all as unknown as Cv[];
      const byOutput = agg(cv.map((c) => ({ id: c.outputItemId, name: c.outputName, qty: c.qty, value: valueOf(c.qty, Money.of(c.unitCost || '0')) })));
      const byInput = agg(cv.flatMap((c) => c.inputs.map((i) => ({ id: i.itemId, name: i.name, qty: i.qty, value: valueOf(i.qty, Money.of(i.unitCost || '0')) }))));
      return { kind, rows: all, byOutput, byInput, totals: { count: all.length, outputValue: Money.sum(byOutput.map((r) => r.value)).round().toFixed(), inputValue: Money.sum(byInput.map((r) => r.value)).round().toFixed() } };
    }
    // حركة الأصناف مجمّعة: لكل صنف إجمالي الوارد والمنصرف والتحويل والتسويات في الفترة
    if (kind === 'items') {
      const m = new Map<string, { id: string; code: string; name: string; in: Money; out: Money; transfer: Money; adjIn: Money; adjOut: Money; opening: Money }>();
      const row = (id: string) => { let e = m.get(id); if (!e) { e = { id, code: iName.get(id)?.code ?? '', name: iName.get(id)?.name ?? id, in: Money.zero(), out: Money.zero(), transfer: Money.zero(), adjIn: Money.zero(), adjOut: Money.zero(), opening: Money.zero() }; m.set(id, e); } return e; };
      const all = await this.repo.journalMoves(to, null, null);
      for (const mv of all) {
        if (loc && mv.location_id !== loc && mv.to_location_id !== loc) continue;
        const e = row(mv.item_id); const n = Money.of(mv.qty);
        const sign = mv.type === 'in' || mv.type === 'adjust_in' ? n : mv.type === 'out' || mv.type === 'adjust_out' ? Money.zero().minus(n) : mv.type === 'transfer' ? (loc ? (mv.location_id === loc ? Money.zero().minus(n) : n) : Money.zero()) : Money.zero();
        if (mv.date < from) { e.opening = e.opening.plus(sign); continue; }
        if (mv.type === 'in') e.in = e.in.plus(n); else if (mv.type === 'out') e.out = e.out.plus(n); else if (mv.type === 'transfer') e.transfer = e.transfer.plus(n);
        else if (mv.type === 'adjust_in') e.adjIn = e.adjIn.plus(n); else if (mv.type === 'adjust_out') e.adjOut = e.adjOut.plus(n);
      }
      const rows = [...m.values()].map((e) => ({ itemId: e.id, code: e.code, name: e.name, opening: e.opening.toFixed(5), in: e.in.toFixed(5), out: e.out.toFixed(5), transfer: e.transfer.toFixed(5), adjIn: e.adjIn.toFixed(5), adjOut: e.adjOut.toFixed(5),
        closing: e.opening.plus(e.in).minus(e.out).plus(e.adjIn).minus(e.adjOut).toFixed(5) })).sort((a, b) => a.name.localeCompare(b.name, 'ar'));
      return { kind, rows, totals: { items: rows.length } };
    }
    // حركة صنف: رصيد جاري (التحويل صافيه صفر على كل المخازن)
    let bal = Money.zero(); let opening = Money.zero();
    const delta = (m: (typeof moves)[number]) => {
      const n = Money.of(m.qty);
      if (m.type === 'in' || m.type === 'adjust_in') return !loc || m.location_id === loc ? n : Money.zero();
      if (m.type === 'out' || m.type === 'adjust_out') return !loc || m.location_id === loc ? Money.zero().minus(n) : Money.zero();
      if (m.type === 'transfer') return !loc ? Money.zero() : m.location_id === loc ? Money.zero().minus(n) : m.to_location_id === loc ? n : Money.zero();
      return Money.zero();
    };
    const label: Record<string, string> = { in: 'استلام', out: 'صرف', transfer: 'تحويل', adjust_in: 'تسوية+', adjust_out: 'تسوية-' };
    const rows: (ReturnType<typeof base> & { type: string; qty: string; balance: string; ref: string })[] = [];
    for (const m of moves) {
      const d = delta(m);
      if (m.date < from) { opening = opening.plus(d); bal = bal.plus(d); continue; }
      bal = bal.plus(d);
      if (loc && m.location_id !== loc && m.to_location_id !== loc) continue;
      rows.push({ ...base(m), type: label[m.type] ?? m.type, qty: d.toFixed(5), balance: bal.toFixed(5), ref: m.invoice || m.supplier || m.project || (m.conversion_id ? `تحويل ${m.conversion_id}` : '') });
    }
    return { kind, itemId: q.itemId, opening: opening.toFixed(5), closing: bal.toFixed(5), rows };
  }
  /** دفتر التحويلات: الصنف الناتج وخاماته */
  async conversions(u: AuthUser) {
    this.assert(u, 'view');
    const [moves, items] = await Promise.all([this.repo.conversionMoves(), this.repo.items()]);
    const name = new Map(items.map((i) => [i.id, s(i.data.name) || i.id]));
    const rows = new Map<string, { id: string; date: string; outputItemId: string; outputName: string; qty: string; unitCost: string; locationId: string; inputs: { itemId: string; name: string; qty: string; unitCost: string }[] }>();
    for (const m of moves) if (m.data.type === 'in') rows.set(s(m.data.conversionId), { id: s(m.data.conversionId), date: s(m.data.date), outputItemId: s(m.data.itemId), outputName: name.get(s(m.data.itemId)) ?? '', qty: Money.of(s(m.data.qty)).toFixed(5), unitCost: Money.of(s(m.data.unitCost)).toFixed(), locationId: s(m.data.locationId), inputs: [] });
    for (const m of moves) if (m.data.type === 'out') rows.get(s(m.data.conversionId))?.inputs.push({ itemId: s(m.data.itemId), name: name.get(s(m.data.itemId)) ?? '', qty: Money.of(s(m.data.qty)).toFixed(5), unitCost: Money.of(s(m.data.unitCost)).toFixed() });
    return { rows: [...rows.values()] };
  }

  /** فواتير الموردين المتاحة للاستلام + بنودها (الكمية والسعر والباقي) */
  async invoiceChoices(u: AuthUser) { this.assert(u, 'view'); return { rows: await this.repo.invoiceChoices(), returns: await this.repo.returnChoices() }; }
  async invoiceLinesOf(u: AuthUser, invoiceId: string) {
    this.assert(u, 'view');
    const inv = await this.repo.invoice(invoiceId);
    if (!inv) throw new NotFoundException(err(404, 'NOT_FOUND', 'الفاتورة غير موجودة'));
    const [received, items] = await Promise.all([this.repo.receivedByLine(inv.id), this.repo.items()]);
    const match = itemMatcher(items);
    const names = new Map(stockLines(inv.data).map((l) => [l.index, l.name]));
    return { id: inv.id, invoiceNo: s(inv.data.invoiceNo) || inv.id, date: s(inv.data.date), supplierName: await this.repo.supplierName(s(inv.data.supplierId)), isReturn: !!inv.data.isReturn, cancelled: !!inv.data.cancelled,
      lines: invoiceLines(inv.data).map((l) => { const got = received.get(l.index) ?? '0'; return { ...l, received: Money.of(got).toFixed(5), remaining: l.qty ? Money.of(l.qty).minus(got).toFixed(5) : null, suggestedItemId: match.find({ ...l, name: names.get(l.index) }) ?? '' }; }) };
  }
  /** فواتير «بضاعة تدخل المخزن» اللي لسه فيها باقي */
  async awaiting(u: AuthUser) {
    this.assert(u, 'view');
    const [invoices, got] = await Promise.all([this.repo.stockInvoices(true), this.repo.receivedLines()]);
    const rows = invoices.map((i) => {
      const left = invoiceLines(i.data).filter((l) => l.qty && l.unitPrice && Money.of(l.qty).minus(got.get(`${i.id}:${l.index}`) ?? '0').cmp('0') > 0);
      return { id: i.id, invoiceNo: s(i.data.invoiceNo) || i.id, date: s(i.data.date), supplier: i.supplier, lines: left.length, items: left.map((l) => l.desc).filter(Boolean).slice(0, 4).join('، ') };
    }).filter((r) => r.lines > 0);
    return { rows };
  }
  /** بيانات كل صنف من الفواتير: الوصف وأكواد الموردين وآخر مورد وسعر، والبنود اللي لسه مش في الكتالوج */
  async itemSources(u: AuthUser) {
    this.assert(u, 'view');
    const [items, invoices] = await Promise.all([this.repo.items(), this.repo.stockInvoices(false)]);
    const match = itemMatcher(items);
    const rows = new Map<string, { itemId: string; description: string; supplierCodes: string[]; lastSupplier: string; lastPrice: string }>();
    const unlisted = new Map<string, { name: string; internalCode: string; unit: string; supplier: string }>();
    for (const i of invoices) {
      for (const l of stockLines(i.data)) {
        if (!l.name) continue;
        const itemId = match.find(l);
        if (!itemId) { const k = l.internalCode || l.name; if (!unlisted.has(k)) unlisted.set(k, { name: l.name, internalCode: l.internalCode, unit: l.unit, supplier: i.supplier }); continue; }
        const r = rows.get(itemId) ?? { itemId, description: '', supplierCodes: [], lastSupplier: i.supplier, lastPrice: l.unitPrice ?? '' };
        r.description ||= l.description;
        const code = l.supplierCode ? `${l.supplierCode} — ${i.supplier}` : '';
        if (code && !r.supplierCodes.includes(code) && r.supplierCodes.length < 6) r.supplierCodes.push(code);
        rows.set(itemId, r);
      }
    }
    return { rows: [...rows.values()], unlisted: [...unlisted.values()].slice(0, 200) };
  }
  /** استلام بنود من فاتورة مورد: الكمية والتكلفة من الفاتورة، والمجموع المستلم لكل بند ماينفعش يعدّي كمية الفاتورة */
  async receiveFromInvoice(u: AuthUser, dto: InvoiceReceiptDto, req: Request) {
    this.assert(u, 'add');
    const info = await this.invoiceLinesOf(u, dto.invoiceId);
    if (info.isReturn || info.cancelled) throw new ConflictException(err(409, 'INVOICE_NOT_RECEIVABLE', 'الفاتورة مرتجع أو ملغية — مينفعش استلام منها'));
    if (!dto.lines.length) throw new BadRequestException(err(400, 'NO_LINES', 'اختار بند واحد على الأقل'));
    const plan: { dto: ReceiptDto; index: number }[] = [];
    const left = new Map(info.lines.map((l) => [l.index, l]));
    const seen = new Set<number>();
    for (const l of dto.lines) {
      const line = left.get(l.index);
      if (!line || !line.qty || !line.unitPrice) throw new BadRequestException(err(400, 'BAD_LINE', `البند ${l.index + 1} مش موجود أو من غير كمية وسعر`));
      if (seen.has(l.index)) throw new BadRequestException(err(400, 'DUP_LINE', 'نفس البند مكرر'));
      seen.add(l.index);
      const qty = l.qty ?? line.remaining!;
      if (Money.of(qty).cmp('0') <= 0 || Money.of(qty).cmp(line.remaining!) > 0) throw new ConflictException(err(409, 'OVER_RECEIPT', `الكمية المطلوبة أكبر من الباقي في البند ${l.index + 1} (${line.remaining})`));
      plan.push({ index: l.index, dto: { itemId: l.itemId, locationId: dto.locationId, qty: Money.of(qty).toFixed(5).replace(/\.?0+$/, ''), unitCost: line.unitPrice, date: dto.date, supplierName: info.supplierName || undefined, supplierInvoiceId: info.id, notes: `فاتورة ${info.invoiceNo}${dto.notes?.trim() ? ` — ${dto.notes.trim()}` : ''}` } });
    }
    const ids: string[] = [];
    for (const p of plan) ids.push((await this.post(u, 'receipt', p.dto, req, p.index)).id);
    return { invoiceId: info.id, movements: ids };
  }
  /** `tag`: علامة على الحركة (فاتورة بيع خامات) — بتخلي قالب الصرف ومطالبات التوريد يتخطّوها */
  issue(u: AuthUser, dto: IssueDto, req: Request, tag?: { revenueInvoiceId: string }) { this.assert(u, 'add'); return this.post(u, 'issue', dto, req, undefined, undefined, tag); }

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

  /** طبقات التكلفة الباقية لصنف: تاريخ الوارد والكمية والتكلفة والقيمة (الوارد أولاً يصرف أولاً) — للعرض بس */
  async layers(u: AuthUser, itemId: string, locationId?: string, asOf?: string) {
    this.assert(u, 'view');
    if (!itemId) throw new BadRequestException(err(400, 'ITEM_REQUIRED', 'اختار الصنف'));
    if (locationId && !(await this.repo.locationExists(locationId))) throw new BadRequestException(err(400, 'UNKNOWN_LOCATION', 'المخزن غير موجود'));
    const today = todayISO();
    if (asOf) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(asOf) || Number.isNaN(Date.parse(asOf))) throw new BadRequestException(err(400, 'BAD_DATE', 'تاريخ التقييم غير صالح (YYYY-MM-DD)'));
      if (asOf > today) throw new BadRequestException(err(400, 'FUTURE_DATE', 'مينفعش تقييم لتاريخ مستقبلي'));
    }
    const [items, locs, moves] = await Promise.all([this.repo.items(), this.repo.locations(), this.repo.movementsUpTo(asOf || '9999-12-31')]);
    const item = items.find((i) => i.id === itemId);
    if (!item) throw new NotFoundException(err(404, 'NOT_FOUND', 'الصنف غير موجود'));
    const lName = new Map(locs.map((l) => [l.id, l.name]));
    const fallback = costOf(s(item.data.avgCost) || null, s(item.data.lastCost) || null);
    const rows = costLayers(fifoStock(moves), itemId, locationId || null).map((l) => {
      const unit = l.cost ?? fallback;
      return { date: moves[l.seq]?.date ?? '', locationId: l.locationId, locationName: lName.get(l.locationId) ?? l.locationId, qty: l.qty.toFixed(5), unitCost: unit.toFixed(), value: l.qty.times(unit).round().toFixed(), estimated: l.cost == null };
    });
    const qty = Money.sum(rows.map((r) => r.qty));
    const value = Money.sum(rows.map((r) => r.value)).round();
    return { itemId, code: s(item.data.code), name: s(item.data.name), unit: s(item.data.unit), asOf: asOf || today, locationId: locationId ?? null, rows,
      totals: { qty: qty.toFixed(5), value: value.toFixed(), layers: rows.length, avgCost: qty.isZero() ? '0.000000' : value.div(qty).round().toFixed() },
      note: 'طبقات الوارد الباقية بالترتيب اللي بتتصرف بيه. «تقديرية» = الطبقة من غير تكلفة مسجّلة وبتتقيّم بآخر تكلفة للصنف.' };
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
    await this.partyStatus.assertActive('location', dto.locationId);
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
