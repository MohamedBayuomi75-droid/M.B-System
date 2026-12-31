import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import type { Request } from 'express';
import { AuditService } from '../audit/audit.service';
import type { AuthUser } from '../auth/auth.types';
import { Money } from '../common/money';
import { TransactionRunner } from '../common/transaction';
import type { RecordChangeDto } from '../data/data.dto';
import { DataService } from '../data/data.service';
import { DuesService } from '../dues/dues.service';
import { GeneralExpensesService } from '../general-expenses/general-expenses.service';
import { AssetPaymentsService } from '../fixed-assets/asset-payments.service';
import { AutoPostingService } from '../gl/auto-posting.service';
import { FundsService } from '../gl/funds.service';
import { GlService } from '../gl/gl.service';
import { SOURCE_COLLECTION } from '../gl/posting-templates';
import { NumberingService } from '../numbering/numbering.service';
import { SubcontractorsService } from '../subcontractors/subcontractors.service';
import { SupplierPaymentsService } from '../supplier-payments/supplier-payments.service';
import { CancelChequeNoticeDto, CreateChequeDepositDto, CreateChequeNoticeDto } from './cheques.dto';
import { ChequesRepository, ChequeSource, SettlementRow, Tx } from './cheques.repository';

export const CHEQUE_DOC_TYPE = 'cheque-notice';
/** أقل إصدار لقالب دفعة اتحسب بيه الشيك على «أوراق الدفع» (قبله كان بيخرج من البنك وقت الإصدار) */
const MIN_PAYABLE_VERSION: Record<string, number> = { 'supplier-payment': 3, 'subcontractor-payment': 2 };
const err = (s: number, code: string, message: string) => ({ statusCode: s, code, message });
const year = () => new Date().getUTCFullYear();
const pad = (n: number) => String(n).padStart(5, '0');
const TYPE_LABEL: Record<string, string> = { 'client-collection': 'تحصيل عميل', 'supplier-payment': 'دفعة مورد', 'subcontractor-payment': 'دفعة مقاول باطن',
  'worker-payment': 'صرف مستحقات', 'asset-payment': 'سداد أصل ثابت', 'expense-payment': 'سداد مصروف آجل' };

/**
 * دورة الشيكات: الشيك الوارد (تحصيل عميل بطريقة «شيك») بيقعد على «شيكات تحت التحصيل» لحد إشعار البنك (اتحصّل ← مدين البنك، أو ارتد ← مدين العميل).
 * الشيك الصادر (دفعة لأي طرف بطريقة «شيك») بيقعد على «أوراق الدفع» لحد ما البنك يصرفه (أو يرتد فيرجع التزام الطرف).
 * الإشعار بيترحّل قيده معاه لما قالبه يبقى معتمد، وإلغاء الإشعار بيعكس القيد.
 * سند صرف المورد والشخص محفوظ كسجل، فتاريخ الارتداد بيتكتب عليه (chequeBounced) ورصيد الطرف بيتحسب منه؛ وباقي الأقسام بتقرا الإشعار نفسه.
 */
@Injectable()
export class ChequesService {
  constructor(private readonly repo: ChequesRepository, private readonly tx: TransactionRunner, private readonly numbering: NumberingService, private readonly audit: AuditService, private readonly gl: GlService, private readonly funds: FundsService, private readonly auto: AutoPostingService,
    private readonly data: DataService, private readonly dues: DuesService, private readonly suppliers: SupplierPaymentsService, private readonly subs: SubcontractorsService, private readonly assets: AssetPaymentsService, private readonly expenses: GeneralExpensesService) {}

  /** الشيكات المرتدة دي مستحقها لسه مفتوح؟ كل قسم بيرد من حساباته هو (اتدفع بطريقة تانية = لأ) */
  private stillOwed(em: Tx, type: string, ids: string[]): Promise<boolean> {
    switch (type) {
      case 'worker-payment': return this.dues.stillOwed(em, ids);
      case 'supplier-payment': return this.suppliers.stillOwed(em, ids);
      case 'subcontractor-payment': return this.subs.stillOwed(em, ids);
      case 'asset-payment': return this.assets.stillOwed(em, ids);
      case 'expense-payment': return this.expenses.stillOwed(em, ids);
      default: return Promise.resolve(true);
    }
  }
  /** تاريخ الارتداد على سند الصرف المحفوظ كسجل (مورد أو شخص) — كتابة، ومع إلغاء الإشعار بيتشال */
  private async marks(em: Tx, items: { sourceType: string; sourceId: string }[], bounced: string | null): Promise<RecordChangeDto[]> {
    const out: RecordChangeDto[] = [];
    for (const { sourceType, sourceId: id } of items) {
      const collection = SOURCE_COLLECTION[sourceType]; if (!collection) continue;
      out.push({ collection, id, op: 'upsert', baseRev: await this.repo.recordRev(em, collection, id), ...(bounced ? { set: { chequeBounced: bounced } } : { unset: ['chequeBounced'] }) } as RecordChangeDto);
    }
    return out;
  }

  private dto(r: SettlementRow) {
    return { id: r.id, noticeId: r.notice_id, noticeCode: r.notice_code, direction: r.direction, outcome: r.outcome, sourceType: r.source_type, sourceTypeLabel: TYPE_LABEL[r.source_type] ?? r.source_type, sourceId: r.source_id, sourceCode: r.source_code,
      partyType: r.party_type, partyId: r.party_id, partyName: r.party_name, amount: Money.of(r.amount).toFixed(), date: r.settle_date, treasuryId: r.treasury_id, notes: r.notes, status: r.status, cancelReason: r.cancel_reason, rev: r.rev, createdAt: r.created_at };
  }
  private row(c: ChequeSource) { return { ...c, amount: Money.of(c.amount).toFixed(), sourceTypeLabel: TYPE_LABEL[c.sourceType] ?? c.sourceType }; }

  /** بيان الشيكات تحت التحصيل (واردة) وتحت الصرف (صادرة) */
  async pending(direction: string) {
    if (direction !== 'in' && direction !== 'out') throw new BadRequestException(err(400, 'BAD_DIRECTION', 'الاتجاه in أو out'));
    const rows = (direction === 'in' ? await this.repo.incoming() : await this.repo.outgoing()).map((c) => this.row(c));
    return { direction, rows, totals: { count: rows.length, amount: Money.sum(rows.map((r) => r.amount)).round().toFixed() } };
  }
  /** التحويلات البنكية الواردة والصادرة (للقراءة بس — التسجيل من شاشات التحصيل والدفع) */
  async transfers() {
    const rows = (await this.repo.transfers()).map((t) => ({ ...t, amount: Money.of(t.amount).toFixed(), sourceTypeLabel: TYPE_LABEL[t.sourceType] ?? t.sourceType }));
    const sum = (d: string) => Money.sum(rows.filter((r) => r.direction === d).map((r) => r.amount)).round().toFixed();
    return { rows, totals: { in: sum('in'), out: sum('out'), count: rows.length } };
  }
  async list() { return { rows: (await this.repo.list()).map((r) => this.dto(r)) }; }

  async create(u: AuthUser, dto: CreateChequeNoticeDto, req: Request) {
    const D = dto.date;
    if (Number.isNaN(Date.parse(D))) throw new BadRequestException(err(400, 'BAD_DATE', 'التاريخ غير صالح'));
    const keys = dto.items.map((i) => `${i.sourceType}\u0000${i.sourceId}`);
    if (new Set(keys).size !== keys.length) throw new BadRequestException(err(400, 'DUP_ITEM', 'نفس الشيك مكرر'));
    const dirs = new Set(dto.items.map((i) => (i.sourceType === 'client-collection' ? 'in' : 'out')));
    if (dirs.size > 1) throw new BadRequestException(err(400, 'MIXED_DIRECTION', 'الإشعار للشيكات الواردة بس أو الصادرة بس'));
    const direction = [...dirs][0];
    const cleared = dto.outcome === 'cleared';
    const given = dto.treasuryId ? await this.gl.resolveTreasury(dto.treasuryId) : null;
    const srcs: ChequeSource[] = [], out = { noticeId: '', code: '', count: 0, total: '0' };
    await this.data.sync(u, { changes: [] }, { before: async ({ manager: em }) => {
      await this.auto.assertAfterOpening(em, D);
      for (const [i, it] of dto.items.entries()) {
        const s = await this.repo.source(it.sourceType, it.sourceId, em);
        if (!s) throw new ConflictException(err(409, 'NOT_PENDING', `الشيك ${i + 1} مش تحت التحصيل/الصرف (مش شيك، أو متسجّل له إشعار، أو ملغي)`));
        if (D < s.date) throw new BadRequestException(err(400, 'BAD_DATE', `تاريخ الإشعار قبل تاريخ الشيك ${s.code} (${s.date})`));
        const min = MIN_PAYABLE_VERSION[it.sourceType];
        if (min) {
          const v = await this.repo.postedVersion(it.sourceType, it.sourceId, em);
          if (v != null && v < min) throw new ConflictException(err(409, 'PAID_BEFORE_CHEQUES', `الدفعة ${s.code} اترحّلت قبل نظام الشيكات — الشيك اتحسب خارج من البنك وقت الإصدار`));
        }
        if (cleared && direction === 'in' && !given && !s.depositTreasuryId) throw new BadRequestException(err(400, 'TREASURY_REQUIRED', 'اختار البنك اللي اتحصّل فيه الشيك'));
        srcs.push(s);
      }
      // الشيك الصادر: الصرف الفعلي من البنك هو وقت إشعار الصرف — لازم رصيد
      if (cleared && direction === 'out') {
        const perBank = new Map<string, Money>();
        for (const s of srcs) { const t = given ?? (s.treasuryId || ''); if (t) perBank.set(t, (perBank.get(t) ?? Money.zero()).plus(s.amount)); }
        for (const [t, sum] of perBank) await this.funds.assertTreasury(em, t, sum);
      }
      return cleared ? [] : this.marks(em, srcs, D);
    }, after: async ({ manager: em }, res) => {
      if (res.conflicts.length) throw this.changed();
      const noticeId = await this.repo.newId(em); const y = year();
      const n = await this.numbering.issue(em, `${CHEQUE_DOC_TYPE}:${y}`, CHEQUE_DOC_TYPE, noticeId, u.id);
      const code = `CHQ-${y}-${pad(n)}`;
      const ids: string[] = [];
      for (const s of srcs) {
        const id = await this.repo.newId(em); ids.push(id);
        await this.repo.insert(em, { id, notice_id: noticeId, notice_code: code, direction, outcome: dto.outcome, source_type: s.sourceType, source_id: s.sourceId, source_code: s.code,
          party_type: s.partyType || null, party_id: s.partyId || null, party_name: s.partyName, amount: Money.of(s.amount).toFixed(), settle_date: D,
          treasury_id: cleared ? (given ?? s.depositTreasuryId ?? (s.treasuryId || null)) : null, notes: dto.notes?.trim() || null, created_by: u.id });
      }
      await this.auto.postMany(em, ids.map((docId) => ({ docType: 'cheque-settlement', docId })), u);
      Object.assign(out, { noticeId, code, count: srcs.length, total: Money.sum(srcs.map((s) => s.amount)).round().toFixed() });
    } });
    await this.audit.record({ action: 'cheque-notice.create', userId: u.id, username: u.username, entity: 'cheque_settlements', entityId: out.noticeId, details: { code: out.code, outcome: dto.outcome, direction, count: out.count, total: out.total }, req });
    return { ...out, direction, outcome: dto.outcome };
  }

  /** إيداع شيكات واردة في البنك للتحصيل — متابعة بس، مفيش قيد (الشيك لسه «تحت التحصيل») */
  async deposit(u: AuthUser, dto: CreateChequeDepositDto, req: Request) {
    if (Number.isNaN(Date.parse(dto.date))) throw new BadRequestException(err(400, 'BAD_DATE', 'التاريخ غير صالح'));
    await this.tx.run(async (em) => {
      await this.auto.assertAfterOpening(em, dto.date);
      if ((await this.repo.treasuryKind(dto.treasuryId, em)) !== 'bank') throw new BadRequestException(err(400, 'BANK_REQUIRED', 'الإيداع في حساب بنك'));
      for (const [i, it] of dto.items.entries()) {
        const s = await this.repo.source('client-collection', it.sourceId, em);
        if (!s || s.depositDate) throw new ConflictException(err(409, 'NOT_DEPOSITABLE', `الشيك ${i + 1} مش في الخزنة (متودّع قبل كده، أو له إشعار، أو مش شيك)`));
        if (dto.date < s.date) throw new BadRequestException(err(400, 'BAD_DATE', `تاريخ الإيداع قبل تاريخ الشيك ${s.code}`));
        await this.repo.deposit(em, { source_id: it.sourceId, treasury_id: dto.treasuryId, deposit_date: dto.date, created_by: u.id });
      }
    });
    await this.audit.record({ action: 'cheque-deposit.create', userId: u.id, username: u.username, entity: 'cheque_deposits', entityId: dto.items[0].sourceId, details: { count: dto.items.length, treasuryId: dto.treasuryId, date: dto.date }, req });
    return { count: dto.items.length };
  }
  async cancelDeposit(u: AuthUser, sourceId: string, req: Request) {
    await this.tx.run(async (em) => {
      if (!(await this.repo.cancelDeposit(em, sourceId))) throw new NotFoundException(err(404, 'NOT_FOUND', 'مفيش إيداع على الشيك ده'));
    });
    await this.audit.record({ action: 'cheque-deposit.cancel', userId: u.id, username: u.username, entity: 'cheque_deposits', entityId: sourceId, details: {}, req });
    return { cancelled: true };
  }

  private changed() { return new ConflictException(err(409, 'CONFLICT', 'سند الصرف اتعدّل من مستخدم تاني — حدّث الصفحة')); }

  /** إلغاء إشعار كامل بسبب: قيوده بتتعكس معاه */
  async cancel(u: AuthUser, noticeId: string, dto: CancelChequeNoticeDto, req: Request) {
    let rows: SettlementRow[] = [];
    await this.data.sync(u, { changes: [] }, { before: async ({ manager: em }) => {
      rows = await this.repo.byNotice(noticeId, em, true);
      if (!rows.length) throw new NotFoundException(err(404, 'NOT_FOUND', 'الإشعار غير موجود'));
      if (rows[0].status === 'ملغي') throw new ConflictException(err(409, 'NOT_CANCELLABLE', 'الإشعار ملغي'));
      await this.auto.assertNotInOpening(em, rows[0].settle_date);
      if (rows[0].outcome !== 'bounced') return [];
      // إلغاء الارتداد بيرجّع الدفعة سارية: لو المستحق اتدفع بطريقة تانية هيبقى مدفوع مرتين
      for (const type of new Set(rows.map((r) => r.source_type))) if (!(await this.stillOwed(em, type, rows.filter((r) => r.source_type === type).map((r) => r.source_id))))
        throw new ConflictException(err(409, 'PAID_AGAIN', `المستحق اللي رجع بارتداد الشيك اتدفع بعد كده بطريقة تانية — الغِ الدفعة الجديدة الأول، وبعدها إشعار الارتداد`));
      return this.marks(em, rows.map((r) => ({ sourceType: r.source_type, sourceId: r.source_id })), null);
    }, after: async ({ manager: em }, res) => {
      if (res.conflicts.length) throw this.changed();
      await this.repo.cancelNotice(em, noticeId, dto.reason.trim());
      await this.numbering.cancel(em, CHEQUE_DOC_TYPE, noticeId, u.id, dto.reason);
      for (const r of rows) await this.auto.reverse(em, 'cheque-settlement', r.id, u, dto.reason.trim());
    } });
    await this.audit.record({ action: 'cheque-notice.cancel', userId: u.id, username: u.username, entity: 'cheque_settlements', entityId: noticeId, details: { reason: dto.reason }, req });
    return { rows: (await this.repo.byNotice(noticeId)).map((r) => this.dto(r)) };
  }
}
