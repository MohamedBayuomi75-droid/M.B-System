import { coalesce, memoOn, memoResult } from '../common/coalesce';
import { bucket } from '../common/indexed';
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, OnModuleInit } from '@nestjs/common';
import type { Request } from 'express';
import { randomUUID } from 'node:crypto';
import { ApprovalsService } from '../approvals/approvals.service';
import type { AuthUser } from '../auth/auth.types';
import { hasPagePermission } from '../authz/effective-permissions';
import { dayBefore } from '../common/date-only';
import { Money } from '../common/money';
import { PERSON_ACCOUNT_KEYS } from '../common/person-opening';
import { TransactionRunner } from '../common/transaction';
import { ActivationRepository } from './activation.repository';
import { NumberingService } from '../numbering/numbering.service';
import { BatchActionDto, GenerateBatchDto, ReconciliationQuery, ReviewTemplateDto } from './gl.dto';
import { accrualOf, AccKind, DUES_COLLECTIONS, firstMonth, monthEnd, monthsBetween, sharedDuesCtx } from './accruals';
import { employeeRow, equipmentRow, laborRow, personMonths, supervisorStatement } from '../dues/dues-rules';
import { statementF05 } from '../supplier-payments/payment-rules';
import { cairoTodayIso } from '../parties/parties.service';
import { J, labelOf } from './gl-rules';
import { JOURNAL_STATUSES } from './journals.service';
import { COA_TEMPLATE, CoaRow } from './coa-template';
import { ACCRUAL_TYPES, CANCELLED_TYPES, PostCtx, POSTING_TEMPLATES, RELATIONAL_TYPES, SOURCE_COLLECTION, Built, templateOf } from './posting-templates';
import { TEMPLATE_HISTORY } from './template-history';
import { need, NO_TREASURY, Skip } from './template-result';
import { PostingRepository } from './posting.repository';
import { Position, positionBalance, SUBLEDGER_KEYS, SubledgerService } from './subledger.service';

export const BATCH_DOC_TYPE = 'gl-posting-batch';
/** سطر قيد لسه مش في الدفتر: حسابه، وعليه طرف ولا لأ، ومدينه ناقص دائنه */
export interface MissingLine { accountId: string; party: boolean; net: Money }
/** قيد لسه مش في الدفتر. `problem`: الحساب أو البيان اللي ناقصه */
export interface MissingEntry { docType: string; label: string; date: string; lines: MissingLine[]; problem: string | null }
export interface PendingType { docType: string; label: string; count: number; from: string | null; to: string | null; blocked: { id: string; ref: string; reason: string }[] }
/** رقم المستند زي ما المستخدم شايفه (فاضي لو مالوش) */
export const documentRef = (d: J): string => String(d.code || d.invoiceNo || '').trim();
const bad = (message: string, code = 'VALIDATION') => new BadRequestException({ statusCode: 400, code, message });
const conflict = () => new ConflictException({ statusCode: 409, code: 'CONFLICT', message: 'الدفعة اتعدّلت من مستخدم تاني — حدّث الصفحة' });
const CHART = '«دليل الحسابات»', COST_CENTERS = '«مراكز التكلفة»';
/** «الحساب 2211 (الموردين)» — واللي مش في الدليل بيتكتب بكوده واسمه في الدليل المقترح */
const accountText = (a: J | CoaRow | undefined) => (a ? `الحساب ${a.code} (${a.name})` : 'الحساب المختار في المستند');
const proposed = (key?: string) => COA_TEMPLATE.find((c) => key && c.key === key);
/** الحساب مايستقبلش قيود ليه؟ (فاضي = تمام) */
const accountProblem = (a: J | undefined, key?: string): string => (!a ? `${accountText(proposed(key))} مش موجود في ${CHART}`
  : !a.active ? `${accountText(a)} موقوف — فعّله من ${CHART}`
    : a.child_count > 0 ? `${accountText(a)} تحته حسابات فرعية، والقيد بينزل على حساب من غير فروع — راجع ${CHART}` : '');

/** «2 مورد، و1 عميل» — الأنواع اللي فيها فروق مش مفسّرة */
export function reconciliationGaps(rc: { [k in 'suppliers' | 'customers' | 'subcontractors' | 'people']: { summary: { unexplainedCount: number; ledgerWithoutParty: string } } }): string {
  const labels = { suppliers: 'مورد', customers: 'عميل', subcontractors: 'مقاول باطن', people: 'شخص / معدة' } as const;
  const keys = Object.keys(labels) as (keyof typeof labels)[];
  const parts = keys.filter((k) => rc[k].summary.unexplainedCount).map((k) => `${rc[k].summary.unexplainedCount} ${labels[k]}`);
  if (keys.some((k) => rc[k].summary.ledgerWithoutParty !== '0.00')) parts.push('سطور على حسابات المراقبة من غير طرف');
  return parts.join('، و') || 'مفيش';
}

/**
 * الترحيل من المستندات التشغيلية بدفعات (10.4) — للمستندات المتخطّاة أو القديمة؛ المستند العادي قيده بيترحّل مع اعتماده (AutoPostingService):
 *  - **التوليد بإجراء صريح**: نوع مستند + فترة ← دفعة فيها قيد مسودة لكل مستند مالوش قيد (والقاعدة بتمنع قيدين شغّالين لنفس المستند)،
 *    والمستندات اللي مالهاش أثر أو ناقصة بتتسجّل «متخطّاة» بسببها.
 *  - الدفعة بتتعتمد كوحدة (محرك الاعتمادات، فصل المهام إلزامي) ← وبتترحّل كلها في معاملة واحدة (كل قيد برقم JV-) من المدير المالي (غير اللي ولّدها).
 *  - الإلغاء قبل الترحيل بيرجّع المستندات متاحة للتوليد تاني.
 */
@Injectable()
export class PostingService implements OnModuleInit {
  constructor(private readonly repo: PostingRepository, private readonly activation: ActivationRepository, private readonly tx: TransactionRunner, private readonly numbering: NumberingService, private readonly approvals: ApprovalsService, private readonly subledger: SubledgerService) {}

  onModuleInit() {
    this.approvals.onFinalStatus(BATCH_DOC_TYPE, async (e) => {
      await this.tx.run(async (em) => {
        const b = await this.repo.batch(e.documentId, em, true);
        if (!b || b.approval_request_id !== e.requestId || b.status !== 'submitted') return;
        const to = e.status === 'Approved' ? 'approved' : 'draft';
        await this.repo.updateBatch(em, b.id, { status: to });
        await this.repo.setBatchJournals(em, b.id, to);
        await this.repo.addEvent(em, to === 'approved' ? 'gl-posting-batch.approved' : 'gl-posting-batch.returned', b.id, { id: b.id, approval: e.status }, e.actor.id);
      });
    });
  }
  private assert(u: AuthUser, page: string, action: 'view' | 'add' | 'edit') {
    if (!hasPagePermission(u.permissions, page, action)) throw new ForbiddenException({ statusCode: 403, code: 'FORBIDDEN', message: '🔒 ماعندكش صلاحية' });
  }

  async templates(u: AuthUser) {
    this.assert(u, 'gl.posting', 'view');
    const [reviews, accounts] = await Promise.all([this.repo.reviews(), this.repo.accounts()]);
    const byKey = new Map(accounts.filter((a) => a.system_key).map((a) => [a.system_key, a]));
    return {
      rows: POSTING_TEMPLATES.map((t) => {
        const r = reviews.find((x) => x.reviewed && x.doc_type === t.docType && x.version === t.version);
        return { docType: t.docType, version: t.version, label: t.label, source: t.source, spec: t.spec,
          accounts: t.keys.map((key) => { const a = byKey.get(key) ?? proposed(key); return { key, code: a?.code ?? '', name: a?.name ?? '' }; }),
          missing: t.keys.map((key) => accountProblem(byKey.get(key), key)).filter(Boolean),
          changes: [...TEMPLATE_HISTORY[t.docType]].reverse(), review: r ? { by: r.by_name, at: r.at, note: r.note || '' } : null };
      }),
    };
  }
  /** علامة «راجعه المحاسب» على نسخة القالب (أو شيلها): للتوثيق بس — القالب شغّال في الحالتين */
  async reviewTemplate(u: AuthUser, docType: string, dto: ReviewTemplateDto) {
    const t = templateOf(docType);
    if (!t) throw new NotFoundException({ statusCode: 404, code: 'NOT_FOUND', message: 'القالب غير موجود' });
    if (dto.version !== t.version) throw new ConflictException({ statusCode: 409, code: 'CONFLICT', message: `قالب «${t.label}» اتعدّل بعد ما فتحت الصفحة — حدّثها وراجع التعديل الجديد` });
    await this.tx.run(async (em) => {
      await this.repo.addReview(em, t.docType, t.version, dto.reviewed, u.id, (dto.note || '').trim() || null);
      await this.repo.addEvent(em, dto.reviewed ? 'gl-posting-template.reviewed' : 'gl-posting-template.review-removed', `${t.docType}@${t.version}`, { docType: t.docType, version: t.version }, u.id);
    });
    return this.templates(u);
  }

  /** سياق القوالب. `invoiceIds`: فواتير الموردين اللي المستندات بتشاور عليها بس (من غيرها بيتحمّلوا كلهم) */
  async context(em?: Parameters<PostingRepository['accounts']>[0], invoiceIds?: string[]) {
    const [accounts, centers, projects, treasuries, invs, invJournals] = await Promise.all([this.repo.accounts(em), this.repo.costCenters(em), this.repo.projects(em), this.repo.treasuries(em),
      invoiceIds ? this.repo.invoicesByIds(invoiceIds, em) : this.repo.rows('ledger.invoices', em), invoiceIds && !invoiceIds.length ? new Set<string>() : this.repo.sourceIds('supplier-invoice', false, em)]);
    const voided = new Set(invs.filter((i) => i.data.cancelled && !i.data.isReturn && !invJournals.has(i.id)).map((i) => i.id));
    const byKey = new Map(accounts.filter((a) => a.system_key).map((a) => [a.system_key as string, a]));
    const byId = new Map(accounts.map((a) => [a.id, a]));
    const ccByProject = new Map(centers.filter((c) => c.project_id && c.active).map((c) => [c.project_id as string, c.id as string]));
    const projByName = new Map(projects.map((p) => [p.name, p.id]));
    const tr = new Map(treasuries.map((t) => [t.id, t.account_id]));
    const adminCc = centers.find((c) => c.kind === 'admin' && c.active)?.id ?? null;
    const equipmentCc = centers.find((c) => c.kind === 'equipment' && c.active)?.id ?? null;
    const invoiceById = new Map(invs.map((i) => [i.id, i.data]));
    const ctx: PostCtx = {
      invoice: (id) => invoiceById.get(id) ?? null,
      ccByProjectId: (id) => ccByProject.get(id) ?? null,
      ccByProjectName: (name) => { const id = name ? projByName.get(name) : undefined; return id ? ccByProject.get(id) ?? null : null; },
      adminCc, equipmentCc,
      treasuryAccount: (id) => (id && tr.get(id)) || byKey.get('cash.main')?.id || null,
      voidedUnposted: (id) => voided.has(id),
    };
    const activeCc = new Set(centers.filter((c) => c.active).map((c) => c.id as string));
    /** سطور القالب بحساباتها ومراكزها — أو الحساب أو المركز اللي ناقص القيد */
    const resolve = (r: Built): { date: string; description: string; total: Money; lines: J[] } | Skip => {
      const lines: J[] = [];
      for (const l of r.lines) {
        if (l.accountId === null) return need(NO_TREASURY);
        const a = l.accountId !== undefined ? byId.get(l.accountId) : byKey.get(l.key!);
        const problem = accountProblem(a, l.key);
        if (!a || problem) return need(problem);
        if (l.cc && !activeCc.has(l.cc)) return need(`مركز التكلفة على ${accountText(a)} موقوف — فعّله من ${COST_CENTERS}`);
        if (a.requires_cost_center && !l.cc) return need(`${accountText(a)} محتاج مركز تكلفة — اعمل «مزامنة المشاريع» من ${COST_CENTERS}`);
        lines.push({ account_id: a.id, cost_center_id: l.cc ?? null, debit: (l.debit ?? Money.zero()).toFixed(), credit: (l.credit ?? Money.zero()).toFixed(), description: l.description, party_type: l.party?.type ?? null, party_id: l.party?.id ?? null });
      }
      const total = Money.sum(lines.map((l) => l.debit));
      if (total.isZero() || !total.eq(Money.sum(lines.map((l) => l.credit)))) return need('سطور القيد مش متوازنة — راجع مبالغ المستند');
      return { date: r.date, description: r.description, total, lines };
    };
    return { ctx, byKey, byId, resolve };
  }

  /** توليد دفعة: قيد مسودة لكل مستند في الفترة مالوش قيد شغّال — ومن غير ما يلمس المستندات نفسها */
  async generate(u: AuthUser, dto: GenerateBatchDto) {
    this.assert(u, 'gl.posting', 'add');
    const t = templateOf(dto.docType);
    if (!t) throw bad('نوع المستند مالوش قالب');
    if (dto.dateFrom > dto.dateTo) throw bad('بداية الفترة بعد نهايتها');
    const od = await this.repo.openingDate();
    if (od && dto.dateFrom < od) throw bad(`المستندات قبل ${od} مغطّاة بالأرصدة الافتتاحية — ابدأ الفترة من ${od}`, 'BEFORE_OPENING');
    // الاستحقاق بالشهور: مايتولّدش قبل أول شهر فيه بيانات مستحقات (غير كده بيتحسب مرتب شهور قبل التشغيل وبيبوّظ المطابقة)
    if (ACCRUAL_TYPES[t.docType]) await this.assertAccrualStart(dto.dateFrom.slice(0, 7));
    const id = randomUUID();
    await this.tx.run(async (em) => {
      const { ctx, resolve } = await this.context(em);
      const docs = await this.docsOf(t.docType, dto.dateFrom, dto.dateTo, em);
      const skipped: { id: string; reason: string }[] = [];
      const journals: { id: string; date: string; description: string; total: Money; lines: J[]; sourceId: string }[] = [];
      for (const d of docs) {
        const r = t.build(d.data, ctx);
        if ('skip' in r) { if (!/مش مرتجع|قالبه لوحده/.test(r.skip)) skipped.push({ id: d.id, reason: r.skip }); continue; }
        const x = resolve(r);
        if ('skip' in x) { skipped.push({ id: d.id, reason: x.skip }); continue; }
        journals.push({ id: randomUUID(), ...x, sourceId: d.id });
      }
      if (!journals.length) throw bad(skipped.length ? `مفيش مستندات تتولّد — ${skipped.length} متخطّى (${skipped[0].reason})` : 'مفيش مستندات جديدة في الفترة دي', 'NOTHING_TO_POST');
      const total = Money.sum(journals.map((j) => j.total));
      await this.repo.insertBatch(em, { id, doc_type: t.docType, template_version: t.version, date_from: dto.dateFrom, date_to: dto.dateTo, journal_count: journals.length, total: total.toFixed(), skipped, created_by: u.id });
      for (const j of journals) await this.repo.insertJournal(em, { id: j.id, date: j.date, description: j.description, total: j.total.toFixed(), created_by: u.id, source_type: t.docType, source_id: j.sourceId, batch_id: id, template_version: t.version }, j.lines);
      await this.repo.addEvent(em, 'gl-posting-batch.generated', id, { id, docType: t.docType, journals: journals.length, skipped: skipped.length, total: total.toFixed(2) }, u.id);
    }).catch((e) => { if (/uq_gl_journals_source/.test(String(e?.message))) throw bad('فيه مستند اتولّد له قيد في نفس اللحظة — جرّب تاني'); throw e; });
    return this.get(u, id);
  }

  async assertAccrualStart(month: string, em?: Parameters<PostingRepository['rows']>[1]): Promise<void> {
    const c = await this.duesContext(em), fm = c.opening ? c.opening.date.slice(0, 7) : firstMonth(c); // بعد الافتتاحي: من شهر القطع حتى لو الشهر لسه من غير حركة (مرتبات)
    if (fm && month < fm) throw bad(`الاستحقاق مايبدأش قبل أول شهر فيه بيانات مستحقات (${fm}) — ابدأ الفترة من ${fm}-01`, 'BEFORE_FIRST_DATA');
  }
  /** مستندات النوع في الفترة اللي مالهاش قيد شغّال — كلها، أو مستند واحد بمعرّفه. `deciding`: المستند اللي لسه بيتعتمد (فحص قيده قبل ما الاعتماد يتم) */
  docsOf(docType: string, from: string, to: string, em?: Parameters<PostingRepository['rows']>[1], id?: string, deciding = false): Promise<{ id: string; data: J }[]> {
    if (ACCRUAL_TYPES[docType]) return this.accrualDocs(docType, from, to, em);
    return RELATIONAL_TYPES.includes(docType) ? this.relationalDocs(docType, from, to, em, id, deciding) : this.repo.documents(SOURCE_COLLECTION[docType], docType, from, to, em, id);
  }
  private relationalDocs(docType: string, from: string, to: string, em?: Parameters<PostingRepository['rows']>[1], id?: string, deciding = false) {
    const reversal = docType.endsWith('-reversal'), orig = CANCELLED_TYPES[docType];
    if (orig) return this.repo.cancelledDocs(orig, SOURCE_COLLECTION[orig], from, to, em);
    if (docType === 'asset-acquisition') return this.repo.assetDocs(from, to, em, id);
    if (docType === 'asset-depreciation') return this.repo.depreciationDocs(from, to, em, id);
    if (docType === 'asset-disposal') return this.repo.disposalDocs(from, to, em, id);
    if (docType === 'asset-payment') return this.repo.assetPaymentDocs(from, to, em, id);
    if (docType === 'guarantee-event') return this.repo.guaranteeEventDocs(from, to, em, id);
    if (docType === 'expense-payment') return this.repo.expensePaymentDocs(from, to, em, id);
    if (docType === 'expense-prepaid') return this.repo.prepaidAmortDocs(from, to, em);
    if (docType === 'expense-item') return this.repo.generalExpenseDocs(from, to, em, id);
    if (docType === 'cheque-settlement') return this.repo.chequeDocs(from, to, em, id);
    if (docType === 'supply-extract') return this.repo.supplyExtractDocs(from, to, em, id);
    if (docType === 'revenue-invoice') return this.repo.revenueInvoiceDocs(from, to, em, id, deciding);
    if (docType.startsWith('subcontractor-payment')) return this.repo.subcontractPayments(reversal, from, to, em, id);
    if (docType.startsWith('subcontractor-certificate')) return this.repo.subcontractDocs(reversal, from, to, em, id, deciding);
    return docType.startsWith('client-certificate') ? this.repo.certificateDocs(reversal, from, to, em, id, deciding) : this.repo.collectionDocs(reversal, from, to, em, id);
  }

  /** مستندات الاستحقاق (شخص × شهر كامل في الفترة) من محرك المستحقات — اللي مالهاش قيد شغّال */
  private async accrualDocs(docType: string, from: string, to: string, em?: Parameters<PostingRepository['rows']>[1]): Promise<{ id: string; data: J }[]> {
    const months = monthsBetween(from.slice(0, 7), to.slice(0, 7)).filter((m) => `${m}-01` >= from && monthEnd(m) <= to);
    if (!months.length) throw bad('الاستحقاق بالشهر الكامل — اختار الفترة من أول الشهر لآخره', 'FULL_MONTHS');
    const c = await this.duesContext(em);
    const have = await this.repo.sourceIds(docType, false, em);
    const out: { id: string; data: J }[] = [];
    for (const kind of ACCRUAL_TYPES[docType] as AccKind[]) for (const p of c.people[kind]) for (const m of months) {
      const d = accrualOf(c, kind, p, m, monthEnd(m));
      if (d && !have.has(d.id)) out.push({ id: d.id, data: d as unknown as J });
    }
    return out;
  }
  /** 11.8: القراية اللي شغّالة في نفس اللحظة بتشارك سياق واحد (coalesce) — جوه transaction بيتحمّل لوحده */
  private duesContext(em?: Parameters<PostingRepository['rows']>[1]) { return em ? this.buildDuesContext(em) : coalesce('posting:dues-ctx', () => this.buildDuesContext()); }
  private async buildDuesContext(em?: Parameters<PostingRepository['rows']>[1]) {
    const [rows, doc, opening] = await Promise.all([Promise.all(DUES_COLLECTIONS.map(async (n) => [n, await this.repo.rows(n, em)] as const)).then(Object.fromEntries), this.repo.settingsDoc(em), this.repo.personOpening(em)]);
    return sharedDuesCtx(rows, doc, opening);
  }

  /**
   * المستندات المعتمدة اللي لسه مش في الدفتر: اللي مالهاش قيد (بأول وآخر تاريخ فيها، عشان الأداة)، واللي قيدها لسه ما اترحّلش. اللي قيده ناقصه حاجة في `blocked` بسببه.
   * وفيها المستند اللي تاريخه لسه جاي: الاعتماد بيرحّل بتاريخ المستند أياً كان. اللي مالوش أثر بطبيعته مش منها.
   * قراءة بس. الاستحقاقات الشهرية برّه العد (مالهاش مستند بيتعتمد). من غير فحص صلاحية: اللي بينده بيفحص.
   */
  async pending(): Promise<{ count: number; types: PendingType[]; startsOn: string | null }> {
    const c = await this.context(), from = (await this.repo.openingDate()) ?? '1900-01-01', today = cairoTodayIso();
    const waiting = new Map((await this.repo.waitingJournals()).map((r) => [r.source_type, r.n]));
    const types: PendingType[] = [];
    for (const t of POSTING_TEMPLATES) {
      // قسط المصروف المقدم مستني شهره: مش مستند ناقص قيد قبل ما تاريخه ييجي
      const docs = ACCRUAL_TYPES[t.docType] ? [] : await this.unposted(c, t.docType, from, t.docType === 'expense-prepaid' ? today : '9999-12-31');
      const dates = docs.map((d) => d.date).sort(), count = docs.length + (waiting.get(t.docType) ?? 0);
      if (count) types.push({ docType: t.docType, label: t.label, count, from: dates[0] ?? null, to: dates.at(-1) ?? null, blocked: docs.filter((d) => d.problem).map((d) => ({ id: d.id, ref: d.ref, reason: d.problem! })) });
    }
    // startsOn: الافتتاحي المرحَّل تاريخه لسه ماجاش، فمستندات النهارده مغطّاة بيه ومالهاش قيد
    return { count: types.reduce((a, x) => a + x.count, 0), types, startsOn: from > today ? from : null };
  }
  /** مستندات النوع في الفترة اللي مالهاش قيد، بسطور القيد اللي هيتولّد. اللي مالوش أثر بطبيعته مش منها */
  private async unposted({ ctx, byKey, resolve }: Awaited<ReturnType<PostingService['context']>>, docType: string, from: string, to: string): Promise<(MissingEntry & { id: string; ref: string })[]> {
    const t = templateOf(docType)!;
    return (await this.docsOf(docType, from, to)).flatMap((d) => {
      const built = t.build(d.data, ctx), base = { id: d.id, ref: documentRef(d.data), docType, label: t.label, date: String(d.data.date) };
      if ('skip' in built) return built.missing ? [{ ...base, lines: [], problem: built.skip }] : [];
      const r = resolve(built), lines = built.lines.flatMap((l): MissingLine[] => {
        const accountId = l.accountId === undefined ? byKey.get(l.key!)?.id : l.accountId;
        return accountId ? [{ accountId, party: !!l.party, net: (l.debit ?? Money.zero()).minus(l.credit ?? '0') }] : [];
      });
      return [{ ...base, lines, problem: 'skip' in r ? r.skip : null }];
    });
  }
  /**
   * القيود اللي لسه مش في الدفتر بسطورها: `documents` مستندات معتمدة (ومعاها اللي قيدها في دفعة لسه ماترحّلتش)،
   * و`monthly` اللي بيترحّل مع اعتماد الشهر (أجور ومرتبات وإيجارات وأقساط مقدمة) من شهر القطع لآخر شهر `asOf`.
   */
  async missingEntries(asOf: string): Promise<{ documents: MissingEntry[]; monthly: MissingEntry[] }> {
    const c = await this.context(), dues = await this.duesContext(), od = await this.repo.openingDate(), from = od ?? '1900-01-01';
    const isMonthly = (docType: string) => !!ACCRUAL_TYPES[docType] || docType === 'expense-prepaid', out: { documents: MissingEntry[]; monthly: MissingEntry[] } = { documents: [], monthly: [] };
    const waiting = new Map<string, MissingEntry>();
    for (const l of await this.repo.waitingLines()) {
      const t = templateOf(l.source_type);
      if (!t) continue;
      const e = waiting.get(l.journal_id) ?? waiting.set(l.journal_id, { docType: t.docType, label: t.label, date: l.date, lines: [], problem: null }).get(l.journal_id)!;
      e.lines.push({ accountId: l.account_id, party: l.party, net: Money.of(l.net) });
    }
    for (const e of waiting.values()) out[isMonthly(e.docType) ? 'monthly' : 'documents'].push(e);
    const first = od ? od.slice(0, 7) : firstMonth(dues);
    for (const { docType } of POSTING_TEMPLATES) {
      if (!isMonthly(docType)) out.documents.push(...(await this.unposted(c, docType, from, '9999-12-31')));
      else if (!ACCRUAL_TYPES[docType]) out.monthly.push(...(await this.unposted(c, docType, from, asOf)));
      else if (first && first <= asOf.slice(0, 7)) out.monthly.push(...(await this.unposted(c, docType, `${first}-01`, monthEnd(asOf.slice(0, 7)))));
    }
    return out;
  }
  openingDate() { return this.repo.openingDate(); }

  /** رصيد كل مورد لحد تاريخ (F-05، من غير الأستاذ) — مرة لكل نسخة من الموردين والفواتير والمدفوعات (12.5ب) */
  private async supplierBalances(asOf: string): Promise<Map<string, string>> {
    const [sups, invs, pays] = await Promise.all([this.repo.rows('ledger.suppliers'), this.repo.rows('ledger.invoices'), this.repo.rows('ledger.payments')]);
    return memoOn(`rcF05|${asOf}`, [invs, pays, sups], () => {
      // 11.8: الفواتير والمدفوعات متجمّعة بالمورد مرة واحدة (بدل نسخهم كلهم لكل مورد) — نفس الشرط ونفس الترتيب
      const invF = invs.map((x) => ({ ...x.data, id: x.id }) as J), payF = pays.map((x) => ({ ...x.data, id: x.id }) as J);
      const ofSupplier = (xs: J[], id: string) => bucket(xs, 'supplier', (x: J) => [x.supplierId], id).filter((x) => x.supplierId === id);
      return new Map(sups.map((sp) => [sp.id, statementF05({ ...sp.data, id: sp.id }, ofSupplier(invF, sp.id), ofSupplier(payF, sp.id), '', asOf).closing]));
    });
  }
  /** رصيد كل مورد اللي مش في الدفتر من الأول: رصيده قبل تاريخ القطع ناقص اللي في القيد الافتتاحي، أو رصيد بطاقته كله لو الافتتاحي لسه ماترحّلش */
  async suppliersOutsideOpening(asOf: string): Promise<Map<string, Money>> {
    const od = await this.repo.openingDate();
    if (!od) return new Map((await this.repo.rows('ledger.suppliers')).map((sp) => [sp.id, Money.of(String(Number(sp.data.openingBalance) || 0))]));
    const last = dayBefore(od), [old, inEntry] = await Promise.all([this.supplierBalances(last < asOf ? last : asOf), this.subledger.supplierOpenings(asOf)]);
    return new Map([...old].map(([id, v]) => [id, Money.of(v).minus(inEntry.get(id) ?? '0')]));
  }

  /**
   * مطابقة الحسابات الفرعية بالأستاذ (10.5، د-9) لحد تاريخ:
   *  - **الموردين:** رصيد F-05 لكل مورد ↔ رصيده على حساب الموردين (2211) في القيود المرحّلة.
   *  - **العمالة والموظفين والمعدات:** المتبقي في شاشة المستحقات (الحساب الجديد) ↔ رصيده على حسابات المستحقات والسلف.
   *  - **العملاء:** المستخلصات والفواتير ناقص التحصيلات (وعليهم المحتجز والدفعات المقدمة) ↔ 1221 / 1223 / 2241. **مقاولي الباطن:** المستخلصات ناقص الدفعات والخامات ↔ المستحق والمحتجز.
   *  - الفرق **المفسّر**: الرصيد الافتتاحي (مكانه 10.6)، والمستندات اللي لسه ماتترحّلتش (بنفس القوالب)، والشهر اللي لسه ماخلصش. والباقي «مش مفسّر» — لازم يبقى صفر قبل التفعيل.
   *  - ومن «مش مفسّر»: `beforeOpening` رصيد من قبل تاريخ القطع مش متطابق مع القيد الافتتاحي، و`manual` قيود يدوية على الطرف. اللي يفضل بعدهم مستند اتعدّل بعد ترحيله.
   */
  async reconciliation(u: AuthUser, q: ReconciliationQuery) {
    this.assert(u, 'gl.reconciliation', 'view');
    const asOf = q.asOf || cairoTodayIso();
    const { ctx, byKey } = await this.context();
    const acc = (k: string) => byKey.get(k)?.id;
    const contractPromise = Promise.all((['customer', 'subcontractor'] as const).map(async (type) => {
      const ids = SUBLEDGER_KEYS[type].map(acc).filter(Boolean) as string[];
      const [positions, gl] = await Promise.all([this.subledger.positions(type, asOf), this.subledger.ledger(type, ids, asOf)]);
      return { type, positions, gl };
    }));
    contractPromise.catch(() => undefined); // بيتستنى تحت؛ ولو حاجة قبله وقعت مايبقاش خطأ معلّق
    // بعد ترحيل الافتتاحي: اللي قبل تاريخه مغطّى بيه (مش «مش مترحّل»)، والافتتاحي نفسه في الأستاذ
    const od = await this.repo.openingDate();
    const afterOpening = (xs: { id: string; data: J }[]) => (od ? xs.filter((x) => String(x.data.date || '') >= od) : xs);
    const key = (t: string, id: string) => `${t}:${id}`;
    const glOf = async (keys: string[]) => {
      const ids = keys.map(acc).filter(Boolean) as string[];
      const rows = await this.repo.partyBalances(ids, asOf);
      const map = new Map<string, Money>(); let noParty = Money.zero();
      for (const r of rows) { if (!r.party_type) noParty = noParty.plus(r.balance); else map.set(key(r.party_type, r.party_id!), Money.of(r.balance)); }
      return { map, noParty };
    };
    /** أثر مستندات مش مترحّلة على حساب معيّن لكل طرف (بنفس القالب) */
    const simulate = (docType: string, docs: { id: string; data: J }[], posted: Set<string>, accountKeys: string[], into: Map<string, Money>) => {
      const t = templateOf(docType)!;
      const ids = new Set(accountKeys.map(acc));
      for (const d of docs) {
        if (posted.has(d.id)) continue;
        const r = t.build(d.data, ctx);
        if ('skip' in r) continue;
        for (const l of r.lines) {
          const a = l.accountId ?? acc(l.key!);
          if (!ids.has(a) || !l.party) continue;
          const k = key(l.party.type, l.party.id);
          into.set(k, (into.get(k) ?? Money.zero()).plus(l.credit ?? Money.zero()).minus(l.debit ?? Money.zero()));
        }
      }
    };
    const keysOfAll = [...PERSON_ACCOUNT_KEYS, 'ap.control', ...SUBLEDGER_KEYS.customer, ...SUBLEDGER_KEYS.subcontractor];
    const byHand = await this.subledger.manual(keysOfAll.map(acc).filter(Boolean) as string[], asOf);
    const row = (type: string, id: string, name: string, sub: Money, gl: Money, opening: Money, unposted: Money, before = Money.zero()) => {
      const unexplained = sub.minus(gl).minus(opening).minus(unposted), hand = byHand.get(key(type, id)) ?? Money.zero(), manual = type === 'customer' ? hand : hand.neg();
      return { partyType: type, partyId: id, name, subledger: sub.toFixed(2), ledger: gl.toFixed(2), opening: opening.toFixed(2), unposted: unposted.toFixed(2), unexplained: unexplained.toFixed(2), beforeOpening: before.toFixed(2), manual: manual.toFixed(2), ok: unexplained.abs().round(2).isZero() };
    };

    // ---------- الموردين
    const [sups, invs, pays] = await Promise.all([this.repo.rows('ledger.suppliers'), this.repo.rows('ledger.invoices'), this.repo.rows('ledger.payments')]);
    const upTo = (xs: { id: string; data: J }[]) => afterOpening(xs.filter((x) => String(x.data.date || '') <= asOf));
    const apGl = await glOf(['ap.control']);
    const apUnposted = new Map<string, Money>();
    const [pInv, pRet, pPay] = await Promise.all(['supplier-invoice', 'supplier-return', 'supplier-payment'].map((d) => this.repo.sourceIds(d, true)));
    simulate('supplier-invoice', upTo(invs).filter((x) => !x.data.isReturn), pInv, ['ap.control'], apUnposted);
    simulate('supplier-return', upTo(invs).filter((x) => x.data.isReturn), pRet, ['ap.control'], apUnposted);
    simulate('supplier-payment', upTo(pays), pPay, ['ap.control'], apUnposted);
    // إشعارات شيكات لسه ماترحّلتش: الارتداد بيرجّع التزام الطرف (المورد هنا، والأشخاص والمعدات تحت)
    const notices = afterOpening(await this.repo.chequeDocs('1900-01-01', asOf));
    simulate('cheque-settlement', notices, new Set(), ['ap.control'], apUnposted);
    // دفعة اتلغت وقيدها لسه في الدفتر: أثر عكسها «لسه ماترحّلش»
    simulate('supplier-payment-reversal', await this.repo.unreversedDocs('supplier-payment', 'ledger.payments', asOf), new Set(), ['ap.control'], apUnposted);
    const [closing, outside] = await Promise.all([this.supplierBalances(asOf), this.suppliersOutsideOpening(asOf)]);
    const suppliers = sups.map((sp) => {
      const k = key('supplier', sp.id), old = outside.get(sp.id)!;
      return row('supplier', sp.id, String(sp.data.name || sp.id), Money.of(closing.get(sp.id)!), apGl.map.get(k) ?? Money.zero(), od ? Money.zero() : old, apUnposted.get(k) ?? Money.zero(), od ? old : undefined);
    });

    // ---------- العمالة والموظفين والمعدات
    const c = await this.duesContext();
    const payKeys = PERSON_ACCOUNT_KEYS;
    const payGl = await glOf(payKeys);
    const prUnposted = new Map<string, Money>();
    const wp = await this.repo.rows('workerPayments');
    simulate('worker-payment', upTo(wp), await this.repo.sourceIds('worker-payment', true), payKeys, prUnposted);
    simulate('worker-refund', upTo(wp), await this.repo.sourceIds('worker-refund', true), payKeys, prUnposted);
    for (const t of ['worker-payment', 'worker-refund']) simulate(`${t}-reversal`, await this.repo.unreversedDocs(t, 'workerPayments', asOf), new Set(), payKeys, prUnposted);
    simulate('cheque-settlement', notices, new Set(), payKeys, prUnposted);
    simulate('expense-advance', upTo(await this.repo.rows('expenses')), await this.repo.sourceIds('expense-advance', true), payKeys, prUnposted);
    const start = od ? od.slice(0, 7) : firstMonth(c);
    if (start && start <= asOf.slice(0, 7)) {
      for (const [docType, kinds] of Object.entries(ACCRUAL_TYPES)) {
        const posted = await this.repo.sourceIds(docType, true);
        // 12.5ب: مستندات الاستحقاق من محرك المستحقات بس (مش من الأستاذ) — مرة لكل نسخة بيانات ولكل فترة
        const docs = memoResult(c, JSON.stringify(['rcAccruals', docType, start, asOf]), () => {
          const out: { id: string; data: J }[] = [];
          const months = monthsBetween(start, asOf.slice(0, 7));
          for (const kind of kinds as AccKind[]) for (const p of c.people[kind]) {
            const has = personMonths(c, kind, p.id); // الشهور اللي مفيهاش سجلات للشخص استحقاقها صفر (null) — بتتخطّى
            for (const m of months) {
              if (has && !has.has(m)) continue;
              const d = accrualOf(c, kind, p, m, monthEnd(m) <= asOf ? monthEnd(m) : asOf); // الشهر اللي ماخلصش: لحد التاريخ
              if (d) out.push({ id: d.id, data: d as unknown as J });
            }
          }
          return out;
        });
        simulate(docType, docs, posted, payKeys, prUnposted);
      }
    }
    const people: ReturnType<typeof row>[] = [];
    const push = (kind: string, p: J, bal: string) => {
      const k = key(kind, p.id);
      const r = row(kind, p.id, String(p.name || p.code || p.id), Money.of(bal), payGl.map.get(k) ?? Money.zero(), Money.zero(), prUnposted.get(k) ?? Money.zero());
      if (r.subledger !== '0.00' || r.ledger !== '0.00' || r.unposted !== '0.00') people.push(r);
    };
    // 12.5ب: أرصدة شاشة المستحقات لحد التاريخ (من غير الأستاذ) — مرة لكل نسخة بيانات
    // الموظف والمعدة مستحقهم بالشهور: من غير بداية الدالة بتحسب شهر واحد، فبنبدأ من نفس أول شهر بيستخدمه محرك الاستحقاق (غير كده يحصل فرق مش مفسّر)
    // بعد الافتتاحي: رصيد أول المدة + الحركة من تاريخ القطع (نفس رقم شاشة المستحقات) — dues-rules بتعملها لما مفيش بداية
    const from0 = start && !(od && od <= asOf) ? `${start}-01` : undefined;
    const subBalances = memoResult(c, JSON.stringify(['rcBalances', asOf, from0]), () => [
      ...c.people.worker.map((p) => ['worker', p, laborRow(c, 'worker', p, undefined, asOf).bal] as const),
      ...c.people.driver.map((p) => ['driver', p, laborRow(c, 'driver', p, undefined, asOf).bal] as const),
      ...c.people.supervisor.map((p) => ['supervisor', p, supervisorStatement(c, p, undefined, asOf, true).ownBal] as const),
      ...c.people.employee.map((p) => ['employee', p, employeeRow(c, p, from0, asOf).bal] as const),
      ...c.people.equipment.map((p) => ['equipment', p, equipmentRow(c, p, from0, asOf).bal] as const),
    ]);
    for (const [kind, p, bal] of subBalances) push(kind, p, bal);

    // ---------- العملاء ومقاولي الباطن (المستندات والأستاذ من SubledgerService)
    const contracts = (await contractPromise).map(({ type, positions, gl }) => {
      const seen = new Set<string>();
      const rows = positions.map((p) => {
        seen.add(p.partyId);
        const total = (f: (x: Position) => Money) => [...p.keys.values()].reduce((t, x) => t.plus(f(x)), Money.zero());
        return row(type, p.partyId, p.name, total(positionBalance), gl.map.get(p.partyId) ?? Money.zero(), total((x) => x.card), total((x) => x.unposted), total((x) => x.before));
      });
      for (const [id, bal] of gl.map) if (!seen.has(id)) rows.push(row(type, id, id, Money.zero(), bal, Money.zero(), Money.zero()));
      return { rows: rows.filter((r) => r.subledger !== '0.00' || r.ledger !== '0.00' || r.unposted !== '0.00' || r.opening !== '0.00'), noParty: gl.noParty };
    });

    const summary = (rows: ReturnType<typeof row>[], noParty: Money) => {
      const sum = (f: (r: ReturnType<typeof row>) => string) => Money.sum(rows.map(f)).toFixed(2);
      return { count: rows.length, subledger: sum((r) => r.subledger), ledger: sum((r) => r.ledger), opening: sum((r) => r.opening), unposted: sum((r) => r.unposted), unexplained: sum((r) => r.unexplained),
        unexplainedCount: rows.filter((r) => !r.ok).length, ledgerWithoutParty: noParty.toFixed(2) };
    };
    const only = (rows: ReturnType<typeof row>[]) => (q.onlyUnexplained === '1' ? rows.filter((r) => !r.ok) : rows);
    const s1 = summary(suppliers, apGl.noParty), s2 = summary(people, payGl.noParty);
    const [customers, subcontractors] = contracts.map((c) => ({ summary: summary(c.rows, c.noParty), rows: only(c.rows) }));
    const all = [s1, s2, customers.summary, subcontractors.summary];
    return {
      asOf, shadow: await this.activation.isShadow(),
      suppliers: { summary: s1, rows: only(suppliers) },
      people: { summary: s2, rows: only(people) },
      customers, subcontractors, unexplainedCount: all.reduce((n, x) => n + x.unexplainedCount, 0),
      reconciled: all.every((x) => x.unexplainedCount === 0 && x.ledgerWithoutParty === '0.00'),
    };
  }
  /** شاشة المطابقة: الأطراف + المخزون */
  async reconciliationPage(u: AuthUser, q: ReconciliationQuery) {
    const rc = await this.reconciliation(u, q);
    return { ...rc, stock: await this.stockReconciliation(rc.asOf) };
  }
  /**
   * المخزون: قيمته بالوارد أولاً ↔ رصيد «مخزون مواد البناء» (1231) لحد التاريخ. للعرض بس ومش داخلة في حالة المطابقة:
   * الاستلام من غير فاتورة مورد قيده يدوي، فقيمته بتطلع لوحدها («محتاج قيد يدوي») ومش «مش مفسّر».
   */
  private async stockReconciliation(asOf: string) {
    const { ctx, byKey } = await this.context();
    const invId = byKey.get('inventory.materials')?.id as string | undefined;
    const od = await this.repo.openingDate(), from = od && od <= asOf ? od : '1900-01-01';
    const types = ['stock-receipt', 'stock-issue', 'stock-adjustment'];
    const [stock, bal, sold, extracts, sales, posted] = await Promise.all([this.subledger.stock(asOf), this.repo.partyBalances(invId ? [invId] : [], asOf), this.subledger.soldCost(from, asOf),
      this.repo.supplyExtractDocs(from, asOf), this.repo.revenueInvoiceDocs(from, asOf), Promise.all(types.map((t) => this.repo.sourceIds(t, true)))]);
    const effect = (docType: string, d: J): Money | null => {
      const r = templateOf(docType)!.build(d, ctx);
      if ('skip' in r) return null;
      return r.lines.filter((l) => (l.accountId ?? byKey.get(l.key!)?.id) === invId).reduce((t, l) => t.plus(l.debit ?? Money.zero()).minus(l.credit ?? Money.zero()), Money.zero());
    };
    let unposted = Money.zero(), manual = Money.of(sold);
    for (const d of extracts) unposted = unposted.plus(effect('supply-extract', d.data) ?? Money.zero());
    for (const d of sales) unposted = unposted.plus(effect('revenue-invoice', d.data) ?? Money.zero());
    for (const m of stock.moves) {
      const d: J = m.data;
      if (String(d.date || '') < from || d.type === 'transfer' || posted.some((x) => x.has(m.id))) continue;
      const hit = types.map((t) => effect(t, d)).find((x) => x !== null);
      if (hit) unposted = unposted.plus(hit);
      else {
        const v = Money.of(String(d.qty ?? 0)).times(String(d.unitCost || 0)).round();
        manual = d.type === 'in' || d.type === 'adjust_in' ? manual.plus(v) : manual.minus(v);
      }
    }
    const ledger = bal.reduce((t, r) => t.minus(r.balance), Money.zero());
    const unexplained = stock.value.minus(ledger).minus(unposted).minus(manual), before = invId && od && od <= asOf ? await this.subledger.stockBeforeOpening(invId, od, asOf) : Money.zero();
    return { valuation: stock.value.toFixed(2), ledger: ledger.toFixed(2), unposted: unposted.toFixed(2), manual: manual.toFixed(2), unexplained: unexplained.toFixed(2), beforeOpening: before.toFixed(2), ok: unexplained.abs().round(2).isZero() };
  }

  private async view(b: J, names?: Map<string, string>) {
    const n = names ?? new Map((await this.repo.users()).map((x) => [x.id, x.name]));
    return {
      id: b.id, docType: b.doc_type, label: templateOf(b.doc_type)?.label || b.doc_type, templateVersion: b.template_version, dateFrom: b.date_from, dateTo: b.date_to,
      status: b.status, statusLabel: labelOf(JOURNAL_STATUSES, b.status), journalCount: b.journal_count, total: Money.of(b.total).toFixed(2), skippedCount: (b.skipped || []).length,
      createdBy: n.get(b.created_by) || '', postedBy: b.posted_by ? n.get(b.posted_by) || '' : '', postedAt: b.posted_at, cancelReason: b.cancel_reason, approvalRequestId: b.approval_request_id, rev: b.row_version,
    };
  }
  /** حالة القيد لمستندات من نوع واحد: القيد الأصلي وقيد العكس (لو فيه) */
  async statusOf(u: AuthUser, docType: string, idsCsv: string) {
    this.assert(u, 'gl.posting', 'view');
    const t = templateOf(docType);
    if (!t || docType.endsWith('-reversal')) throw bad('نوع المستند غير معروف');
    const ids = [...new Set((idsCsv || '').split(',').map((x) => x.trim()).filter(Boolean))];
    if (!ids.length || ids.length > 200) throw bad('ابعت من 1 لـ 200 مستند');
    const rows = await this.repo.journalsOfSources([docType, `${docType}-reversal`], ids);
    const out: Record<string, { journal: { id: string; number: string | null; status: string } | null; reversal: { id: string; number: string | null; status: string } | null }> = {};
    for (const id of ids) out[id] = { journal: null, reversal: null };
    for (const r of rows) out[r.source_id][r.source_type === docType ? 'journal' : 'reversal'] = { id: r.id, number: r.number, status: r.status };
    return out;
  }
  async list(u: AuthUser) {
    this.assert(u, 'gl.posting', 'view');
    const [rows, users] = await Promise.all([this.repo.batches(), this.repo.users()]);
    const names = new Map(users.map((x) => [x.id, x.name]));
    return { rows: await Promise.all(rows.map((b) => this.view(b, names))), pending: await this.pending() };
  }
  async get(u: AuthUser, id: string) {
    this.assert(u, 'gl.posting', 'view');
    const b = await this.repo.batch(id);
    if (!b) throw new NotFoundException({ statusCode: 404, code: 'NOT_FOUND', message: 'الدفعة غير موجودة' });
    const journals = await this.repo.batchJournals(id);
    return { ...(await this.view(b)), skipped: b.skipped || [], journals: journals.map((j) => ({ id: j.id, number: j.number, date: j.date, description: j.description, status: j.status, total: Money.of(j.total).toFixed(2), sourceId: j.source_id })) };
  }
  /** إرسال الدفعة للاعتماد (كوحدة) — كل تواريخها في فترات مفتوحة */
  async submit(u: AuthUser, id: string, dto: BatchActionDto, req: Request) {
    this.assert(u, 'gl.posting', 'edit');
    const b = await this.repo.batch(id);
    if (!b) throw new NotFoundException({ statusCode: 404, code: 'NOT_FOUND', message: 'الدفعة غير موجودة' });
    if (b.row_version !== dto.rev) throw conflict();
    if (b.status !== 'draft') throw bad(`الدفعة «${labelOf(JOURNAL_STATUSES, b.status)}» — الإرسال للمسودة بس`, 'NOT_DRAFT');
    const dates = await this.repo.journalDatesStatus(id);
    const badDate = dates.find((d) => d.status !== 'open');
    if (badDate) throw bad(badDate.status ? `الفترة المالية لتاريخ ${badDate.date} مقفولة` : `مفيش فترة مالية لتاريخ ${badDate.date} — اعمل السنة المالية الأول`, 'PERIOD');
    let r: { id: string };
    try { r = await this.approvals.submit({ documentType: BATCH_DOC_TYPE, documentId: id, amount: Money.of(b.total).toFixed() }, u, req); } catch (e) {
      const code = (e as { response?: { code?: string } })?.response?.code;
      if (code === 'UNKNOWN_DOCUMENT_TYPE') throw bad('نوع المستند «دفعة ترحيل» (gl-posting-batch) مش متعرّف في الاعتمادات — مدير النظام يعرّفه ويعرّف مساره', 'NO_DOC_TYPE');
      throw e;
    }
    await this.tx.run(async (em) => {
      await this.repo.updateBatch(em, id, { status: 'submitted', approval_request_id: r.id });
      await this.repo.setBatchJournals(em, id, 'submitted');
      await this.repo.addEvent(em, 'gl-posting-batch.submitted', id, { id, requestId: r.id }, u.id);
    });
    return this.get(u, id);
  }
  async cancel(u: AuthUser, id: string, dto: BatchActionDto) {
    this.assert(u, 'gl.posting', 'edit');
    const reason = (dto.reason || '').trim();
    if (!reason) throw bad('اكتب سبب الإلغاء');
    await this.tx.run(async (em) => {
      const b = await this.repo.batch(id, em, true);
      if (!b) throw new NotFoundException({ statusCode: 404, code: 'NOT_FOUND', message: 'الدفعة غير موجودة' });
      if (b.row_version !== dto.rev) throw conflict();
      if (b.status !== 'draft') throw bad(b.status === 'posted' ? 'الدفعة اترحّلت — التصحيح بقيود عكسية' : `الدفعة «${labelOf(JOURNAL_STATUSES, b.status)}» — الإلغاء للمسودة بس`, 'NOT_DRAFT');
      await this.repo.setBatchJournals(em, id, 'cancelled');
      await this.repo.updateBatch(em, id, { status: 'cancelled', cancel_reason: reason });
      await this.repo.addEvent(em, 'gl-posting-batch.cancelled', id, { id, reason }, u.id);
    });
    return this.get(u, id);
  }
  /** ترحيل الدفعة كلها في معاملة واحدة — المدير المالي، ومن غير اللي ولّدها؛ لو قيد واحد فشل (فترة / ثابت في القاعدة) مفيش حاجة بتترحّل */
  async post(u: AuthUser, id: string, dto: BatchActionDto) {
    this.assert(u, 'gl.posting', 'view');
    this.assert(u, 'gl.periods', 'edit');
    let posted = 0;
    try {
      await this.tx.run(async (em) => {
        const b = await this.repo.batch(id, em, true);
        if (!b) throw new NotFoundException({ statusCode: 404, code: 'NOT_FOUND', message: 'الدفعة غير موجودة' });
        if (b.row_version !== dto.rev) throw conflict();
        if (b.status !== 'approved') throw bad(`الدفعة «${labelOf(JOURNAL_STATUSES, b.status)}» — الترحيل للمعتمدة بس`, 'NOT_APPROVED');
        if (b.created_by === u.id) throw bad('الترحيل لازم يكون من شخص غير اللي ولّد الدفعة', 'SOD');
        for (const j of await this.repo.batchJournals(id, em, true)) {
          if (j.status === 'posted') continue;
          const year = j.date.slice(0, 4);
          const n = await this.numbering.issue(em, `gl.journal.${year}`, 'gl-journal', j.id, u.id);
          await this.repo.postJournal(em, j.id, `JV-${year}-${String(n).padStart(5, '0')}`, u.id);
          posted += 1;
        }
        await this.repo.updateBatch(em, id, { status: 'posted', posted_by: u.id, posted_at: new Date() });
        await this.repo.addEvent(em, 'gl-posting-batch.posted', id, { id, journals: posted, total: Money.of(b.total).toFixed(2) }, u.id);
      });
    } catch (e) {
      const m = String((e as Error)?.message || '');
      if (/GL_PERIOD_CLOSED|GL_NO_PERIOD/.test(m)) throw bad('فيه قيد في الدفعة تاريخه في فترة مقفولة أو مالهاش فترة — مفيش حاجة اترحّلت', 'PERIOD');
      if (/GL_/.test(m)) throw bad(`قيد في الدفعة مخالف لثوابت القيود (${m.split(':')[0]}) — مفيش حاجة اترحّلت`, 'GL_INVARIANT');
      throw e;
    }
    return this.get(u, id);
  }
}
