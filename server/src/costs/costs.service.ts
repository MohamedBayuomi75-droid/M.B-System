import { ClientAccountsService } from '../client-accounts/client-accounts.service';
import { arBase } from '../common/collate';
import { coalesce, memoOn, memoResult, stableMap } from '../common/coalesce';
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import type { AuthUser } from '../auth/auth.types';
import { hasPagePermission } from '../authz/effective-permissions';
import { Money } from '../common/money';
import { smartMatch } from '../common/smart-search';
import { COST_CENTER_KINDS, labelOf } from '../gl/gl-rules';
import { flagsOf } from '../dailies/dailies-rules';
import type { DocChangeDto, RecordChangeDto } from '../data/data.dto';
import { DataService } from '../data/data.service';
import { canRead, inProjectScope } from '../data/policy';
import { projectLedger, projectMembers } from './project-details';
import { cairoTodayIso } from '../parties/parties.service';
import {
  addItem, collected, COMP_COST_COLS, compRows, compRowsNew, CostCtx, costItemText, costLines, costPayload, COST_ITEM_DEFAULTS, COST_TABS, itemsUsed, itemSuggestions, J, KIND_LABEL, legacySummary, newSummary,
  personName, removeItem, renameItemChanges, sumAmounts, supplyLines, tableRows, toInt,
} from './cost-rules';
import { CancelCostDto, CostItemDto, CostSectionDto, CostTableQuery, ProjectCostOneQuery, ProjectCostQuery, ProjectDetailsQuery, SaveCostDto, UpdateCostDto } from './costs.dto';
import { CostsRepository, Row } from './costs.repository';
import { PartyActiveService } from '../party-status/party-active.service';

type QueryRunner = Parameters<NonNullable<NonNullable<Parameters<DataService['sync']>[2]>['before']>>[0];
type Em = QueryRunner['manager'];
const uid = () => `id_${Date.now().toString(36)}${randomBytes(4).toString('hex').slice(0, 7)}`;
const COLL = 'costs';
const fmtNum = (n: unknown) => toInt(n).toLocaleString('ar-EG', { maximumFractionDigits: 2 });
/** 12.5ج: نفس الصف ← نفس الكائن (stableMap) عشان ملخص المشروع اللي ماتغيرتش بياناته يفضل محفوظ */
const flat = (xs: Row[]) => stableMap(xs, 'costs:flat', (r) => ({ ...r.data, id: r.id, _rev: r.rev }) as J);
const objOf = (v: unknown): J => (v && typeof v === 'object' && !Array.isArray(v) ? (v as J) : {});
const tabOf = (kind: string) => (COST_TABS.find((t) => t.kind === kind) || COST_TABS[0]).id;

/**
 * التكاليف وتكلفة المشروع (8.8.3، DEC-0142) — طبقة الأعمال. القواعد في cost-rules.ts، والمقارنة بالقديمة في tests-merge/phase90.js.
 *  - صفحة التكاليف: لوحات الفئات ← الأقسام ← الجدول بالفلاتر والكروت؛ الحفظ بالسطور (openCostModal)، والحذف، والأقسام، والبنود.
 *  - تكلفة المشروع بالحسابين: القديم (projectCostSummary بالظبط) والجديد (TR-10 + العمالة والمعدات بالحساب الجديد)، والشاملة، وعمود
 *    التكلفة وحالة الميزانية لصفحة المشاريع، وقايمة الأسماء الغير مسجّلة (DEC-0142 د-4).
 */
/** مفتاح memo لما مستند الإعدادات مش موجود */
const NO_DOC = Object.freeze({});

@Injectable()
export class CostsService {
  constructor(private readonly data: DataService, private readonly repo: CostsRepository, private readonly partyActive: PartyActiveService, private readonly clients: ClientAccountsService) {}

  private assert(u: AuthUser, action: 'view' | 'add' | 'edit' | 'delete') {
    const ok = action === 'view' ? canRead(u, COLL) && hasPagePermission(u.permissions, COLL, 'view') : hasPagePermission(u.permissions, COLL, action);
    if (!ok) throw new ForbiddenException({ statusCode: 403, code: 'FORBIDDEN', message: '🔒 ماعندكش صلاحية' });
  }
  /** قرار المستخدم 2026-12-13: تكلفة المشروع وربحيته بصلاحية «التكاليف» بس — عرض المشاريع أو المصاريف لوحده مايكفيش */
  /** البند لازم يكون من مقايسة سارية لنفس المشروع (بالاسم) */
  private async assertBoqLink(itemId: unknown, projectName: unknown) {
    if (!itemId) return;
    const pid = await this.repo.boqProject(String(itemId));
    const p = pid ? (await this.repo.rows('projects')).find((x) => x.id === pid) : null;
    if (!p || String(p.data.name || '').trim() !== String(projectName || '').trim()) throw new BadRequestException({ statusCode: 400, code: 'BOQ_PROJECT_MISMATCH', message: 'بند المقايسة مش تبع المشروع ده' });
  }

  /** موازنة كل بند مقايسة مقابل الفعلي (تكاليف + مصروفات معتمدة مربوطة بالبند)، والباقي «من غير بند» */
  async boq(u: AuthUser, projectId: string) {
    this.assertCostView(u);
    const c = await this.costCtx();
    // المعرّف أو الاسم (نافذة التكلفة بتكتب اسم المشروع)
    const p = c.projects.find((x) => x.id === projectId) ?? c.projects.find((x) => String(x.name || '').trim() === projectId.trim());
    if (!p) throw new NotFoundException({ statusCode: 404, code: 'NOT_FOUND', message: 'المشروع غير موجود' });
    if (u.role !== 'admin' && u.projectScope && !u.projectScope.includes(p.id)) throw new ForbiddenException({ statusCode: 403, code: 'OUT_OF_PROJECT_SCOPE', message: 'المشروع خارج نطاق مشروعاتك' });
    const name = String(p.name || '').trim();
    const linked = [...c.costs, ...(c.general ?? [])].filter((x) => x && x.boqItemId && String(x.project || '').trim() === name);
    const items = (await this.repo.boqItems(projectId)).map((i) => {
      const actual = Money.sum(linked.filter((x) => x.boqItemId === i.id).map((x) => String(x.amount || 0)));
      const budget = i.budget === null ? null : Money.of(i.budget);
      return { id: i.id, boqCode: i.boq_code, boqTitle: i.boq_title, code: i.code ?? '', name: i.name ?? '', unit: i.unit ?? '', value: Money.of(i.total).toFixed(), budget: budget?.toFixed() ?? null,
        actual: actual.toFixed(), remaining: budget ? budget.minus(actual.toFixed()).toFixed() : null, over: !!budget && actual.cmp(budget.toFixed()) > 0 };
    });
    const total = Money.of(newSummary(c, name).total), onItems = Money.sum(items.map((i) => i.actual));
    return { projectId: p.id as string, name, items, totals: { actual: total.toFixed(), linked: onItems.toFixed(), unlinked: total.minus(onItems.toFixed()).toFixed(),
      budget: Money.sum(items.map((i) => i.budget ?? '0')).toFixed(), value: Money.sum(items.map((i) => i.value)).toFixed() } };
  }

  async setBoqBudget(u: AuthUser, itemId: string, budget: string | null) {
    this.assert(u, 'edit');
    const pid = await this.repo.boqProject(itemId);
    if (!pid || (u.role !== 'admin' && u.projectScope && !u.projectScope.includes(pid))) throw new NotFoundException({ statusCode: 404, code: 'NOT_FOUND', message: 'البند غير موجود' });
    const v = budget === null || budget === '' ? null : Money.of(budget);
    if (v && v.isNegative()) throw new BadRequestException({ statusCode: 400, code: 'VALIDATION', message: 'الموازنة مش سالبة' });
    await this.repo.setBoqBudget(itemId, v ? v.round().toFixed() : null, u.id);
    return { id: itemId, budget: v ? v.round().toFixed() : null };
  }

  /**
   * تكلفة المشاريع ومراكز التشغيل (صفحة التكاليف): **الإجمالي الواحد** = المشاريع (نفس رقم لوحة الإدارة) + سندات المجموعة 5 على مراكز التشغيل،
   * وجنبه المرحّل في الأستاذ والفرق والموازنة والمحصّل. وتوزيع الإداري والمشترك على المشاريع بنسبة تكلفتها للعرض بس (من غير أي قيد).
   */
  async analysis(u: AuthUser, from?: string, to?: string) {
    this.assertCostView(u);
    const f = from || '1900-01-01', t = to || '9999-12-31';
    const [c, comp, centers, onCenter, posted, admin, got] = await Promise.all([this.costCtx(), this.comprehensiveNew(u, { from, to } as ProjectCostQuery), this.repo.operatingCenters(),
      this.repo.costByCenter(f, t), this.repo.ledgerByCenter(f, t), this.repo.adminPool(f, t), this.clients.projectCollections()]);
    const sum = (xs: (string | number | null | undefined)[]) => Money.sum(xs.map((x) => String(x ?? 0)).concat(['0']));
    const ids = new Map<string, string>();
    for (const p of c.projects) if (p?.name && !ids.has(String(p.name).trim())) ids.set(String(p.name).trim(), String(p.id));
    const seen = new Set(comp.rows.map((r) => r.name));
    const base = [...comp.rows.map((r) => ({ name: r.name, registered: r.registered, s: r.new })), ...[...ids.keys()].filter((n) => !seen.has(n)).map((name) => ({ name, registered: true, s: newSummary(c, name, from, to) }))];
    const shared = new Set(centers.filter((x) => x.kind === 'shared').map((x) => x.id));
    const sharedCost = sum(onCenter.filter((x) => x.center && shared.has(x.center)).map((x) => x.amount));
    const pool = sharedCost.plus(admin);
    // التوزيع بنسبة التكلفة، وآخر مشروع بياخد باقي التقريب فالمجموع بيتطابق بالظبط
    const paying = base.filter((x) => Money.of(x.s.total).cmp('0') > 0), all = sum(paying.map((x) => x.s.total));
    const share = new Map<string, Money>(); let left = pool;
    paying.forEach((x, i) => { const v = i === paying.length - 1 ? left : pool.times(x.s.total).div(all.toFixed()).round(); left = left.minus(v); share.set(x.name, v); });
    const projects = base.map((x) => {
      const id = ids.get(x.name) ?? null, cost = Money.of(x.s.total), sh = share.get(x.name) ?? Money.zero(), led = sum(id ? posted.filter((l) => l.project_id === id).map((l) => l.net) : []);
      const collected = sum(id ? got.filter((g) => g.project_id === id).map((g) => String(g.amount)) : []);
      return { id, name: x.name, registered: x.registered, cost: cost.toFixed(), ledger: led.toFixed(), difference: cost.minus(led).toFixed(), budget: Money.of(String(x.s.budget || 0)).toFixed(), budgetStatus: x.s.budgetStatus,
        share: sh.toFixed(), withShare: cost.plus(sh).toFixed(), collected: collected.toFixed(), net: collected.minus(cost).toFixed() };
    });
    const centerRow = (id: string | null, code: string, name: string, kind: string) => {
      const cost = sum(onCenter.filter((x) => x.center === id).map((x) => x.amount)), led = sum(posted.filter((x) => x.center === id).map((x) => x.net));
      // المشترك اتوزّع على المشاريع، فنصيبه بالسالب عشان الإجمالي مايتعدّش مرتين
      const sh = id && shared.has(id) && paying.length ? cost.neg() : Money.zero();
      return { id, code, name, kind, kindLabel: labelOf(COST_CENTER_KINDS, kind), cost: cost.toFixed(), ledger: led.toFixed(), difference: cost.minus(led).toFixed(), share: sh.toFixed(), withShare: cost.plus(sh).toFixed() };
    };
    // اللي نطاقه مشاريع معيّنة بيشوف مشاريعه بس
    const scope = u.role === 'admin' ? null : u.projectScope;
    const rows = scope ? projects.filter((x) => x.id && scope.includes(x.id)) : projects;
    const none = centerRow(null, '', 'بدون مركز تكلفة', '');
    const ops = scope ? [] : [...centers.map((x) => ({ x, r: centerRow(x.id, x.code, x.name, x.kind) })).filter(({ x, r }) => (x.active && x.kind !== 'admin' && x.kind !== 'other') || !Money.of(r.cost).isZero() || !Money.of(r.ledger).isZero()).map(({ r }) => r),
      ...(Money.of(none.cost).isZero() && Money.of(none.ledger).isZero() ? [] : [none])];
    const both = [...rows, ...ops], tot = (k: 'cost' | 'ledger' | 'difference' | 'share' | 'withShare') => sum(both.map((x) => x[k]));
    const total = tot('cost'), onProjects = sum(rows.map((x) => x.cost)), budget = sum(rows.map((x) => x.budget)), collected = sum(rows.map((x) => x.collected));
    const inScope = base.filter((x) => rows.some((r) => r.name === x.name));
    const cats = [...COMP_COST_COLS.map(([key, label]) => { const xs = inScope.map((x) => (x.s as unknown as Record<string, string>)[key]); return { key, label, count: xs.filter((v) => Number(v)).length, amount: sum(xs) }; }),
      { key: 'operating', label: 'مراكز التشغيل', count: ops.filter((x) => Number(x.cost)).length, amount: total.minus(onProjects) }];
    return {
      from: from ?? null, to: to ?? null, pool: pool.toFixed(), poolAdmin: Money.of(admin).toFixed(), poolShared: sharedCost.toFixed(), note: 'توزيع تحليلي للعرض بس — مفيش قيود محاسبية بتتعمل',
      rows, centers: ops,
      categories: cats.map((x) => ({ key: x.key, label: x.label, count: x.count, amount: x.amount.toFixed(), pct: total.isZero() ? '0' : x.amount.times('100').div(total).round(1).toFixed().replace(/\.?0+$/, '') || '0' })),
      totals: { cost: total.toFixed(), projects: onProjects.toFixed(), centers: total.minus(onProjects).toFixed(), ledger: tot('ledger').toFixed(), difference: tot('difference').toFixed(), budget: budget.toFixed(),
        remaining: budget.minus(sum(rows.filter((x) => !Money.of(x.budget).isZero()).map((x) => x.cost))).toFixed(), share: tot('share').toFixed(), withShare: tot('withShare').toFixed(), collected: collected.toFixed(), net: collected.minus(onProjects).toFixed() },
      unregistered: rows.filter((x) => !x.registered).map((x) => x.name), pendingDailies: comp.pendingDailies,
    };
  }

  private assertCostView(u: AuthUser) {
    if (!hasPagePermission(u.permissions, 'costs', 'view')) throw new ForbiddenException({ statusCode: 403, code: 'FORBIDDEN', message: '🔒 ماعندكش صلاحية' });
  }
  private async people(em?: Em) {
    const [w, s, d, e, q] = await Promise.all(['workers', 'supervisors', 'drivers', 'employees', 'equipment'].map((n) => this.repo.rows(n, em)));
    return { worker: flat(w), supervisor: flat(s), driver: flat(d), employee: flat(e), equipment: flat(q), raw: [w, s, d, e, q] };
  }
  /** كل مدخلات projectCostSummary */
  /** 11.8: القراية اللي شغّالة في نفس اللحظة بتشارك سياق واحد (coalesce) — جوه transaction بيتحمّل لوحده */
  costCtx(em?: Em): Promise<CostCtx> { return em ? this.buildCostCtx(em) : coalesce('costs:ctx', () => this.buildCostCtx()); }
  private async buildCostCtx(em?: Em): Promise<CostCtx> {
    const names = ['projects', 'workerAttendance', 'equipmentDaily', 'fuelLogs', 'equipmentLogs', 'projectDaily', 'expenses', COLL, 'ledger.invoices', 'ledger.suppliers', 'warehouses.movements', 'warehouses.items', 'clients.invoices', 'clients.customers'];
    const [r, p, settings, rawPeople, subcontract, general] = await Promise.all([Promise.all(names.map((n) => this.repo.rows(n, em))), this.people(em), this.repo.doc('settings', em),
      Promise.all(['workers', 'supervisors', 'drivers'].map((n) => this.repo.rows(n, em))), this.repo.subcontractRows(em), this.repo.generalRows(em)]); // نفس المصفوفات المشتركة (sharedRows) — مفتاح memo بس
    // 12.5ب: السياق مرة لكل نسخة بيانات (المصفوفات المشتركة من الكاش) — والنتايج المحفوظة (memoResult) متعلقة بيه
    return memoOn('costCtx', [...r, ...p.raw, ...rawPeople, subcontract, general, settings ?? NO_DOC], () => this.makeCostCtx(r, p, settings, rawPeople, subcontract, general));
  }
  private makeCostCtx(r: Awaited<ReturnType<CostsRepository['rows']>>[], p: Awaited<ReturnType<CostsService['people']>>, settings: { data: unknown } | null, rawPeople: Awaited<ReturnType<CostsRepository['rows']>>[], subcontract: Record<string, unknown>[], general: Record<string, unknown>[]): CostCtx {
    const [projects, att, eqd, fuel, eqLogs, pDaily, exps, costs, invs, sups, mvs, items, cInv, custs] = r.map(flat);
    const st = objOf(settings?.data);
    const people = { worker: p.worker, supervisor: p.supervisor, driver: p.driver };
    return {
      subcontract, general, projects, people, employees: p.employee, equipment: p.equipment, att, flags: memoOn('flags', [r[1], ...rawPeople], () => flagsOf(att, people)), eqDaily: eqd, fuelLogs: fuel, equipmentLogs: eqLogs, projectDaily: pDaily, expenses: exps, costs,
      invoices: invs, suppliers: sups, movements: mvs, items, clientInvoices: [...cInv, ...custs.flatMap((c) => (Array.isArray(c.invoices) ? c.invoices : []))],
      idlePercent: st.equipmentIdlePercent !== undefined && Number(st.equipmentIdlePercent) >= 0 ? Number(st.equipmentIdlePercent) : 50,
    };
  }

  // ---------------- تكلفة المشروع
  /** «تكلفة المشاريع الشاملة» (comprehensiveCostsPageHtml) بالحسابين */
  async comprehensive(u: AuthUser, q: ProjectCostQuery) {
    this.assertCostView(u);
    const c = await this.costCtx();
    return memoResult(c, JSON.stringify(['comprehensive', q.q || '', q.from || '', q.to || '']), () => this.comprehensiveOf(c, q));
  }
  private comprehensiveOf(c: CostCtx, q: ProjectCostQuery) {
    const rows = compRows(c, (q.q || '').trim(), q.from || '', q.to || '', smartMatch).sort((a, b) => Number(b.new.total) - Number(a.new.total) || b.legacy.total - a.legacy.total);
    const tot = (pick: (r: (typeof rows)[number]) => string | number) => Money.sum(rows.map((r) => String(pick(r))).concat(['0'])).toFixed().replace(/\.?0+$/, '') || '0';
    const legacyTot: J = { total: 0, collected: 0 }; COMP_COST_COLS.forEach(([k]) => (legacyTot[k] = 0));
    rows.forEach((r) => { COMP_COST_COLS.forEach(([k]) => (legacyTot[k] += (r.legacy as unknown as J)[k] || 0)); legacyTot.total += r.legacy.total; legacyTot.collected += r.collected; });
    const newTot: J = Object.fromEntries([...COMP_COST_COLS.map(([k]) => [k, tot((r) => (r.new as unknown as J)[k])]), ['total', tot((r) => r.new.total)], ['collected', tot((r) => r.collected)]]);
    return {
      cols: COMP_COST_COLS.map(([key, label]) => ({ key, label })), rows, totals: { legacy: legacyTot, new: newTot },
      unregistered: rows.filter((r) => !r.registered).map((r) => r.name), pendingDailies: rows.reduce((acc, r) => acc + r.new.pendingDailies, 0),
    };
  }
  /** لوحة التكلفة: لكل مشروع الميزانية والمتبقي ونسبة الاستهلاك والمتوقّع عند الانتهاء، وتوزيع البنود. كل الحساب هنا بـ Money (ADR-023). */
  async board(u: AuthUser) {
    this.assertCostView(u);
    const c = await this.costCtx();
    const all = this.comprehensiveOf(c, {} as ProjectCostQuery);
    // المحصّل = التحصيلات المسجّلة على المشروع (نفس مصدر «حسابات العملاء»)
    const got = await this.clients.projectCollections();
    const t = (v: Money) => v.toFixed().replace(/\.?0+$/, '') || '0';
    const share = (part: Money, whole: Money) => (whole.isZero() ? '0' : t(part.times('100').div(whole).round(1)));
    const partsOf = (src: J, total: Money) => all.cols.map((col) => ({ key: col.key, label: col.label, amount: Money.of(String(src[col.key] ?? 0)) }))
      .filter((x) => !x.amount.isZero()).map((x) => ({ key: x.key, label: x.label, amount: t(x.amount), pct: share(x.amount, total) }));
    const rows = all.rows.filter((r) => r.registered || !Money.of(String(r.new.total)).isZero()).map((r) => {
      const p = c.projects.find((x: J) => String(x.name ?? '').trim() === r.name) as J | undefined;
      const total = Money.of(String(r.new.total)), budget = Money.of(String(r.new.budget || 0)), collected = Money.sum(got.filter((x) => p && x.project_id === p.id).map((x) => String(x.amount)).concat(['0']));
      const progress = p && p.progress !== null && p.progress !== undefined && p.progress !== '' ? String(p.progress) : null;
      const has = budget.cmp('0') > 0;
      const eac = progress !== null && Money.of(progress).cmp('0') > 0 ? total.times('100').div(progress).round(2) : null;
      return {
        id: (p?.id as string) ?? r.name, name: r.name, registered: r.registered, total: t(total), budget: has ? t(budget) : null,
        remaining: has ? t(budget.minus(total)) : null, usedPct: has ? share(total, budget) : null, over: has && total.cmp(budget) > 0,
        collected: t(collected), net: t(collected.minus(total)), progress, eac: eac ? t(eac) : null,
        overrun: eac && has ? t(eac.minus(budget)) : null, parts: partsOf(r.new as unknown as J, total),
      };
    });
    const total = Money.sum(rows.map((r) => r.total).concat(['0']));
    const budget = Money.sum(rows.map((r) => r.budget ?? '0').concat(['0']));
    const budgeted = Money.sum(rows.filter((r) => r.budget).map((r) => r.total).concat(['0']));
    const collected = Money.sum(rows.map((r) => r.collected).concat(['0']));
    return { rows, totals: { total: t(total), budget: t(budget), remaining: t(budget.minus(budgeted)), collected: t(collected), net: t(collected.minus(total)), parts: partsOf(all.totals.new, total) } };
  }
  /** 11.8: الشاملة بالجديد بس (للمؤشرات): نفس الصفوف وترتيبها وإجمالي الجديد زي comprehensive، من غير حساب القديم لكل صف */
  async comprehensiveNew(u: AuthUser, q: ProjectCostQuery) {
    this.assertCostView(u);
    const c = await this.costCtx();
    return memoResult(c, JSON.stringify(['comprehensiveNew', q.from || '', q.to || '']), () => {
    const rows = compRowsNew(c, q.from || '', q.to || '');
    const total = Money.sum(rows.map((r) => r.new.total).concat(['0'])).toFixed().replace(/\.?0+$/, '') || '0';
    return { rows, totals: { new: { total } }, unregistered: rows.filter((r) => !r.registered).map((r) => r.name), pendingDailies: rows.reduce((acc, r) => acc + r.new.pendingDailies, 0) };
    });
  }
  /** تكلفة مشروع واحد (صفحة المشروع وكشفه) بالحسابين وبنود الموردين والمخازن */
  async one(u: AuthUser, q: ProjectCostOneQuery) {
    this.assertCostView(u);
    const c = await this.costCtx();
    return memoResult(c, JSON.stringify(['one', q.name, q.from || '', q.to || '']), () => ({ name: q.name, legacy: legacySummary(c, q.name, q.from, q.to), new: newSummary(c, q.name, q.from, q.to), supplyLines: { legacy: supplyLines(c, q.name, q.from, q.to), new: supplyLines(c, q.name, q.from, q.to, 'new') } }));
  }
  /** «تفاصيل المشروع»: الأشخاص والمعدات لصاحب صفحة المشاريع؛ المبالغ ودفتر الحركات بصلاحية التكاليف بس */
  async details(u: AuthUser, id: string, q: ProjectDetailsQuery) {
    if (!hasPagePermission(u.permissions, 'projects', 'view')) throw new ForbiddenException({ statusCode: 403, code: 'FORBIDDEN', message: 'ليس لديك صلاحية على المشروعات' });
    const from = q.from || '', to = q.to || '';
    if ([from, to].some((d) => d && !/^\d{4}-\d{2}-\d{2}$/.test(d)) || (from && to && from > to)) throw new BadRequestException({ statusCode: 400, code: 'VALIDATION', message: 'الفترة غير صحيحة' });
    const c = await this.costCtx();
    const p = c.projects.find((x) => x && x.id === id);
    if (!p || !inProjectScope(u, 'projects', p)) throw new NotFoundException({ statusCode: 404, code: 'NOT_FOUND', message: 'المشروع مش موجود أو خارج نطاقك' });
    const name = String(p.name || '').trim(), costs = hasPagePermission(u.permissions, 'costs', 'view');
    const rows = projectLedger(c, name, from, to);
    const kinds = ([['worker', 'workers'], ['supervisor', 'supervisors'], ['driver', 'drivers']] as const).filter(([, coll]) => canRead(u, coll)).map(([k]) => k);
    const members = projectMembers(c, flat(await this.repo.rows('resourceTransfers')), name, rows, from, to, kinds);
    return {
      project: { id: p.id, code: p.code || '', name, customerName: p.customerName || p.customer || '', location: p.location || '', contractNo: p.contractNo || '', start: p.start || p.startDate || '', end: p.end || p.endDate || '', notes: p.notes || '' },
      can: { costs }, from, to,
      totals: costs ? newSummary(c, name, from, to) : null, collected: costs ? String(collected(c, name)) : null,
      // صافي التحصيل = المحصّل − التكلفة (كل المدة) — غير «الربحية التقديرية» (القيمة − التكلفة)
      netCollected: costs ? Money.of(String(collected(c, name))).minus(newSummary(c, name).total).toFixed().replace(/\.?0+$/, '') || '0' : null,
      ledger: costs ? rows.ledger : null, advances: costs ? rows.advances : null,
      engineers: canRead(u, 'employees') ? members.engineers : [],
      people: members.people.map((x) => (costs ? x : { ...x, labor: null, costs: null, advances: null })),
      equipment: canRead(u, 'equipment') ? members.equipment.map((x) => (costs ? x : { ...x, cost: null })) : [],
    };
  }
  /** عمود التكلفة وحالة الميزانية لكل مشروع مسجّل (renderProjectsPage) */
  async byProject(u: AuthUser) {
    this.assertCostView(u);
    const c = await this.costCtx();
    return memoResult(c, 'byProject', () => Object.fromEntries(c.projects.filter((p) => p && p.name).map((p) => { const L = legacySummary(c, p.name), N = newSummary(c, p.name);
      return [p.id, { name: p.name, legacyTotal: L.total, legacyStatus: L.budgetStatus, total: N.total, budgetStatus: N.budgetStatus }]; })));
  }

  // ---------------- صفحة التكاليف
  async boards(u: AuthUser) {
    this.assert(u, 'view');
    const c = await this.costCtx();
    return memoResult(c, 'boards', () => {
    const rows = compRows(c, '', '', '', smartMatch);
    return {
      kinds: COST_TABS.map((t) => { const items = c.costs.filter((x) => x && x.personKind === t.kind); return { id: t.id, label: t.label, icon: t.icon, count: items.length, total: sumAmounts(items) }; }),
      comprehensive: { total: Money.sum(rows.map((r) => r.new.total).concat(['0'])).toFixed().replace(/\.?0+$/, '') || '0', legacyTotal: rows.reduce((acc, r) => acc + r.legacy.total, 0) },
    };
    });
  }
  async table(u: AuthUser, q: CostTableQuery) {
    this.assert(u, 'view');
    const tabDef = COST_TABS.find((t) => t.id === q.tab) || COST_TABS[0];
    const [rows, ppl, secDoc] = await Promise.all([this.repo.rows(COLL), this.people(), this.repo.doc('costSections')]);
    const costs = flat(rows);
    const sections: string[] = Array.isArray(objOf(secDoc?.data)[tabDef.id]) ? objOf(secDoc?.data)[tabDef.id] : [];
    const all = costs.filter((x) => x && x.personKind === tabDef.kind);
    const name = (x: J) => personName(x, ppl), text = (x: J) => costItemText(x, fmtNum);
    const sectionBoards = [{ id: '', name: 'الكل', all: true, count: all.length, total: sumAmounts(all) }, ...sections.map((sName) => { const it = all.filter((x) => (x.section || '') === sName); return { id: sName, name: sName, all: false, count: it.length, total: sumAmounts(it) }; })];
    const list = tableRows(costs, tabDef.kind, q.section || '', q, name, text, smartMatch);
    return {
      tab: tabDef.id, label: tabDef.label, kind: tabDef.kind, sections: sectionBoards, items: itemsUsed(costs),
      cards: { count: list.length, total: sumAmounts(list) },
      rows: list.map((x) => ({ id: x.id, rev: x._rev, date: x.date || '', name: name(x), itemText: text(x), section: x.section || '', project: x.project || '', notes: x.notes || '', amount: toInt(x.amount), personKind: x.personKind, personId: x.personId, kindLabel: KIND_LABEL[x.personKind] || '' })),
    };
  }
  async formOptions(u: AuthUser) {
    this.assert(u, 'view');
    const [rows, ppl, secDoc, pools, hidden, projects] = await Promise.all([this.repo.rows(COLL), this.people(), this.repo.doc('costSections'), this.repo.doc('costItemPools'), this.repo.doc('costItemHidden'), this.repo.rows('projects')]);
    const costs = flat(rows);
    const byName = (xs: J[]) => xs.slice().sort((a, b) => arBase(a.name || '', b.name || ''));
    return {
      today: cairoTodayIso(),
      people: Object.fromEntries(Object.entries(ppl).map(([k, xs]) => [k, byName(xs).map((p) => ({ id: p.id, code: p.code || '', name: p.name || '' }))])),
      sections: Object.fromEntries(COST_TABS.map((t) => [t.id, Array.isArray(objOf(secDoc?.data)[t.id]) ? objOf(secDoc?.data)[t.id] : []])),
      suggestions: Object.fromEntries(COST_TABS.map((t) => [t.kind, itemSuggestions(costs, objOf(pools?.data), objOf(hidden?.data), t.kind)])),
      defaults: COST_ITEM_DEFAULTS, projects: byName(flat(projects)).map((p) => p.name).filter(Boolean),
    };
  }
  async get(u: AuthUser, id: string) {
    this.assert(u, 'view');
    const r = (await this.repo.rows(COLL)).find((x) => x.id === id);
    if (!r) throw new NotFoundException({ statusCode: 404, code: 'NOT_FOUND', message: 'التكلفة غير موجودة' });
    return { ...r.data, id: r.id, rev: r.rev, lines: costLines(r.data) };
  }
  private diff(r: Row | undefined, after: J, id: string): RecordChangeDto | null {
    if (!r) { const { id: _i, ...set } = after; void _i; return { collection: COLL, id, op: 'upsert', baseRev: 0, set: { id, ...set } } as RecordChangeDto; }
    const set: J = {};
    for (const k of Object.keys(after)) if (k !== 'id' && JSON.stringify(after[k]) !== JSON.stringify(r.data[k])) set[k] = after[k];
    return Object.keys(set).length ? ({ collection: COLL, id: r.id, op: 'upsert', baseRev: r.rev, set } as RecordChangeDto) : null;
  }
  /** btnSaveCost: Object.assign على السجل القديم، والبنود الجديدة في القايمة (saveCostItemSuggestion) */
  private async write(u: AuthUser, id: string, dto: SaveCostDto | null, rev?: number, cancelReason?: string) {
    let saved: J = {};
    await this.data.sync(u, { changes: [] }, {
      posted: { cancel: !!cancelReason, reason: cancelReason },
      before: async (qr) => {
        const em = qr.manager;
        const [rows, pools, hidden] = await Promise.all([this.repo.rows(COLL, em), this.repo.doc('costItemPools', em), this.repo.doc('costItemHidden', em)]);
        const cur = rows.find((r) => r.id === id);
        if (rev != null) {
          if (!cur) throw new NotFoundException({ statusCode: 404, code: 'NOT_FOUND', message: 'التكلفة غير موجودة' });
          if (cur.rev !== rev) throw new ConflictException({ statusCode: 409, code: 'CONFLICT', message: 'التكلفة اتعدّلت من مستخدم تاني — حدّث الصفحة' });
        }
        if (!dto) { saved = { ...cur!.data, id }; return { records: [{ collection: COLL, id, op: 'delete', baseRev: cur!.rev } as RecordChangeDto] }; }
        const res = costPayload({ ...dto, extraFields: cur && Array.isArray(cur.data.extraFields) ? cur.data.extraFields : [] });
        if (typeof res === 'string') throw new BadRequestException({ statusCode: 400, code: 'VALIDATION', message: res });
        const now = new Date().toISOString();
        const rec: J = cur ? { ...cur.data, ...res, id, createdAt: cur.data.createdAt || now, updatedAt: now } : { id, ...res, createdAt: now, updatedAt: now };
        if (dto.boqItemId !== undefined) rec.boqItemId = dto.boqItemId;
        await this.assertBoqLink(rec.boqItemId, rec.project);
        saved = rec;
        const changes: RecordChangeDto[] = []; const own = this.diff(cur, rec, id); if (own) changes.push(own);
        let P = objOf(pools?.data), H = objOf(hidden?.data); let touched = false;
        for (const l of res.lines as { item: string }[]) if (l.item) { const r = addItem(P, H, res.personKind, l.item); if (JSON.stringify(r.pools) !== JSON.stringify(P[res.personKind] || []) || JSON.stringify(r.hidden) !== JSON.stringify(H[res.personKind] || [])) touched = true; P = { ...P, [res.personKind]: r.pools }; H = { ...H, [res.personKind]: r.hidden }; }
        const docs: DocChangeDto[] = touched ? [{ key: 'costItemPools', baseRev: pools?.rev ?? 0, op: 'set', value: P } as DocChangeDto, { key: 'costItemHidden', baseRev: hidden?.rev ?? 0, op: 'set', value: H } as DocChangeDto] : [];
        return { records: changes, docs };
      },
      after: async (qr, res) => {
        const mine = res.applied.find((a) => a.collection === COLL && a.id === id);
        if (res.conflicts.length || (mine && mine.overwrote?.length)) throw new ConflictException({ statusCode: 409, code: 'CONFLICT', message: 'التكلفة اتعدّلت من مستخدم تاني — حدّث الصفحة' });
        await this.repo.addEvent(qr.manager, dto ? 'saved' : cancelReason ? 'cancelled' : 'deleted', id, { ...(cancelReason ? { reason: cancelReason } : {}), kind: !dto ? (cancelReason ? 'cancelled' : 'deleted') : rev == null ? 'created' : 'updated', id, personKind: saved.personKind, personId: saved.personId, amount: toInt(saved.amount), project: saved.project || '' }, u.id);
      },
    });
    return saved;
  }
  async create(u: AuthUser, dto: SaveCostDto) {
    this.assert(u, 'add');
    if (dto.personKind !== 'equipment') await this.partyActive.assertActive(dto.personKind as 'worker' | 'supervisor' | 'driver' | 'employee', dto.personId);
    const id = uid(); await this.write(u, id, dto); return this.get(u, id); }
  async update(u: AuthUser, id: string, dto: UpdateCostDto) { this.assert(u, 'edit'); await this.write(u, id, dto, dto.rev); return this.get(u, id); }
  async remove(u: AuthUser, id: string, rev: number) { this.assert(u, 'delete'); await this.write(u, id, null, rev); return { id, deleted: true }; }
  /** إلغاء بسبب (سلة، مش حذف نهائي): الطريق الوحيد للتكلفة المرحَّلة — وقيدها بيتعكس معاه تلقائي */
  async cancel(u: AuthUser, id: string, dto: CancelCostDto) {
    this.assert(u, 'delete');
    const reason = (dto.reason ?? '').trim();
    if (!reason) throw new BadRequestException({ statusCode: 400, code: 'REASON_REQUIRED', message: 'سبب الإلغاء إلزامي' });
    await this.write(u, id, null, dto.rev, reason);
    return { id, cancelled: true };
  }

  /** الأقسام (btnCostAddSec / btnCostRenSec / btnCostDelSec): القايمة في costSections، والسجلات بتتغيّر مع تغيير الاسم والحذف */
  async section(u: AuthUser, dto: CostSectionDto) {
    this.assert(u, dto.op === 'delete' ? 'delete' : 'edit');
    const name = dto.name.trim(), to = String(dto.to || '').trim();
    await this.data.sync(u, { changes: [] }, {
      posted: { relabel: true },
      before: async (qr) => {
        const em = qr.manager;
        const [doc, rows] = await Promise.all([this.repo.doc('costSections', em), this.repo.rows(COLL, em)]);
        const all = objOf(doc?.data); const list: string[] = Array.isArray(all[dto.tab]) ? all[dto.tab].slice() : [];
        let next = list; const records: RecordChangeDto[] = [];
        if (dto.op === 'add') { if (!name) throw new BadRequestException({ statusCode: 400, code: 'VALIDATION', message: 'أدخل الاسم' }); if (list.includes(name)) throw new BadRequestException({ statusCode: 400, code: 'VALIDATION', message: 'موجود' }); next = [...list, name]; }
        else {
          if (dto.op === 'rename' && (!name || !to)) throw new BadRequestException({ statusCode: 400, code: 'VALIDATION', message: 'أدخل الاسم' });
          next = dto.op === 'rename' ? list.map((x) => (x === name ? to : x)) : list.filter((x) => x !== name);
          // القديمة بتغيّر قسم كل التكاليف اللي بالاسم ده (مش بس الفئة)
          for (const r of rows) if (r.data.section === name) records.push({ collection: COLL, id: r.id, op: 'upsert', baseRev: r.rev, set: { section: dto.op === 'rename' ? to : '' } } as RecordChangeDto);
        }
        return { records, docs: [{ key: 'costSections', baseRev: doc?.rev ?? 0, op: 'set', value: { ...all, [dto.tab]: next } } as DocChangeDto] };
      },
    });
    return { tab: dto.tab, ok: true };
  }
  /** إدارة البنود (openCostItemsManager): إضافة، وتغيير اسم (بيغيّر السجلات)، وحذف من القايمة (السجلات زي ما هي) */
  async item(u: AuthUser, dto: CostItemDto) {
    this.assert(u, 'edit');
    const label = dto.label.trim(), to = String(dto.to || '').trim();
    await this.data.sync(u, { changes: [] }, {
      posted: { relabel: true },
      before: async (qr) => {
        const em = qr.manager;
        const [pools, hidden, rows] = await Promise.all([this.repo.doc('costItemPools', em), this.repo.doc('costItemHidden', em), this.repo.rows(COLL, em)]);
        const P = objOf(pools?.data), H = objOf(hidden?.data); let r = { pools: P[dto.kind] || [], hidden: H[dto.kind] || [] }; const records: RecordChangeDto[] = [];
        if (dto.op === 'add') r = addItem(P, H, dto.kind, label);
        else if (dto.op === 'remove') r = removeItem(P, H, dto.kind, label);
        else if (to && to !== label) {
          const a = removeItem(P, H, dto.kind, label); r = addItem({ [dto.kind]: a.pools }, { [dto.kind]: a.hidden }, dto.kind, to);
          const byId = new Map(rows.map((x) => [x.id, x]));
          for (const ch of renameItemChanges(flat(rows), dto.kind, label, to)) records.push({ collection: COLL, id: ch.id, op: 'upsert', baseRev: byId.get(ch.id)!.rev, set: ch.set } as RecordChangeDto);
        } else if (to) r = addItem(P, H, dto.kind, to);
        return { records, docs: [{ key: 'costItemPools', baseRev: pools?.rev ?? 0, op: 'set', value: { ...P, [dto.kind]: r.pools } } as DocChangeDto, { key: 'costItemHidden', baseRev: hidden?.rev ?? 0, op: 'set', value: { ...H, [dto.kind]: r.hidden } } as DocChangeDto] };
      },
    });
    return { kind: dto.kind, tab: tabOf(dto.kind), ok: true };
  }
}
