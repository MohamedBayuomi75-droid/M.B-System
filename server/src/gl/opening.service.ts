import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, OnModuleInit } from '@nestjs/common';
import type { Request } from 'express';
import { randomUUID } from 'node:crypto';
import { ApprovalsService } from '../approvals/approvals.service';
import type { AuthUser } from '../auth/auth.types';
import { hasPagePermission } from '../authz/effective-permissions';
import { Money } from '../common/money';
import { TransactionRunner } from '../common/transaction';
import { employeeBalance, equipmentRow, laborRow, supervisorStatement } from '../dues/dues-rules';
import { NumberingService } from '../numbering/numbering.service';
import { statementF05 } from '../supplier-payments/payment-rules';
import { DUES_COLLECTIONS, duesCtx } from './accruals';
import { OpeningActionDto, OpeningLinesDto } from './gl.dto';
import { J, labelOf } from './gl-rules';
import { JOURNAL_STATUSES } from './journals.service';
import { OpeningRepository } from './opening.repository';
import { AssetPayablesService } from './asset-payables.service';
import { CONTROL_PARTIES, PARTY_LABELS, PARTY_TYPES, partySide } from './parties';
import { PartiesRepository, PartyRow } from './parties.repository';
import { PostingRepository } from './posting.repository';
import { positionBalance, SubledgerService } from './subledger.service';

export const OPENING_DOC_TYPE = 'gl-opening';
export const DEFAULT_OPENING_DATE = '2027-01-01'; // DEC-0148 د-10
const PAYABLE_KEY: Record<string, string> = { worker: 'payroll.workers_payable', driver: 'payroll.workers_payable', supervisor: 'payroll.workers_payable', employee: 'payroll.employees_payable', equipment: 'payroll.equipment_payable' };
const bad = (message: string, code = 'VALIDATION') => new BadRequestException({ statusCode: 400, code, message });
const conflict = () => new ConflictException({ statusCode: 409, code: 'CONFLICT', message: 'المجموعة اتعدّلت من مستخدم تاني — حدّث الصفحة' });
/** المبلغ كامل من غير تقريب: خانتين على الأقل وست خانات بالكتير (100.00 / 1000.125) */
const exact = (m: Money) => m.toFixed().replace(/(\.\d{2}\d*?)0+$/, '$1');
const dayBefore = (d: string) => { const x = new Date(`${d}T00:00:00Z`); x.setUTCDate(x.getUTCDate() - 1); return x.toISOString().slice(0, 10); };

/**
 * الأرصدة الافتتاحية (10.6، DEC-0148 د-10، Policy F):
 *  - مجموعة لتاريخ (2027-01-01) بسطور من ملف Excel (الكود بدل المعرّف)؛ الطرف إلزامي على حسابات المراقبة (parties.ts).
 *  - **المطابقة**: رصيد كل طرف في الافتتاحي ↔ رصيده في البرنامج يوم قبل التاريخ (الموردين بـ F-05، والعملاء ومقاولي الباطن من مستنداتهم، والمستحقات بالحساب الجديد)،
 *    والأطراف اللي ليها رصيد في البرنامج ومش في الافتتاحي. الإرسال بفروق محتاج قبول صريح بسبب مكتوب.
 *  - **الأشخاص:** رقم الملف هو رصيد أول المدة اللي بيظهر في المستحقات ويتصرف منه بعد الترحيل؛ ومرتب الموظف مابيتفترضش لشهر مالوش فيه سجلات.
 *  - متوازنة، ← اعتماد (محرك الاعتمادات، فصل المهام إلزامي) ← ترحيل قيد افتتاحي واحد (المدير المالي، غير اللي جهّزها).
 *  - بعد الترحيل: المستندات قبل التاريخ مغطّاة بالافتتاحي (مابتتولّدش، والمطابقة مابتعدّهاش «مش مترحّلة»).
 */
@Injectable()
export class OpeningService implements OnModuleInit {
  constructor(private readonly repo: OpeningRepository, private readonly src: PostingRepository, private readonly tx: TransactionRunner, private readonly numbering: NumberingService, private readonly approvals: ApprovalsService,
    private readonly parties: PartiesRepository, private readonly subledger: SubledgerService, private readonly assetPayables: AssetPayablesService) {}

  onModuleInit() {
    this.approvals.onFinalStatus(OPENING_DOC_TYPE, async (e) => {
      await this.tx.run(async (em) => {
        const s = await this.repo.set(e.documentId, em, true);
        if (!s || s.approval_request_id !== e.requestId || s.status !== 'submitted') return;
        const to = e.status === 'Approved' ? 'approved' : 'draft';
        await this.repo.updateSet(em, s.id, { status: to });
        await this.repo.addEvent(em, to === 'approved' ? 'gl-opening.approved' : 'gl-opening.returned', s.id, { id: s.id, approval: e.status }, e.actor.id);
      });
    });
  }
  private assert(u: AuthUser, page: string, action: 'view' | 'add' | 'edit') {
    if (!hasPagePermission(u.permissions, page, action)) throw new ForbiddenException({ statusCode: 403, code: 'FORBIDDEN', message: '🔒 ماعندكش صلاحية' });
  }
  private async must(id: string, em?: Parameters<OpeningRepository['set']>[1], lock = false) {
    const s = await this.repo.set(id, em, lock);
    if (!s) throw new NotFoundException({ statusCode: 404, code: 'NOT_FOUND', message: 'المجموعة غير موجودة' });
    return s;
  }

  async list(u: AuthUser) {
    this.assert(u, 'gl.opening', 'view');
    const users = new Map((await this.src.users()).map((x) => [x.id, x.name]));
    return { defaultDate: DEFAULT_OPENING_DATE, rows: (await this.repo.sets()).map((s) => ({ id: s.id, asOf: s.as_of, status: s.status, statusLabel: labelOf(JOURNAL_STATUSES, s.status), createdBy: users.get(s.created_by) || '', postedBy: s.posted_by ? users.get(s.posted_by) || '' : '', rev: s.row_version })) };
  }
  async create(u: AuthUser, asOf?: string) {
    this.assert(u, 'gl.opening', 'add');
    const date = asOf || DEFAULT_OPENING_DATE;
    const id = randomUUID();
    await this.tx.run(async (em) => {
      await this.repo.insertSet(em, id, date, u.id);
      await this.repo.addEvent(em, 'gl-opening.created', id, { id, asOf: date }, u.id);
    }).catch((e) => { if (/uq_gl_opening_active/.test(String(e?.message))) throw bad(`فيه مجموعة افتتاحية شغّالة لتاريخ ${date} بالفعل`); throw e; });
    return this.get(u, id);
  }

  /** أرصدة البرنامج يوم قبل التاريخ (دائن موجب، ومدين سالب) — للنموذج وللمطابقة. العميل والمقاول سطر لكل حساب (المستحق، والمحتجز، والدفعة المقدمة) */
  private async systemBalances(asOf: string) {
    const prev = dayBefore(asOf);
    const out: { partyType: string; partyId: string; name: string; code: string; key: string; balance: Money }[] = [];
    const [sups, invs, pays] = await Promise.all([this.src.rows('ledger.suppliers'), this.src.rows('ledger.invoices'), this.src.rows('ledger.payments')]);
    for (const sp of sups) {
      const st = statementF05({ ...sp.data, id: sp.id }, invs.map((x) => ({ ...x.data, id: x.id }) as J).filter((x) => x.supplierId === sp.id), pays.map((x) => ({ ...x.data, id: x.id }) as J).filter((x) => x.supplierId === sp.id), '', prev);
      out.push({ partyType: 'supplier', partyId: sp.id, name: String(sp.data.name || sp.id), code: String(sp.data.code || ''), key: 'ap.control', balance: Money.of(st.closing) });
    }
    for (const type of ['customer', 'subcontractor'] as const) {
      for (const p of await this.subledger.positions(type, prev)) for (const [key, x] of p.keys) {
        const v = positionBalance(x);
        out.push({ partyType: type, partyId: p.partyId, name: p.name, code: p.code, key, balance: partySide(type) === 'debit' ? v.neg() : v });
      }
    }
    // أصول آجلة اتسجّلت قبل تاريخ القطع: التزامها على 2216 باسم المورد
    const credit = new Map<string, { name: string; sum: Money }>();
    for (const a of await this.assetPayables.open(prev)) { const x = credit.get(a.supplierId) ?? { name: a.supplierName, sum: Money.zero() }; credit.set(a.supplierId, { ...x, sum: x.sum.plus(a.remaining) }); }
    for (const [id, x] of credit) out.push({ partyType: 'supplier', partyId: id, name: x.name, code: '', key: 'ap.assets', balance: x.sum });
    const rows = Object.fromEntries(await Promise.all(DUES_COLLECTIONS.map(async (n) => [n, await this.src.rows(n)] as const)));
    const c = duesCtx(rows, await this.src.settings());
    const add = (t: string, p: J, bal: string) => out.push({ partyType: t, partyId: p.id, name: String(p.name || p.code || p.id), code: String(p.code || ''), key: PAYABLE_KEY[t], balance: Money.of(bal) });
    for (const p of c.people.worker) add('worker', p, laborRow(c, 'worker', p, undefined, prev).bal);
    for (const p of c.people.driver) add('driver', p, laborRow(c, 'driver', p, undefined, prev).bal);
    for (const p of c.people.supervisor) add('supervisor', p, supervisorStatement(c, p, undefined, prev, true).ownBal);
    for (const p of c.people.employee) add('employee', p, employeeBalance(c, p, prev));
    for (const p of c.people.equipment) add('equipment', p, equipmentRow(c, p, undefined, prev).bal);
    return out;
  }
  /** نموذج Excel مقترح: سطر لكل طرف ليه رصيد في البرنامج + سطر لكل خزنة (المبلغ من الجرد / كشف البنك) */
  async template(u: AuthUser, id: string) {
    this.assert(u, 'gl.opening', 'view');
    const s = await this.must(id);
    const [bal, accounts, treasuries] = await Promise.all([this.systemBalances(s.as_of), this.src.accounts(), this.src.treasuries()]);
    const byKey = new Map(accounts.filter((a) => a.system_key).map((a) => [a.system_key, a]));
    const byId = new Map(accounts.map((a) => [a.id, a]));
    const rows: J[] = bal.filter((b) => !b.balance.isZero()).map((b) => ({
      accountCode: byKey.get(b.key)?.code || '', costCenterCode: '', partyType: b.partyType, partyRef: b.partyId, partyName: b.name,
      debit: b.balance.isNegative() ? exact(b.balance.neg()) : '', credit: b.balance.isNegative() ? '' : exact(b.balance), description: `رصيد ${PARTY_LABELS[b.partyType]} في البرنامج`, evidence: '',
    }));
    for (const t of treasuries) rows.push({ accountCode: byId.get(t.account_id)?.code || '', costCenterCode: '', partyType: '', partyRef: '', partyName: '', debit: '', credit: '', description: 'رصيد الخزنة / البنك (من الجرد أو كشف البنك)', evidence: '' });
    return { asOf: s.as_of, columns: ['accountCode', 'costCenterCode', 'partyType', 'partyRef', 'partyName', 'debit', 'credit', 'description', 'evidence'], rows };
  }

  /** استبدال السطور (من الملف): الكود ← المعرّف، والطرف (معرّف أو كود أو اسم)، والتحقق */
  async setLines(u: AuthUser, id: string, dto: OpeningLinesDto) {
    this.assert(u, 'gl.opening', 'edit');
    const [accounts, centers] = await Promise.all([this.src.accounts(), this.src.costCenters()]);
    const accByCode = new Map(accounts.map((a) => [a.code, a])), ccByCode = new Map(centers.map((c) => [c.code, c]));
    const people = new Map<string, PartyRow[]>();
    const findParty = async (type: string, ref: string) => {
      if (!people.has(type)) people.set(type, await this.parties.list(type));
      const r = ref.trim();
      return people.get(type)!.find((x) => x.id === r || x.code === r || x.name === r) || null;
    };
    const lines: J[] = [];
    for (const [i, l] of dto.lines.entries()) {
      const n = i + 2; // رقم الصف في الملف (بعد العناوين)
      const a = accByCode.get(String(l.accountCode || '').trim());
      if (!a) throw bad(`الصف ${n}: الحساب «${l.accountCode}» مش موجود في الدليل`);
      if (a.child_count > 0) throw bad(`الصف ${n}: الحساب ${a.code} مش تحليلي`);
      const d = Money.of(String(l.debit || '0')).round(), c = Money.of(String(l.credit || '0')).round();
      if (d.isZero() && c.isZero()) continue; // صف فاضي (زي صفوف الخزاين اللي مااتملتش)
      if (d.isNegative() || c.isNegative() || (!d.isZero() && !c.isZero())) throw bad(`الصف ${n}: مدين أو دائن بس (مبلغ موجب)`);
      let cc = null;
      if (l.costCenterCode) { cc = ccByCode.get(String(l.costCenterCode).trim()); if (!cc) throw bad(`الصف ${n}: مركز التكلفة «${l.costCenterCode}» مش موجود`); }
      if (a.requires_cost_center && !cc) throw bad(`الصف ${n}: الحساب ${a.code} محتاج مركز تكلفة`);
      let partyType: string | null = null, partyId: string | null = null;
      if (l.partyType) {
        partyType = String(l.partyType).trim();
        if (!PARTY_TYPES.includes(partyType)) throw bad(`الصف ${n}: نوع الطرف «${partyType}» غير معروف`);
        const p = await findParty(partyType, String(l.partyRef || ''));
        if (!p) throw bad(`الصف ${n}: ${PARTY_LABELS[partyType]} «${l.partyRef}» مش موجود`);
        partyId = p.id;
        if (!CONTROL_PARTIES[a.system_key]?.types.includes(partyType)) throw bad(`الصف ${n}: الحساب ${a.code} مش حساب مراقبة لـ ${PARTY_LABELS[partyType]}`);
      } else if (CONTROL_PARTIES[a.system_key]) throw bad(`الصف ${n}: الحساب ${a.code} حساب مراقبة — اكتب الطرف`);
      lines.push({ account_id: a.id, cost_center_id: cc?.id ?? null, party_type: partyType, party_id: partyId, debit: d.toFixed(), credit: c.toFixed(), description: String(l.description || '').trim().slice(0, 500), evidence: String(l.evidence || '').trim().slice(0, 500) });
    }
    if (!lines.length) throw bad('الملف مافيهوش ولا سطر بمبلغ');
    await this.tx.run(async (em) => {
      const s = await this.must(id, em, true);
      if (s.row_version !== dto.rev) throw conflict();
      if (s.status !== 'draft') throw bad('التعديل للمسودة بس', 'NOT_DRAFT');
      await this.repo.replaceLines(em, id, lines);
      await this.repo.updateSet(em, id, { accepted_differences: false, differences_reason: null });
      await this.repo.addEvent(em, 'gl-opening.lines', id, { id, lines: lines.length }, u.id);
    });
    return this.get(u, id);
  }

  /** المطابقة: رصيد كل طرف في الافتتاحي ↔ البرنامج يوم قبل التاريخ */
  private async check(s: J, lines: J[]) {
    const all = await this.systemBalances(s.as_of);
    // 2216 (شراء أصول) بيتطابق لوحده مع الأصول الآجلة المسجّلة؛ التزام مالوش أصل آجل في البرنامج مالوش رصيد يتقارن بيه
    const assetKey = (type: string, id: string) => `${type}:${id}:assets`, sys = all.filter((b) => b.key !== 'ap.assets'), assetDocs = all.filter((b) => b.key === 'ap.assets');
    const open = new Map<string, Money>();
    for (const l of lines) if (l.party_type) { const k = l.system_key === 'ap.assets' ? assetKey(l.party_type, l.party_id) : `${l.party_type}:${l.party_id}`; open.set(k, (open.get(k) ?? Money.zero()).plus(l.credit).minus(l.debit)); }
    const totals = new Map<string, (typeof sys)[number]>(); // الطرف اللي عنده أكتر من حساب (مستحق ومحتجز) بيتطابق بمجموعه
    for (const b of sys) { const k = `${b.partyType}:${b.partyId}`, x = totals.get(k); totals.set(k, x ? { ...x, balance: x.balance.plus(b.balance) } : b); }
    // طرف في الملف ومالوش أي رصيد في البرنامج
    for (const b of assetDocs) totals.set(assetKey(b.partyType, b.partyId), { ...b, name: `${b.name} — شراء أصول (2216)` });
    const extra = lines.filter((l) => l.party_type && l.system_key !== 'ap.assets' && !totals.has(`${l.party_type}:${l.party_id}`)).map((l) => ({ type: l.party_type as string, id: l.party_id as string }));
    const names = await this.parties.names(extra);
    for (const x of extra) { const k = `${x.type}:${x.id}`; totals.set(k, { partyType: x.type, partyId: x.id, name: names.get(k) ?? x.id, code: '', key: '', balance: Money.zero() }); }
    // العميل رصيده الطبيعي مدين فبيتعرض موجب لما يكون لينا
    const rows = [...totals].map(([k, b]) => {
      const side = (m: Money) => exact(partySide(b.partyType) === 'debit' ? m.neg() : m);
      const o = open.get(k) ?? Money.zero(), diff = o.minus(b.balance);
      return { partyType: b.partyType, partyLabel: PARTY_LABELS[b.partyType], partyId: b.partyId, name: b.name, system: side(b.balance), opening: side(o), difference: side(diff), ok: diff.abs().round(2).isZero() };
    }).filter((r) => r.system !== '0.00' || r.opening !== '0.00');
    const differences = rows.filter((r) => !r.ok);
    return { prevDate: dayBefore(s.as_of), rows, differences: differences.length, differencesTotal: Money.sum(differences.map((r) => r.difference)).toFixed(2) };
  }
  async get(u: AuthUser, id: string) {
    this.assert(u, 'gl.opening', 'view');
    const s = await this.must(id);
    const lines = await this.repo.lines(id);
    const d = Money.sum(lines.map((l) => l.debit)), c = Money.sum(lines.map((l) => l.credit));
    const users = new Map((await this.src.users()).map((x) => [x.id, x.name]));
    const partyNames = await this.parties.names(lines.map((l) => ({ type: l.party_type, id: l.party_id })));
    return {
      id: s.id, asOf: s.as_of, status: s.status, statusLabel: labelOf(JOURNAL_STATUSES, s.status), journalId: s.journal_id, approvalRequestId: s.approval_request_id,
      acceptedDifferences: s.accepted_differences, differencesReason: s.differences_reason, createdBy: users.get(s.created_by) || '', postedBy: s.posted_by ? users.get(s.posted_by) || '' : '', postedAt: s.posted_at, cancelReason: s.cancel_reason, rev: s.row_version,
      lines: lines.map((l) => ({ lineNo: l.line_no, accountCode: l.account_code, accountName: l.account_name, costCenterCode: l.cc_code, partyType: l.party_type, partyId: l.party_id, partyLabel: l.party_type ? PARTY_LABELS[l.party_type] ?? '' : '', partyName: l.party_id ? partyNames.get(`${l.party_type}:${l.party_id}`) ?? l.party_id : '', debit: exact(Money.of(l.debit)), credit: exact(Money.of(l.credit)), description: l.description, evidence: l.evidence })),
      totals: { debit: exact(d), credit: exact(c), difference: exact(d.minus(c)), balanced: d.eq(c) && !d.isZero() },
      check: lines.length ? await this.check(s, lines) : null,
    };
  }
  async submit(u: AuthUser, id: string, dto: OpeningActionDto, req: Request) {
    this.assert(u, 'gl.opening', 'edit');
    const s = await this.must(id);
    if (s.row_version !== dto.rev) throw conflict();
    if (s.status !== 'draft') throw bad('الإرسال للمسودة بس', 'NOT_DRAFT');
    const cur = await this.get(u, id);
    if (!cur.totals.balanced) throw bad(`الأرصدة مش متوازنة (مدين ${cur.totals.debit} ≠ دائن ${cur.totals.credit}) — ضيف الفرق على «حساب الأرصدة الافتتاحية (وسيط)» لو ده المقصود`, 'UNBALANCED');
    const reason = (dto.reason || '').trim();
    if (cur.check && cur.check.differences > 0 && !(dto.acceptDifferences && reason)) throw bad(`فيه ${cur.check.differences} طرف رصيده الافتتاحي مختلف عن البرنامج — راجعهم، أو اقبل الفروق بسبب مكتوب`, 'DIFFERENCES');
    let r: { id: string };
    try { r = await this.approvals.submit({ documentType: OPENING_DOC_TYPE, documentId: id, amount: Money.of(cur.totals.debit).toFixed() }, u, req); } catch (e) {
      const code = (e as { response?: { code?: string } })?.response?.code;
      if (code === 'UNKNOWN_DOCUMENT_TYPE') throw bad('نوع المستند «الأرصدة الافتتاحية» (gl-opening) مش متعرّف في الاعتمادات — مدير النظام يعرّفه ويعرّف مساره (المدير المالي)', 'NO_DOC_TYPE');
      throw e;
    }
    await this.tx.run(async (em) => {
      await this.repo.updateSet(em, id, { status: 'submitted', approval_request_id: r.id, accepted_differences: !!(cur.check?.differences && dto.acceptDifferences), differences_reason: cur.check?.differences ? reason : null });
      await this.repo.addEvent(em, 'gl-opening.submitted', id, { id, requestId: r.id, differences: cur.check?.differences ?? 0 }, u.id);
    });
    return this.get(u, id);
  }
  async cancel(u: AuthUser, id: string, dto: OpeningActionDto) {
    this.assert(u, 'gl.opening', 'edit');
    const reason = (dto.reason || '').trim();
    if (!reason) throw bad('اكتب سبب الإلغاء');
    await this.tx.run(async (em) => {
      const s = await this.must(id, em, true);
      if (s.row_version !== dto.rev) throw conflict();
      if (s.status !== 'draft') throw bad(s.status === 'posted' ? 'الافتتاحي اترحّل — التصحيح بقيد تسوية' : 'الإلغاء للمسودة بس', 'NOT_DRAFT');
      await this.repo.updateSet(em, id, { status: 'cancelled', cancel_reason: reason });
      await this.repo.addEvent(em, 'gl-opening.cancelled', id, { id, reason }, u.id);
    });
    return this.get(u, id);
  }
  /** ترحيل القيد الافتتاحي: معتمد، والمدير المالي، وغير اللي جهّزها؛ القاعدة بتتحقق من التوازن والحسابات والفترة */
  async post(u: AuthUser, id: string, dto: OpeningActionDto) {
    this.assert(u, 'gl.opening', 'view');
    this.assert(u, 'gl.periods', 'edit');
    try {
      await this.tx.run(async (em) => {
        const s = await this.must(id, em, true);
        if (s.row_version !== dto.rev) throw conflict();
        if (s.status !== 'approved') throw bad('الترحيل للمجموعة المعتمدة بس', 'NOT_APPROVED');
        if (s.created_by === u.id) throw bad('الترحيل لازم يكون من شخص غير اللي جهّز الأرصدة', 'SOD');
        const lines = await this.repo.lines(id, em);
        const total = Money.sum(lines.map((l) => l.debit));
        const jid = randomUUID();
        await this.repo.insertJournal(em, { id: jid, date: s.as_of, description: `الأرصدة الافتتاحية في ${s.as_of}`, total: total.toFixed(), created_by: s.created_by, source_id: id }, lines);
        const year = s.as_of.slice(0, 4);
        const n = await this.numbering.issue(em, `gl.journal.${year}`, 'gl-journal', jid, u.id);
        await this.repo.postJournal(em, jid, `JV-${year}-${String(n).padStart(5, '0')}`, u.id);
        await this.repo.updateSet(em, id, { status: 'posted', journal_id: jid, posted_by: u.id, posted_at: new Date() });
        await this.repo.addEvent(em, 'gl-opening.posted', id, { id, journalId: jid, total: total.toFixed(2) }, u.id);
      });
    } catch (e) {
      const m = String((e as Error)?.message || '');
      if (/GL_PERIOD_CLOSED|GL_NO_PERIOD/.test(m)) throw bad('الفترة المالية لتاريخ الأرصدة الافتتاحية مقفولة أو مش موجودة', 'PERIOD');
      if (/GL_/.test(m)) throw bad(`الأرصدة مخالفة لثوابت القيود (${m.split(':')[0]})`, 'GL_INVARIANT');
      throw e;
    }
    return this.get(u, id);
  }
}
