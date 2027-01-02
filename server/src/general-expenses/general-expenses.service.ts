import { AutoPostingService } from '../gl/auto-posting.service';
import { centerRuleOf } from '../gl/cost-center-rules';
import { COST_CENTER_KINDS, labelOf } from '../gl/gl-rules';
import { costTypeOf, guideOf, itemDefaults, lockedMessage, manualEntryOf } from '../gl/expense-items-rules';
import { groupLabel, lineSourceLabel } from '../gl/ledger-source';
import { hasPagePermission } from '../authz/effective-permissions';
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { EntityManager } from 'typeorm';
import type { AuthUser } from '../auth/auth.types';
import { Money } from '../common/money';
import { TransactionRunner } from '../common/transaction';
import { EXPENSE_ITEM_TEMPLATE } from '../gl/expense-item-template';
import { amortSchedule } from '../gl/expense-items-rules';
import type { J } from '../gl/gl-rules';
import type { PostCtx } from '../gl/posting-templates';
import { NumberingService } from '../numbering/numbering.service';
import { FundsService } from '../gl/funds.service';
import { CHEQUE } from '../gl/payment-lines';
import { paymentTerms } from '../gl/payment-terms';
import { PartyActiveService } from '../party-status/party-active.service';
import { GxActionDto, GxApprovalLimitDto, GxBaseDto, GxListQuery, GxPayCancelDto, GxPayDto, GxTreeQuery, UpdateGxDto } from './general-expenses.dto';
import { GeneralExpensesExtrasRepository } from './general-expenses-extras.repository';
import { GeneralExpensesRepository } from './general-expenses.repository';
import { buildExpenseTree, codeOf, DOC_TYPES, GX_STATUS, inScope, isBidBond, lineTotal, PAY_METHODS, sumLines } from './general-expenses-rules';

export const GX_DOC_TYPE = 'general-expense';
export const GX_PAY_DOC_TYPE = 'general-expense-payment';
const bad = (message: string, code = 'VALIDATION') => new BadRequestException({ statusCode: 400, code, message });
const forbid = (message: string, code = 'FORBIDDEN') => new ForbiddenException({ statusCode: 403, code, message });
const conflict = (message = 'السجل اتعدّل من مستخدم تاني — حدّث الصفحة', code = 'CONFLICT') => new ConflictException({ statusCode: 409, code, message });
const notFound = () => new NotFoundException({ statusCode: 404, code: 'NOT_FOUND', message: 'المصروف غير موجود' });
const money = (v: unknown) => Money.of(String(v ?? '0')).toFixed();
/** المدير المالي (والأدمن) بس هما اللي يعتمدوا فوق حد المبلغ */
const isFinanceApprover = (u: AuthUser) => u.role === 'admin' || u.role === 'financeManager';
const overLimit = (total: unknown, limit: string) => !Money.of(limit).isZero() && Money.of(String(total ?? '0')).cmp(limit) >= 0;
const EDITABLE: string[] = [GX_STATUS.draft, GX_STATUS.rejected];

/**
 * مستند المصروف العام (مرحلة ب): بند من الدليل + مركز تكلفة + بنود + طريقة دفع. الدورة: مسودة ← بانتظار الاعتماد ← معتمد/مرفوض/ملغي.
 * المعتمد قيده بيترحّل مع اعتماده (قالب expense-item بعد اعتماد القالب). المرحَّل ما بيتعدّلش ولا بيتلغيش.
 * فصل المهام: اللي أنشأ أو أرسل مايعتمدش. مفيش حذف نهائي — الإلغاء بسبب بيحفظ الرقم.
 */
/** خصائص البند: المحفوظة، ولو لسه ماتزامنش فالافتراضية. اللي شاشة تانية بتسجّله مقفول هنا (expense-items-rules) */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function effectiveItem(a: Record<string, any>): Record<string, any> | null {
  const guide = guideOf(a.system_key), manual_entry = manualEntryOf(a as { system_key: string | null; manual_entry: boolean | null });
  if (a.manual_entry == null) {
    if (!costTypeOf(a.code)) return null;
    const d = itemDefaults(a as { code: string; system_key: string | null });
    return { ...a, guide, manual_entry, cost_type: d.costType, requires_project: d.requiresProject, requires_attachment: d.requiresAttachment, splittable: d.splittable, max_amount: d.maxAmount };
  }
  return { ...a, guide, manual_entry };
}

@Injectable()
export class GeneralExpensesService {
  constructor(private readonly repo: GeneralExpensesRepository, private readonly extras: GeneralExpensesExtrasRepository, private readonly tx: TransactionRunner, private readonly numbering: NumberingService, private readonly partyActive: PartyActiveService, private readonly funds: FundsService, private readonly auto: AutoPostingService) {}

  /** الأرصدة المتاحة بتظهر بس للي بيقدر يسجّل مصروف أو عنده صلاحية الخزاين */
  private seesBalances(u: AuthUser): boolean {
    return hasPagePermission(u.permissions, 'expenses', 'add') || hasPagePermission(u.permissions, 'gl.treasury', 'view');
  }
  private async treasuryOptions(u: AuthUser, list: Record<string, unknown>[]) {
    const see = this.seesBalances(u);
    return Promise.all(list.map(async (x) => ({ accountId: x.id as string, accountCode: x.code as string, name: x.name as string, kind: x.kind as string,
      available: see ? (await this.funds.available(x.id as string)).available.toFixed() : null })));
  }
  /** المتاح في الحساب الافتراضي لكل طريقة دفع */
  private async defaultBalances(u: AuthUser) {
    const out: Record<string, string | null> = {};
    for (const m of ['cash', 'sites', 'bank']) {
      const id = this.seesBalances(u) ? await this.funds.accountIdOfPayMethod(m, null) : null;
      out[m] = id ? (await this.funds.available(id)).available.toFixed() : null;
    }
    return out;
  }
  /** تبويب «عُهد المواقع»: كل عُهدة برصيدها المرحَّل والملتزم والمتاح وآخر حركاتها */
  async custodies(u: AuthUser) {
    if (!this.seesBalances(u)) throw new ForbiddenException({ statusCode: 403, code: 'FORBIDDEN', message: '🔒 ماعندكش صلاحية أرصدة العُهد' });
    const rows = (await this.repo.treasuries()).filter((t) => t.kind === 'custody');
    return {
      rows: await Promise.all(rows.map(async (t) => {
        const x = await this.funds.available(t.id as string);
        return { accountId: t.id as string, accountCode: t.code as string, name: t.name as string, custodian: (t.custodian as string | null) ?? '',
          balance: x.balance.toFixed(), pending: x.pending.toFixed(), available: x.available.toFixed(),
          lines: (await this.repo.recentLines(t.id as string)).map((l) => ({ date: l.date as string, number: l.number as string, debit: money(l.debit as string), credit: money(l.credit as string) })) };
      })),
    };
  }

  // ======================= خيارات الفورم
  async options(u: AuthUser) {
    const [accounts, credit, centers, threshold, treasuries] = await Promise.all([this.repo.items(), this.repo.creditAccounts(), this.repo.costCenters(), this.repo.attachThreshold(), this.repo.treasuries()]);
    const equipment = await this.repo.equipment();
    // كل الحسابات التحليلية النشطة تحت فروع المصروفات. المقفول بيظهر ومعاه شاشته (guide)، واللي المحاسب قفله مابيظهرش
    const items = accounts.map(effectiveItem).filter((i): i is Record<string, any> => !!i && (i.manual_entry || !!i.guide?.locked));
    return {
      equipment,
      items: items.map((i) => ({ guide: i.guide, accountId: i.id, code: i.code, name: i.name, group: i.group_name ?? '', costType: i.cost_type, requiresProject: i.requires_project, requiresAttachment: i.requires_attachment, splittable: i.splittable, maxAmount: i.max_amount == null ? null : money(i.max_amount),
        // المركز حسب البند: الأنواع المسموحة (null = أي مركز)، والنوع اللي بيتختار لوحده
        centerKinds: i.requires_project ? centerRuleOf(i.code).kinds : null, centerAuto: centerRuleOf(i.code).auto })),
      treasuries: await this.treasuryOptions(u, treasuries), defaults: await this.defaultBalances(u),
      creditAccounts: credit.map((a) => ({ id: a.id, code: a.code, name: a.name })), costCenters: centers.map((c) => ({ id: c.id, code: c.code, name: c.name, kind: c.kind, kindLabel: labelOf(COST_CENTER_KINDS, c.kind), projectId: c.project_id })),
      people: hasPagePermission(u.permissions, 'expenses', 'add') ? await this.repo.peopleNames(this.scopeOf(u)) : [], payMethods: PAY_METHODS, docTypes: DOC_TYPES, attachThreshold: money(threshold), approvalLimit: money(await this.repo.approvalLimit()), canSetLimit: isFinanceApprover(u),
    };
  }

  /** حد اعتماد المدير المالي بالمبلغ — الأدمن أو المدير المالي بس يغيّروه، وبيتسجّل في الأحداث */
  async setApprovalLimit(u: AuthUser, dto: GxApprovalLimitDto) {
    if (!isFinanceApprover(u)) throw forbid('تغيير حد الاعتماد للمدير المالي أو الأدمن بس');
    const v = Money.of(dto.limit);
    if (v.isNegative()) throw bad('الحد مايبقاش سالب');
    await this.tx.run(async (em) => {
      const before = await this.repo.approvalLimit(em);
      await this.repo.setApprovalLimit(em, v.toFixed(), u.id);
      await this.repo.addEvent(em, 'general-expense.approval-limit-changed', 'settings', { before, after: v.toFixed() }, u.id);
    });
    return { approvalLimit: v.toFixed() };
  }

  // ======================= القراءة
  /** مشروعات المستخدم، وnull = كلها */
  private scopeOf(u: AuthUser): string[] | null { return u.role === 'admin' || !u.projectScope ? null : u.projectScope; }
  private async view(u: AuthUser, r: J, names?: Map<string, string>, limit?: string) {
    const lim = limit ?? await this.repo.approvalLimit();
    const needsFinance = overLimit(r.total, lim);
    const n = names ?? await this.repo.userNames([r.created_by, r.submitted_by, r.approved_by, r.cancelled_by].filter(Boolean));
    const journal = r.journal ?? await this.repo.journalOf(r.id);
    const mine = r.created_by === u.id || r.submitted_by === u.id;
    return {
      id: r.id, code: r.code, status: r.status, expenseDate: r.expense_date_s, description: r.description,
      accountId: r.account_id, accountCode: r.account_code, accountName: r.account_name, projectId: r.project_id, projectName: r.project_name ?? null,
      costCenterId: r.cost_center_id, costCenterName: r.cost_center_name ?? null, partyName: r.party_name, docType: r.doc_type, externalRef: r.external_ref,
      equipmentId: r.equipment_id ?? null, equipmentName: r.equipment_name ?? null, boqItemId: r.boq_item_id ?? null,
      prepaidMonths: r.prepaid_months ?? null, prepaidFrom: r.prepaid_from_s ?? null, payMethod: r.pay_method, payAccountId: r.pay_account_id ?? null, payMethodLabel: PAY_METHODS.find((m) => m.code === r.pay_method)?.label ?? r.pay_method, creditAccountId: r.credit_account_id,
      dueDate: r.due_date_s ?? null, notes: r.notes, total: money(r.total),
      createdBy: n.get(r.created_by) ?? '', submittedBy: r.submitted_by ? n.get(r.submitted_by) ?? '' : '', approvedBy: r.approved_by ? n.get(r.approved_by) ?? '' : '',
      rejectReason: r.reject_reason, cancelReason: r.cancel_reason, journal: journal ? { number: journal.number, status: journal.status } : null, rev: r.row_version,
      can: {
        edit: EDITABLE.includes(r.status), submit: EDITABLE.includes(r.status),
        needsFinanceApproval: needsFinance, approve: r.status === GX_STATUS.submitted && !!u.docActions?.approve && !mine && (!needsFinance || isFinanceApprover(u)), reject: r.status === GX_STATUS.submitted && !!u.docActions?.reject && !mine,
        cancel: !journal && (r.status !== GX_STATUS.approved || !!u.docActions?.cancel) && r.status !== GX_STATUS.cancelled,
      },
    };
  }

  async list(u: AuthUser, q: GxListQuery) {
    const limit = await this.repo.approvalLimit();
    const res = await this.repo.list({ q: q.q?.trim() || undefined, status: q.status || undefined, from: q.from, to: q.to, accountId: q.accountId, codes: q.codes, attention: q.attention === '1', ledger: q.ledger === '1', source: q.source, scope: this.scopeOf(u), offset: q.offset ?? 0, limit: q.limit ?? 50 });
    const names = await this.repo.userNames([...new Set(res.rows.flatMap((r) => [r.created_by, r.submitted_by, r.approved_by, r.cancelled_by]).filter(Boolean))]);
    // مصدر واحد مختار: أرقام الكروت بتاعته بس، وتقسيم المصادر (sources) فاضل على الكل عشان مجموعه = الإجمالي
    const src = res.source, d = src && src !== 'docs' ? { n: 0, live: 0, sum: '0', unposted: 0, noFiles: 0 } : res.docs;
    const gl = res.groups.filter((g) => !src || g.source === src), glCount = gl.reduce((n, g) => n + g.n, 0), glSum = Money.sum(gl.map((g) => g.sum));
    const by = (s: string) => (d === res.docs ? res.byStatus.find((x) => x.status === s) : undefined);
    const sum = glSum.plus(d.sum).toFixed();
    return {
      total: d.n + glCount, sum, offset: q.offset ?? 0, limit: q.limit ?? 50,
      cards: { count: d.live + glCount, sum, ledgerCount: glCount, ledgerSum: glSum.toFixed(), unposted: d.unposted, noFiles: d.noFiles, pending: by(GX_STATUS.submitted)?.n ?? 0, drafts: by(GX_STATUS.draft)?.n ?? 0, approved: by(GX_STATUS.approved)?.n ?? 0, approvedSum: money(by(GX_STATUS.approved)?.sum ?? 0) },
      sources: res.ledger ? [{ source: 'docs', n: res.docs.live, sum: res.docs.sum }, ...res.groups].map((g) => ({ source: g.source, label: groupLabel(g.source), count: g.n, sum: money(g.sum) })) : [],
      rows: await Promise.all(res.rows.map(async (r) => (r.ledger ? this.ledgerView(r) : this.view(u, r, names, limit)))),
    };
  }
  /** سطر قيد مرحَّل من غير مستند مصروف: للعرض بس، ومفيش عليه أي إجراء من هنا */
  private ledgerView(r: J) {
    return { id: `gl-${r.id}`, ledger: true, code: null, status: 'قيد مرحَّل', expenseDate: r.date, description: r.title, accountId: r.account_id, accountCode: r.account_code, accountName: r.account_name,
      costCenterName: r.cost_center_name ?? null, payMethodLabel: '', total: money(r.amount), journal: { number: r.number, status: 'posted' }, journalId: r.journal_id, source: r.source, sourceId: r.source_id ?? null, sourceLabel: lineSourceLabel(r as never) };
  }

  /** شجرة المصروفات بالحسابات: كل أب مجموع أولاده، وكروت الإجمالي. مع القيود (ledger) الفروع بتفضل ظاهرة حتى لو مفيش عليها حركة (زي 63 و66) */
  async tree(u: AuthUser, q: GxTreeQuery) {
    const scope = this.scopeOf(u), ledger = q.ledger === '1' && q.attention !== '1', codes = (q.codes ?? '').split(',');
    const d = await this.repo.treeData({ from: q.from, to: q.to, codes: q.codes, attention: q.attention === '1', ledger, scope });
    const t = buildExpenseTree(d.accounts as never, d.aggs.map((a) => ({ account_id: a.account_id, status: a.status, n: a.n, sum: a.sum, attention: a.attention })),
      (a) => ledger && a.code.length <= 3 && codes.some((c) => a.code.startsWith(c)));
    return { from: q.from ?? null, to: q.to ?? null, attentionOnly: q.attention === '1', total: t.total, roots: t.roots };
  }

  private async load(u: AuthUser, id: string, em?: EntityManager, lock = false): Promise<J> {
    const r = await this.repo.one(id, em, lock);
    if (!r || !inScope(u, r.project_id)) throw notFound();
    return r;
  }
  async get(u: AuthUser, id: string) {
    const r = await this.load(u, id);
    const row = (await this.repo.detail(id)) ?? r;
    const lines = await this.repo.lines(id);
    const v = await this.view(u, row);
    const schedule = row.prepaid_months ? amortSchedule(money(row.total), row.prepaid_from_s, row.prepaid_months) : null;
    const custody = row.pay_method === 'sites' && !v.journal ? await this.custodyFor(id, money(row.total), row.pay_account_id) : null;
    const al = await this.repo.allocations(id);
    const allocated = al.reduce((a, x) => a.plus(String(x.amount)), Money.zero());
    const allocations = al.length ? { rows: al.map((a) => ({ projectId: a.project_id, projectName: a.project_name ?? null, costCenterName: a.cost_center_name, amount: money(a.amount) })), allocated: allocated.toFixed(), unallocated: Money.of(String(row.total)).minus(allocated.toFixed()).toFixed() } : null;
    const budget = await this.budgetFor(row);
    const pays = row.pay_method === 'credit' ? await this.payView(id, row, v) : null;
    return { ...v, allocations, budget, schedule, custody, payments: pays, attachments: await this.repo.attachmentCount(id),
      lines: lines.map((l) => ({ lineNo: l.line_no, description: l.description, quantity: money(l.quantity), unit: l.unit, unitPrice: money(l.unit_price), discount: money(l.discount), total: money(l.total) })) };
  }

  /** تحذير ميزانية البند السنوية (مش منع): اللي ملتزم بيه على البند + المصروف ده لو لسه مش ملتزم بيه */
  private async budgetFor(row: J) {
    const year = Number(String(row.expense_date_s).slice(0, 4));
    const budget = await this.extras.budgetOf(row.account_id, year);
    if (budget == null) return null;
    const used = Money.of(await this.extras.usedOf(row.account_id, year, row.id));
    const counts = row.status !== GX_STATUS.cancelled && row.status !== GX_STATUS.rejected;
    const after = counts ? used.plus(String(row.total)) : used;
    return { year, budget: money(budget), used: used.toFixed(), after: after.toFixed(), remaining: Money.of(budget).minus(after.toFixed()).toFixed(), over: after.cmp(budget) > 0 };
  }

  /** رصيد العُهدة (1212) المرحَّل، والملتزم بيه من مصروفات لسه ماترحّلتش، والمتاح، وغير المسوّى بالـ FIFO وعمر أقدم مبلغ — الرصيد تحذير مش منع */
  async custody(accountId?: string | null) {
    const lines = await this.repo.custodyLines(accountId);
    const chunks: { date: string; amt: Money }[] = [];
    let bal = Money.zero();
    for (const l of lines) {
      const d = Money.of(l.debit), c = Money.of(l.credit);
      bal = bal.plus(d).minus(c);
      if (d.cmp('0') > 0) chunks.push({ date: l.date, amt: d });
      let rest = c;
      while (rest.cmp('0') > 0 && chunks.length) {
        const f = chunks[0];
        if (f.amt.cmp(rest.toFixed()) > 0) { f.amt = f.amt.minus(rest); rest = Money.zero(); } else { rest = rest.minus(f.amt); chunks.shift(); }
      }
    }
    const pending = await this.repo.custodyPending(undefined, accountId);
    const oldest = chunks[0]?.date ?? null;
    const ageDays = oldest ? Math.max(0, Math.floor((Date.now() - Date.parse(oldest + 'T00:00:00Z')) / 86400000)) : 0;
    return { balance: bal.toFixed(), pending: Money.of(pending).toFixed(), available: bal.minus(pending).toFixed(), unsettled: Money.sum(chunks.map((x) => x.amt)).toFixed(), oldestDate: oldest, ageDays };
  }
  private async custodyFor(id: string, total: string, accountId?: string | null) {
    const c = await this.custody(accountId);
    const pending = Money.of(await this.repo.custodyPending(id, accountId));
    const available = Money.of(c.balance).minus(pending);
    return { balance: c.balance, pending: pending.toFixed(), available: available.toFixed(), enough: available.cmp(total) >= 0 };
  }

  // ======================= التحقق والكتابة
  /** تحقق مشترك: البند والمشروع ومركز التكلفة والدفع والبنود. strict = قبل الإرسال */
  private async normalize(em: EntityManager, u: AuthUser, dto: GxBaseDto, strict: boolean) {
    const split = !!dto.allocations?.length;
    if (split && (dto.projectId || dto.costCenterId)) throw bad('المصروف الموزَّع مايتحددلوش مشروع ولا مركز تكلفة واحد — التوزيع هو اللي بيحدد', 'PROJECT_WITH_ALLOCATIONS');
    const raw = await this.repo.item(dto.accountId, em);
    const item = raw && raw.type === 'expense' && raw.active && !raw.child_count ? effectiveItem(raw) : null;
    if (!item) throw bad('اختار بند مصروف من الدليل');
    if (item.guide?.locked) throw bad(lockedMessage(item.name, item.guide), 'AUTO_FED');
    if (!item.manual_entry) throw bad(`البند ${item.code} مقفول للتسجيل من إعدادات البنود`, 'ITEM_CLOSED');
    if (dto.projectId) {
      if (!inScope(u, dto.projectId)) throw forbid('المشروع خارج نطاق مشروعاتك', 'OUT_OF_PROJECT_SCOPE');
      if (!(await this.repo.projectExists(dto.projectId, em))) throw bad('المشروع غير موجود');
    }
    if (isBidBond([dto.description, ...dto.lines.map((l) => l.description)])) throw bad('التأمين الابتدائي مبلغ مسترد بيتسجّل ضمن الأصول (مدينون وتأمينات) مش مصروف', 'BID_BOND_IS_ASSET');
    for (const pid of [dto.projectId, ...(dto.allocations ?? []).map((a) => a.projectId)]) await this.partyActive.assertActive('project', pid, em);
    if (dto.equipmentId && !(await this.repo.equipment(em)).some((e) => e.id === dto.equipmentId)) throw bad('المعدة غير موجودة');
    let costCenterId = dto.costCenterId || null;
    const rule = centerRuleOf(String(item.code));
    if (costCenterId) {
      const cc = await this.repo.costCenter(costCenterId, em);
      if (!cc || !cc.active) throw bad('مركز التكلفة غير موجود أو موقوف');
      // مشروع مركز التكلفة بيعدّي على نفس فحوص المشروع المباشر: النطاق وإنه شغّال
      if (cc.project_id && !inScope(u, cc.project_id)) throw forbid('المشروع خارج نطاق مشروعاتك', 'OUT_OF_PROJECT_SCOPE');
      if (cc.project_id && dto.projectId && cc.project_id !== dto.projectId) throw bad('مركز التكلفة تابع لمشروع تاني');
      if (item.requires_project && rule.kinds && !rule.kinds.includes(cc.kind)) throw bad(`البند ${item.code} مركزه لازم يكون ${rule.kinds.map((x) => `«${labelOf(COST_CENTER_KINDS, x)}»`).join(' أو ')}`, 'CENTER_NOT_ALLOWED');
      if (cc.project_id && !dto.projectId) { dto.projectId = cc.project_id; await this.partyActive.assertActive('project', cc.project_id, em); }
    } else if (dto.projectId) costCenterId = await this.repo.costCenterOfProject(dto.projectId, em);
    // المصروفات (6) مركزها «الإدارة العامة» والتكاليف المشتركة (52) «التشغيل المشترك» من أول المسودة؛ وتكاليف المواقع بتستنى مركزها لحد الإرسال
    else if (!split && !item.requires_project && (strict || !String(item.code).startsWith('51'))) costCenterId = await this.repo.centerOfKind(rule.auto ?? 'admin', em) ?? await this.repo.centerOfKind('admin', em);
    if (dto.payMethod === 'credit') {
      if (!dto.creditAccountId) throw bad('الدفع الآجل محتاج حساب الالتزام');
      if (!(await this.repo.creditAccount(dto.creditAccountId, em))) throw bad('حساب الالتزام لازم يكون حساب خصوم تحليلي شغّال، ومش من حسابات الموردين أو المقاولين أو العملاء أو الأجور (دي أرصدتها من مستنداتها)');
      if (!dto.partyName?.trim()) throw bad('المصروف الآجل محتاج اسم الطرف اللي ليه الفلوس', 'PARTY_REQUIRED');
    } else if (dto.creditAccountId) throw bad('حساب الالتزام للدفع الآجل بس');
    await this.checkPayAccount(dto.payMethod, dto.payAccountId, em);
    const totals: Money[] = [];
    const lines = dto.lines.map((l) => {
      const t = lineTotal(l);
      if (!t) throw bad(`الخصم أكبر من قيمة البند «${l.description}»`);
      if (Money.of(l.quantity).isZero()) throw bad('الكمية لازم تبقى أكبر من صفر');
      totals.push(t);
      return { description: l.description.trim(), quantity: Money.of(l.quantity).toFixed(), unit: (l.unit || '').trim(), unit_price: Money.of(l.unitPrice).toFixed(), discount: Money.of(l.discount || '0').toFixed(), total: t.toFixed() };
    });
    const total = sumLines(totals);
    if (total.isZero()) throw bad('إجمالي المصروف لازم يبقى أكبر من صفر');
    if (item.max_amount != null && total.cmp(item.max_amount) > 0) throw bad(`الإجمالي أكبر من الحد الأقصى للبند ${item.code} (${money(item.max_amount)})`, 'OVER_MAX');
    if (dto.prepaidMonths && !(Number.isInteger(dto.prepaidMonths) && dto.prepaidMonths >= 2 && dto.prepaidMonths <= 60)) throw bad('مدة المدفوع مقدماً من 2 لـ 60 شهر');
    if (dto.boqItemId && (!dto.projectId || split || !(await this.repo.boqItemOfProject(dto.boqItemId, dto.projectId, em)))) throw bad('بند المقايسة لازم يكون من مقايسة المشروع المختار (ومن غير توزيع)', 'BOQ_PROJECT_MISMATCH');
    const allocs: { project_id: string; cost_center_id: string; amount: string }[] = [];
    if (split) {
      if (!item.splittable) throw bad(`البند ${item.code} مش قابل للتقسيم على مشروعات`, 'NOT_SPLITTABLE');
      if (dto.prepaidMonths) throw bad('المصروف المدفوع مقدماً مايتوزعش على مشروعات', 'PREPAID_SPLIT');
      const seen = new Set<string>(); let sum = Money.zero();
      for (const a of dto.allocations!) {
        if (!inScope(u, a.projectId)) throw forbid('مشروع في التوزيع خارج نطاق مشروعاتك', 'OUT_OF_PROJECT_SCOPE');
        if (seen.has(a.projectId)) throw bad('المشروع مكرر في التوزيع', 'DUPLICATE_PROJECT');
        seen.add(a.projectId);
        if (!(await this.repo.projectExists(a.projectId, em))) throw bad('مشروع في التوزيع غير موجود');
        const amt = Money.of(a.amount).round();
        if (amt.isZero() || amt.isNegative()) throw bad('مبلغ التوزيع لازم يبقى أكبر من صفر');
        const cc = await this.repo.costCenterOfProject(a.projectId, em);
        if (!cc) throw bad('المشروع ملوش مركز تكلفة — اعمل مزامنة مراكز المشروعات', 'NO_COST_CENTER');
        sum = sum.plus(amt); allocs.push({ project_id: a.projectId, cost_center_id: cc, amount: amt.toFixed() });
      }
      if (sum.cmp(total.toFixed()) > 0) throw bad('مجموع التوزيع أكبر من إجمالي المصروف', 'OVER_ALLOCATED');
      if (strict && !sum.eq(total)) throw bad(`لسه ${total.minus(sum).toFixed()} مش موزَّع على مشروعات — وزّعه كله قبل الإرسال`, 'ALLOCATION_MISMATCH');
    }
    if (strict) {
      if (item.requires_project && !dto.projectId && !costCenterId && !split) throw bad(`البند ${item.code} محتاج ${rule.kinds && rule.kinds.length > 1 ? 'مشروع أو مركز تكلفة' : 'مشروع'}`, 'PROJECT_REQUIRED');
      if (!costCenterId && !split) throw bad('اختار مركز التكلفة', 'COST_CENTER_REQUIRED');
    }
    return { item, costCenterId, lines, total, allocs };
  }
  /** الخزنة المختارة لازم تكون خزنة/بنك شغّال من نفس نوع طريقة الدفع */
  private async checkPayAccount(method: string, accountId: string | undefined, em: EntityManager) {
    if (!accountId) return;
    const kinds = method === 'bank' ? ['bank'] : method === 'sites' ? ['custody', 'cash'] : method === 'cash' ? ['cash'] : [];
    if (!(await this.repo.treasuries(em)).some((x) => x.id === accountId && kinds.includes(x.kind as string))) throw bad('اختار خزنة أو بنك شغّال يناسب طريقة الدفع', 'BAD_PAY_ACCOUNT');
  }

  private row(dto: GxBaseDto, n: { costCenterId: string | null; total: Money }) {
    return { expense_date: dto.expenseDate, description: dto.description.trim(), account_id: dto.accountId, project_id: dto.projectId || null, cost_center_id: n.costCenterId, equipment_id: dto.equipmentId || null, boq_item_id: dto.boqItemId || null,
      party_name: (dto.partyName || '').trim(), doc_type: dto.docType || 'none', external_ref: (dto.externalRef || '').trim(), pay_method: dto.payMethod, pay_account_id: dto.payAccountId || null,
      credit_account_id: dto.payMethod === 'credit' ? dto.creditAccountId : null, due_date: dto.dueDate || null, prepaid_months: dto.prepaidMonths || null, prepaid_from: dto.prepaidMonths ? dto.prepaidFrom || dto.expenseDate : null, notes: (dto.notes || '').trim(), total: n.total.toFixed() };
  }

  /** إنشاء مسودة جوه معاملة جاية من برّه (للإدخال بالدفعة والمتكرر) — نفس تحقق الإنشاء العادي */
  async createIn(em: EntityManager, u: AuthUser, dto: GxBaseDto): Promise<string> {
    const id = randomUUID();
    const n = await this.normalize(em, u, dto, false);
    await this.auto.assertAfterOpening(em, dto.expenseDate);
    await this.repo.insert(em, { id, ...this.row(dto, n), created_by: u.id });
    await this.repo.replaceLines(em, id, n.lines);
    await this.repo.replaceAllocations(em, id, n.allocs);
    await this.repo.addEvent(em, 'general-expense.created', id, { id, accountId: dto.accountId, total: n.total.toFixed() }, u.id);
    return id;
  }
  /** تحقق فقط (من غير حفظ): بيستعمله إنشاء قالب المتكرر */
  async validateDraft(em: EntityManager, u: AuthUser, dto: GxBaseDto): Promise<void> { await this.normalize(em, u, dto, false); }
  async create(u: AuthUser, dto: GxBaseDto) {
    let id = '';
    await this.tx.run(async (em) => { id = await this.createIn(em, u, dto); });
    return this.get(u, id);
  }

  async update(u: AuthUser, id: string, dto: UpdateGxDto) {
    await this.tx.run(async (em) => {
      const r = await this.load(u, id, em, true);
      if (!EDITABLE.includes(r.status)) throw bad('المصروف مش قابل للتعديل في حالته الحالية', 'NOT_EDITABLE');
      if (r.row_version !== dto.rev) throw conflict();
      const n = await this.normalize(em, u, dto, false);
      await this.auto.assertAfterOpening(em, dto.expenseDate);
      await this.repo.update(em, id, { ...this.row(dto, n), status: GX_STATUS.draft, reject_reason: null });
      await this.repo.replaceLines(em, id, n.lines);
      await this.repo.replaceAllocations(em, id, n.allocs);
      await this.repo.addEvent(em, 'general-expense.updated', id, { id, total: n.total.toFixed() }, u.id);
    });
    return this.get(u, id);
  }

  async submit(u: AuthUser, id: string, dto: GxActionDto) {
    await this.tx.run(async (em) => {
      const r = await this.load(u, id, em, true);
      if (!EDITABLE.includes(r.status)) throw bad('المصروف اتبعت قبل كده', 'NOT_EDITABLE');
      if (r.row_version !== dto.rev) throw conflict();
      const lines = await this.repo.lines(id, em);
      const al = await this.repo.allocations(id, em);
      const base: GxBaseDto = { boqItemId: r.boq_item_id ?? undefined, allocations: al.map((a) => ({ projectId: a.project_id, amount: money(a.amount) })), expenseDate: r.expense_date_s, description: r.description, accountId: r.account_id, equipmentId: r.equipment_id ?? undefined, projectId: r.project_id ?? undefined, costCenterId: r.cost_center_id ?? undefined,
        partyName: r.party_name, docType: r.doc_type, externalRef: r.external_ref, payMethod: r.pay_method, payAccountId: r.pay_account_id ?? undefined, creditAccountId: r.credit_account_id ?? undefined, notes: r.notes,
        lines: lines.map((l) => ({ description: l.description, quantity: money(l.quantity), unit: l.unit, unitPrice: money(l.unit_price), discount: money(l.discount) })) };
      const n = await this.normalize(em, u, base, true);
      await this.auto.assertAfterOpening(em, r.expense_date_s);
      const th = await this.repo.attachThreshold(em);
      const needFile = n.item.requires_attachment || (!Money.of(th).isZero() && n.total.cmp(th) >= 0);
      if (needFile && (await this.repo.attachmentCount(id, em)) < 1) throw bad('المصروف محتاج مرفق (إيصال أو فاتورة) قبل الإرسال', 'ATTACHMENT_REQUIRED');
      const year = Number(r.expense_date_s.slice(0, 4));
      const code = r.code ?? codeOf(year, await this.numbering.issue(em, GX_DOC_TYPE, GX_DOC_TYPE, id, u.id));
      await this.repo.update(em, id, { status: GX_STATUS.submitted, code, cost_center_id: n.costCenterId, submitted_by: u.id, submitted_at: new Date().toISOString(), reject_reason: null });
      await this.repo.addEvent(em, 'general-expense.submitted', id, { id, code }, u.id);
    });
    return this.get(u, id);
  }

  async approve(u: AuthUser, id: string, dto: GxActionDto) {
    if (!u.docActions?.approve) throw forbid('مالكش صلاحية اعتماد');
    await this.tx.run(async (em) => {
      const r = await this.load(u, id, em, true);
      if (overLimit(r.total, await this.repo.approvalLimit(em)) && !isFinanceApprover(u)) throw forbid('المصروف بالمبلغ ده محتاج اعتماد المدير المالي', 'FINANCE_APPROVAL_REQUIRED');
      if (r.status !== GX_STATUS.submitted) throw bad('المصروف مش بانتظار الاعتماد', 'NOT_SUBMITTED');
      if (r.row_version !== dto.rev) throw conflict();
      if (r.created_by === u.id || r.submitted_by === u.id) throw forbid('اللي أنشأ المصروف أو أرسله مايعتمدوش (فصل المهام)', 'SEPARATION_OF_DUTIES');
      const item = await this.repo.item(r.account_id, em), guide = guideOf(item?.system_key);
      if (guide?.locked) throw bad(`${lockedMessage(item!.name, guide)} ارفض السند وسجّله من هناك.`, 'AUTO_FED');
      await this.partyActive.assertActive('project', r.project_id, em);
      await this.auto.assertAfterOpening(em, r.expense_date_s);
      if (r.pay_method !== 'credit') await this.funds.assertFunds(em, await this.funds.accountIdOfPayMethod(r.pay_method, r.pay_account_id, em), money(r.total));
      await this.repo.update(em, id, { status: GX_STATUS.approved, approved_by: u.id, approved_at: new Date().toISOString() });
      await this.repo.addEvent(em, 'general-expense.approved', id, { id, code: r.code, by: u.id }, u.id);
      await this.auto.post(em, 'expense-item', id, u);
    });
    return this.get(u, id);
  }

  async reject(u: AuthUser, id: string, dto: GxActionDto) {
    if (!u.docActions?.reject) throw forbid('مالكش صلاحية رفض');
    const reason = (dto.reason || '').trim();
    if (reason.length < 3) throw bad('سبب الرفض إلزامي', 'REASON_REQUIRED');
    await this.tx.run(async (em) => {
      const r = await this.load(u, id, em, true);
      if (r.status !== GX_STATUS.submitted) throw bad('المصروف مش بانتظار الاعتماد', 'NOT_SUBMITTED');
      if (r.row_version !== dto.rev) throw conflict();
      if (r.created_by === u.id || r.submitted_by === u.id) throw forbid('اللي أنشأ المصروف أو أرسله مايرفضوش (فصل المهام)', 'SEPARATION_OF_DUTIES');
      await this.repo.update(em, id, { status: GX_STATUS.rejected, reject_reason: reason });
      await this.repo.addEvent(em, 'general-expense.rejected', id, { id, code: r.code, reason }, u.id);
    });
    return this.get(u, id);
  }

  async cancel(u: AuthUser, id: string, dto: GxActionDto) {
    const reason = (dto.reason || '').trim();
    if (reason.length < 3) throw bad('سبب الإلغاء إلزامي', 'REASON_REQUIRED');
    await this.tx.run(async (em) => {
      const r = await this.load(u, id, em, true);
      if (r.status === GX_STATUS.cancelled) throw bad('المصروف ملغي قبل كده', 'ALREADY_CANCELLED');
      if (r.row_version !== dto.rev) throw conflict();
      if (await this.repo.amortized(id, em)) throw conflict('المصروف المقدم اترحّل له قسط إطفاء — اعكس قيود الأقساط الأول', 'HAS_AMORTIZATION');
      if (Money.of(await this.repo.paidTotal(id, em)).cmp('0') > 0) throw conflict('على المصروف دفعات — الغي الدفعات الأول', 'HAS_PAYMENTS');
      if (r.status === GX_STATUS.approved && !u.docActions?.cancel) throw forbid('إلغاء مصروف معتمد محتاج صلاحية «إلغاء»');
      if (r.status === GX_STATUS.approved) await this.auto.assertNotInOpening(em, r.expense_date_s);
      if (r.code) await this.numbering.cancel(em, GX_DOC_TYPE, id, u.id, reason);
      await this.repo.update(em, id, { status: GX_STATUS.cancelled, cancel_reason: reason, cancelled_by: u.id, cancelled_at: new Date().toISOString() });
      await this.repo.addEvent(em, 'general-expense.cancelled', id, { id, code: r.code, reason }, u.id);
      await this.auto.reverse(em, 'expense-item', id, u, reason);
    });
    return this.get(u, id);
  }

  // ======================= سداد المصروف الآجل
  private async payView(id: string, row: J, v: { status: string; can: { cancel: boolean }; journal: unknown }) {
    const list = await this.repo.payments(id);
    const paid = await this.repo.paidTotal(id);
    const remaining = Money.of(row.total).minus(paid);
    return {
      paid: Money.of(paid).toFixed(), remaining: remaining.toFixed(), settled: remaining.isZero(), canPay: v.status === GX_STATUS.approved && remaining.cmp('0') > 0,
      rows: list.map((p) => ({ id: p.id, code: p.code, payDate: p.pay_date_s, amount: money(p.amount), payMethod: p.pay_method, payMethodLabel: p.method === CHEQUE ? CHEQUE : PAY_METHODS.find((m) => m.code === p.pay_method)?.label ?? p.pay_method,
        method: p.method, reference: p.reference, chequeBank: p.cheque_bank, chequeDue: p.cheque_due_s, bankFee: money(p.bank_fee), bouncedOn: p.bounced_on, status: p.status, cancelReason: p.cancel_reason,
        journal: p.journal ? { number: p.journal.number, status: p.journal.status } : null, rev: p.row_version })),
    };
  }

  /** شيكات سداد ارتدّت: المصروف لسه ساري والمتبقي عليه يكفيها؟ */
  async stillOwed(em: EntityManager, ids: string[]): Promise<boolean> {
    const need = new Map<string, Money>();
    for (const id of ids) { const p = await this.repo.payment(id, em); if (p) need.set(p.expense_id, (need.get(p.expense_id) ?? Money.zero()).plus(money(p.amount))); }
    for (const [id, amount] of need) {
      const r = await this.repo.one(id, em, true);
      if (r?.status !== GX_STATUS.approved || Money.of(money(r.total)).minus(await this.repo.paidTotal(id, em)).cmp(amount) < 0) return false;
    }
    return true;
  }

  /** سداد دفعة (كاملة أو جزئية) على مصروف آجل معتمد — صلاحية «دفع»، والمجموع مايعديش الإجمالي، ومحتاج رقم من غير فجوات */
  async pay(u: AuthUser, id: string, dto: GxPayDto) {
    if (!u.docActions?.pay) throw forbid('مالكش صلاحية دفع');
    await this.tx.run(async (em) => {
      const r = await this.load(u, id, em, true);
      if (r.pay_method !== 'credit') throw bad('السداد للمصروف الآجل بس', 'NOT_CREDIT');
      if (r.status !== GX_STATUS.approved) throw bad('المصروف لازم يتعتمد الأول', 'NOT_APPROVED');
      if (dto.payDate < r.expense_date_s) throw bad('تاريخ السداد قبل تاريخ المصروف', 'BEFORE_EXPENSE');
      await this.auto.assertAfterOpening(em, dto.payDate);
      const amount = Money.of(dto.amount), reference = (dto.reference || '').trim();
      if (amount.cmp('0') <= 0) throw bad('مبلغ السداد لازم يبقى أكبر من صفر');
      const { cheque, fee } = paymentTerms({ method: dto.method, kind: dto.payMethod, chequeNo: reference, bankFee: dto.bankFee });
      const remaining = Money.of(r.total).minus(await this.repo.paidTotal(id, em));
      if (amount.cmp(remaining.toFixed()) > 0) throw bad(`المبلغ أكبر من المتبقي (${remaining.toFixed()})`, 'OVERPAY');
      await this.checkPayAccount(dto.payMethod, dto.payAccountId, em);
      const pid = randomUUID();
      const code = `GXP-${dto.payDate.slice(0, 4)}-${String(await this.numbering.issue(em, GX_PAY_DOC_TYPE, GX_PAY_DOC_TYPE, pid, u.id)).padStart(5, '0')}`;
      const accountId = await this.funds.accountIdOfPayMethod(dto.payMethod, dto.payAccountId, em);
      if (cheque) await this.funds.assertChequeFree(em, { accountId }, reference);
      else await this.funds.assertFunds(em, accountId, amount.plus(fee));
      await this.repo.insertPayment(em, { id: pid, code, expense_id: id, pay_date: dto.payDate, amount: amount.toFixed(), pay_method: dto.payMethod, pay_account_id: dto.payAccountId || (cheque ? accountId : null), method: dto.method || null, reference,
        cheque_bank: cheque ? (dto.chequeBank || '').trim() || null : null, cheque_due: cheque ? dto.chequeDue || null : null, bank_fee: fee.toFixed(), notes: (dto.notes || '').trim(), created_by: u.id });
      await this.repo.addEvent(em, 'general-expense.paid', id, { id, payment: code, amount: amount.toFixed() }, u.id);
      await this.auto.post(em, 'expense-payment', pid, u);
    });
    return this.get(u, id);
  }

  /** إلغاء دفعة بسبب (الرقم بيفضل محجوز) — والمرحَّلة قيدها بيتعكس معاها */
  async cancelPay(u: AuthUser, id: string, pid: string, dto: GxPayCancelDto) {
    if (!u.docActions?.pay) throw forbid('مالكش صلاحية دفع');
    await this.tx.run(async (em) => {
      await this.load(u, id, em, true);
      const p = await this.repo.payment(pid, em, true);
      if (!p || p.expense_id !== id) throw notFound();
      if (p.status === 'ملغية') throw bad('الدفعة ملغية قبل كده', 'ALREADY_CANCELLED');
      if (p.row_version !== dto.rev) throw conflict();
      await this.auto.assertNotInOpening(em, p.pay_date_s);
      await this.auto.assertNoChequeNotice(em, 'expense-payment', pid);
      await this.numbering.cancel(em, GX_PAY_DOC_TYPE, pid, u.id, dto.reason.trim());
      await this.repo.cancelPayment(em, pid, u.id, dto.reason.trim());
      await this.repo.addEvent(em, 'general-expense.payment-cancelled', id, { id, payment: p.code, reason: dto.reason.trim() }, u.id);
      await this.auto.reverse(em, 'expense-payment', pid, u, dto.reason.trim());
    });
    return this.get(u, id);
  }

  /** معاينة القيد اللي هيتولّد (نفس القالب) — من غير ما تكتب حاجة */
  async preview(u: AuthUser, id: string) {
    const r = await this.load(u, id);
    const [byKey, admin] = await Promise.all([this.repo.accountsByKey(), this.repo.centerOfKind('admin')]);
    const keyId = new Map(byKey.map((a) => [a.system_key as string, a]));
    const ctx = { adminCc: admin, ccByProjectId: () => null, ccByProjectName: () => null } as unknown as PostCtx;
    const al = await this.repo.allocations(id);
    const built = EXPENSE_ITEM_TEMPLATE.build({ allocations: al.map((a) => ({ costCenterId: a.cost_center_id, amount: a.amount })), id, date: r.expense_date_s, description: r.description, debitAccountId: r.prepaid_months ? await this.repo.prepaidAccountId() : r.account_id, amount: money(r.total), payMethod: r.pay_method,
      creditAccountId: r.credit_account_id, payAccountId: r.pay_account_id, costCenterId: r.cost_center_id, projectId: r.project_id }, ctx);
    if ('skip' in built) return { ok: false, reason: built.skip, lines: [], balanced: false };
    const ids = built.lines.map((l) => l.accountId).filter(Boolean) as string[];
    const accs = new Map((await this.repo.accountsByIds(ids)).map((a) => [a.id, a]));
    const centers = new Map((await this.repo.costCenters()).map((c) => [c.id, c.name]));
    const lines = built.lines.map((l) => {
      const a = l.accountId ? accs.get(l.accountId) : keyId.get(l.key as string);
      return { accountCode: a?.code ?? '', accountName: a?.name ?? l.key ?? '', costCenter: l.cc ? centers.get(l.cc) ?? '' : '', debit: (l.debit ?? Money.zero()).toFixed(), credit: (l.credit ?? Money.zero()).toFixed(), description: l.description };
    });
    const dr = Money.sum(lines.map((l) => l.debit)), cr = Money.sum(lines.map((l) => l.credit));
    return { ok: true, date: built.date, description: built.description, lines, balanced: dr.eq(cr) && !dr.isZero() };
  }
}
