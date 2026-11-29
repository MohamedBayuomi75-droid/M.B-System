import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, OnModuleInit } from '@nestjs/common';
import type { Request } from 'express';
import { randomUUID } from 'node:crypto';
import { ApprovalsService } from '../approvals/approvals.service';
import type { AuthUser } from '../auth/auth.types';
import { hasPagePermission } from '../authz/effective-permissions';
import { Money } from '../common/money';
import { TransactionRunner } from '../common/transaction';
import { NumberingService } from '../numbering/numbering.service';
import { BatchActionDto, GenerateBatchDto } from './gl.dto';
import { J, labelOf } from './gl-rules';
import { JOURNAL_STATUSES } from './journals.service';
import { PostCtx, POSTING_TEMPLATES, SOURCE_COLLECTION, TLine, templateOf } from './posting-templates';
import { PostingRepository } from './posting.repository';

export const BATCH_DOC_TYPE = 'gl-posting-batch';
const bad = (message: string, code = 'VALIDATION') => new BadRequestException({ statusCode: 400, code, message });
const conflict = () => new ConflictException({ statusCode: 409, code: 'CONFLICT', message: 'الدفعة اتعدّلت من مستخدم تاني — حدّث الصفحة' });

/**
 * الترحيل «الظل» من المستندات التشغيلية (10.4، DEC-0148 د-7):
 *  - القالب لازم يبقى **معتمد بنسخته** (المدير المالي) قبل أي توليد.
 *  - **التوليد بإجراء صريح**: نوع مستند + فترة ← دفعة فيها قيد مسودة لكل مستند مالوش قيد (والقاعدة بتمنع قيدين شغّالين لنفس المستند)،
 *    والمستندات اللي مالهاش أثر أو ناقصة بتتسجّل «متخطّاة» بسببها.
 *  - الدفعة بتتعتمد كوحدة (محرك الاعتمادات، فصل المهام إلزامي) ← وبتترحّل كلها في معاملة واحدة (كل قيد برقم JV-) من المدير المالي (غير اللي ولّدها).
 *  - الإلغاء قبل الترحيل بيرجّع المستندات متاحة للتوليد تاني. مفيش ترحيل آلي.
 */
@Injectable()
export class PostingService implements OnModuleInit {
  constructor(private readonly repo: PostingRepository, private readonly tx: TransactionRunner, private readonly numbering: NumberingService, private readonly approvals: ApprovalsService) {}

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
    this.assert(u, 'gl.journals', 'view');
    const [approvals, accounts] = await Promise.all([this.repo.approvals(), this.repo.accounts()]);
    const byKey = new Map(accounts.filter((a) => a.system_key).map((a) => [a.system_key, a]));
    return {
      rows: POSTING_TEMPLATES.map((t) => {
        const ap = approvals.filter((a) => a.doc_type === t.docType && a.version === t.version).pop();
        const missing = t.keys.filter((k) => { const a = byKey.get(k); return !a || !a.active || a.child_count > 0; });
        return { docType: t.docType, version: t.version, label: t.label, source: t.source, spec: t.spec,
          accounts: t.keys.map((k) => ({ key: k, code: byKey.get(k)?.code || '', name: byKey.get(k)?.name || '' })), missingKeys: missing,
          approved: !!ap, approvedBy: ap?.by_name || '', approvedAt: ap?.approved_at || null };
      }),
    };
  }
  /** اعتماد نسخة القالب (المدير المالي — صلاحية الفترات): بعدها بس التوليد مسموح */
  async approveTemplate(u: AuthUser, docType: string, note?: string) {
    this.assert(u, 'gl.periods', 'edit');
    const t = templateOf(docType);
    if (!t) throw new NotFoundException({ statusCode: 404, code: 'NOT_FOUND', message: 'القالب غير موجود' });
    await this.tx.run(async (em) => {
      await this.repo.approve(em, t.docType, t.version, u.id, (note || '').trim() || null);
      await this.repo.addEvent(em, 'gl-posting-template.approved', `${t.docType}@${t.version}`, { docType: t.docType, version: t.version }, u.id);
    });
    return this.templates(u);
  }

  private async context(em?: Parameters<PostingRepository['accounts']>[0]) {
    const [accounts, centers, projects, treasuries] = await Promise.all([this.repo.accounts(em), this.repo.costCenters(em), this.repo.projects(em), this.repo.treasuries(em)]);
    const byKey = new Map(accounts.filter((a) => a.system_key).map((a) => [a.system_key as string, a]));
    const byId = new Map(accounts.map((a) => [a.id, a]));
    const ccByProject = new Map(centers.filter((c) => c.project_id && c.active).map((c) => [c.project_id as string, c.id as string]));
    const projByName = new Map(projects.map((p) => [p.name, p.id]));
    const tr = new Map(treasuries.map((t) => [t.id, t.account_id]));
    const adminCc = centers.find((c) => c.kind === 'admin' && c.active)?.id ?? null;
    const ctx: PostCtx = {
      ccByProjectId: (id) => ccByProject.get(id) ?? null,
      ccByProjectName: (name) => { const id = name ? projByName.get(name) : undefined; return id ? ccByProject.get(id) ?? null : null; },
      adminCc,
      treasuryAccount: (id) => (id && tr.get(id)) || byKey.get('cash.main')?.id || null,
    };
    return { ctx, byKey, byId };
  }

  /** توليد دفعة: قيد مسودة لكل مستند في الفترة مالوش قيد شغّال — ومن غير ما يلمس المستندات نفسها */
  async generate(u: AuthUser, dto: GenerateBatchDto) {
    this.assert(u, 'gl.journals', 'add');
    const t = templateOf(dto.docType);
    if (!t) throw bad('نوع المستند مالوش قالب');
    if (dto.dateFrom > dto.dateTo) throw bad('بداية الفترة بعد نهايتها');
    const id = randomUUID();
    await this.tx.run(async (em) => {
      if (!(await this.repo.approvals(em)).some((a) => a.doc_type === t.docType && a.version === t.version)) throw bad(`قالب «${t.label}» (نسخة ${t.version}) مش معتمد — المدير المالي يعتمده الأول`, 'TEMPLATE_NOT_APPROVED');
      const { ctx, byKey, byId } = await this.context(em);
      for (const k of t.keys) { const a = byKey.get(k); if (!a) throw bad(`حساب القالب «${k}» مش موجود في الدليل`, 'TEMPLATE_ACCOUNT'); if (a.child_count > 0 || !a.active) throw bad(`حساب القالب ${a.code} مش تحليلي أو موقوف`, 'TEMPLATE_ACCOUNT'); }
      const docs = await this.repo.documents(SOURCE_COLLECTION[t.docType], t.docType, dto.dateFrom, dto.dateTo, em);
      const skipped: { id: string; reason: string }[] = [];
      const journals: { id: string; date: string; description: string; total: Money; lines: J[]; sourceId: string }[] = [];
      for (const d of docs) {
        const r = t.build(d.data, ctx);
        if ('skip' in r) { if (!/مش مرتجع|قالبه لوحده/.test(r.skip)) skipped.push({ id: d.id, reason: r.skip }); continue; }
        const lines = r.lines.map((l: TLine) => ({ account_id: l.accountId ?? byKey.get(l.key!)!.id, cost_center_id: l.cc ?? null, debit: (l.debit ?? Money.zero()).toFixed(), credit: (l.credit ?? Money.zero()).toFixed(), description: l.description }));
        const dr = Money.sum(lines.map((l) => l.debit)), cr = Money.sum(lines.map((l) => l.credit));
        if (!dr.eq(cr) || dr.isZero()) { skipped.push({ id: d.id, reason: 'القيد مش متوازن' }); continue; }
        const needCc = lines.find((l) => byId.get(l.account_id)?.requires_cost_center && !l.cost_center_id);
        if (needCc) { skipped.push({ id: d.id, reason: `الحساب ${byId.get(needCc.account_id)?.code} محتاج مركز تكلفة — اعمل مزامنة المشاريع` }); continue; }
        journals.push({ id: randomUUID(), date: r.date, description: r.description, total: dr, lines, sourceId: d.id });
      }
      if (!journals.length) throw bad(skipped.length ? `مفيش مستندات تتولّد — ${skipped.length} متخطّى (${skipped[0].reason})` : 'مفيش مستندات جديدة في الفترة دي', 'NOTHING_TO_POST');
      const total = Money.sum(journals.map((j) => j.total));
      await this.repo.insertBatch(em, { id, doc_type: t.docType, template_version: t.version, date_from: dto.dateFrom, date_to: dto.dateTo, journal_count: journals.length, total: total.toFixed(), skipped, created_by: u.id });
      for (const j of journals) await this.repo.insertJournal(em, { id: j.id, date: j.date, description: j.description, total: j.total.toFixed(), created_by: u.id, source_type: t.docType, source_id: j.sourceId, batch_id: id }, j.lines);
      await this.repo.addEvent(em, 'gl-posting-batch.generated', id, { id, docType: t.docType, journals: journals.length, skipped: skipped.length, total: total.toFixed(2) }, u.id);
    }).catch((e) => { if (/uq_gl_journals_source/.test(String(e?.message))) throw bad('فيه مستند اتولّد له قيد في نفس اللحظة — جرّب تاني'); throw e; });
    return this.get(u, id);
  }

  private async view(b: J, names?: Map<string, string>) {
    const n = names ?? new Map((await this.repo.users()).map((x) => [x.id, x.name]));
    return {
      id: b.id, docType: b.doc_type, label: templateOf(b.doc_type)?.label || b.doc_type, templateVersion: b.template_version, dateFrom: b.date_from, dateTo: b.date_to,
      status: b.status, statusLabel: labelOf(JOURNAL_STATUSES, b.status), journalCount: b.journal_count, total: Money.of(b.total).toFixed(2), skippedCount: (b.skipped || []).length,
      createdBy: n.get(b.created_by) || '', postedBy: b.posted_by ? n.get(b.posted_by) || '' : '', postedAt: b.posted_at, cancelReason: b.cancel_reason, approvalRequestId: b.approval_request_id, rev: b.row_version,
    };
  }
  async list(u: AuthUser) {
    this.assert(u, 'gl.journals', 'view');
    const [rows, users] = await Promise.all([this.repo.batches(), this.repo.users()]);
    const names = new Map(users.map((x) => [x.id, x.name]));
    return { rows: await Promise.all(rows.map((b) => this.view(b, names))) };
  }
  async get(u: AuthUser, id: string) {
    this.assert(u, 'gl.journals', 'view');
    const b = await this.repo.batch(id);
    if (!b) throw new NotFoundException({ statusCode: 404, code: 'NOT_FOUND', message: 'الدفعة غير موجودة' });
    const journals = await this.repo.batchJournals(id);
    return { ...(await this.view(b)), skipped: b.skipped || [], journals: journals.map((j) => ({ id: j.id, number: j.number, date: j.date, description: j.description, status: j.status, total: Money.of(j.total).toFixed(2), sourceId: j.source_id })) };
  }
  /** إرسال الدفعة للاعتماد (كوحدة) — كل تواريخها في فترات مفتوحة */
  async submit(u: AuthUser, id: string, dto: BatchActionDto, req: Request) {
    this.assert(u, 'gl.journals', 'edit');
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
    this.assert(u, 'gl.journals', 'edit');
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
    this.assert(u, 'gl.journals', 'view');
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
