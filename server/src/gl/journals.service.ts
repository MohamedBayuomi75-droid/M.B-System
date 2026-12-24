import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, OnModuleInit } from '@nestjs/common';
import type { Request } from 'express';
import { randomUUID } from 'node:crypto';
import { ApprovalsService } from '../approvals/approvals.service';
import type { AuthUser } from '../auth/auth.types';
import { hasPagePermission } from '../authz/effective-permissions';
import { Money } from '../common/money';
import { TransactionRunner } from '../common/transaction';
import { ActivationRepository } from './activation.repository';
import { NumberingService } from '../numbering/numbering.service';
import { cairoTodayIso } from '../parties/parties.service';
import { JournalActionDto, JournalsQuery, LedgerQuery, ReverseJournalDto, SaveJournalDto, UpdateJournalDto, VoucherDto } from './gl.dto';
import { ACCOUNT_TYPES, J, labelOf, normalSideOf } from './gl-rules';
import { JournalsRepository } from './journals.repository';
import { FundsService } from './funds.service';

export const JOURNAL_DOC_TYPE = 'gl-journal';
export const JOURNAL_STATUSES = [{ code: 'draft', label: 'مسودة' }, { code: 'submitted', label: 'في الاعتماد' }, { code: 'approved', label: 'معتمد' }, { code: 'posted', label: 'مرحّل' }, { code: 'cancelled', label: 'ملغي' }] as const;
const bad = (message: string, code = 'VALIDATION') => new BadRequestException({ statusCode: 400, code, message });
const VOUCHER_DOC_TYPE = 'gl-voucher';
const VOUCHER_PREFIX = { RV: 'RV', PV: 'CPV', TV: 'TV' } as const;
const conflict = () => new ConflictException({ statusCode: 409, code: 'CONFLICT', message: 'القيد اتعدّل من مستخدم تاني — حدّث الصفحة' });
/** رسايل أخطاء الثوابت اللي القاعدة بترفعها (لو حاجة عدّت من الخدمة) */
const DB_ERRORS: [RegExp, string][] = [
  [/GL_UNBALANCED/, 'القيد مش متوازن (المدين لازم يساوي الدائن)'], [/GL_ACCOUNT_NOT_POSTABLE/, 'فيه حساب مش تحليلي أو موقوف'],
  [/GL_COST_CENTER_REQUIRED/, 'فيه حساب محتاج مركز تكلفة'], [/GL_NO_PERIOD/, 'مفيش فترة مالية لتاريخ القيد'], [/GL_PERIOD_CLOSED/, 'الفترة المالية لتاريخ القيد مقفولة'],
  [/GL_POSTED_IMMUTABLE/, 'القيد المرحّل مايتعدّلش — التصحيح بقيد عكسي'], [/GL_LINES_LOCKED/, 'سطور القيد ماتتعدّلش غير وهو مسودة'], [/ck_gl_journals_poster/, 'الترحيل لازم يكون من شخص غير اللي عمل القيد'],
];
const dbMessage = (e: unknown) => { const m = String((e as Error)?.message || ''); const hit = DB_ERRORS.find(([re]) => re.test(m)); return hit ? hit[1] : null; };

/**
 * القيود اليومية (10.2، DEC-0148 د-4/د-5؛ Policy D): مسودة ← إرسال لمحرك الاعتمادات (المسار من الإعداد، وفصل المهام إلزامي) ← معتمد ← **ترحيل**.
 *  - المعتمد مش مرحّل؛ الترحيل للمدير المالي (صلاحية الفترات)، ومن شخص غير اللي عمل القيد، وفي فترة مفتوحة، والرقم `JV-` وقته.
 *  - المرحّل مابيتعدّلش (في القاعدة كمان)؛ التصحيح بقيد عكسي مربوط بالأصل بيمشي نفس الدورة.
 *  - وضع ظل: الأرصدة والتقارير من القيود المرحّلة بس، ومش رسمية لحد التفعيل (10.8).
 */
@Injectable()
export class JournalsService implements OnModuleInit {
  constructor(private readonly repo: JournalsRepository, private readonly activation: ActivationRepository, private readonly tx: TransactionRunner, private readonly numbering: NumberingService, private readonly approvals: ApprovalsService, private readonly funds: FundsService) {}

  onModuleInit() {
    this.approvals.onFinalStatus(JOURNAL_DOC_TYPE, async (e) => {
      await this.tx.run(async (em) => {
        const j = await this.repo.one(e.documentId, em, true);
        if (!j || j.approval_request_id !== e.requestId || j.status !== 'submitted') return;
        const to = e.status === 'Approved' ? 'approved' : 'draft';
        await this.repo.update(em, j.id, { status: to });
        await this.repo.addEvent(em, to === 'approved' ? 'gl-journal.approved' : 'gl-journal.returned', j.id, { id: j.id, approval: e.status }, e.actor.id);
      });
    });
  }
  private assert(u: AuthUser, page: string, action: 'view' | 'add' | 'edit' | 'delete') {
    if (!hasPagePermission(u.permissions, page, action)) throw new ForbiddenException({ statusCode: 403, code: 'FORBIDDEN', message: '🔒 ماعندكش صلاحية' });
  }
  private async must(id: string, em?: Parameters<JournalsRepository['one']>[1], lock = false) {
    const j = await this.repo.one(id, em, lock);
    if (!j) throw new NotFoundException({ statusCode: 404, code: 'NOT_FOUND', message: 'القيد غير موجود' });
    return j;
  }

  /** السطور بعد التحقق: حساب تحليلي شغّال، ومركز تكلفة شغّال (وإلزامي لو الحساب بيطلبه)، وكل سطر مدين أو دائن بس */
  private async normalize(dto: SaveJournalDto) {
    const [accounts, centers] = await Promise.all([this.repo.accounts(), this.repo.costCenters()]);
    const acc = new Map(accounts.map((a) => [a.id, a])), ccs = new Map(centers.map((c) => [c.id, c]));
    if (!Array.isArray(dto.lines) || dto.lines.length < 2) throw bad('القيد لازم يبقى فيه سطرين على الأقل');
    const lines = dto.lines.map((l, i) => {
      const n = i + 1, a = acc.get(l.accountId);
      if (!a) throw bad(`السطر ${n}: اختار الحساب`);
      if (a.child_count > 0) throw bad(`السطر ${n}: الحساب ${a.code} مش تحليلي (ليه فروع) — اختار حساب من المستوى الأخير`);
      if (!a.active) throw bad(`السطر ${n}: الحساب ${a.code} موقوف`);
      const d = Money.of(l.debit || '0').round(), c = Money.of(l.credit || '0').round();
      if (d.isZero() === c.isZero()) throw bad(`السطر ${n}: اكتب مبلغ في المدين أو الدائن (واحد بس)`);
      let cc = null;
      if (l.costCenterId) { cc = ccs.get(l.costCenterId); if (!cc) throw bad(`السطر ${n}: مركز التكلفة غير موجود`); if (!cc.active) throw bad(`السطر ${n}: مركز التكلفة ${cc.code} موقوف`); }
      if (a.requires_cost_center && !cc) throw bad(`السطر ${n}: الحساب ${a.code} محتاج مركز تكلفة`);
      return { account_id: a.id, cost_center_id: cc?.id ?? null, debit: d.toFixed(), credit: c.toFixed(), description: (l.description || '').trim() };
    });
    const debit = Money.sum(lines.map((l) => l.debit)), credit = Money.sum(lines.map((l) => l.credit));
    return { lines, debit, credit, balanced: debit.eq(credit) };
  }

  private view(j: J, names: Map<string, string>) {
    return {
      id: j.id, number: j.number, date: j.date, description: j.description, status: j.status, statusLabel: labelOf(JOURNAL_STATUSES, j.status), source: j.source,
      voucherType: j.voucher_type ?? null, voucherNo: j.voucher_no ?? null, reversalOf: j.reversal_of, reversedBy: j.reversed_by, sourceType: j.source_type, sourceId: j.source_id, batchId: j.batch_id, total: Money.of(j.total).toFixed(2), createdBy: names.get(j.created_by) || '', createdById: j.created_by,
      postedBy: j.posted_by ? names.get(j.posted_by) || '' : '', postedAt: j.posted_at, cancelReason: j.cancel_reason, approvalRequestId: j.approval_request_id, rev: j.row_version,
    };
  }
  private async names() { return new Map((await this.repo.users()).map((x) => [x.id, x.name])); }

  async list(u: AuthUser, q: JournalsQuery) {
    this.assert(u, 'gl.journals', 'view');
    const [rows, names] = await Promise.all([this.repo.list(), this.names()]);
    let list = rows;
    if (q.status) list = list.filter((r) => r.status === q.status);
    if (q.from) list = list.filter((r) => r.date >= q.from!);
    if (q.to) list = list.filter((r) => r.date <= q.to!);
    if (q.q?.trim()) { const s = q.q.trim(); list = list.filter((r) => (r.number || '').includes(s) || r.description.includes(s)); }
    const count = (st: string) => rows.filter((r) => r.status === st).length;
    return { statuses: JOURNAL_STATUSES, cards: { draft: count('draft'), submitted: count('submitted'), approved: count('approved'), posted: count('posted') }, rows: list.map((r) => this.view(r, names)) };
  }
  async get(u: AuthUser, id: string) {
    this.assert(u, 'gl.journals', 'view');
    const j = await this.must(id);
    const [lines, names] = await Promise.all([this.repo.lines(id), this.names()]);
    const debit = Money.sum(lines.map((l) => l.debit)), credit = Money.sum(lines.map((l) => l.credit));
    const related = await Promise.all([j.reversal_of, j.reversed_by].map(async (x) => (x ? (await this.repo.one(x))?.number || 'مسودة' : null)));
    return {
      ...this.view(j, names), reversalOfNumber: related[0], reversedByNumber: related[1],
      approvalStatus: j.approval_request_id ? await this.repo.approvalStatus(j.approval_request_id) : null,
      lines: lines.map((l) => ({ lineNo: l.line_no, accountId: l.account_id, accountCode: l.account_code, accountName: l.account_name, costCenterId: l.cost_center_id, costCenterCode: l.cc_code, costCenterName: l.cc_name,
        debit: Money.of(l.debit).toFixed(2), credit: Money.of(l.credit).toFixed(2), description: l.description })),
      totals: { debit: debit.toFixed(2), credit: credit.toFixed(2), difference: debit.minus(credit).toFixed(2), balanced: debit.eq(credit) },
    };
  }
  /** خيارات النموذج: الحسابات التحليلية الشغّالة، ومراكز التكلفة الشغّالة */
  async formOptions(u: AuthUser) {
    this.assert(u, 'gl.journals', 'view');
    const [accounts, centers] = await Promise.all([this.repo.accounts(), this.repo.costCenters()]);
    return {
      today: cairoTodayIso(), statuses: JOURNAL_STATUSES,
      accounts: accounts.filter((a) => a.child_count === 0 && a.active).map((a) => ({ id: a.id, code: a.code, name: a.name, type: a.type, requiresCostCenter: a.requires_cost_center })),
      costCenters: centers.filter((c) => c.active).map((c) => ({ id: c.id, code: c.code, name: c.name })),
    };
  }

  async create(u: AuthUser, dto: SaveJournalDto) {
    this.assert(u, 'gl.journals', 'add');
    const n = await this.normalize(dto);
    const id = randomUUID();
    await this.tx.run(async (em) => {
      await this.repo.insert(em, { id, date: dto.date, description: (dto.description || '').trim(), total: n.debit.toFixed(), created_by: u.id });
      await this.repo.replaceLines(em, id, n.lines);
      await this.repo.addEvent(em, 'gl-journal.created', id, { id, date: dto.date, total: n.debit.toFixed(2) }, u.id);
    });
    return this.get(u, id);
  }
  /** سند قبض (RV) / صرف (PV) / تحويل (TV): قيد يومية مسودة برقم سند، وبيمشي نفس دورة الإرسال والاعتماد والترحيل */
  async createVoucher(u: AuthUser, dto: VoucherDto) {
    this.assert(u, 'gl.journals', 'add');
    const amount = Money.of(dto.amount).round();
    if (amount.isZero() || amount.isNegative()) throw bad('المبلغ لازم يبقى أكبر من صفر');
    const treasuries = await this.repo.treasuries();
    const pick = (id: string | undefined, label: string) => {
      const t = treasuries.find((x) => x.id === id);
      if (!t) throw bad(`اختار ${label}`);
      if (!t.active) throw bad(`الخزنة ${t.name} موقوفة`, 'TREASURY_INACTIVE');
      return t;
    };
    const main = pick(dto.treasuryId, 'الخزنة أو البنك');
    let other: string;
    if (dto.type === 'TV') {
      const to = pick(dto.toTreasuryId, 'الخزنة المحوَّل ليها');
      if (to.id === main.id) throw bad('التحويل لازم يكون بين خزنتين مختلفتين');
      other = to.account_id;
    } else {
      if (!dto.accountId) throw bad('اختار الحساب المقابل');
      if (treasuries.some((t) => t.account_id === dto.accountId)) throw bad('للنقل بين الخزاين استخدم سند التحويل', 'USE_TRANSFER');
      other = dto.accountId;
    }
    const money = amount.toFixed(), note = dto.description.trim();
    // القبض: الخزنة مدينة. الصرف: الخزنة دائنة. التحويل: من (دائن) إلى (مدين)
    const [debitId, creditId] = dto.type === 'RV' ? [main.account_id, other] : [other, main.account_id];
    const n = await this.normalize({ date: dto.date, description: note, lines: [
      { accountId: debitId, costCenterId: debitId === other ? dto.costCenterId : undefined, debit: money, credit: '0', description: note },
      { accountId: creditId, costCenterId: creditId === other ? dto.costCenterId : undefined, debit: '0', credit: money, description: note },
    ] });
    const id = randomUUID();
    await this.tx.run(async (em) => {
      if (dto.type !== 'RV') await this.funds.assertFunds(em, main.account_id, amount);
      const year = dto.date.slice(0, 4);
      const seq = await this.numbering.issue(em, `gl.voucher.${dto.type.toLowerCase()}.${year}`, VOUCHER_DOC_TYPE, id, u.id);
      const voucherNo = `${VOUCHER_PREFIX[dto.type]}-${year}-${String(seq).padStart(5, '0')}`;
      await this.repo.insert(em, { id, date: dto.date, description: note, total: n.debit.toFixed(), created_by: u.id });
      await this.repo.update(em, id, { voucher_type: dto.type, voucher_no: voucherNo });
      await this.repo.replaceLines(em, id, n.lines);
      await this.repo.addEvent(em, 'gl-journal.created', id, { id, date: dto.date, total: n.debit.toFixed(2), voucherNo }, u.id);
    });
    return this.get(u, id);
  }
  async update(u: AuthUser, id: string, dto: UpdateJournalDto) {
    this.assert(u, 'gl.journals', 'edit');
    const n = await this.normalize(dto);
    await this.tx.run(async (em) => {
      const j = await this.must(id, em, true);
      if (j.row_version !== dto.rev) throw conflict();
      if (j.batch_id) throw bad('القيد ده جزء من دفعة ترحيل — اتعامل مع الدفعة', 'IN_BATCH');
      if (j.status !== 'draft') throw bad(`القيد «${labelOf(JOURNAL_STATUSES, j.status)}» — التعديل للمسودة بس`, 'NOT_DRAFT');
      await this.repo.replaceLines(em, id, n.lines);
      await this.repo.update(em, id, { date: dto.date, description: (dto.description || '').trim(), total: n.debit.toFixed() });
      await this.repo.addEvent(em, 'gl-journal.updated', id, { id, total: n.debit.toFixed(2) }, u.id);
    });
    return this.get(u, id);
  }
  /** إرسال للاعتماد: متوازن، وفي فترة مفتوحة، والمسار من إعداد الاعتمادات (القيمة = إجمالي القيد) */
  async submit(u: AuthUser, id: string, dto: JournalActionDto, req: Request) {
    this.assert(u, 'gl.journals', 'edit');
    const j = await this.must(id);
    if (j.row_version !== dto.rev) throw conflict();
    if (j.batch_id) throw bad('القيد ده جزء من دفعة ترحيل — اتعامل مع الدفعة', 'IN_BATCH');
    if (j.status !== 'draft') throw bad(`القيد «${labelOf(JOURNAL_STATUSES, j.status)}» — الإرسال للمسودة بس`, 'NOT_DRAFT');
    const lines = await this.repo.lines(id);
    const d = Money.sum(lines.map((l) => l.debit)), c = Money.sum(lines.map((l) => l.credit));
    if (lines.length < 2 || !d.eq(c) || d.isZero()) throw bad(`القيد مش متوازن (مدين ${d.toFixed(2)} ≠ دائن ${c.toFixed(2)})`, 'UNBALANCED');
    const per = await this.repo.periodStatus(j.date);
    if (!per) throw bad('مفيش فترة مالية لتاريخ القيد — اعمل السنة المالية الأول', 'NO_PERIOD');
    if (per !== 'open') throw bad('الفترة المالية لتاريخ القيد مقفولة', 'PERIOD_CLOSED');
    let r: { id: string };
    try { r = await this.approvals.submit({ documentType: JOURNAL_DOC_TYPE, documentId: id, amount: d.toFixed() }, u, req); } catch (e) {
      const code = (e as { response?: { code?: string } })?.response?.code;
      if (code === 'UNKNOWN_DOCUMENT_TYPE') throw bad('نوع المستند «قيد يومية» (gl-journal) مش متعرّف في الاعتمادات — مدير النظام يعرّفه ويعرّف مساره', 'NO_DOC_TYPE');
      throw e;
    }
    await this.tx.run(async (em) => {
      await this.repo.update(em, id, { status: 'submitted', approval_request_id: r.id });
      await this.repo.addEvent(em, 'gl-journal.submitted', id, { id, requestId: r.id }, u.id);
    });
    return this.get(u, id);
  }
  async cancel(u: AuthUser, id: string, dto: JournalActionDto) {
    this.assert(u, 'gl.journals', 'edit');
    const reason = (dto.reason || '').trim();
    if (!reason) throw bad('اكتب سبب الإلغاء');
    await this.tx.run(async (em) => {
      const j = await this.must(id, em, true);
      if (j.row_version !== dto.rev) throw conflict();
      if (j.batch_id && j.status !== 'posted') throw bad('القيد ده جزء من دفعة ترحيل — اتعامل مع الدفعة', 'IN_BATCH');
      if (j.status !== 'draft') throw bad(j.status === 'posted' ? 'القيد المرحّل مايتلغيش — التصحيح بقيد عكسي' : `القيد «${labelOf(JOURNAL_STATUSES, j.status)}» — الإلغاء للمسودة بس`, 'NOT_DRAFT');
      await this.repo.update(em, id, { status: 'cancelled', cancel_reason: reason });
      if (j.voucher_no) await this.numbering.cancel(em, VOUCHER_DOC_TYPE, id, u.id, reason);
      await this.repo.addEvent(em, 'gl-journal.cancelled', id, { id, reason }, u.id);
    });
    return this.get(u, id);
  }
  /** الترحيل: معتمد، ومن المدير المالي (صلاحية الفترات)، ومن غير اللي عمل القيد، وفي فترة مفتوحة؛ الرقم وقته؛ ولو قيد عكسي بيتربط بالأصل */
  async post(u: AuthUser, id: string, dto: JournalActionDto) {
    this.assert(u, 'gl.journals', 'view');
    this.assert(u, 'gl.periods', 'edit');
    try {
      await this.tx.run(async (em) => {
        const j = await this.must(id, em, true);
        if (j.row_version !== dto.rev) throw conflict();
        if (j.batch_id) throw bad('القيد ده جزء من دفعة ترحيل — الترحيل من الدفعة', 'IN_BATCH');
        if (j.status !== 'approved') throw bad(`القيد «${labelOf(JOURNAL_STATUSES, j.status)}» — الترحيل للمعتمد بس (المعتمد مش مرحّل)`, 'NOT_APPROVED');
        if (j.created_by === u.id) throw bad('الترحيل لازم يكون من شخص غير اللي عمل القيد', 'SOD');
        const per = await this.repo.periodStatus(j.date, em);
        if (per !== 'open') throw bad(per ? 'الفترة المالية لتاريخ القيد مقفولة' : 'مفيش فترة مالية لتاريخ القيد', 'PERIOD_CLOSED');
        if (j.reversal_of) { const o = await this.must(j.reversal_of, em, true); if (o.status !== 'posted' || o.reversed_by) throw bad('القيد الأصلي اتعكس بالفعل أو مش مرحّل'); }
        // أي قيد (سند أو يدوي أو عكسي) صافيه دائن على خزنة/بنك/عُهدة مايترحّلش لو رصيدها المرحَّل أقل منه
        const out = new Map<string, Money>();
        for (const l of await this.repo.lines(id, em)) out.set(l.account_id, (out.get(l.account_id) ?? Money.zero()).plus(l.credit).minus(l.debit));
        const cash = new Set(await this.funds.cashAccounts([...out.keys()], em));
        for (const [accountId, net] of out) if (cash.has(accountId) && net.cmp('0') > 0) await this.funds.assertFunds(em, accountId, net, true);
        const year = j.date.slice(0, 4);
        const n = await this.numbering.issue(em, `gl.journal.${year}`, JOURNAL_DOC_TYPE, id, u.id);
        const number = `JV-${year}-${String(n).padStart(5, '0')}`;
        await this.repo.update(em, id, { status: 'posted', number, posted_by: u.id, posted_at: new Date() });
        if (j.reversal_of) await this.repo.update(em, j.reversal_of, { reversed_by: id });
        await this.repo.addEvent(em, 'gl-journal.posted', id, { id, number, date: j.date, total: Money.of(j.total).toFixed(2), reversalOf: j.reversal_of }, u.id);
      });
    } catch (e) { const m = dbMessage(e); if (m) throw bad(m, 'GL_INVARIANT'); throw e; }
    return this.get(u, id);
  }
  /** القيد العكسي: مسودة جديدة بنفس السطور معكوسة ومربوطة بالأصل — وبتمشي نفس الدورة (اعتماد ثم ترحيل) */
  async reverse(u: AuthUser, id: string, dto: ReverseJournalDto) {
    this.assert(u, 'gl.journals', 'add');
    const reason = (dto.reason || '').trim();
    if (!reason) throw bad('اكتب سبب العكس');
    const rid = randomUUID();
    await this.tx.run(async (em) => {
      const j = await this.must(id, em, true);
      if (j.status !== 'posted') throw bad('العكس للقيد المرحّل بس — المسودة بتتعدّل أو تتلغي');
      if (j.reversed_by) throw bad('القيد ده اتعكس بالفعل');
      if (j.reversal_of) throw bad('مينفعش تعكس قيد عكسي — اعمل قيد جديد');
      if (j.source_id && (await this.repo.hasReversalDoc(j.source_type, j.source_id, em))) throw bad('المستند ده اتلغى وله قيد عكسي بالفعل');
      if (dto.date < j.date) throw bad('تاريخ القيد العكسي مايبقاش قبل تاريخ القيد الأصلي');
      const lines = await this.repo.lines(id, em);
      await this.repo.insert(em, { id: rid, date: dto.date, description: `عكس ${j.number}: ${reason}`, reversal_of: id, total: j.total, created_by: u.id, source: 'reversal' });
      await this.repo.replaceLines(em, rid, lines.map((l) => ({ account_id: l.account_id, cost_center_id: l.cost_center_id, debit: l.credit, credit: l.debit, description: l.description })));
      await this.repo.addEvent(em, 'gl-journal.created', rid, { id: rid, reversalOf: id }, u.id);
    }).catch((e) => { if (/uq_gl_journals_reversal/.test(String(e?.message))) throw bad('فيه قيد عكسي للقيد ده لسه مفتوح'); throw e; });
    return this.get(u, rid);
  }

  // ======================= ميزان المراجعة وكشف الحساب (من القيود المرحّلة بس)
  async trialBalance(u: AuthUser, q: LedgerQuery) {
    this.assert(u, 'gl.reports', 'view');
    const [accounts, lines] = await Promise.all([this.repo.accounts(), this.repo.postedLines({ to: q.to, costCenterId: q.costCenterId })]);
    const acc = new Map<string, { open: Money; debit: Money; credit: Money }>();
    for (const l of lines) {
      const a = acc.get(l.account_id) ?? { open: Money.zero(), debit: Money.zero(), credit: Money.zero() };
      if (q.from && l.date < q.from) a.open = a.open.plus(l.debit).minus(l.credit);
      else { a.debit = a.debit.plus(l.debit); a.credit = a.credit.plus(l.credit); }
      acc.set(l.account_id, a);
    }
    const split = (m: Money) => ({ debit: m.isNegative() ? '0.00' : m.toFixed(2), credit: m.isNegative() ? m.neg().toFixed(2) : '0.00' });
    const tot = { openDebit: Money.zero(), openCredit: Money.zero(), debit: Money.zero(), credit: Money.zero(), closeDebit: Money.zero(), closeCredit: Money.zero() };
    const rows = accounts.filter((a) => acc.has(a.id)).map((a) => {
      const x = acc.get(a.id)!, close = x.open.plus(x.debit).minus(x.credit), o = split(x.open), c = split(close);
      tot.openDebit = tot.openDebit.plus(o.debit); tot.openCredit = tot.openCredit.plus(o.credit); tot.debit = tot.debit.plus(x.debit); tot.credit = tot.credit.plus(x.credit);
      tot.closeDebit = tot.closeDebit.plus(c.debit); tot.closeCredit = tot.closeCredit.plus(c.credit);
      return { accountId: a.id, code: a.code, name: a.name, type: a.type, typeLabel: labelOf(ACCOUNT_TYPES, a.type), openDebit: o.debit, openCredit: o.credit,
        debit: x.debit.toFixed(2), credit: x.credit.toFixed(2), closeDebit: c.debit, closeCredit: c.credit };
    });
    const t = Object.fromEntries(Object.entries(tot).map(([k, v]) => [k, v.toFixed(2)]));
    return { filter: { from: q.from || '', to: q.to || '', costCenterId: q.costCenterId || '' }, rows, totals: t, balanced: tot.closeDebit.eq(tot.closeCredit) && tot.debit.eq(tot.credit), shadow: await this.activation.isShadow() };
  }
  /** كشف حساب: الرصيد الافتتاحي، والحركات بالرصيد الجاري (بطبيعة الحساب)، والختامي. الحساب الأب = مجموع فروعه */
  async statement(u: AuthUser, accountId: string, q: LedgerQuery) {
    this.assert(u, 'gl.statements', 'view');
    const accounts = await this.repo.accounts();
    const a = accounts.find((x) => x.id === accountId);
    if (!a) throw new NotFoundException({ statusCode: 404, code: 'NOT_FOUND', message: 'الحساب غير موجود' });
    const ids = new Set([a.id]); let grew = true;
    while (grew) { grew = false; for (const x of accounts) if (x.parent_id && ids.has(x.parent_id) && !ids.has(x.id)) { ids.add(x.id); grew = true; } }
    const all = (await this.repo.postedLines({ to: q.to, costCenterId: q.costCenterId })).filter((l) => ids.has(l.account_id));
    const side = normalSideOf(a.type, a.code), sign = (d: string, c: string) => (side === 'debit' ? Money.of(d).minus(c) : Money.of(c).minus(d));
    let bal = Money.zero();
    for (const l of all) if (q.from && l.date < q.from) bal = bal.plus(sign(l.debit, l.credit));
    const opening = bal;
    const codes = new Map(accounts.map((x) => [x.id, x.code]));
    const rows = all.filter((l) => !q.from || l.date >= q.from).map((l) => {
      bal = bal.plus(sign(l.debit, l.credit));
      return { journalId: l.journal_id, number: l.number, date: l.date, description: l.description || l.journal_description, accountCode: codes.get(l.account_id), costCenter: l.cc_code || '',
        debit: Money.of(l.debit).toFixed(2), credit: Money.of(l.credit).toFixed(2), balance: bal.toFixed(2) };
    });
    return {
      account: { id: a.id, code: a.code, name: a.name, type: a.type, typeLabel: labelOf(ACCOUNT_TYPES, a.type), normalSide: side, includesChildren: ids.size > 1 },
      filter: { from: q.from || '', to: q.to || '', costCenterId: q.costCenterId || '' }, opening: opening.toFixed(2), rows,
      totals: { debit: Money.sum(rows.map((r) => r.debit)).toFixed(2), credit: Money.sum(rows.map((r) => r.credit)).toFixed(2) }, closing: bal.toFixed(2), shadow: await this.activation.isShadow(),
    };
  }

  // ======================= 10.7 القوائم المالية وقيد إقفال السنة
  /**
   * قايمة الدخل (للفترة، والإقفال مش داخل فيها) والميزانية (لحد آخر الفترة، وفيها ربح السنة اللي لسه ماتقفلش) وربحية كل مركز تكلفة.
   * فلتر مركز التكلفة بيطلع قايمة دخل المشروع بس (الميزانية للشركة). وضع ظل.
   */
  async statements(u: AuthUser, q: LedgerQuery) {
    this.assert(u, 'gl.reports', 'view');
    const to = q.to || cairoTodayIso(); const from = q.from || `${to.slice(0, 4)}-01-01`;
    const [accounts, centers] = await Promise.all([this.repo.accounts(), this.repo.costCenters()]);
    const byId = new Map(accounts.map((a) => [a.id, a]));
    const groupOf = (a: J) => { let g = a; while (g.parent_id && byId.get(g.parent_id)?.level >= 2) g = byId.get(g.parent_id)!; return g.level >= 2 ? g : a; };
    // ---- قايمة الدخل
    const isLines = await this.repo.postedLines({ from, to, costCenterId: q.costCenterId, excludeClosing: true });
    const amt = new Map<string, Money>(); const ccAmt = new Map<string, { rev: Money; exp: Money }>();
    for (const l of isLines) {
      const a = byId.get(l.account_id); if (!a || (a.type !== 'revenue' && a.type !== 'expense')) continue;
      const v = a.type === 'revenue' ? Money.of(l.credit).minus(l.debit) : Money.of(l.debit).minus(l.credit);
      amt.set(a.id, (amt.get(a.id) ?? Money.zero()).plus(v));
      const k = l.cost_center_id || '';
      const c = ccAmt.get(k) ?? { rev: Money.zero(), exp: Money.zero() };
      if (a.type === 'revenue') c.rev = c.rev.plus(v); else c.exp = c.exp.plus(v);
      ccAmt.set(k, c);
    }
    const section = (type: string) => {
      const groups = new Map<string, { code: string; name: string; total: Money; accounts: { code: string; name: string; amount: string }[] }>();
      for (const [id, v] of amt) {
        const a = byId.get(id)!; if (a.type !== type || v.isZero()) continue;
        const g = groupOf(a);
        const x = groups.get(g.id) ?? { code: g.code, name: g.name, total: Money.zero(), accounts: [] as { code: string; name: string; amount: string }[] };
        x.total = x.total.plus(v); x.accounts.push({ code: a.code, name: a.name, amount: v.toFixed(2) }); groups.set(g.id, x);
      }
      const list = [...groups.values()].sort((a, b) => a.code.localeCompare(b.code)).map((g) => ({ ...g, total: g.total.toFixed(2), accounts: g.accounts.sort((a, b) => a.code.localeCompare(b.code)) }));
      return { groups: list, total: Money.sum(list.map((g) => g.total)).toFixed(2) };
    };
    const revenue = section('revenue'), expenses = section('expense');
    const net = Money.of(revenue.total).minus(expenses.total);
    // تبويب «قائمة دخل المشروع» زي H@rdsoft: إجمالي الربح = الإيراد − التكاليف المباشرة (المواد والعمالة والمعدات ومقاولي الباطن: 511 إلى 514)، وصافي الربح بعد الاستقطاعات والمصروفات غير المباشرة
    const DIRECT = ['511', '512', '513', '514', '517'];
    const byCode = new Map(accounts.map((x) => [x.code, x]));
    const split = (direct: boolean) => {
      const groups = new Map<string, { code: string; name: string; total: Money }>();
      for (const [id, v] of amt) {
        const a = byId.get(id)!; if (a.type !== 'expense' || v.isZero() || DIRECT.includes(a.code.slice(0, 3)) !== direct) continue;
        const key = a.code.slice(0, 3);
        const g = groups.get(key) ?? { code: key, name: byCode.get(key)?.name ?? key, total: Money.zero() };
        g.total = g.total.plus(v); groups.set(key, g);
      }
      const list = [...groups.values()].sort((x, y) => x.code.localeCompare(y.code)).map((g) => ({ ...g, total: g.total.toFixed(2) }));
      return { groups: list, total: Money.sum(list.map((g) => g.total)).toFixed(2) };
    };
    const direct = split(true), indirect = split(false);
    const grossProfit = Money.of(revenue.total).minus(direct.total);
    const projectLayout = { revenue: revenue.total, direct, grossProfit: grossProfit.toFixed(2), indirect, netProfit: grossProfit.minus(indirect.total).toFixed(2) };
    // ---- الميزانية (للشركة)
    let balanceSheet = null;
    if (!q.costCenterId) {
      const bsLines = await this.repo.postedLines({ to });
      const bal = new Map<string, Money>(); let unclosed = Money.zero();
      for (const l of bsLines) {
        const a = byId.get(l.account_id); if (!a) continue;
        if (a.type === 'revenue' || a.type === 'expense') { unclosed = unclosed.plus(l.credit).minus(l.debit); continue; }
        const v = a.type === 'asset' ? Money.of(l.debit).minus(l.credit) : Money.of(l.credit).minus(l.debit);
        bal.set(a.id, (bal.get(a.id) ?? Money.zero()).plus(v));
      }
      const side = (type: string) => {
        const groups = new Map<string, { code: string; name: string; total: Money; accounts: { code: string; name: string; amount: string }[] }>();
        for (const [id, v] of bal) {
          const a = byId.get(id)!; if (a.type !== type || v.isZero()) continue;
          const g = groupOf(a);
          const x = groups.get(g.id) ?? { code: g.code, name: g.name, total: Money.zero(), accounts: [] as { code: string; name: string; amount: string }[] };
          x.total = x.total.plus(v); x.accounts.push({ code: a.code, name: a.name, amount: v.toFixed(2) }); groups.set(g.id, x);
        }
        const list = [...groups.values()].sort((a, b) => a.code.localeCompare(b.code)).map((g) => ({ ...g, total: g.total.toFixed(2), accounts: g.accounts.sort((a, b) => a.code.localeCompare(b.code)) }));
        return { groups: list, total: Money.sum(list.map((g) => g.total)).toFixed(2) };
      };
      const assets = side('asset'), liabilities = side('liability'), equity = side('equity');
      const right = Money.of(liabilities.total).plus(equity.total).plus(unclosed);
      balanceSheet = { asOf: to, assets, liabilities, equity, unclosedProfit: unclosed.toFixed(2), totalLiabilitiesAndEquity: right.toFixed(2), balanced: Money.of(assets.total).eq(right) };
    }
    const ccName = new Map(centers.map((c) => [c.id, c]));
    const byCostCenter = [...ccAmt.entries()].map(([id, v]) => ({ costCenterId: id || null, code: ccName.get(id)?.code || '—', name: ccName.get(id)?.name || 'من غير مركز تكلفة', kind: ccName.get(id)?.kind || '',
      revenue: v.rev.toFixed(2), expenses: v.exp.toFixed(2), profit: v.rev.minus(v.exp).toFixed(2) })).sort((a, b) => a.code.localeCompare(b.code));
    return { from, to, costCenterId: q.costCenterId || '', shadow: await this.activation.isShadow(), income: { revenue, expenses, netProfit: net.toFixed(2), projectLayout }, balanceSheet, byCostCenter };
  }

  /** قيد إقفال السنة: الإيرادات والمصروفات (بمراكز تكلفتها) ← الأرباح المرحّلة. مسودة بتمشي نفس الدورة، وواحد لكل سنة */
  async createYearClosing(u: AuthUser, year: number) {
    this.assert(u, 'gl.journals', 'add');
    const id = randomUUID();
    await this.tx.run(async (em) => {
      if (await this.repo.closingJournal(year, em)) throw bad(`فيه قيد إقفال لسنة ${year} بالفعل`, 'EXISTS');
      if ((await this.repo.pendingCount(year, em)) > 0) throw bad(`فيه قيود في سنة ${year} لسه في الاعتماد أو مستنية ترحيل — رحّلها أو رجّعها الأول`, 'PENDING');
      const re = await this.repo.accountByKey('equity.retained', em);
      if (!re) throw bad('حساب الأرباح المرحّلة (equity.retained) مش موجود في الدليل');
      const rows = await this.repo.pnlBalances(year, false, em);
      if (!rows.length) throw bad(`مفيش إيرادات أو مصروفات مرحّلة في سنة ${year}`, 'NOTHING');
      const lines: J[] = []; let profit = Money.zero();
      for (const r of rows) {
        const b = Money.of(r.balance); // دائن − مدين
        profit = profit.plus(b);
        lines.push({ account_id: r.account_id, cost_center_id: r.cost_center_id, debit: b.isNegative() ? '0' : b.toFixed(), credit: b.isNegative() ? b.neg().toFixed() : '0', description: `إقفال ${year}` });
      }
      if (!profit.isZero()) lines.push({ account_id: re.id, cost_center_id: null, debit: profit.isNegative() ? profit.neg().toFixed() : '0', credit: profit.isNegative() ? '0' : profit.toFixed(), description: `${profit.isNegative() ? 'خسارة' : 'ربح'} سنة ${year}` });
      const total = Money.sum(lines.map((l) => l.debit));
      await this.repo.insertClosing(em, { id, date: `${year}-12-31`, description: `قيد إقفال سنة ${year}`, total: total.toFixed(), created_by: u.id, source_id: `${year}:${(await this.repo.closingCount(year, em)) + 1}` }, lines);
      await this.repo.addEvent(em, 'gl-journal.created', id, { id, yearClosing: year, profit: profit.toFixed(2) }, u.id);
    }).catch((e) => { if (/uq_gl_journals_source/.test(String(e?.message))) throw bad(`فيه قيد إقفال لسنة ${year} بالفعل`, 'EXISTS'); throw e; });
    return this.get(u, id);
  }
  /** شروط قفل ديسمبر: لو فيه إيرادات أو مصروفات في السنة، قيد الإقفال مرحّل ومحدّث */
  async yearClosingError(year: number): Promise<string | null> {
    const before = await this.repo.pnlBalances(year, false);
    if (!before.length) return null;
    const cj = await this.repo.closingJournal(year);
    if (!cj || cj.status !== 'posted') return `اعمل ورحّل قيد إقفال سنة ${year} الأول`;
    if ((await this.repo.pnlBalances(year, true)).length) return `قيد إقفال سنة ${year} مش محدّث (فيه قيود اترحّلت بعده) — اعكسه واعمل واحد جديد`;
    return null;
  }
  async pendingInYear(year: number) { return this.repo.pendingCount(year); }
}
