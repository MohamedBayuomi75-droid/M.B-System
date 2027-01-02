import { Injectable } from '@nestjs/common';
import type { AuthUser } from '../auth/auth.types';
import { dmy } from '../common/date-only';
import { Money } from '../common/money';
import { TransactionRunner } from '../common/transaction';
import { AssetPayable, AssetPayablesService } from '../gl/asset-payables.service';
import { AutoPostingService } from '../gl/auto-posting.service';
import { FundsService } from '../gl/funds.service';
import { GlService } from '../gl/gl.service';
import { NumberingService } from '../numbering/numbering.service';
import { PartyActiveService } from '../party-status/party-active.service';
import { AssetPaymentsService } from './asset-payments.service';
import { assertDecider, bad, can, conflict, depOf, forbid, notFound, reasonOf, scoped, statusOf } from './fixed-assets.common';
import type { AssetActionDto, AssetListQuery, CreateAssetDto, DisposalDto, DisposalQuery, UpdateAssetDto } from './fixed-assets.dto';
import { AssetRow, DisposalRow, FixedAssetsRepository, Tx } from './fixed-assets.repository';
import { ACTIVE, addMonths, APPROVED, CANCELLED, CATEGORIES, DISPOSAL_KINDS, FUNDS, installments, isDate, monthlyOf, monthOf, PENDING, REJECTED, SCRAPPED, SIDE_ACCOUNT, sideOf, SOLD } from './fixed-assets-rules';

const ASSET_DOC = 'fixed-asset', DISPOSAL_DOC = 'asset-disposal';
const ISO = () => new Date().toISOString();
/** اللي بيتعدّل بعد الاعتماد: بيأثر على الأقساط الجاية بس، والمرحَّل مابيتغيرش */
const OPEN_FIELDS = ['rev', 'name', 'salvage', 'lifeMonths', 'annualRate', 'costCenterId', 'equipmentId', 'reference', 'notes'];

/** سجل الأصول الثابتة: البطاقة بتتسجّل بانتظار الاعتماد، والاعتماد (من حد تاني) بيرحّل قيد الشراء */
@Injectable()
export class FixedAssetsService {
  constructor(private readonly repo: FixedAssetsRepository, private readonly tx: TransactionRunner, private readonly numbering: NumberingService, private readonly auto: AutoPostingService, private readonly funds: FundsService,
    private readonly gl: GlService, private readonly partyActive: PartyActiveService, private readonly payables: AssetPayablesService, private readonly pays: AssetPaymentsService) {}

  private view(u: AuthUser, a: AssetRow, open?: AssetPayable) {
    const cat = CATEGORIES.find((c) => c.code === a.category)!, d = depOf(a), accumulated = Money.of(a.opening_accumulated).plus(a.depreciated), side = sideOf(a.cc_kind), out = a.status === SOLD || a.status === SCRAPPED;
    const decide = a.status === PENDING && a.created_by !== u.id && a.updated_by !== u.id;
    return { id: a.id, code: a.code, name: a.name, category: a.category, categoryLabel: cat.label, account: cat.account, accumulatedAccount: cat.accumulated, expenseAccount: SIDE_ACCOUNT[side], acquireDate: a.acquire_date, cost: a.cost, salvage: a.salvage,
      lifeMonths: a.life_months, annualRate: a.annual_rate, depreciationFrom: a.depreciation_from, openingAccumulated: a.opening_accumulated, monthly: monthlyOf(d).toFixed(), accumulated: accumulated.toFixed(), pendingDepreciation: a.dep_pending,
      nbv: (out ? Money.zero() : Money.of(a.cost).minus(accumulated)).toFixed(), lastMonth: a.last_month, costCenterId: a.cost_center_id, costCenterName: a.cc_name, equipmentId: a.equipment_id, equipmentName: a.equipment_name,
      fund: a.fund, fundLabel: FUNDS.find((f) => f.code === a.fund)!.label, treasuryId: a.treasury_id, treasuryName: a.treasury_name, supplierId: a.supplier_id, supplierName: a.supplier_name, reference: a.reference, notes: a.notes,
      status: a.status, displayStatus: statusOf(a), rejectReason: a.reject_reason, cancelReason: a.cancel_reason, rev: a.rev, disposal: a.disposal,
      /** المتبقي للمورد على 2216، والمنتظر الاعتماد منه */
      payable: a.fund === 'credit' && [ACTIVE, SOLD, SCRAPPED].includes(a.status) ? { remaining: open?.remaining ?? '0.000000', pending: open?.pending ?? '0.000000', available: open?.available ?? '0.000000' } : null,
      can: { edit: can(u, 'edit') && [PENDING, REJECTED, ACTIVE].includes(a.status), approve: decide && !!u.docActions?.approve, reject: decide && !!u.docActions?.reject, pay: can(u, 'add') && !!open && !Money.of(open.available).isZero(), dispose: can(u, 'edit') && a.status === ACTIVE && !a.disposal,
        cancel: can(u, 'edit') && ([PENDING, REJECTED].includes(a.status) || (a.status === ACTIVE && !!u.docActions?.cancel)) } };
  }
  /** لازم خزنة فعلية: من غيرها الحركة هتتسجّل ومش هتلاقي حساب تترحّل عليه */
  private async treasury(id: string | null | undefined, em: Tx): Promise<string> { const t = await this.gl.resolveTreasury(id, em); if (!t) throw bad('عرّف خزنة أو بنك الأول من شاشة الخزنة والبنوك', 'TREASURY_REQUIRED'); return t; }
  private async must(u: AuthUser, id: string, em?: Tx): Promise<AssetRow> {
    const a = await this.repo.asset(id, em);
    if (!a || !scoped(u, a.project_id)) throw notFound();
    return a;
  }

  async list(u: AuthUser, q: AssetListQuery) {
    const [assets, open] = await Promise.all([this.repo.assets(), this.payables.open()]), openOf = new Map(open.filter((o) => o.assetId).map((o) => [o.assetId!, o]));
    const all = assets.filter((a) => scoped(u, a.project_id)).map((a) => this.view(u, a, openOf.get(a.id)));
    const live = all.filter((a) => a.status === ACTIVE), sum = (k: 'cost' | 'accumulated' | 'nbv') => Money.sum(live.map((a) => a[k])).toFixed();
    const s = (q.q || '').trim().toLowerCase();
    const rows = all.filter((a) => (!q.category || a.category === q.category) && (!q.status || a.displayStatus === q.status) && (!s || [a.code, a.name, a.equipmentName, a.costCenterName, a.supplierName, a.reference].some((x) => String(x ?? '').toLowerCase().includes(s))));
    // كل اللي مستني اعتماد في التبويب: أصول جديدة، وبيع أو استبعاد، وتشغيلات إهلاك (لكل الأصول، فمش لصاحب النطاق المحدود)، وسدادات الموردين
    const docs = await this.repo.pendingDocs();
    const pendingBy = { assets: all.filter((a) => a.status === PENDING).length, depreciation: scoped(u, null) ? docs.runs : 0, disposals: all.filter((a) => a.disposal?.status === PENDING).length, payments: docs.payments.filter((p) => scoped(u, p)).length };
    return { rows, cards: { count: live.length, cost: sum('cost'), accumulated: sum('accumulated'), nbv: sum('nbv'), pending: Object.values(pendingBy).reduce((n, x) => n + x, 0), pendingBy }, can: { add: can(u, 'add'), edit: can(u, 'edit') } };
  }
  async options(u: AuthUser) {
    const [centers, equipment, suppliers, linked, opening] = await Promise.all([this.repo.centers(), this.repo.names('equipment'), this.repo.names('ledger.suppliers'), this.repo.linkedEquipment(), this.repo.openingDate()]);
    const taken = new Set(linked.map((l) => l.equipment_id));
    return { categories: CATEGORIES, funds: FUNDS, disposalKinds: DISPOSAL_KINDS, centers: centers.filter((c) => scoped(u, c.projectId)).map((c) => ({ id: c.id, code: c.code, name: c.name, kind: c.kind, account: SIDE_ACCOUNT[sideOf(c.kind)] })),
      equipment: equipment.map((e) => ({ ...e, linked: taken.has(e.id) })), suppliers, openingDate: opening, can: { add: can(u, 'add'), edit: can(u, 'edit') } };
  }
  async get(u: AuthUser, id: string) {
    const a = await this.must(u, id);
    const credit = a.fund === 'credit';
    const [lines, disposals, journal, open, payments] = await Promise.all([this.repo.assetLines(id), this.repo.disposals(id), this.repo.acquisitionJournal(id), credit ? this.payables.one(a.supplier_id!, id) : null, credit ? this.pays.ofAsset(u, id) : []]);
    const names = await this.repo.userNames([a.created_by, a.approved_by, ...disposals.flatMap((d) => [d.created_by, d.approved_by])]);
    return { ...this.view(u, a, open ?? undefined), payments, journal, createdBy: names.get(a.created_by) ?? '', approvedBy: names.get(a.approved_by ?? '') ?? '', lines, disposals: disposals.map((d) => this.disposalView(u, d, names)) };
  }

  // ---------- البطاقة
  private async clean(u: AuthUser, c: Required<Pick<CreateAssetDto, 'category' | 'acquireDate' | 'cost' | 'costCenterId' | 'fund' | 'name'>> & CreateAssetDto, em: Tx, exceptId: string | null, fresh: boolean) {
    const cost = Money.of(c.cost).round(), salvage = Money.of(c.salvage || '0').round(), openingAcc = c.fund === 'opening' ? Money.of(c.openingAccumulated || '0').round() : Money.zero(), od = await this.repo.openingDate(em);
    if (cost.isZero()) throw bad('تكلفة الاقتناء لازم تكون أكبر من صفر', 'BAD_AMOUNT');
    if (!isDate(c.acquireDate)) throw bad('تاريخ الشراء غير صالح', 'BAD_DATES');
    if (salvage.plus(openingAcc).cmp(cost) > 0) throw bad('القيمة التخريدية + مجمع الإهلاك أكبر من تكلفة الأصل', 'BAD_AMOUNT');
    const life = c.lifeMonths ?? null, rate = c.annualRate && !Money.of(c.annualRate).isZero() ? c.annualRate : null;
    if (life != null && rate != null) throw bad('حدد العمر الإنتاجي أو النسبة السنوية — واحدة منهم بس', 'ONE_METHOD');
    if (life == null && rate == null && c.category !== 'buildings') throw bad('حدد العمر الإنتاجي بالشهور أو نسبة الإهلاك السنوية', 'METHOD_REQUIRED');
    if (fresh && od && c.fund !== 'opening' && c.acquireDate < od) throw bad(`تاريخ الشراء قبل الأرصدة الافتتاحية (${dmy(od)}) — سجّله «رصيد افتتاحي»`, 'BEFORE_OPENING');
    if (fresh && od && c.fund === 'opening' && c.acquireDate > od) throw bad(`الأصل اتشترى بعد الأرصدة الافتتاحية (${dmy(od)}) — اختار طريقة السداد`, 'AFTER_OPENING');
    const first = c.fund === 'opening' && od ? monthOf(od) : monthOf(c.acquireDate), from = c.depreciationFrom || first;
    if (from < first) throw bad(`أول شهر إهلاك مايبقاش قبل ${first}`, 'BAD_DATES');
    const center = await this.repo.center(c.costCenterId, em);
    if (!center || !center.active) throw bad('مركز التكلفة غير موجود أو موقوف', 'BAD_CENTER');
    if (!scoped(u, center.project_id)) throw forbid('مركز التكلفة خارج نطاق مشاريعك');
    await this.partyActive.assertActive('project', center.project_id, em);
    const equipment = c.equipmentId || null;
    if (equipment) {
      if (!(await this.repo.exists('equipment', equipment, em))) throw bad('المعدة غير موجودة', 'UNKNOWN_EQUIPMENT');
      const other = await this.repo.equipmentTaken(equipment, exceptId, em);
      if (other) throw conflict(`المعدة مربوطة بالأصل ${other}`, 'EQUIPMENT_LINKED');
    }
    const supplier = c.fund === 'credit' ? c.supplierId || null : null;
    if (fresh && c.fund === 'credit') {
      if (!supplier || !(await this.repo.exists('ledger.suppliers', supplier, em))) throw bad('اختار المورد', 'UNKNOWN_SUPPLIER');
      await this.partyActive.assertActive('supplier', supplier, em);
    }
    const treasury = c.fund === 'treasury' ? (fresh ? await this.treasury(c.treasuryId, em) : c.treasuryId ?? null) : null;
    return { cost, row: { name: c.name.trim(), category: c.category, acquire_date: c.acquireDate, cost: cost.toFixed(), salvage: salvage.toFixed(), life_months: life, annual_rate: rate, depreciation_from: from, opening_accumulated: openingAcc.toFixed(),
      cost_center_id: center.id, project_id: center.project_id, equipment_id: equipment, fund: c.fund, treasury_id: treasury, supplier_id: supplier, reference: c.reference?.trim() || null, notes: c.notes?.trim() || null } };
  }
  async create(u: AuthUser, dto: CreateAssetDto) {
    const id = await this.tx.run(async (em) => {
      const { row, cost } = await this.clean(u, dto, em, null, true);
      await this.funds.assertTreasury(em, row.treasury_id, cost);
      const id = await this.repo.newId(em), code = `FA-${String(await this.numbering.issue(em, 'fixed-asset', ASSET_DOC, id, u.id)).padStart(5, '0')}`;
      await this.repo.insert(em, 'fixed_assets', { id, code, ...row, created_by: u.id });
      await this.repo.addEvent(em, 'fixed-asset.created', id, { id, code, cost: row.cost, fund: row.fund }, u.id);
      return id;
    });
    return this.get(u, id);
  }
  async update(u: AuthUser, id: string, dto: UpdateAssetDto) {
    await this.tx.run(async (em) => {
      const a = await this.must(u, id, em);
      if (![PENDING, REJECTED, ACTIVE].includes(a.status)) throw bad(`الأصل حالته «${a.status}» — مايتعدّلش`, 'NOT_EDITABLE');
      if (a.rev !== dto.rev) throw conflict();
      const active = a.status === ACTIVE, blocked = Object.keys(dto).filter((k) => (dto as unknown as Record<string, unknown>)[k] !== undefined && !OPEN_FIELDS.includes(k));
      if (active && blocked.length) throw conflict('الأصل معتمد — التكلفة والفئة والتاريخ وطريقة السداد مابتتعدّلش. الغِه بسبب وسجّله من جديد', 'POSTED');
      if (active && a.disposal) throw conflict('الأصل عليه بيع أو استبعاد — الغِه الأول', 'HAS_DISPOSAL');
      const cur: CreateAssetDto = { name: a.name, category: a.category, acquireDate: a.acquire_date, cost: a.cost, salvage: a.salvage, lifeMonths: a.life_months, annualRate: a.annual_rate, depreciationFrom: a.depreciation_from, costCenterId: a.cost_center_id,
        equipmentId: a.equipment_id, fund: a.fund, treasuryId: a.treasury_id, supplierId: a.supplier_id, openingAccumulated: a.opening_accumulated, reference: a.reference ?? '', notes: a.notes ?? '' };
      const { rev: _rev, ...patch } = dto, next = { ...cur, ...Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)) } as CreateAssetDto;
      // أول شهر بيتحسب من جديد لو التاريخ أو المصدر اتغيّر ومااتبعتش شهر
      if (!active && !dto.depreciationFrom && (dto.acquireDate || dto.fund)) next.depreciationFrom = undefined;
      const { row, cost } = await this.clean(u, next, em, id, !active);
      if (!active) await this.funds.assertTreasury(em, row.treasury_id, cost);
      await this.repo.update(em, 'fixed_assets', id, { ...row, ...(a.status === REJECTED ? { status: PENDING, reject_reason: null } : {}), updated_by: u.id });
      const before = cur as unknown as Record<string, unknown>;
      await this.repo.addEvent(em, 'fixed-asset.updated', id, { id, code: a.code, changes: Object.fromEntries(Object.entries(patch).filter(([k, v]) => v !== undefined && v !== before[k]).map(([k, v]) => [k, [before[k] ?? null, v]])) }, u.id);
    });
    return this.get(u, id);
  }
  async approve(u: AuthUser, id: string, dto: AssetActionDto) {
    await this.tx.run(async (em) => {
      const a = await this.must(u, id, em);
      assertDecider(u, a, dto.rev, 'يعتمد');
      await this.partyActive.assertActive('supplier', a.supplier_id, em);
      await this.partyActive.assertActive('project', a.project_id, em);
      await this.funds.assertTreasury(em, a.treasury_id, a.cost);
      await this.repo.update(em, 'fixed_assets', id, { status: ACTIVE, approved_by: u.id, approved_at: ISO() });
      await this.repo.addEvent(em, 'fixed-asset.approved', id, { id, code: a.code, by: u.id }, u.id);
      await this.auto.post(em, 'asset-acquisition', id, u);
    });
    return this.get(u, id);
  }
  async reject(u: AuthUser, id: string, dto: AssetActionDto) {
    const reason = reasonOf(dto.reason, 'سبب الرفض');
    await this.tx.run(async (em) => {
      const a = await this.must(u, id, em);
      assertDecider(u, a, dto.rev, 'يرفض');
      await this.repo.update(em, 'fixed_assets', id, { status: REJECTED, reject_reason: reason });
      await this.repo.addEvent(em, 'fixed-asset.rejected', id, { id, code: a.code, reason }, u.id);
    });
    return this.get(u, id);
  }
  async cancel(u: AuthUser, id: string, dto: AssetActionDto) {
    const reason = reasonOf(dto.reason, 'سبب الإلغاء');
    await this.tx.run(async (em) => {
      await this.repo.lock(em);
      const a = await this.must(u, id, em);
      if (![PENDING, REJECTED, ACTIVE].includes(a.status)) throw bad(`الأصل حالته «${a.status}»`, 'NOT_LIVE');
      if (a.rev !== dto.rev) throw conflict();
      if (a.status === ACTIVE && !u.docActions?.cancel) throw forbid('إلغاء أصل معتمد محتاج صلاحية «إلغاء»');
      if (a.last_month) throw conflict('الأصل اتشغّل له إهلاك — الغِ تشغيلات الإهلاك الأول، أو سجّل بيع/استبعاد', 'HAS_DEPRECIATION');
      if (a.disposal) throw conflict('الأصل عليه بيع أو استبعاد — الغِه الأول', 'HAS_DISPOSAL');
      if (await this.repo.hasPayments(id, em)) throw conflict('الأصل عليه سداد للمورد — الغِ السداد الأول', 'HAS_PAYMENTS');
      await this.repo.update(em, 'fixed_assets', id, { status: CANCELLED, cancel_reason: reason });
      await this.numbering.cancel(em, ASSET_DOC, id, u.id, reason);
      await this.repo.addEvent(em, 'fixed-asset.cancelled', id, { id, code: a.code, reason }, u.id);
      await this.auto.reverse(em, 'asset-acquisition', id, u, reason);
    });
    return this.get(u, id);
  }

  // ---------- البيع والاستبعاد
  /** مجمع الإهلاك لحد شهر الخروج — لازم كل الشهور اللي قبله تكون اتشغّلت واتعتمدت، ومفيش قسط لشهر الخروج أو بعده */
  private async ready(a: AssetRow, date: string, em?: Tx): Promise<Money> {
    if (!isDate(date)) throw bad('التاريخ غير صالح', 'BAD_DATES');
    const od = await this.repo.openingDate(em), month = monthOf(date);
    if (date < a.acquire_date) throw bad('تاريخ الخروج قبل تاريخ الشراء', 'BAD_DATES');
    if (od && date < od) throw bad(`التاريخ قبل الأرصدة الافتتاحية (${dmy(od)})`, 'BEFORE_OPENING');
    if (!Money.of(a.dep_pending).isZero()) throw conflict('للأصل إهلاك بانتظار الاعتماد — اعتمده أو ارفضه الأول', 'DEPRECIATION_PENDING');
    if (a.last_month && a.last_month >= month) throw conflict(`إهلاك ${a.last_month} متشغّل للأصل — تاريخ الخروج لازم يكون بعده`, 'DEPRECIATION_AHEAD');
    const due = installments(depOf(a), (await this.repo.liveMonths(em, a.id)).get(a.id) ?? new Map(), addMonths(month, -1), od ? monthOf(od) : null);
    if (due.length) throw conflict(`شغّل إهلاك ${due.length === 1 ? 'شهر' : 'الشهور'} ${due.map((d) => d.month).slice(0, 6).join('، ')} الأول`, 'DEPRECIATION_DUE');
    return Money.of(a.opening_accumulated).plus(a.depreciated);
  }
  private result(cost: string, accumulated: Money, proceeds: Money) {
    const nbv = Money.of(cost).minus(accumulated), diff = proceeds.minus(nbv);
    return { cost, accumulated: accumulated.toFixed(), nbv: nbv.toFixed(), proceeds: proceeds.toFixed(), gain: diff.max0().toFixed(), loss: diff.neg().max0().toFixed() };
  }
  async disposalPreview(u: AuthUser, id: string, q: DisposalQuery) {
    const a = await this.must(u, id);
    if (a.status !== ACTIVE) throw bad('الأصل مش نشط', 'NOT_ACTIVE');
    return this.result(a.cost, await this.ready(a, q.date), Money.of(q.proceeds || '0').round());
  }
  private disposalView(u: AuthUser, d: DisposalRow, names: Map<string, string>) {
    const decide = d.status === PENDING && d.created_by !== u.id;
    return { id: d.id, code: d.code, kind: d.kind, date: d.disposal_date, treasuryName: d.treasury_name, buyer: d.buyer, reason: d.reason, status: d.status, rev: d.rev, journal: d.journal, rejectReason: d.reject_reason, cancelReason: d.cancel_reason,
      createdBy: names.get(d.created_by) ?? '', approvedBy: names.get(d.approved_by ?? '') ?? '', ...this.result(d.cost, Money.of(d.accumulated), Money.of(d.proceeds)),
      can: { approve: decide && !!u.docActions?.approve, reject: decide && !!u.docActions?.reject, cancel: can(u, 'edit') && (d.status === PENDING || (d.status === APPROVED && !!u.docActions?.cancel)) } };
  }
  async dispose(u: AuthUser, id: string, dto: DisposalDto) {
    const proceeds = Money.of(dto.proceeds || '0').round(), sale = dto.kind === 'بيع';
    if (sale && proceeds.isZero()) throw bad('اكتب مبلغ البيع — لو مفيش متحصل اختار «استبعاد»', 'BAD_AMOUNT');
    if (!sale && (dto.reason || '').trim().length < 3) throw bad('سبب الاستبعاد إلزامي', 'REASON_REQUIRED');
    await this.tx.run(async (em) => {
      await this.repo.lock(em);
      const a = await this.must(u, id, em);
      if (a.status !== ACTIVE) throw bad('الأصل مش نشط', 'NOT_ACTIVE');
      if (a.rev !== dto.rev) throw conflict();
      if (a.disposal) throw conflict('الأصل عليه بيع أو استبعاد بالفعل', 'HAS_DISPOSAL');
      const accumulated = await this.ready(a, dto.date, em), treasury = proceeds.isZero() ? null : await this.treasury(dto.treasuryId, em);
      const did = await this.repo.newId(em), y = dto.date.slice(0, 4), code = `DS-${y}-${String(await this.numbering.issue(em, `asset-disposal:${y}`, DISPOSAL_DOC, did, u.id)).padStart(5, '0')}`;
      await this.repo.insert(em, 'fixed_asset_disposals', { id: did, code, asset_id: id, kind: dto.kind, disposal_date: dto.date, proceeds: proceeds.toFixed(), treasury_id: treasury, buyer: dto.buyer?.trim() || null, reason: dto.reason?.trim() || null,
        cost: a.cost, accumulated: accumulated.toFixed(), created_by: u.id });
      await this.repo.addEvent(em, 'fixed-asset.disposal-created', id, { id, code: a.code, disposal: code, kind: dto.kind, proceeds: proceeds.toFixed() }, u.id);
    });
    return this.get(u, id);
  }
  private async mustDisposal(u: AuthUser, id: string, em: Tx) {
    await this.repo.lock(em);
    const d = await this.repo.disposal(id, em);
    if (!d) throw notFound('حركة الاستبعاد غير موجودة');
    return { d, a: await this.must(u, d.asset_id, em) };
  }
  async approveDisposal(u: AuthUser, id: string, dto: AssetActionDto) {
    const assetId = await this.tx.run(async (em) => {
      const { d, a } = await this.mustDisposal(u, id, em);
      assertDecider(u, d, dto.rev, 'يعتمد');
      const accumulated = await this.ready(a, d.disposal_date, em);
      await this.repo.update(em, 'fixed_asset_disposals', id, { status: APPROVED, accumulated: accumulated.toFixed(), cost: a.cost, approved_by: u.id, approved_at: ISO() });
      await this.repo.update(em, 'fixed_assets', a.id, { status: d.kind === 'بيع' ? SOLD : SCRAPPED });
      await this.repo.addEvent(em, 'fixed-asset.disposal-approved', a.id, { id: a.id, code: a.code, disposal: d.code, by: u.id }, u.id);
      await this.auto.post(em, 'asset-disposal', id, u);
      return a.id;
    });
    return this.get(u, assetId);
  }
  async rejectDisposal(u: AuthUser, id: string, dto: AssetActionDto) {
    const reason = reasonOf(dto.reason, 'سبب الرفض');
    const assetId = await this.tx.run(async (em) => {
      const { d, a } = await this.mustDisposal(u, id, em);
      assertDecider(u, d, dto.rev, 'يرفض');
      await this.closeDisposal(em, u, d, a, REJECTED, { reject_reason: reason }, reason);
      return a.id;
    });
    return this.get(u, assetId);
  }
  /** إلغاء حركة معتمدة: القيد بيتعكس والأصل بيرجع نشط */
  async cancelDisposal(u: AuthUser, id: string, dto: AssetActionDto) {
    const reason = reasonOf(dto.reason, 'سبب الإلغاء');
    const assetId = await this.tx.run(async (em) => {
      const { d, a } = await this.mustDisposal(u, id, em);
      if (d.status !== PENDING && d.status !== APPROVED) throw bad('الحركة مقفولة قبل كده', 'NOT_LIVE');
      if (d.rev !== dto.rev) throw conflict();
      if (d.status === APPROVED) {
        if (!u.docActions?.cancel) throw forbid('إلغاء حركة معتمدة محتاج صلاحية «إلغاء»');
        const other = a.equipment_id ? await this.repo.equipmentTaken(a.equipment_id, a.id, em) : null;
        if (other) throw conflict(`المعدة اتربطت بالأصل ${other} — فك الربط الأول`, 'EQUIPMENT_LINKED');
        await this.repo.update(em, 'fixed_assets', a.id, { status: ACTIVE });
      }
      await this.closeDisposal(em, u, d, a, CANCELLED, { cancel_reason: reason }, reason);
      await this.auto.reverse(em, 'asset-disposal', id, u, reason);
      return a.id;
    });
    return this.get(u, assetId);
  }
  private async closeDisposal(em: Tx, u: AuthUser, d: DisposalRow, a: AssetRow, status: string, set: Record<string, unknown>, reason: string) {
    await this.repo.update(em, 'fixed_asset_disposals', d.id, { status, ...set });
    await this.numbering.cancel(em, DISPOSAL_DOC, d.id, u.id, reason);
    await this.repo.addEvent(em, status === REJECTED ? 'fixed-asset.disposal-rejected' : 'fixed-asset.disposal-cancelled', a.id, { id: a.id, code: a.code, disposal: d.code, reason }, u.id);
  }
}
