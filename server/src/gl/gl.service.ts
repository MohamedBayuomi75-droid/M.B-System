import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { AuthUser } from '../auth/auth.types';
import { hasPagePermission } from '../authz/effective-permissions';
import { TransactionRunner } from '../common/transaction';
import { ActivationRepository } from './activation.repository';
import { COA_TEMPLATE, TYPE_OF_ROOT } from './coa-template';
import { CreateAccountDto, CreateCostCenterDto, CreateTreasuryDto, CreateYearDto, PeriodActionDto, UpdateAccountDto, UpdateCostCenterDto, UpdateTreasuryDto } from './gl.dto';
import { Money } from '../common/money';
import { BASE_CENTERS } from './cost-center-rules';
import { ACCOUNT_TYPES, accountCodeError, accountTypeLabel, closeError, isTreasuryAccount, COST_CENTER_KINDS, defaultRequiresCostCenter, J, labelOf, MONTHS, monthlyPeriods, PERIOD_STATUSES, reopenError, normalSideOf, SIDES, TREASURY_KINDS } from './gl-rules';
import { GlRepository } from './gl.repository';
import { FundsService } from './funds.service';
import { JournalsService } from './journals.service';
import { PostingService, reconciliationGaps } from './posting.service';

type Action = 'view' | 'add' | 'edit' | 'delete';
type Em = Parameters<GlRepository['treasuries']>[0];
const bad = (message: string, code = 'VALIDATION') => new BadRequestException({ statusCode: 400, code, message });
const conflict = () => new ConflictException({ statusCode: 409, code: 'CONFLICT', message: 'السجل اتعدّل من مستخدم تاني — حدّث الصفحة' });

/**
 * المحاسبة العامة — الأساس (10.1، DEC-0148): دليل الحسابات (والدليل المقترح)، ومراكز التكلفة، والسنة المالية وفتراتها.
 * كل تغيير حدث في integration_events (gl-account.* / cost-center.* / fiscal-period.*). القيود والترحيل في 10.2+.
 */
@Injectable()
export class GlService {
  constructor(private readonly repo: GlRepository, private readonly activation: ActivationRepository, private readonly tx: TransactionRunner, private readonly journals: JournalsService, private readonly posting: PostingService, private readonly funds: FundsService) {}
  private assert(u: AuthUser, page: string, action: Action) {
    if (!hasPagePermission(u.permissions, page, action)) throw new ForbiddenException({ statusCode: 403, code: 'FORBIDDEN', message: '🔒 ماعندكش صلاحية' });
  }

  // ======================= دليل الحسابات
  private accountView(a: J) {
    return {
      id: a.id, code: a.code, name: a.name, parentId: a.parent_id, level: a.level, type: a.type, typeLabel: accountTypeLabel(a.type, String(a.code)),
      normalSide: normalSideOf(a.type, a.code), normalSideLabel: labelOf(SIDES, normalSideOf(a.type, a.code)), childCount: a.child_count, postable: a.child_count === 0,
      requiresCostCenter: a.requires_cost_center, systemKey: a.system_key, active: a.active, description: a.description, rev: a.row_version,
    };
  }
  async accounts(u: AuthUser) {
    this.assert(u, 'gl.accounts', 'view');
    const rows = (await this.repo.accounts()).map((a) => this.accountView(a));
    return {
      types: ACCOUNT_TYPES, rows,
      cards: { total: rows.length, postable: rows.filter((r) => r.postable && r.active).length, inactive: rows.filter((r) => !r.active).length, withCostCenter: rows.filter((r) => r.requiresCostCenter).length },
      empty: rows.length === 0,
    };
  }
  async createAccount(u: AuthUser, dto: CreateAccountDto) {
    this.assert(u, 'gl.accounts', 'add');
    const id = randomUUID();
    await this.tx.run(async (em) => {
      const parent = dto.parentId ? await this.repo.account(dto.parentId, em, true) : null;
      if (dto.parentId && !parent) throw bad('الحساب الأب غير موجود');
      if (parent && !parent.active) throw bad('الحساب الأب موقوف');
      if (parent && (await this.repo.hasLines(parent.id, em))) throw bad(`الحساب ${parent.code} عليه قيود — مينفعش يبقى ليه فروع (الترحيل على التحليلي بس)`);
      const code = String(dto.code || '').trim(), name = String(dto.name || '').trim();
      const err = accountCodeError(code, parent ? { code: parent.code, level: parent.level } : null);
      if (err) throw bad(err);
      if (!name) throw bad('اكتب اسم الحساب');
      if (await this.repo.accountByCode(code, em)) throw bad(`الكود ${code} مستخدم`);
      const type = parent ? parent.type : dto.type;
      if (!type) throw bad('اختار نوع الحساب الرئيسي');
      await this.repo.insertAccount(em, { id, code, name, parent_id: parent?.id ?? null, level: parent ? parent.level + 1 : 1, type,
        requires_cost_center: dto.requiresCostCenter ?? defaultRequiresCostCenter(type), description: (dto.description || '').trim(), created_by: u.id });
      await this.repo.addEvent(em, 'gl-account.created', 'gl-account', id, { id, code, name, type }, u.id);
    });
    return this.accountView((await this.repo.account(id))!);
  }
  async updateAccount(u: AuthUser, id: string, dto: UpdateAccountDto) {
    this.assert(u, 'gl.accounts', 'edit');
    await this.tx.run(async (em) => {
      const cur = await this.repo.account(id, em, true);
      if (!cur) throw new NotFoundException({ statusCode: 404, code: 'NOT_FOUND', message: 'الحساب غير موجود' });
      if (cur.row_version !== dto.rev) throw conflict();
      const set: J = {};
      if (dto.name !== undefined) { const n = dto.name.trim(); if (!n) throw bad('اكتب اسم الحساب'); if (n !== cur.name) set.name = n; }
      if (dto.code !== undefined && dto.code.trim() !== cur.code) {
        if (cur.child_count > 0) throw bad('مينفعش تغيّر كود حساب ليه فروع');
        const parent = cur.parent_id ? await this.repo.account(cur.parent_id, em) : null;
        const err = accountCodeError(dto.code.trim(), parent ? { code: parent.code, level: parent.level } : null);
        if (err) throw bad(err);
        if (await this.repo.accountByCode(dto.code.trim(), em)) throw bad(`الكود ${dto.code.trim()} مستخدم`);
        set.code = dto.code.trim();
      }
      if (dto.requiresCostCenter !== undefined && dto.requiresCostCenter !== cur.requires_cost_center) set.requires_cost_center = dto.requiresCostCenter;
      if (dto.description !== undefined && dto.description.trim() !== cur.description) set.description = dto.description.trim();
      if (dto.active !== undefined && dto.active !== cur.active) {
        if (!dto.active && (await this.repo.accounts(em)).some((a) => a.parent_id === id && a.active)) throw bad('أوقف الفروع الأول');
        if (dto.active && cur.parent_id && !(await this.repo.account(cur.parent_id, em))?.active) throw bad('الحساب الأب موقوف — شغّله الأول');
        set.active = dto.active;
      }
      if (!Object.keys(set).length) return;
      await this.repo.updateAccount(em, id, set);
      await this.repo.addEvent(em, 'gl-account.updated', 'gl-account', id, { id, fields: Object.keys(set) }, u.id);
    });
    return this.accountView((await this.repo.account(id))!);
  }
  /** المسح: لحساب مالوش فروع ومالوش مفتاح قالب (والقيود من 10.2 هتمنعه كمان) */
  async deleteAccount(u: AuthUser, id: string) {
    this.assert(u, 'gl.accounts', 'delete');
    await this.tx.run(async (em) => {
      const cur = await this.repo.account(id, em, true);
      if (!cur) throw new NotFoundException({ statusCode: 404, code: 'NOT_FOUND', message: 'الحساب غير موجود' });
      if (cur.child_count > 0) throw bad('مينفعش تمسح حساب ليه فروع');
      if (cur.system_key) throw bad('الحساب ده مربوط بقوالب الترحيل — أوقفه بدل ما تمسحه');
      if (await this.repo.hasLines(id, em)) throw bad('الحساب عليه قيود — أوقفه بدل ما تمسحه');
      await this.repo.deleteAccount(em, id);
      await this.repo.addEvent(em, 'gl-account.deleted', 'gl-account', id, { id, code: cur.code }, u.id);
    });
    return { ok: true };
  }
  /** تحميل الدليل المقترح (د-2) — لما الدليل فاضي بس */
  async loadTemplate(u: AuthUser) {
    this.assert(u, 'gl.accounts', 'add');
    const n = await this.tx.run(async (em) => {
      if ((await this.repo.countAccounts(em)) > 0) throw bad('الدليل مش فاضي — الدليل المقترح بيتحمّل على دليل فاضي بس', 'NOT_EMPTY');
      const ids = new Map<string, { id: string; level: number }>();
      for (const r of COA_TEMPLATE) {
        const parentCode = [...ids.keys()].filter((c) => r.code.startsWith(c) && c.length < r.code.length).sort((a, b) => b.length - a.length)[0];
        const parent = parentCode ? ids.get(parentCode)! : null;
        const type = TYPE_OF_ROOT[r.code[0]];
        const id = randomUUID();
        await this.repo.insertAccount(em, { id, code: r.code, name: r.name, parent_id: parent?.id ?? null, level: parent ? parent.level + 1 : 1, type,
          requires_cost_center: !!r.cc, system_key: r.key ?? null, created_by: u.id });
        ids.set(r.code, { id, level: parent ? parent.level + 1 : 1 });
      }
      await this.repo.addEvent(em, 'gl-account.template-loaded', 'gl-chart', 'chart', { accounts: COA_TEMPLATE.length }, u.id);
      return COA_TEMPLATE.length;
    });
    return { loaded: n };
  }

  // ======================= مراكز التكلفة
  private ccView(c: J) { return { id: c.id, code: c.code, name: c.name, kind: c.kind, kindLabel: labelOf(COST_CENTER_KINDS, c.kind), projectId: c.project_id, active: c.active, rev: c.row_version }; }
  async costCenters(u: AuthUser) {
    this.assert(u, 'gl.costCenters', 'view');
    const [rows, projects] = await Promise.all([this.repo.costCenters(), this.repo.projects()]);
    const linked = new Set(rows.map((r) => r.project_id).filter(Boolean));
    return { kinds: COST_CENTER_KINDS, rows: rows.map((c) => this.ccView(c)), projectsWithout: projects.filter((p) => !linked.has(p.id)).map((p) => ({ id: p.id, code: p.code, name: p.name })) };
  }
  async createCostCenter(u: AuthUser, dto: CreateCostCenterDto) {
    this.assert(u, 'gl.costCenters', 'add');
    const id = randomUUID();
    await this.tx.run(async (em) => {
      const code = dto.code.trim(), name = dto.name.trim();
      if (!code || !name) throw bad('اكتب الكود والاسم');
      if (await this.repo.costCenterByCode(code, em)) throw bad(`الكود ${code} مستخدم`);
      let projectId: string | null = null;
      if (dto.kind === 'project') {
        const p = (await this.repo.projects(em)).find((x) => x.id === dto.projectId);
        if (!p) throw bad('اختار المشروع');
        if ((await this.repo.costCenters(em)).some((c) => c.project_id === p.id)) throw bad('المشروع ده ليه مركز تكلفة بالفعل');
        projectId = p.id;
      } else if (dto.projectId) throw bad('المشروع لمراكز التكلفة من نوع «مشروع» بس');
      await this.repo.insertCostCenter(em, { id, code, name, kind: dto.kind, project_id: projectId });
      await this.repo.addEvent(em, 'cost-center.created', 'cost-center', id, { id, code, kind: dto.kind, projectId }, u.id);
    });
    return this.ccView((await this.repo.costCenter(id))!);
  }
  async updateCostCenter(u: AuthUser, id: string, dto: UpdateCostCenterDto) {
    this.assert(u, 'gl.costCenters', 'edit');
    await this.tx.run(async (em) => {
      const cur = await this.repo.costCenter(id, em, true);
      if (!cur) throw new NotFoundException({ statusCode: 404, code: 'NOT_FOUND', message: 'مركز التكلفة غير موجود' });
      if (cur.row_version !== dto.rev) throw conflict();
      const set: J = {};
      if (dto.name !== undefined) { const n = dto.name.trim(); if (!n) throw bad('اكتب الاسم'); if (n !== cur.name) set.name = n; }
      if (dto.active !== undefined && dto.active !== cur.active) set.active = dto.active;
      if (!Object.keys(set).length) return;
      await this.repo.updateCostCenter(em, id, set);
      await this.repo.addEvent(em, 'cost-center.updated', 'cost-center', id, { id, fields: Object.keys(set) }, u.id);
    });
    return this.ccView((await this.repo.costCenter(id))!);
  }
  /** مركز لكل مشروع مالوش (الكود = كود المشروع)، والمراكز التشغيلية الأساسية لو نوعها مش موجود (د-3) */
  async syncProjects(u: AuthUser) {
    this.assert(u, 'gl.costCenters', 'add');
    return this.tx.run(async (em) => {
      const rows = await this.repo.costCenters(em);
      const codes = new Set(rows.map((r) => r.code));
      const linked = new Set(rows.map((r) => r.project_id).filter(Boolean));
      let created = 0;
      const add = async (code: string, name: string, kind: string, projectId: string | null) => {
        let c = code, i = 2; while (codes.has(c)) c = `${code}-${i++}`;
        const id = randomUUID();
        await this.repo.insertCostCenter(em, { id, code: c, name, kind, project_id: projectId });
        await this.repo.addEvent(em, 'cost-center.created', 'cost-center', id, { id, code: c, kind, projectId }, u.id);
        codes.add(c); created += 1;
      };
      for (const [code, name, kind] of BASE_CENTERS) if (!rows.some((r) => r.kind === kind)) await add(code, name, kind, null);
      for (const p of await this.repo.projects(em)) if (!linked.has(p.id)) await add(p.code || `PRJ-${p.id.slice(0, 6)}`, p.name || p.code || p.id, 'project', p.id);
      return { created };
    });
  }

  // ======================= الخزاين والبنوك (10.3، د-8)
  private treasuryView(t: J) {
    return { id: t.id, code: t.code, name: t.name, kind: t.kind, kindLabel: labelOf(TREASURY_KINDS, t.kind), accountId: t.account_id, accountCode: t.account_code, accountName: t.account_name,
      bankName: t.bank_name, accountNo: t.account_no, active: t.active, custodian: t.custodian ?? '', balance: Money.of(t.balance ?? '0').toFixed(2), rev: t.row_version };
  }
  async treasuries(u: AuthUser) {
    this.assert(u, 'gl.treasury', 'view');
    const [rows, accounts] = await Promise.all([this.repo.treasuries(), this.repo.accounts()]);
    const used = new Set(rows.map((r) => r.account_id));
    return {
      kinds: TREASURY_KINDS, rows: await Promise.all(rows.map(async (t) => {
        const x = await this.funds.available(t.account_id);
        return { ...this.treasuryView(t), pending: x.pending.toFixed(), available: x.available.toFixed() };
      })), shadow: await this.activation.isShadow(),
      // الحسابات المتاحة للربط: تحليلية، أصول، شغّالة، ومش مربوطة بخزنة
      accounts: accounts.filter((a) => a.type === 'asset' && a.child_count === 0 && a.active && isTreasuryAccount(a) && !used.has(a.id)).map((a) => ({ id: a.id, code: a.code, name: a.name, systemKey: a.system_key })),
    };
  }
  async createTreasury(u: AuthUser, dto: CreateTreasuryDto) {
    this.assert(u, 'gl.treasury', 'add');
    const id = randomUUID();
    await this.tx.run(async (em) => {
      const code = dto.code.trim(), name = dto.name.trim();
      if (!code || !name) throw bad('اكتب الكود والاسم');
      if ((await this.repo.treasuries(em)).some((t) => t.code === code)) throw bad(`الكود ${code} مستخدم`);
      const a = await this.repo.account(dto.accountId, em);
      if (!a) throw bad('اختار الحساب في الدليل');
      if (a.type !== 'asset') throw bad('حساب الخزنة لازم يبقى من الأصول');
      if (a.child_count > 0) throw bad(`الحساب ${a.code} مش تحليلي — اختار حساب من المستوى الأخير`);
      if (!isTreasuryAccount(a)) throw bad(`الحساب ${a.code} مش من حسابات النقدية والبنوك (مجموعة 121) — اختار خزنة أو بنك`, 'NOT_TREASURY_ACCOUNT');
      if (!a.active) throw bad(`الحساب ${a.code} موقوف`);
      if (dto.kind === 'custody') {
        if (!a.code.startsWith('1212')) throw bad('عُهدة الموقع لازم تبقى على حساب من «خزاين المواقع» (1212)', 'NOT_CUSTODY_ACCOUNT');
        if (!(dto.custodian || '').trim()) throw bad('اكتب اسم المسؤول عن العُهدة', 'CUSTODIAN_REQUIRED');
      }
      if ((await this.repo.treasuries(em)).some((t) => t.account_id === a.id)) throw bad(`الحساب ${a.code} مربوط بخزنة تانية`);
      await this.repo.insertTreasury(em, { id, code, name, kind: dto.kind, account_id: a.id, bank_name: (dto.bankName || '').trim(), account_no: (dto.accountNo || '').trim(), custodian: (dto.custodian || '').trim(), created_by: u.id });
      await this.repo.addEvent(em, 'treasury.created', 'treasury', id, { id, code, kind: dto.kind, accountId: a.id }, u.id);
    });
    return this.treasuryView((await this.repo.treasuries()).find((t) => t.id === id)!);
  }
  async updateTreasury(u: AuthUser, id: string, dto: UpdateTreasuryDto) {
    this.assert(u, 'gl.treasury', 'edit');
    await this.tx.run(async (em) => {
      const cur = await this.repo.treasury(id, em, true);
      if (!cur) throw new NotFoundException({ statusCode: 404, code: 'NOT_FOUND', message: 'الخزنة غير موجودة' });
      if (cur.row_version !== dto.rev) throw conflict();
      const set: J = {};
      if (dto.name !== undefined) { const n = dto.name.trim(); if (!n) throw bad('اكتب الاسم'); if (n !== cur.name) set.name = n; }
      if (dto.bankName !== undefined && dto.bankName.trim() !== cur.bank_name) set.bank_name = dto.bankName.trim();
      if (dto.accountNo !== undefined && dto.accountNo.trim() !== cur.account_no) set.account_no = dto.accountNo.trim();
      if (dto.active !== undefined && dto.active !== cur.active) set.active = dto.active;
      if (dto.custodian !== undefined && dto.custodian.trim() !== cur.custodian) set.custodian = dto.custodian.trim();
      if (!Object.keys(set).length) return;
      await this.repo.updateTreasury(em, id, set);
      await this.repo.addEvent(em, 'treasury.updated', 'treasury', id, { id, fields: Object.keys(set) }, u.id);
    });
    return this.treasuryView((await this.repo.treasuries()).find((t) => t.id === id)!);
  }
  /** للاختيار في شاشات الدفع (الدفعات والمستحقات): الخزاين الشغّالة بس — لأي حد بيشوف الدفعات أو المستحقات أو الخزاين */
  async treasuryOptions(u: AuthUser) {
    if (!['gl.treasury', 'ledger.payments', 'workerDues', 'clients.collections', 'subcontractors.home', 'expenses', 'gl.journals', 'gl.assets', 'clients.guarantees'].some((p) => hasPagePermission(u.permissions, p, 'view'))) throw new ForbiddenException({ statusCode: 403, code: 'FORBIDDEN', message: '🔒 ماعندكش صلاحية' });
    return this.treasuryChoices(u);
  }
  /** الخزاين الشغّالة، ومعاها «المتاح» للي بيسجّل حركة فلوس (أو بيشوف الخزاين) بس */
  async treasuryChoices(u: AuthUser) {
    const rows = (await this.repo.treasuries()).filter((t) => t.active);
    const see = hasPagePermission(u.permissions, 'gl.treasury', 'view') || ['ledger.payments', 'workerDues', 'clients.collections', 'subcontractors.home', 'expenses', 'gl.journals', 'gl.assets', 'clients.guarantees'].some((p) => hasPagePermission(u.permissions, p, 'add'));
    return { required: rows.length > 0, rows: await Promise.all(rows.map(async (t) => ({ id: t.id as string, code: t.code as string, name: t.name as string, kind: t.kind as string, kindLabel: labelOf(TREASURY_KINDS, t.kind),
      available: see ? (await this.funds.available(t.account_id)).available.toFixed() : null }))) };
  }
  /** أسماء الخزاين والبنوك (والموقوفة كمان) لعرض سجل قديم — من غير أرصدة */
  async treasuryNames(em?: Em): Promise<Map<string, { name: string; kind: string }>> { return new Map((await this.repo.treasuries(em)).map((t) => [String(t.id), { name: String(t.name), kind: String(t.kind) }])); }
  /** نوع الخزنة (bank / cash / custody): الشيك والعمولة على حساب بنك بس */
  async treasuryKind(treasuryId: string | null | undefined, em?: Em): Promise<string | null> { return treasuryId ? (await this.treasuryNames(em)).get(treasuryId)?.kind ?? null : null; }
  /**
   * د-8: الدفعة الجديدة لازم تختار الخزنة أو البنك — **من أول ما تتعرّف خزنة واحدة على الأقل** (قبل كده الحقل اختياري عشان التشغيل مايقفش).
   * بترجع معرّف الخزنة (أو null) أو بترفض برسالة. جوه حفظ ماسك قفل الكتابة: لازم `em` بتاعه، مش اتصال تاني.
   */
  async resolveTreasury(treasuryId: string | undefined | null, em?: Em): Promise<string | null> {
    const rows = await this.repo.treasuries(em);
    const active = rows.filter((t) => t.active);
    const idv = String(treasuryId || '').trim();
    if (!idv) { if (active.length) throw bad('اختار الخزنة أو البنك اللي الدفعة اتعملت منه', 'TREASURY_REQUIRED'); return null; }
    const t = rows.find((x) => x.id === idv);
    if (!t) throw bad('الخزنة غير موجودة', 'TREASURY_UNKNOWN');
    if (!t.active) throw bad(`الخزنة ${t.name} موقوفة`, 'TREASURY_INACTIVE');
    return t.id;
  }

  // ======================= السنة المالية والفترات
  async years(u: AuthUser) {
    this.assert(u, 'gl.periods', 'view');
    const [years, periods, users] = await Promise.all([this.repo.years(), this.repo.periods(), this.repo.users()]);
    const names = new Map(users.map((x) => [x.id, x.name]));
    return {
      statuses: PERIOD_STATUSES,
      years: await Promise.all(years.map(async (y) => ({
        year: y.year, startDate: y.start_date, endDate: y.end_date,
        periods: periods.filter((p) => p.year === y.year).map((p) => ({ id: p.id, no: p.period_no, label: `${MONTHS[p.period_no - 1]} ${y.year}`, startDate: p.start_date, endDate: p.end_date,
          status: p.status, statusLabel: labelOf(PERIOD_STATUSES, p.status), closedBy: p.closed_by ? names.get(p.closed_by) || '' : '', closedAt: p.closed_at, rev: p.row_version })),
        history: (await this.repo.periodHistory(y.year)).map((h) => ({ at: h.at, action: h.action, reason: h.reason, period: `${MONTHS[h.period_no - 1]} ${y.year}`, by: h.by_name })),
      }))),
    };
  }
  async createYear(u: AuthUser, dto: CreateYearDto) {
    this.assert(u, 'gl.periods', 'add');
    await this.tx.run(async (em) => {
      if (await this.repo.yearExists(dto.year, em)) throw bad(`السنة ${dto.year} موجودة بالفعل`);
      const periods = monthlyPeriods(dto.year).map((p) => ({ ...p, id: `${dto.year}-${String(p.period_no).padStart(2, '0')}` }));
      await this.repo.insertYear(em, dto.year, periods[0].start_date, periods[11].end_date, u.id, periods);
      await this.repo.addEvent(em, 'fiscal-year.created', 'fiscal-year', String(dto.year), { year: dto.year }, u.id);
    });
    return this.years(u);
  }
  /**
   * 10.7 — شروط قفل الفترة (بعد الترتيب): مفيش مستندات في الاعتماد أو معتمدة مستنية ترحيل بتاريخ جوه الفترة،
   * والمطابقة في آخر الفترة من غير فروق مش مفسّرة (أو قبولها بسبب مكتوب)، وديسمبر: قيد إقفال السنة مرحّل ومحدّث.
   */
  private async closeConditions(u: AuthUser, p: { id: string; period_no: number; start_date: string; end_date: string }, dto: PeriodActionDto): Promise<string | null> {
    const pend = await this.repo.pendingInPeriod(p.start_date, p.end_date);
    const parts = [pend.journals ? `${pend.journals} قيد` : '', pend.batches ? `${pend.batches} دفعة ترحيل` : '', pend.openings ? 'أرصدة افتتاحية' : ''].filter(Boolean);
    if (parts.length) throw bad(`فيه مستندات في الاعتماد أو معتمدة ومستنية ترحيل في الفترة (${parts.join('، ')}) — رحّلها أو رجّعها الأول`, 'PENDING');
    if (p.period_no === 12) { const ye = await this.journals.yearClosingError(Number(p.id.slice(0, 4))); if (ye) throw bad(ye, 'YEAR_CLOSING'); }
    const rc = await this.posting.reconciliation(u, { asOf: p.end_date });
    if (!rc.reconciled) {
      const msg = `المطابقة في ${p.end_date} فيها فروق مش مفسّرة (${reconciliationGaps(rc)})`;
      if (!dto.acceptDifferences) throw bad(`${msg} — راجعها، أو اقفل بقبول الفروق بسبب مكتوب`, 'RECON');
      if (!(dto.reason || '').trim()) throw bad('اكتب سبب قبول الفروق', 'RECON');
      return msg;
    }
    return null;
  }
  private async periodAction(u: AuthUser, id: string, dto: PeriodActionDto, action: 'close' | 'reopen') {
    this.assert(u, 'gl.periods', 'edit');
    let note: string | null = null;
    if (action === 'close') {
      const all0 = (await this.repo.periods(Number(id.slice(0, 4)))) as { id: string; period_no: number; status: string; start_date: string; end_date: string }[];
      const p0 = all0.find((p) => p.id === id);
      if (p0 && !closeError(all0, p0.period_no)) note = await this.closeConditions(u, p0, dto);
    }
    await this.tx.run(async (em) => {
      const year = Number(id.slice(0, 4));
      const all = (await this.repo.periods(year, em, true)) as { id: string; period_no: number; status: string; row_version: number }[];
      const cur = all.find((p) => p.id === id);
      if (!cur) throw new NotFoundException({ statusCode: 404, code: 'NOT_FOUND', message: 'الفترة غير موجودة' });
      if (cur.row_version !== dto.rev) throw conflict();
      const reason = (dto.reason || '').trim();
      const err = action === 'close' ? closeError(all, cur.period_no) : reopenError(all, cur.period_no, reason);
      if (err) throw bad(err, 'PERIOD');
      await this.repo.setPeriod(em, id, action === 'close' ? 'closed' : 'open', u.id);
      await this.repo.addPeriodHistory(em, id, u.id, action === 'close' ? 'closed' : 'reopened', note ? `قبول فروق: ${note} — ${reason}` : reason || null);
      await this.repo.addEvent(em, action === 'close' ? 'fiscal-period.closed' : 'fiscal-period.reopened', 'fiscal-period', id, { id, reason: reason || null }, u.id);
    });
    return this.years(u);
  }
  closePeriod(u: AuthUser, id: string, dto: PeriodActionDto) { return this.periodAction(u, id, dto, 'close'); }
  reopenPeriod(u: AuthUser, id: string, dto: PeriodActionDto) { return this.periodAction(u, id, dto, 'reopen'); }
}
