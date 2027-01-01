import { Injectable } from '@nestjs/common';
import type { AuthUser } from '../auth/auth.types';
import { Money } from '../common/money';
import { TransactionRunner } from '../common/transaction';
import { AssetPayablesService } from '../gl/asset-payables.service';
import { AutoPostingService } from '../gl/auto-posting.service';
import { FundsService } from '../gl/funds.service';
import { GlService } from '../gl/gl.service';
import { CHEQUE } from '../gl/payment-lines';
import { paymentTerms } from '../gl/payment-terms';
import { NumberingService } from '../numbering/numbering.service';
import { PartyActiveService } from '../party-status/party-active.service';
import { assertDecider, bad, can, conflict, forbid, notFound, reasonOf, scoped } from './fixed-assets.common';
import type { AssetActionDto, AssetPaymentDto } from './fixed-assets.dto';
import { FixedAssetsRepository, PaymentRow, Tx } from './fixed-assets.repository';
import { ACTIVE, APPROVED, CANCELLED, isDate, PENDING, REJECTED, SCRAPPED, SOLD } from './fixed-assets-rules';

const DOC = 'asset-payment';

/** سداد التزامات شراء الأصول بالآجل (2216) باسم المورد والأصل: تسجيل بانتظار الاعتماد، والاعتماد (من حد تاني) بيرحّل القيد، والإلغاء بقيد عكسي */
@Injectable()
export class AssetPaymentsService {
  constructor(private readonly repo: FixedAssetsRepository, private readonly tx: TransactionRunner, private readonly numbering: NumberingService, private readonly auto: AutoPostingService, private readonly funds: FundsService,
    private readonly gl: GlService, private readonly partyActive: PartyActiveService, private readonly payables: AssetPayablesService) {}

  private view(u: AuthUser, p: PaymentRow, names: Map<string, string>) {
    const decide = p.status === PENDING && p.created_by !== u.id;
    return { id: p.id, code: p.code, assetId: p.asset_id, assetCode: p.asset_code, assetName: p.asset_name ?? 'رصيد افتتاحي', supplierId: p.supplier_id, supplierName: p.supplier_name, date: p.pay_date, amount: p.amount, treasuryId: p.treasury_id, treasuryName: p.treasury_name,
      method: p.method, reference: p.reference, chequeBank: p.cheque_bank, chequeDue: p.cheque_due, bankFee: p.bank_fee, bouncedOn: p.bounced_on, notes: p.notes, status: p.status, rev: p.rev, journal: p.journal, rejectReason: p.reject_reason, cancelReason: p.cancel_reason, createdBy: names.get(p.created_by) ?? '', approvedBy: names.get(p.approved_by ?? '') ?? '',
      can: { approve: decide && !!u.docActions?.approve, reject: decide && !!u.docActions?.reject, cancel: can(u, 'edit') && (p.status === PENDING || (p.status === APPROVED && !!u.docActions?.cancel)) } };
  }
  private async views(u: AuthUser, rows: PaymentRow[]) {
    const names = await this.repo.userNames(rows.flatMap((r) => [r.created_by, r.approved_by]));
    return rows.filter((r) => scoped(u, r.project_id)).map((r) => this.view(u, r, names));
  }
  async list(u: AuthUser) {
    const [rows, open] = await Promise.all([this.repo.payments(), this.payables.open()]);
    return { rows: await this.views(u, rows), open: open.filter((o) => scoped(u, o.projectId)), can: { add: can(u, 'add') } };
  }
  async ofAsset(u: AuthUser, assetId: string) { return this.views(u, await this.repo.payments(assetId)); }

  /** المورد شغّال، والمبلغ مايعدّيش المتبقي (بعد السدادات المنتظرة)، والخزنة فيها المبلغ وعمولته (الشيك بيخرج من البنك لما يتصرف)، والفترة مفتوحة وبعد الافتتاحي */
  private async check(em: Tx, p: { supplier_id: string; asset_id: string | null; pay_date: string; treasury_id: string; method: string | null }, amount: Money, fee: Money, waiting: boolean) {
    await this.partyActive.assertActive('supplier', p.supplier_id, em);
    await this.auto.assertPeriodOpen(em, DOC, p.pay_date);
    const open = await this.payables.one(p.supplier_id, p.asset_id, em), left = Money.of((waiting ? open?.available : open?.remaining) ?? '0');
    if (amount.cmp(left) > 0) throw bad(left.isZero() ? 'مفيش متبقي للسداد — الالتزام اتسدّد أو عليه سداد بانتظار الاعتماد' : `المبلغ أكبر من المتبقي (${left.toFixed(2)})`, 'OVERPAY');
    if (p.method !== CHEQUE) await this.funds.assertTreasury(em, p.treasury_id, amount.plus(fee));
  }
  /** شيكات سداد ارتدّت: المتبقي اللي رجع على الأصل (أو على الافتتاحي) لسه يكفيها؟ */
  async stillOwed(em: Tx, ids: string[]): Promise<boolean> {
    await this.repo.lock(em);
    const need = new Map<string, { supplier: string; asset: string | null; amount: Money }>();
    for (const id of ids) {
      const p = await this.repo.payment(id, em);
      if (!p) continue;
      const key = `${p.supplier_id}|${p.asset_id ?? ''}`, was = need.get(key);
      need.set(key, { supplier: p.supplier_id, asset: p.asset_id, amount: (was?.amount ?? Money.zero()).plus(p.amount) });
    }
    for (const n of need.values()) if (Money.of((await this.payables.one(n.supplier, n.asset, em))?.remaining ?? '0').cmp(n.amount) < 0) return false;
    return true;
  }
  async create(u: AuthUser, dto: AssetPaymentDto) {
    const amount = Money.of(dto.amount).round();
    if (amount.isZero()) throw bad('المبلغ لازم يكون أكبر من صفر', 'BAD_AMOUNT');
    if (!isDate(dto.date)) throw bad('تاريخ السداد غير صالح', 'BAD_DATES');
    if (!!dto.assetId === !!dto.supplierId) throw bad('اختار الأصل اللي بيتسدد، أو المورد لو السداد من الرصيد الافتتاحي', 'TARGET_REQUIRED');
    const id = await this.tx.run(async (em) => {
      await this.repo.lock(em);
      const a = dto.assetId ? await this.repo.asset(dto.assetId, em) : null;
      if (dto.assetId && (!a || !scoped(u, a.project_id))) throw notFound();
      if (!a && !scoped(u, null)) throw forbid('الرصيد الافتتاحي خارج نطاق مشاريعك');
      if (a && (a.fund !== 'credit' || ![ACTIVE, SOLD, SCRAPPED].includes(a.status))) throw bad('الأصل ده مالوش التزام آجل ساري', 'NOT_CREDIT');
      if (a && dto.date < a.acquire_date) throw bad('تاريخ السداد قبل تاريخ الشراء', 'BAD_DATES');
      const treasury = await this.gl.resolveTreasury(dto.treasuryId, em);
      if (!treasury) throw bad('عرّف خزنة أو بنك الأول من شاشة الخزنة والبنوك', 'TREASURY_REQUIRED');
      const no = dto.reference?.trim() || null, { cheque, fee } = paymentTerms({ method: dto.method, kind: await this.gl.treasuryKind(treasury, em), chequeNo: no ?? '', bankFee: dto.bankFee });
      if (cheque) await this.funds.assertChequeFree(em, { treasuryId: treasury }, no!);
      const row = { asset_id: a?.id ?? null, supplier_id: a?.supplier_id ?? dto.supplierId!, pay_date: dto.date, treasury_id: treasury, method: dto.method ?? null };
      await this.check(em, row, amount, fee, true);
      const pid = await this.repo.newId(em), y = dto.date.slice(0, 4), code = `AP-${y}-${String(await this.numbering.issue(em, `asset-payment:${y}`, DOC, pid, u.id)).padStart(5, '0')}`;
      await this.repo.insert(em, 'asset_payments', { id: pid, code, ...row, amount: amount.toFixed(), bank_fee: fee.toFixed(), reference: no, cheque_bank: cheque ? dto.chequeBank?.trim() || null : null, cheque_due: cheque ? dto.chequeDue || null : null, notes: dto.notes?.trim() || null, created_by: u.id });
      await this.event(em, 'created', { id: pid, code, asset_id: row.asset_id }, u, { amount: amount.toFixed(), supplierId: row.supplier_id });
      return pid;
    });
    return this.get(u, id);
  }
  private event(em: Tx, what: string, p: { id: string; code: string; asset_id: string | null }, u: AuthUser, extra: Record<string, unknown> = {}) {
    return this.repo.addEvent(em, `fixed-asset.payment-${what}`, p.asset_id ?? p.id, { id: p.asset_id ?? p.id, payment: p.code, paymentId: p.id, ...extra }, u.id);
  }
  private async get(u: AuthUser, id: string) { return (await this.views(u, [(await this.repo.payment(id))!]))[0]; }
  private async must(u: AuthUser, id: string, em: Tx): Promise<PaymentRow> {
    await this.repo.lock(em);
    const p = await this.repo.payment(id, em);
    if (!p || !scoped(u, p.project_id)) throw notFound('السداد غير موجود');
    return p;
  }
  async approve(u: AuthUser, id: string, dto: AssetActionDto) {
    await this.tx.run(async (em) => {
      const p = await this.must(u, id, em);
      assertDecider(u, p, dto.rev, 'يعتمد');
      await this.check(em, p, Money.of(p.amount), Money.of(p.bank_fee), false);
      await this.repo.update(em, 'asset_payments', id, { status: APPROVED, approved_by: u.id, approved_at: new Date().toISOString() });
      await this.event(em, 'approved', p, u, { by: u.id });
      await this.auto.post(em, DOC, id, u);
    });
    return this.get(u, id);
  }
  async reject(u: AuthUser, id: string, dto: AssetActionDto) {
    const reason = reasonOf(dto.reason, 'سبب الرفض');
    await this.tx.run(async (em) => {
      const p = await this.must(u, id, em);
      assertDecider(u, p, dto.rev, 'يرفض');
      await this.close(em, u, p, REJECTED, { reject_reason: reason }, reason);
    });
    return this.get(u, id);
  }
  /** المنتظر بيتلغي، والمعتمد بيتلغي بقيد عكسي والمتبقي بيرجع على المورد */
  async cancel(u: AuthUser, id: string, dto: AssetActionDto) {
    const reason = reasonOf(dto.reason, 'سبب الإلغاء');
    await this.tx.run(async (em) => {
      const p = await this.must(u, id, em);
      if (p.status !== PENDING && p.status !== APPROVED) throw bad('السداد مقفول قبل كده', 'NOT_LIVE');
      if (p.rev !== dto.rev) throw conflict();
      if (p.status === APPROVED) {
        if (!u.docActions?.cancel) throw forbid('إلغاء سداد معتمد محتاج صلاحية «إلغاء»');
        await this.auto.assertNotInOpening(em, p.pay_date);
        await this.auto.assertNoChequeNotice(em, DOC, id);
      }
      await this.close(em, u, p, CANCELLED, { cancel_reason: reason }, reason);
      await this.auto.reverse(em, DOC, id, u, reason);
    });
    return this.get(u, id);
  }
  private async close(em: Tx, u: AuthUser, p: PaymentRow, status: string, set: Record<string, unknown>, reason: string) {
    await this.repo.update(em, 'asset_payments', p.id, { status, ...set });
    await this.numbering.cancel(em, DOC, p.id, u.id, reason);
    await this.event(em, status === REJECTED ? 'rejected' : 'cancelled', p, u, { reason });
  }
}
