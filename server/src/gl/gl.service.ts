import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { AuthUser } from '../auth/auth.types';
import { hasPagePermission } from '../authz/effective-permissions';
import { TransactionRunner } from '../common/transaction';
import { COA_TEMPLATE, TYPE_OF_ROOT } from './coa-template';
import { CreateAccountDto, CreateCostCenterDto, CreateYearDto, PeriodActionDto, UpdateAccountDto, UpdateCostCenterDto } from './gl.dto';
import { ACCOUNT_TYPES, accountCodeError, closeError, COST_CENTER_KINDS, defaultRequiresCostCenter, J, labelOf, MONTHS, monthlyPeriods, PERIOD_STATUSES, reopenError, sideOf, SIDES } from './gl-rules';
import { GlRepository } from './gl.repository';

type Action = 'view' | 'add' | 'edit' | 'delete';
const bad = (message: string, code = 'VALIDATION') => new BadRequestException({ statusCode: 400, code, message });
const conflict = () => new ConflictException({ statusCode: 409, code: 'CONFLICT', message: 'السجل اتعدّل من مستخدم تاني — حدّث الصفحة' });

/**
 * المحاسبة العامة — الأساس (10.1، DEC-0148): دليل الحسابات (والدليل المقترح)، ومراكز التكلفة، والسنة المالية وفتراتها.
 * كل تغيير حدث في integration_events (gl-account.* / cost-center.* / fiscal-period.*). القيود والترحيل في 10.2+ (وضع ظل).
 */
@Injectable()
export class GlService {
  constructor(private readonly repo: GlRepository, private readonly tx: TransactionRunner) {}
  private assert(u: AuthUser, page: string, action: Action) {
    if (!hasPagePermission(u.permissions, page, action)) throw new ForbiddenException({ statusCode: 403, code: 'FORBIDDEN', message: '🔒 ماعندكش صلاحية' });
  }

  // ======================= دليل الحسابات
  private accountView(a: J) {
    return {
      id: a.id, code: a.code, name: a.name, parentId: a.parent_id, level: a.level, type: a.type, typeLabel: labelOf(ACCOUNT_TYPES, a.type),
      normalSide: sideOf(a.type), normalSideLabel: labelOf(SIDES, sideOf(a.type)), childCount: a.child_count, postable: a.child_count === 0,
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
  /** مركز لكل مشروع مالوش (الكود = كود المشروع)، ومركزين للإدارة العامة والمعدات لو مش موجودين (د-3) */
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
      if (!rows.some((r) => r.kind === 'admin')) await add('ADM', 'الإدارة العامة', 'admin', null);
      if (!rows.some((r) => r.kind === 'equipment')) await add('EQP', 'المعدات والسيارات', 'equipment', null);
      for (const p of await this.repo.projects(em)) if (!linked.has(p.id)) await add(p.code || `PRJ-${p.id.slice(0, 6)}`, p.name || p.code || p.id, 'project', p.id);
      return { created };
    });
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
  private async periodAction(u: AuthUser, id: string, dto: PeriodActionDto, action: 'close' | 'reopen') {
    this.assert(u, 'gl.periods', 'edit');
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
      await this.repo.addPeriodHistory(em, id, u.id, action === 'close' ? 'closed' : 'reopened', reason || null);
      await this.repo.addEvent(em, action === 'close' ? 'fiscal-period.closed' : 'fiscal-period.reopened', 'fiscal-period', id, { id, reason: reason || null }, u.id);
    });
    return this.years(u);
  }
  closePeriod(u: AuthUser, id: string, dto: PeriodActionDto) { return this.periodAction(u, id, dto, 'close'); }
  reopenPeriod(u: AuthUser, id: string, dto: PeriodActionDto) { return this.periodAction(u, id, dto, 'reopen'); }
}
