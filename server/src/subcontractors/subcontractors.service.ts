import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, OnModuleInit, UnprocessableEntityException } from '@nestjs/common';
import type { Request } from 'express';
import { ApprovalsService } from '../approvals/approvals.service';
import { AuditService } from '../audit/audit.service';
import type { AuthUser } from '../auth/auth.types';
import { hasPagePermission } from '../authz/effective-permissions';
import { Money } from '../common/money';
import { TransactionRunner } from '../common/transaction';
import { AutoPostingService } from '../gl/auto-posting.service';
import { SubledgerService } from '../gl/subledger.service';
import { FundsService } from '../gl/funds.service';
import { GlService } from '../gl/gl.service';
import { CHEQUE } from '../gl/payment-lines';
import { paymentTerms } from '../gl/payment-terms';
import { TaxesService } from '../finance-rules/taxes.service';
import { NumberingService } from '../numbering/numbering.service';
import { computeExtract, CONTRACT_MOVES, overContract } from './subcontractors-rules';
import { CancelExtractDto, ContractItemDto, CreateExtractDto, CreatePartyDto, CreateSubContractDto, CreateSubPaymentDto, ExtractLineDto, SubContractStatusDto, UpdateExtractDto, UpdatePartyDto, UpdateSubContractDto } from './subcontractors.dto';
import { PAGE } from './subcontractors.guards';
import { CertRow, ContractRow, ItemRow, PartyRow, PaymentRow, SubcontractorsRepository, Tx } from './subcontractors.repository';

export const SUB_CERT_DOC_TYPE = 'subcontractor-certificate';
export const SUB_PAY_DOC_TYPE = 'subcontractor-payment';
const FINAL: Record<string, string> = { Approved: 'معتمد', Rejected: 'مرفوض', Returned: 'مسودة', Cancelled: 'ملغي', Withdrawn: 'مسودة' };
const SUB_PAY_LABELS: Record<PaymentRow['kind'], string> = { pay: 'سداد', retention: 'رد محتجز', refund: 'استرداد' };
const OPEN = ['مسودة', 'قيد الاعتماد'];
const LIVE = [...OPEN, 'معتمد'];
const err = (s: number, code: string, message: string) => ({ statusCode: s, code, message });
const pct = (v: string | undefined, d = '0') => Money.of(v ?? d).round().toFixed();
const year = () => new Date().getUTCFullYear();
const pad = (n: number) => String(n).padStart(5, '0');
interface SubOpening { due: Money; retention: Money }
const NO_OPENING: SubOpening = { due: Money.zero(), retention: Money.zero() };
/** أرصدة مقاول من مستخلصاته المعتمدة ودفعاته السارية ناقص اللي رجّعه منها (الشيك اللي ارتدّ مش سداد)، ورصيده الافتتاحي المرحَّل (اللي مالوش مستند) */
function balances(certs: CertRow[], payments: PaymentRow[], materialValues: string[] = [], opening: SubOpening = NO_OPENING) {
  const ok = certs.filter((c) => c.status === 'معتمد');
  const live = payments.filter((p) => p.status === 'سارية' && !p.bounced_on);
  const total = (xs: string[]) => Money.sum(xs);
  const payable = total(ok.map((c) => c.payable)), retention = total(ok.map((c) => c.retention_amount));
  const of = (kind: PaymentRow['kind']) => total(live.filter((p) => p.kind === kind).map((p) => p.amount));
  const paid = of('pay').minus(of('refund')), returned = of('retention');
  const materials = total(materialValues);
  return { payable, paid, materials, due: payable.plus(opening.due).minus(paid).minus(materials), retention, returned, retentionDue: retention.plus(opening.retention).minus(returned) };
}
const fixed = (b: ReturnType<typeof balances>) => Object.fromEntries(Object.entries(b).map(([k, v]) => [k, v.toFixed()])) as Record<keyof ReturnType<typeof balances>, string>;

/** مقاولي الباطن — المعتمد مابيتعدّلش، والاعتماد من محرك الاعتمادات بفصل المهام */
@Injectable()
export class SubcontractorsService implements OnModuleInit {
  constructor(private readonly repo: SubcontractorsRepository, private readonly tx: TransactionRunner, private readonly numbering: NumberingService,
    private readonly approvals: ApprovalsService, private readonly audit: AuditService,
    private readonly gl: GlService, private readonly taxes: TaxesService, private readonly funds: FundsService, private readonly auto: AutoPostingService, private readonly subledger: SubledgerService) {}

  /** الرصيد الافتتاحي لكل مقاول من القيد الافتتاحي المرحَّل */
  private async openings(em?: Tx): Promise<Map<string, SubOpening>> {
    const rows = await this.subledger.postedOpenings('subcontractor', em);
    return new Map(rows.map((r) => [r.partyId, { due: r.keys.get('ap.subcontractors') ?? Money.zero(), retention: r.keys.get('ap.retention') ?? Money.zero() }]));
  }

  private static readonly VAT_CODES = ['VAT-CONSTR-NEW', 'VAT-CONSTR-TRANS', 'SCH-CONSTR'];
  /** النسب المعتمدة السارية على تاريخ المستخلص (ق.م حسب تاريخ العقد، والخصم تحت الحساب) — null لو مفيش */
  private async engine(contract: ContractRow, date: string, em?: Tx) {
    const vat = await this.taxes.effectivePct('subcontractor-certificate', date, SubcontractorsService.VAT_CODES, { contractDate: contract.contract_date }, em);
    const wht = await this.taxes.effectivePct('subcontractor-certificate', date, ['WHT-CONTR'], undefined, em);
    const options = await this.taxes.options('subcontractor-certificate', date, { contractDate: contract.contract_date }, em);
    const list = (a: { pct: string }[], x: { pct: string } | null) => [...a.map((s) => s.pct), ...(x ? [x.pct] : [])];
    return { vat, wht, options, approved: { vat: list(options.vat, vat), wht: list(options.wht, wht) } };
  }
  async taxSuggestion(u: AuthUser, contractId: string, date: string) {
    const contract = await this.mustContract(u, contractId);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '')) throw new BadRequestException(err(400, 'BAD_DATE', 'التاريخ مش صح'));
    const e = await this.engine(contract, date);
    return { vatPct: e.vat?.pct ?? null, vatCode: e.vat?.code ?? null, whtPct: e.wht?.pct ?? null, whtCode: e.wht?.code ?? null, vatOptions: e.options.vat, whtOptions: e.options.wht };
  }

  onModuleInit() {
    this.approvals.beforeFinalApprove(SUB_CERT_DOC_TYPE, async (em, id) => { const c = await this.repo.get<CertRow>('subcontractor_certificates', id, em); if (c) await this.auto.assertPeriodOpen(em!, 'subcontractor-certificate', String(c.cert_date).slice(0, 10)); });
    this.approvals.onFinalStatus(SUB_CERT_DOC_TYPE, async (e) => {
      const to = FINAL[e.status]; if (!to) return;
      const approved = await this.tx.run(async (em) => {
        const c = await this.repo.get<CertRow>('subcontractor_certificates', e.documentId, em, true);
        if (!c || c.approval_request_id !== e.requestId || c.status !== 'قيد الاعتماد') return null;
        await this.repo.update(em, 'subcontractor_certificates', c.id, {
          status: to,
          ...(to === 'معتمد' ? { approved_at: new Date(), approved_by: e.actor.id } : {}),
          ...(to === 'ملغي' ? { cancel_reason: 'ألغي من مسار الاعتماد' } : {}),
        });
        if (to === 'معتمد') await this.auto.post(em, 'subcontractor-certificate', c.id, e.actor);
        if (to === 'ملغي') await this.numbering.cancel(em, SUB_CERT_DOC_TYPE, c.id, e.actor.id, 'ألغي من مسار الاعتماد');
        return to === 'معتمد' ? c : null;
      });
      // سجل التدقيق بيكتب باتصال لوحده، فبعد ما المعاملة تخلص
      if (approved) await this.audit.record({ action: 'subcontractor-certificate.approved', userId: e.actor.id, username: e.actor.username, entity: 'subcontractor_certificates', entityId: approved.id, details: { payable: approved.payable } });
    });
  }

  private inScope(u: AuthUser, projectId: string) { return u.role === 'admin' || !u.projectScope || u.projectScope.includes(projectId); }
  private log(u: AuthUser, action: string, entity: string, entityId: string, details: Record<string, unknown>, req: Request) {
    return this.audit.record({ action, userId: u.id, username: u.username, entity, entityId, details, req });
  }
  private stale(rev: number, current: number) { if (rev !== current) throw new ConflictException(err(409, 'CONFLICT', 'السجل اتعدّل من حد تاني — حدّث الصفحة')); }

  async options(u: AuthUser) {
    const can = (a: 'add' | 'edit') => u.permissions.manageUsers || hasPagePermission(u.permissions, PAGE, a);
    return { projects: (await this.repo.projects()).filter((p) => this.inScope(u, p.id)), can: { add: can('add'), edit: can('edit') } };
  }

  // ---------- السجل
  private partyDto(p: PartyRow) { return { id: p.id, code: p.code, name: p.name, specialty: p.specialty, phone: p.phone, address: p.address, taxId: p.tax_id, notes: p.notes, active: p.active, rev: p.rev }; }
  async parties(u: AuthUser) {
    const [parties, contracts, certs, payments, mats, openings] = await Promise.all([this.repo.parties(), this.repo.contracts(), this.repo.certificates(), this.repo.payments(), this.repo.materials(), this.openings()]);
    return parties.map((p) => {
      const all = certs.filter((c) => c.subcontractor_id === p.id);
      const mine = all.filter((c) => this.inScope(u, c.project_id));
      const b = fixed(balances(mine, payments.filter((x) => x.subcontractor_id === p.id), mats.filter((m) => m.subcontractor_id === p.id).map((m) => m.value), openings.get(p.id)));
      const works = Money.sum(mine.filter((c) => c.status === 'معتمد').map((c) => c.works)).toFixed();
      const value = contracts.filter((c) => c.subcontractor_id === p.id && ['ساري', 'منتهي'].includes(c.status) && this.inScope(u, c.project_id)).map((c) => c.total_value);
      // الدفعات على مستوى المقاول — اللي مش شايف كل مشروعاته مايشوفش أرصدة السداد
      const full = mine.length === all.length;
      return { ...this.partyDto(p), contractsValue: Money.sum(value).toFixed(), works, retention: b.retention, payable: b.payable,
        paid: full ? b.paid : null, materials: full ? b.materials : null, due: full ? b.due : null, returned: full ? b.returned : null, retentionDue: full ? b.retentionDue : null };
    });
  }
  private async mustParty(id: string, em?: Tx, lock = false): Promise<PartyRow> {
    const p = await this.repo.get<PartyRow>('subcontractors', id, em, lock);
    if (!p) throw new NotFoundException(err(404, 'NOT_FOUND', 'المقاول غير موجود'));
    return p;
  }
  private async uniqueName(name: string, exceptId: string | null, em: Tx) {
    if (await this.repo.nameTaken(name, exceptId, em)) throw new ConflictException(err(409, 'NAME_EXISTS', 'المقاول مسجّل بنفس الاسم'));
  }
  async createParty(u: AuthUser, dto: CreatePartyDto, req: Request) {
    const id = await this.tx.run(async (em) => {
      await this.uniqueName(dto.name, null, em);
      const id = await this.repo.newId(em);
      const n = await this.numbering.issue(em, 'subcontractor', 'subcontractor', id, u.id);
      await this.repo.insert(em, 'subcontractors', { id, code: `SUB-${pad(n)}`, name: dto.name.trim(), specialty: dto.specialty ?? null, phone: dto.phone ?? null, address: dto.address ?? null, tax_id: dto.taxId ?? null, notes: dto.notes ?? null, created_by: u.id });
      return id;
    });
    await this.log(u, 'subcontractor.create', 'subcontractors', id, { name: dto.name }, req);
    return this.partyDto(await this.mustParty(id));
  }
  async updateParty(u: AuthUser, id: string, dto: UpdatePartyDto, req: Request) {
    await this.tx.run(async (em) => {
      const p = await this.mustParty(id, em, true);
      this.stale(dto.rev, p.rev);
      if (dto.name) await this.uniqueName(dto.name, id, em);
      await this.repo.update(em, 'subcontractors', id, { name: dto.name?.trim() ?? p.name, specialty: dto.specialty ?? p.specialty, phone: dto.phone ?? p.phone, address: dto.address ?? p.address, tax_id: dto.taxId ?? p.tax_id, notes: dto.notes ?? p.notes, active: dto.active ?? p.active });
    });
    await this.log(u, 'subcontractor.update', 'subcontractors', id, { changes: { ...dto } }, req);
    return this.partyDto(await this.mustParty(id));
  }

  // ---------- العقود
  private contractDto(c: ContractRow) {
    return { id: c.id, code: c.code, subcontractorId: c.subcontractor_id, projectId: c.project_id, title: c.title, contractDate: c.contract_date, retentionPct: c.retention_pct, totalValue: c.total_value, notes: c.notes, status: c.status, rev: c.rev };
  }
  private itemDto(i: ItemRow) { return { id: i.id, no: i.item_no, description: i.description, unit: i.unit, qty: i.qty, price: i.price, executed: i.executed, remaining: Money.of(i.qty).minus(i.executed).toFixed(5) }; }
  private async mustContract(u: AuthUser, id: string, em?: Tx, lock = false): Promise<ContractRow> {
    const c = await this.repo.get<ContractRow>('subcontractor_contracts', id, em, lock);
    if (!c || !this.inScope(u, c.project_id)) throw new NotFoundException(err(404, 'NOT_FOUND', 'العقد غير موجود'));
    return c;
  }
  async contracts(u: AuthUser, subcontractorId?: string) { return (await this.repo.contracts(subcontractorId)).filter((c) => this.inScope(u, c.project_id)).map((c) => this.contractDto(c)); }
  async contract(u: AuthUser, id: string) {
    const c = await this.mustContract(u, id);
    return { ...this.contractDto(c), items: (await this.repo.items(id)).map((i) => this.itemDto(i)) };
  }
  private async writeItems(em: Tx, contractId: string, items: ContractItemDto[]): Promise<string> {
    let no = 0; const values: Money[] = [];
    for (const i of items) {
      if (Money.of(i.qty).cmp('0') <= 0) throw new BadRequestException(err(400, 'BAD_QTY', 'كمية البند لازم تكون أكبر من صفر'));
      values.push(Money.of(i.qty).times(i.price).round());
      await this.repo.insert(em, 'subcontractor_contract_items', { contract_id: contractId, item_no: ++no, description: i.description.trim(), unit: i.unit.trim(), qty: i.qty, price: Money.of(i.price).round().toFixed() });
    }
    return Money.sum(values).toFixed();
  }
  async createContract(u: AuthUser, dto: CreateSubContractDto, req: Request) {
    const party = await this.mustParty(dto.subcontractorId);
    if (!party.active) throw new ConflictException(err(409, 'PARTY_INACTIVE', 'المقاول موقوف'));
    if (!this.inScope(u, dto.projectId) || !(await this.repo.projects()).some((p) => p.id === dto.projectId)) throw new NotFoundException(err(404, 'NOT_FOUND', 'المشروع غير موجود'));
    const id = await this.tx.run(async (em) => {
      const id = await this.repo.newId(em); const y = year();
      const n = await this.numbering.issue(em, `subcontractor-contract:${y}`, 'subcontractor-contract', id, u.id);
      await this.repo.insert(em, 'subcontractor_contracts', { id, code: `SC-${y}-${pad(n)}`, subcontractor_id: dto.subcontractorId, project_id: dto.projectId, title: dto.title.trim(), contract_date: dto.contractDate, retention_pct: pct(dto.retentionPct), notes: dto.notes ?? null, created_by: u.id });
      const total = await this.writeItems(em, id, dto.items);
      await this.repo.update(em, 'subcontractor_contracts', id, { total_value: total });
      return id;
    });
    await this.log(u, 'subcontractor-contract.create', 'subcontractor_contracts', id, { subcontractorId: dto.subcontractorId, projectId: dto.projectId }, req);
    return this.contract(u, id);
  }
  async updateContract(u: AuthUser, id: string, dto: UpdateSubContractDto, req: Request) {
    const before = await this.contract(u, id);
    await this.tx.run(async (em) => {
      const c = await this.mustContract(u, id, em, true);
      this.stale(dto.rev, c.rev);
      if (!['مسودة', 'ساري'].includes(c.status)) throw new ConflictException(err(409, 'CONTRACT_CLOSED', `العقد حالته «${c.status}»`));
      if ((dto.items || dto.retentionPct) && await this.repo.countCerts(id, LIVE, em)) throw new ConflictException(err(409, 'LOCKED', 'العقد عليه مستخلصات — البنود والنسبة ماتتعدلش'));
      let total = c.total_value;
      if (dto.items) { await this.repo.retireItems(em, id); total = await this.writeItems(em, id, dto.items); }
      await this.repo.update(em, 'subcontractor_contracts', id, { title: dto.title?.trim() ?? c.title, contract_date: dto.contractDate ?? c.contract_date, retention_pct: pct(dto.retentionPct, c.retention_pct), notes: dto.notes ?? c.notes, total_value: total });
    });
    await this.log(u, 'subcontractor-contract.update', 'subcontractor_contracts', id, { before, changes: { ...dto } }, req);
    return this.contract(u, id);
  }
  async setStatus(u: AuthUser, id: string, dto: SubContractStatusDto, req: Request) {
    const from = await this.tx.run(async (em) => {
      const c = await this.mustContract(u, id, em, true);
      this.stale(dto.rev, c.rev);
      if (!CONTRACT_MOVES[c.status].includes(dto.status)) throw new ConflictException(err(409, 'BAD_TRANSITION', `مينفعش من «${c.status}» إلى «${dto.status}»`));
      if (dto.status === 'ملغي' && await this.repo.countCerts(id, LIVE, em)) throw new ConflictException(err(409, 'LOCKED', 'العقد عليه مستخلصات — ألغها الأول'));
      await this.repo.update(em, 'subcontractor_contracts', id, { status: dto.status });
      return c.status;
    });
    await this.log(u, 'subcontractor-contract.status', 'subcontractor_contracts', id, { from, to: dto.status }, req);
    return this.contract(u, id);
  }

  // ---------- المستخلصات
  private certDto(c: CertRow) {
    return { id: c.id, code: c.code, contractId: c.contract_id, subcontractorId: c.subcontractor_id, projectId: c.project_id, certNo: c.cert_no, certDate: c.cert_date, retentionPct: c.retention_pct, withholdingPct: c.withholding_pct,
      vatPct: c.vat_pct, taxUnapproved: c.tax_unapproved, works: c.works, retentionAmount: c.retention_amount, withholdingAmount: c.withholding_amount, vatAmount: c.vat_amount, payable: c.payable, status: c.status,
      cancelReason: c.cancel_reason, approvalRequestId: c.approval_request_id, notes: c.notes, rev: c.rev, createdBy: c.created_by };
  }
  private async mustCert(u: AuthUser, id: string, em?: Tx, lock = false): Promise<CertRow> {
    const c = await this.repo.get<CertRow>('subcontractor_certificates', id, em, lock);
    if (!c || !this.inScope(u, c.project_id)) throw new NotFoundException(err(404, 'NOT_FOUND', 'المستخلص غير موجود'));
    return c;
  }
  async certificates(u: AuthUser, contractId?: string) { return (await this.repo.certificates(contractId)).filter((c) => this.inScope(u, c.project_id)).map((c) => this.certDto(c)); }
  async certificate(u: AuthUser, id: string) {
    const c = await this.mustCert(u, id);
    const lines = (await this.repo.lines(id)).map((l) => ({ itemId: l.item_id, no: l.item_no, description: l.description, unit: l.unit, contractQty: l.contract_qty, previous: l.previous, qty: l.qty,
      remaining: Money.of(l.contract_qty).minus(l.previous).minus(l.qty).toFixed(5), price: l.price, value: l.value }));
    return { ...this.certDto(c), lines };
  }
  /** الكميات على بنود العقد ← سطور محسوبة وإجماليات (بيرفض تعدي كمية العقد) */
  private async build(em: Tx, contract: ContractRow, input: ExtractLineDto[], whtPct: string, vatPct: string, approved: { vat: string[]; wht: string[] }) {
    const items = await this.repo.items(contract.id, em);
    const lines: { item: ItemRow; qty: string }[] = [];
    for (const l of input) {
      const item = items.find((i) => i.id === l.itemId);
      if (!item || lines.some((x) => x.item.id === l.itemId)) throw new BadRequestException(err(400, 'BAD_ITEM', 'بند مش في العقد أو مكرر'));
      if (Money.of(l.qty).isZero()) continue;
      if (overContract(item.qty, item.executed, l.qty)) throw new UnprocessableEntityException(err(422, 'OVER_CONTRACT', `البند «${item.description}»: المتبقي ${Money.of(item.qty).minus(item.executed).toFixed(5)}`));
      lines.push({ item, qty: l.qty });
    }
    const out = computeExtract(lines.map((l) => ({ qty: l.qty, price: l.item.price })), contract.retention_pct, whtPct, vatPct, approved);
    if (Money.of(out.works).isZero()) throw new UnprocessableEntityException(err(422, 'EMPTY', 'المستخلص من غير أعمال'));
    return { out, rows: lines.map((l, i) => ({ item_id: l.item.id, qty: l.qty, price: l.item.price, value: out.lineValues[i] })) };
  }
  private totals(o: ReturnType<typeof computeExtract>) {
    return { works: o.works, retention_amount: o.retentionAmount, withholding_amount: o.withholdingAmount, vat_amount: o.vatAmount, payable: o.payable, tax_unapproved: o.taxUnapproved };
  }
  private async writeLines(em: Tx, certificateId: string, rows: Record<string, unknown>[]) {
    for (const r of rows) await this.repo.insert(em, 'subcontractor_certificate_lines', { certificate_id: certificateId, ...r });
  }
  async createExtract(u: AuthUser, dto: CreateExtractDto, req: Request) {
    const id = await this.tx.run(async (em) => {
      const contract = await this.mustContract(u, dto.contractId, em, true);
      if (contract.status !== 'ساري') throw new ConflictException(err(409, 'CONTRACT_CLOSED', `العقد حالته «${contract.status}»`));
      if (await this.repo.countCerts(contract.id, OPEN, em)) throw new ConflictException(err(409, 'OPEN_CERTIFICATE', 'فيه مستخلص مفتوح للعقد ده — اعتمده أو ألغه الأول'));
      await this.auto.assertAfterOpening(em, dto.certDate);
      const eng = await this.engine(contract, dto.certDate, em);
      const wht = pct(dto.withholdingPct), vat = pct(dto.vatPct, eng.vat?.pct ?? '0');
      const { out, rows } = await this.build(em, contract, dto.lines, wht, vat, eng.approved);
      const id = await this.repo.newId(em); const y = year();
      const n = await this.numbering.issue(em, `${SUB_CERT_DOC_TYPE}:${y}`, SUB_CERT_DOC_TYPE, id, u.id);
      await this.repo.insert(em, 'subcontractor_certificates', { id, code: `SCC-${y}-${pad(n)}`, contract_id: contract.id, subcontractor_id: contract.subcontractor_id, project_id: contract.project_id,
        cert_no: await this.repo.nextNo(em, contract.id), cert_date: dto.certDate, retention_pct: contract.retention_pct, withholding_pct: wht, vat_pct: vat, ...this.totals(out), notes: dto.notes ?? null, created_by: u.id });
      await this.writeLines(em, id, rows);
      return id;
    });
    await this.log(u, 'subcontractor-certificate.create', 'subcontractor_certificates', id, { contractId: dto.contractId }, req);
    return this.certificate(u, id);
  }
  async updateExtract(u: AuthUser, id: string, dto: UpdateExtractDto, req: Request) {
    const before = await this.certificate(u, id);
    if (before.createdBy !== u.id) throw new ForbiddenException(err(403, 'FORBIDDEN', 'التعديل لمنشئ المستخلص'));
    await this.tx.run(async (em) => {
      const c = await this.mustCert(u, id, em, true);
      this.stale(dto.rev, c.rev);
      if (c.status !== 'مسودة') throw new ConflictException(err(409, 'IMMUTABLE', 'المستخلص مابيتعدّلش بعد الإرسال'));
      const contract = await this.mustContract(u, c.contract_id, em, true);
      await this.auto.assertAfterOpening(em, dto.certDate ?? String(c.cert_date).slice(0, 10));
      const eng = await this.engine(contract, dto.certDate ?? String(c.cert_date).slice(0, 10), em);
      const wht = pct(dto.withholdingPct, c.withholding_pct), vat = pct(dto.vatPct, c.vat_pct);
      const input = dto.lines ?? before.lines.map((l) => ({ itemId: l.itemId, qty: l.qty }));
      const { out, rows } = await this.build(em, contract, input, wht, vat, eng.approved);
      await this.repo.clearLines(em, id); // سطور مسودة بس
      await this.writeLines(em, id, rows);
      await this.repo.update(em, 'subcontractor_certificates', id, { cert_date: dto.certDate ?? c.cert_date, withholding_pct: wht, vat_pct: vat, notes: dto.notes ?? c.notes, ...this.totals(out) });
    });
    await this.log(u, 'subcontractor-certificate.update', 'subcontractor_certificates', id, { before, changes: { ...dto } }, req);
    return this.certificate(u, id);
  }
  async submit(u: AuthUser, id: string, req: Request) {
    const c = await this.mustCert(u, id);
    if (c.created_by !== u.id) throw new ForbiddenException(err(403, 'FORBIDDEN', 'الإرسال لمنشئ المستخلص'));
    if (c.status !== 'مسودة') throw new ConflictException(err(409, 'NOT_DRAFT', `المستخلص حالته «${c.status}»`));
    await this.auto.assertAfterOpening(undefined, String(c.cert_date).slice(0, 10));
    const r = await this.approvals.submit({ documentType: SUB_CERT_DOC_TYPE, documentId: id, amount: c.works }, u, req);
    await this.tx.run((em) => this.repo.update(em, 'subcontractor_certificates', id, { status: 'قيد الاعتماد', approval_request_id: r.id }));
    await this.log(u, 'subcontractor-certificate.submit', 'subcontractor_certificates', id, { requestId: r.id }, req);
    return this.certificate(u, id);
  }
  async cancel(u: AuthUser, id: string, dto: CancelExtractDto, req: Request) {
    if (!dto.reason?.trim()) throw new BadRequestException(err(400, 'REASON_REQUIRED', 'سبب الإلغاء إلزامي'));
    const c = await this.mustCert(u, id);
    if (c.created_by !== u.id && !u.permissions.manageUsers) throw new ForbiddenException(err(403, 'FORBIDDEN', 'الإلغاء للمنشئ أو المدير'));
    if (['ملغي', 'مرفوض'].includes(c.status)) throw new ConflictException(err(409, 'NOT_CANCELLABLE', `المستخلص ${c.status}`));
    this.stale(dto.rev, c.rev);
    if (c.status === 'قيد الاعتماد' && c.approval_request_id) await this.approvals.close(c.approval_request_id, 'cancel', dto.reason, u, req);
    await this.tx.run(async (em) => {
      // قفل المقاول بيمنع دفعة تدخل في نص الفحص
      await this.mustParty(c.subcontractor_id, em, true);
      const cur = await this.mustCert(u, id, em, true);
      if (cur.status === 'معتمد') {
        await this.auto.assertNotInOpening(em, cur.cert_date);
        const rest = (await this.repo.partyCerts(cur.subcontractor_id, em)).filter((x) => x.id !== id);
        const b = balances(rest, await this.repo.payments(cur.subcontractor_id, em), (await this.repo.materials(cur.subcontractor_id, em)).map((m) => m.value), (await this.openings(em)).get(cur.subcontractor_id));
        if (b.due.isNegative() || b.retentionDue.isNegative()) throw new ConflictException(err(409, 'PAID_EXCEEDS', 'اتدفع من المستخلص ده — ألغ الدفعة الأول'));
      }
      if (cur.status === 'معتمد' && await this.repo.laterLive(cur.contract_id, cur.cert_no, em)) throw new ConflictException(err(409, 'NOT_LATEST', 'فيه مستخلص أحدث — الغي الأحدث الأول'));
      if (cur.status !== 'ملغي') {
        await this.repo.update(em, 'subcontractor_certificates', id, { status: 'ملغي', cancel_reason: dto.reason!.trim() });
        await this.numbering.cancel(em, SUB_CERT_DOC_TYPE, id, u.id, dto.reason!);
        await this.auto.reverse(em, 'subcontractor-certificate', id, u, dto.reason!.trim());
      }
    });
    await this.log(u, 'subcontractor-certificate.cancel', 'subcontractor_certificates', id, { from: c.status, reason: dto.reason }, req);
    return this.certificate(u, id);
  }

  // ---------- السداد
  private paymentDto(p: PaymentRow) {
    return { id: p.id, code: p.code, subcontractorId: p.subcontractor_id, kind: p.kind, advance: p.advance, date: p.pay_date, amount: p.amount, method: p.method, treasuryId: p.treasury_id, projectId: p.project_id, transferRef: p.transfer_ref, chequeBank: p.cheque_bank, chequeDue: p.cheque_due, bankFee: p.bank_fee, bouncedOn: p.bounced_on ?? null, notes: p.notes,
      status: p.status, cancelReason: p.cancel_reason, rev: p.rev };
  }
  /** الدفعات على مستوى المقاول: لازم المستخدم يشوف كل مشروعات مستخلصاته */
  private async fullView(u: AuthUser, partyId: string, em?: Tx): Promise<CertRow[]> {
    const certs = await this.repo.partyCerts(partyId, em);
    if (!certs.every((c) => this.inScope(u, c.project_id))) throw new ForbiddenException(err(403, 'OUT_OF_PROJECT_SCOPE', 'المقاول له أعمال في مشروعات خارج نطاقك'));
    return certs;
  }
  async payments(u: AuthUser, subcontractorId: string) {
    await this.mustParty(subcontractorId);
    await this.fullView(u, subcontractorId);
    return (await this.repo.payments(subcontractorId)).map((p) => this.paymentDto(p));
  }
  /** شيكات دفعات ارتدّت: المستحق (أو المحتجز) اللي رجع للمقاول لسه موجود؟ الدفعة المقدمة مالهاش مستحق يتدفع مرتين */
  async stillOwed(em: Tx, ids: string[]): Promise<boolean> {
    const bounced = new Map<string, PaymentRow[]>();
    for (const id of ids) { const p = await this.repo.get<PaymentRow>('subcontractor_payments', id, em); if (p) bounced.set(p.subcontractor_id, [...(bounced.get(p.subcontractor_id) ?? []), p]); }
    const openings = await this.openings(em);
    for (const [party, pays] of bounced) {
      await this.mustParty(party, em, true);
      const b = balances(await this.repo.partyCerts(party, em), await this.repo.payments(party, em), (await this.repo.materials(party, em)).map((m) => m.value), openings.get(party));
      for (const [kind, left] of [['pay', b.due], ['retention', b.retentionDue]] as const) {
        const back = Money.sum(pays.filter((p) => p.kind === kind && !p.advance).map((p) => p.amount));
        if (!back.isZero() && left.cmp(back) < 0) return false;
      }
    }
    return true;
  }
  async createPayment(u: AuthUser, dto: CreateSubPaymentDto, req: Request) {
    const amount = Money.of(dto.amount).round();
    if (amount.cmp('0') <= 0) throw new BadRequestException(err(400, 'BAD_AMOUNT', 'المبلغ لازم يكون أكبر من صفر'));
    const treasuryId = await this.gl.resolveTreasury(dto.treasuryId), chequeNo = (dto.transferRef ?? '').trim();
    if (dto.kind === 'refund' && dto.method === CHEQUE) throw new BadRequestException(err(400, 'REFUND_BY_CHEQUE', 'الاسترداد من مقاول نقدي أو بتحويل بنكي بس'));
    if (dto.kind === 'refund' && !Money.of(dto.bankFee || '0').isZero()) throw new BadRequestException(err(400, 'FEE_NEEDS_TRANSFER', 'العمولة البنكية على التحويل الصادر بس'));
    const { cheque, fee } = paymentTerms({ method: dto.method, kind: await this.gl.treasuryKind(treasuryId), chequeNo, bankFee: dto.bankFee });
    const id = await this.tx.run(async (em) => {
      if (!(await this.mustParty(dto.subcontractorId, em, true)).active) throw new ConflictException(err(409, 'PARTY_INACTIVE', 'المقاول موقوف — أعد تفعيله الأول'));
      const certs = await this.fullView(u, dto.subcontractorId, em);
      await this.auto.assertAfterOpening(em, dto.date);
      const projectId = dto.projectId?.trim() || null;
      if (projectId && !(await this.repo.contracts(dto.subcontractorId, em)).some((c) => c.project_id === projectId)) throw new UnprocessableEntityException(err(422, 'PROJECT_NOT_IN_CONTRACTS', 'المشروع ده مالوش عقد مع المقاول'));
      const b = balances(certs, await this.repo.payments(dto.subcontractorId, em), (await this.repo.materials(dto.subcontractorId, em)).map((m) => m.value), (await this.openings(em)).get(dto.subcontractorId));
      const [left, what] = { pay: [b.due, 'المستحق الباقي'], retention: [b.retentionDue, 'المحتجز الباقي'], refund: [b.due.neg(), 'اللي على المقاول'] }[dto.kind] as [Money, string];
      const excess = amount.minus(left.max0()), over = excess.cmp('0') > 0, advance = over && dto.kind === 'pay' && !!dto.advance;
      if (over && !advance) throw new UnprocessableEntityException({ ...err(422, 'OVER_BALANCE', `المبلغ أكبر من ${what} (${left.max0().toFixed(2)})${dto.kind === 'pay' ? ` — الزيادة ${excess.toFixed(2)} لازم تتسجّل دفعة مقدمة` : ''}`), owed: left.max0().toFixed(2), excess: excess.toFixed(2) });
      if (!cheque) { if (dto.kind !== 'refund') await this.funds.assertTreasury(em, treasuryId, amount.plus(fee)); }
      else if (treasuryId) await this.funds.assertChequeFree(em, { treasuryId }, chequeNo);
      else if (await this.repo.chequeExists(em, dto.subcontractorId, chequeNo)) throw new ConflictException(err(409, 'DUPLICATE_CHEQUE', 'رقم الشيك ده متسجّل قبل كده لنفس المقاول'));
      const id = await this.repo.newId(em); const y = year();
      const n = await this.numbering.issue(em, `${SUB_PAY_DOC_TYPE}:${y}`, SUB_PAY_DOC_TYPE, id, u.id);
      await this.repo.insert(em, 'subcontractor_payments', { id, code: `SCP-${y}-${pad(n)}`, subcontractor_id: dto.subcontractorId, kind: dto.kind, advance, pay_date: dto.date, amount: amount.toFixed(),
        method: dto.method ?? null, treasury_id: treasuryId, project_id: projectId, transfer_ref: dto.transferRef ?? null, cheque_bank: cheque ? (dto.chequeBank || null) : null, cheque_due: cheque ? (dto.chequeDue || null) : null, bank_fee: fee.toFixed(), notes: dto.notes ?? null, created_by: u.id });
      await this.auto.post(em, 'subcontractor-payment', id, u);
      return id;
    });
    await this.log(u, 'subcontractor-payment.create', 'subcontractor_payments', id, { subcontractorId: dto.subcontractorId, kind: dto.kind, advance: !!dto.advance, amount: amount.toFixed() }, req);
    return this.paymentDto((await this.repo.get<PaymentRow>('subcontractor_payments', id))!);
  }
  async cancelPayment(u: AuthUser, id: string, dto: CancelExtractDto, req: Request) {
    if (!dto.reason?.trim()) throw new BadRequestException(err(400, 'REASON_REQUIRED', 'سبب الإلغاء إلزامي'));
    await this.tx.run(async (em) => {
      const p = await this.repo.get<PaymentRow>('subcontractor_payments', id, em, true);
      if (!p) throw new NotFoundException(err(404, 'NOT_FOUND', 'الدفعة غير موجودة'));
      await this.fullView(u, p.subcontractor_id, em);
      this.stale(dto.rev, p.rev);
      if (p.status !== 'سارية') throw new ConflictException(err(409, 'NOT_CANCELLABLE', 'الدفعة ملغاة'));
      await this.auto.assertNotInOpening(em, p.pay_date);
      await this.auto.assertNoChequeNotice(em, 'subcontractor-payment', id);
      await this.repo.update(em, 'subcontractor_payments', id, { status: 'ملغاة', cancel_reason: dto.reason!.trim() });
      await this.numbering.cancel(em, SUB_PAY_DOC_TYPE, id, u.id, dto.reason!);
      await this.auto.reverse(em, 'subcontractor-payment', id, u, dto.reason!.trim());
    });
    await this.log(u, 'subcontractor-payment.cancel', 'subcontractor_payments', id, { reason: dto.reason }, req);
    return this.paymentDto((await this.repo.get<PaymentRow>('subcontractor_payments', id))!);
  }
  /** كشف الحساب: المستخلصات المعتمدة والدفعات السارية بالتاريخ، برصيد جاري للمستحق وللمحتجز */
  async statement(u: AuthUser, partyId: string) {
    const party = await this.mustParty(partyId);
    const certs = await this.fullView(u, partyId);
    const payments = await this.repo.payments(partyId);
    const mats = await this.repo.materials(partyId);
    const zero = '0.000000';
    const opening = (await this.openings()).get(partyId);
    const lines: { date: string; order: number; code: string; type: string; amount: string; retention: string; note?: string; back?: 'due' | 'held' }[] = [
      ...(opening && !(opening.due.isZero() && opening.retention.isZero()) ? [{ date: '', order: 0, code: '—', type: 'رصيد افتتاحي', amount: opening.due.toFixed(), retention: opening.retention.toFixed() }] : []),
      ...certs.filter((c) => c.status === 'معتمد').map((c) => ({ date: c.cert_date, order: 0, code: c.code, type: 'مستخلص', amount: c.payable, retention: c.retention_amount })),
      ...mats.map((m) => ({ date: m.date, order: 1, code: m.id, type: 'خامات مصروفة', amount: m.value, retention: zero, note: `${m.item} × ${m.qty}` })),
      ...payments.filter((p) => p.status === 'سارية').flatMap((p) => [{ date: p.pay_date, order: 1, code: p.code, type: SUB_PAY_LABELS[p.kind], amount: p.amount, retention: zero, ...(p.kind === 'refund' ? { back: 'due' as const } : {}) },
        ...(p.bounced_on ? [{ date: p.bounced_on, order: 2, code: p.code, type: 'شيك مرتد', amount: p.amount, retention: zero, note: p.kind === 'pay' ? 'رجع للمستحق' : 'رجع للمحتجز', back: p.kind === 'pay' ? 'due' as const : 'held' as const }] : [])]),
    ].sort((a, b) => a.date.localeCompare(b.date) || a.order - b.order || a.code.localeCompare(b.code));
    let due = Money.zero(), held = Money.zero();
    const rows = lines.map(({ order: _order, retention, amount, back, ...l }) => {
      if (l.type === 'مستخلص' || l.type === 'رصيد افتتاحي') { due = due.plus(amount); held = held.plus(retention); }
      else if (back === 'due') due = due.plus(amount);
      else if (back === 'held') held = held.plus(amount);
      else if (l.type === 'سداد' || l.type === 'خامات مصروفة') due = due.minus(amount);
      else held = held.minus(amount);
      return { ...l, amount, retention, due: due.toFixed(), retentionDue: held.toFixed() };
    });
    return { party: this.partyDto(party), rows, ...fixed(balances(certs, payments, mats.map((m) => m.value), opening)) };
  }
}
