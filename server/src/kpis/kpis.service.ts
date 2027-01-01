import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { ApprovalsService } from '../approvals/approvals.service';
import type { AuthUser } from '../auth/auth.types';
import { Money } from '../common/money';
import { CostsService } from '../costs/costs.service';
import { DailiesService } from '../dailies/dailies.service';
import { DuesService } from '../dues/dues.service';
import { EquipmentService } from '../equipment/equipment.service';
import { FieldItemsService } from '../field-items/field-items.service';
import { GlService } from '../gl/gl.service';
import { JournalsService } from '../gl/journals.service';
import { PostingService } from '../gl/posting.service';
import { LeavesService } from '../leaves/leaves.service';
import { TERMINAL } from '../projects/project-rules';
import { ProjectsService } from '../projects/projects.service';
import { invoiceTotals } from '../supplier-invoices/invoice-rules';
import { SupplierInvoicesService } from '../supplier-invoices/supplier-invoices.service';
import { SupplierPaymentsService } from '../supplier-payments/supplier-payments.service';
import { WarehousesService } from '../warehouses/warehouses.service';
import { WorkersService } from '../workers/workers.service';
import { AGING_BUCKETS, KPI_CATALOG, KpiDef, Thresholds, thresholdsOf } from './kpi-catalog';
import { actionLabel, entityLabel, SOURCE_LABEL } from './audit-labels';
import { dataChanges, securityChanges } from './audit-values';
import type { AuditQuery, KpisQuery, WarehousesReportQuery } from './kpis.dto';
import { KpisRepository } from './kpis.repository';
import { coalesce, withinLoad } from '../common/coalesce';

/** 11.8: تحميل اللوحة اللي الطلب جزء منه (الطلب = كائن المستخدم بتاعه، اللي بيتبني من جديد في كل طلب) */
const LOADS = new WeakMap<AuthUser, string>();
const LOAD_ID = /^[A-Za-z0-9_-]{8,64}$/;

type J = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
type Values = Record<string, unknown>;
interface Ctx { u: AuthUser; from: string; to: string; today: string; project: J | null; memo: Map<string, Promise<unknown>>; th?: Thresholds }

const m2 = (v: unknown) => Money.of(String(v ?? 0) || '0').toFixed(2);
const sum2 = (xs: unknown[]) => Money.sum(xs.map((x) => String(x ?? 0) || '0')).toFixed(2);
const days = (a: string, b: string) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86400000);
const CAIRO_DAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit' });
/** D-0030: يوم لحظة معيّنة بتوقيت القاهرة (نفس «النهارده» في repo.clock())، مش بتوقيت UTC */
export const cairoDay = (t: string | Date) => CAIRO_DAY.format(new Date(t));
/** مصدر مالكش صلاحية عليه ⇒ null (الجزء بتاعه مابيظهرش) */
const soft = async <T>(f: () => Promise<T>): Promise<T | null> => { try { return await f(); } catch (e) { if (e instanceof ForbiddenException) return null; throw e; } };
const scoped = (u: AuthUser) => u.role !== 'admin' && !!u.projectScope;

/**
 * محرك المؤشرات (11.1، DEC-0150 د-2/د-4/د-11).
 * - كل رقم بيتحسب **وقت الطلب** من خدمة المصدر نفسها، فبيساوي شاشة المصدر بنفس الفلتر.
 * - الصلاحية: خدمة المصدر بترفض (403) لو مالكش صلاحية على شاشتها، والمؤشر ساعتها مابيرجعش خالص.
 * - نطاق المشاريع: المشاريع واليوميات والمعدات وبنود السلامة بتطبّقه بنفسها؛ والتكاليف بتتفلتر هنا بالمشاريع اللي في نطاقك.
 */
@Injectable()
export class KpisService {
  constructor(
    private readonly repo: KpisRepository,
    private readonly projects: ProjectsService,
    private readonly costs: CostsService,
    private readonly payments: SupplierPaymentsService,
    private readonly invoices: SupplierInvoicesService,
    private readonly warehouses: WarehousesService,
    private readonly workers: WorkersService,
    private readonly dailies: DailiesService,
    private readonly dues: DuesService,
    private readonly equipment: EquipmentService,
    private readonly leaves: LeavesService,
    private readonly fieldItems: FieldItemsService,
    private readonly gl: GlService,
    private readonly journals: JournalsService,
    private readonly posting: PostingService,
    private readonly approvals: ApprovalsService,
  ) {}

  catalog() { return { rows: KPI_CATALOG }; }

  /** 11.7: حدود التنبيهات من الإعدادات (والافتراضي لو مش متضبطة) */
  async thresholds(): Promise<Thresholds> { return thresholdsOf((await this.repo.settings()).data); }

  async compute(u: AuthUser, q: KpisQuery) {
    const { asOf, today } = await this.repo.clock();
    const { from, to } = this.period(q, today);
    const c: Ctx = { u, from, to, today, project: null, memo: new Map(), th: await this.thresholds() };
    if (q.projectId) {
      const rows = await this.projectRows(c).catch(() => null);
      c.project = rows?.find((p) => p.id === q.projectId) ?? null;
      if (!c.project) throw new NotFoundException({ statusCode: 404, code: 'NOT_FOUND', message: 'المشروع مش موجود أو خارج نطاقك' });
    }
    const want = q.ids ? new Set(q.ids.split(',')) : null;
    const defs = KPI_CATALOG.filter((d) => !want || want.has(d.id));
    const out = await Promise.all(defs.map(async (d) => {
      if (d.deferred) return this.card(d, c, { status: 'deferred', note: d.deferred }, null);
      try { return this.card(d, c, { status: 'ok' }, await this.one(d.id, c)); }
      catch (e) { if (e instanceof ForbiddenException) return null; throw e; }
    }));
    return { asOf, today, filter: { from, to, projectId: c.project?.id || '', projectName: c.project?.name || '' }, kpis: out.filter(Boolean) };
  }

  private card(d: KpiDef, c: Ctx, st: { status: string; note?: string }, v: { values: Values; shadow?: boolean } | null) {
    return { kpiId: d.id, name: d.name, owner: d.owner, ...st, appliesPeriod: d.period, appliesProject: d.project, ...(d.shadow ? { shadow: v?.shadow ?? true } : {}),
      filter: { from: d.period ? c.from : '', to: d.period ? c.to : '', projectId: d.project && c.project ? c.project.id : '' }, values: v?.values ?? null };
  }

  /** مرة واحدة لكل طلب */
  /**
   * 11.8: اللوحة بتتطلب بطلبات متوازية (المؤشرات والمالية والاعتمادات والتنبيهات) لنفس المستخدم — الحساب التقيل المتطابق اللي **شغّال دلوقتي**
   * (المشاريع، والتكلفة الشاملة، والقوائم، وميزان المراجعة، والمطابقة) بيتشارك بدل ما يتحسب مرتين. **مفيش كاش**: أول ما يخلص بيتمسح، والطلب اللي
   * بعده بيحسب من جديد. بمفتاح المستخدم (صلاحياته ونطاقه) والفلاتر. للقراية في التقارير بس — قفل الفترات والتفعيل بيحسبوا لوحدهم.
   */
  private flight<T>(u: AuthUser, key: string, f: () => Promise<T>): Promise<T> {
    const load = LOADS.get(u);
    return load ? withinLoad(`${u.id}|${load}`, key, f) : coalesce(`kpis:${key}`, f); // مع جيل الكتابة (common/coalesce)
  }
  /**
   * 11.8: الشاشة بتبعت نفس `x-load-id` مع طلبات تحميل اللوحة الواحد (المؤشرات والمالية والاعتمادات والتنبيهات) — الحساب المشترك بينهم بيتعمل
   * مرة واحدة **جوه التحميل ده بس** (مش بين تحميلين، ولا بين مستخدمين)، حتى لو طلب خلص قبل التاني ما يبدأ. أي كتابة في النص بتلغي المشاركة.
   */
  bindLoad(u: AuthUser, loadId?: string) { if (u && loadId && LOAD_ID.test(loadId)) LOADS.set(u, loadId); }

  /** القوائم اللي المؤشرات والتنبيهات بيطلبوها مع بعض (11.8) */
  /** أرصدة الموردين مرة واحدة للتحميل (K-09 وأعمار المستحقات بيستخدموها) */
  private supplierBalances(u: AuthUser) { return this.flight(u, `sup-bal|${u.id}`, () => this.payments.balances(u)); }
  openInvoices(u: AuthUser) { return this.flight(u, `inv-open|${u.id}`, () => this.invoices.list(u, { mode: 'invoices' })); }
  /**
   * أعمار المستحقات: السداد «على الحساب» (من غير فاتورة) بيتخصم من أقدم الفواتير المفتوحة، فمجموع الأعمار مايزيدش عن رصيد المورد (F-05).
   * من غير صلاحية الأرصدة الفواتير بتتعرض زي ما هي.
   */
  private async agedInvoices(u: AuthUser): Promise<{ rows: J[] }> {
    const [open, bal] = await Promise.all([this.openInvoices(u), this.supplierBalances(u).catch(() => null)]);
    if (!bal) return open as { rows: J[] };
    // تمريرة واحدة على الفواتير (الحجم الكبير: آلاف الفواتير)
    const by = new Map<string, J[]>();
    const rows = (open.rows as J[]).map((r) => {
      if (!(Number(r.remaining) > 0)) return r;
      const copy = { ...r }, id = String(r.supplierId);
      const list = by.get(id); if (list) list.push(copy); else by.set(id, [copy]);
      return copy;
    });
    const zero = Money.of('0');
    for (const b of bal as J[]) {
      const mine = by.get(String(b.supplierId));
      if (!mine) continue;
      const owed = Money.of(String(b.balance || 0));
      let extra = Money.sum(mine.map((r) => String(r.remaining))).minus(owed.cmp(zero) > 0 ? owed : zero);
      if (extra.cmp(zero) <= 0) continue;
      for (const r of mine.sort((x, y) => (String(x.date) < String(y.date) ? -1 : String(x.date) > String(y.date) ? 1 : 0))) {
        const left = Money.of(String(r.remaining));
        const cut = extra.cmp(left) > 0 ? left : extra;
        r.remaining = left.minus(cut).toFixed();
        extra = extra.minus(cut);
        if (extra.cmp(zero) <= 0) break;
      }
    }
    return { rows };
  }
  workersList(u: AuthUser) { return this.flight(u, `workers|${u.id}`, () => this.workers.list(u, {} as never)); }
  whOverview(u: AuthUser) { return this.flight(u, `wh-ov|${u.id}`, () => this.warehouses.overview(u)); }
  inbox(u: AuthUser) { return this.flight(u, `inbox|${u.id}`, () => this.approvals.inbox(u)); }
  private statements(u: AuthUser, from: string, to: string) { return this.flight(u, `st|${u.id}|${from}|${to}`, () => this.journals.statements(u, { from, to })); }
  private trialBalance(u: AuthUser, to: string) { return this.flight(u, `tb|${u.id}|${to}`, () => this.journals.trialBalance(u, { to })); }
  private reconciliation(u: AuthUser, asOf: string) { return this.flight(u, `rc|${u.id}|${asOf}`, () => this.posting.reconciliation(u, { asOf })); }

  private once<T>(c: Ctx, key: string, f: () => Promise<T>): Promise<T> {
    if (!c.memo.has(key)) c.memo.set(key, f());
    return c.memo.get(key) as Promise<T>;
  }
  private projectRows(c: Ctx): Promise<J[]> { return this.once(c, 'projects', async () => (await this.flight(c.u, `projects|${c.u.id}`, () => this.projects.list(c.u, {}))).rows as J[]); }
  private async projOnly(c: Ctx) { const rows = await this.projectRows(c); return c.project ? rows.filter((p) => p.id === c.project!.id) : rows; }
  /** صفوف التكلفة الشاملة (بالاسم) في نطاقك وبفلتر المشروع */
  private async costRows(c: Ctx, period: boolean) {
    const res = await this.once(c, `cost:${period}`, () => this.flight(c.u, `cost|${c.u.id}|${period ? `${c.from}|${c.to}` : ''}`, () => this.costs.comprehensiveNew(c.u, period ? { from: c.from, to: c.to } : {})));
    let rows = res.rows as J[];
    if (c.project) rows = rows.filter((r) => r.name === String(c.project!.name || '').trim());
    else if (scoped(c.u)) { const names = new Set((await this.projectRows(c)).map((p) => String(p.name || '').trim())); rows = rows.filter((r) => names.has(r.name)); }
    return { res, rows, filtered: !!c.project || scoped(c.u) };
  }

  /**
   * 11.3: تقرير المشاريع — صف لكل مشروع (في نطاقك): الموقف ونسبة التنفيذ، والتأخير، والتكلفة (الفترة وكل المدة) والميزانية،
   * والربحية التقديرية، والمحاسبية (ظل). نفس قواعد المؤشرات K-01…K-08، فإجمالي المحفظة = اللوحة.
   * التكلفة لو عندك صلاحية تكلفة المشاريع، والمحاسبية لو عندك صلاحية تقارير المحاسبة (وإلا null).
   */
  async projectsReport(u: AuthUser, q: KpisQuery) {
    const { asOf, today } = await this.repo.clock();
    const { from, to } = this.period(q, today);
    const c: Ctx = { u, from, to, today, project: null, memo: new Map() };
    const warn = (await this.thresholds()).budgetWarnPct / 100;
    const all = await this.projectRows(c);
    if (q.projectId) { c.project = all.find((p) => p.id === q.projectId) ?? null; if (!c.project) throw new NotFoundException({ statusCode: 404, code: 'NOT_FOUND', message: 'المشروع مش موجود أو خارج نطاقك' }); }
    const projs = c.project ? [c.project] : all;
    const [per, life, st] = await Promise.all([soft(() => this.costRows(c, true)), soft(() => this.costRows(c, false)), soft(() => this.statements(u, from, to))]);
    const perBy = new Map((per?.rows ?? []).map((r) => [r.name, r])), lifeBy = new Map((life?.rows ?? []).map((r) => [r.name, r]));
    const ccBy = new Map(((st?.byCostCenter ?? []) as J[]).map((x) => [x.code, x]));
    const rows = projs.map((p) => {
      const nm = String(p.name || '').trim(), L = lifeBy.get(nm), budget = Number(L?.new.budget ?? 0);
      const costTotal = life ? m2(L?.new.total ?? 0) : null;
      const ratio = costTotal !== null && budget > 0 ? Number(costTotal) / budget : null;
      const cc = st ? ccBy.get(p.code) : undefined;
      return {
        id: p.id, code: p.code || '', name: p.name || '', stage: p.stage, active: !TERMINAL.includes(p.stage), progress: p.progress === null || p.progress === undefined || p.progress === '' ? null : Number(p.progress),
        value: Number(p.value) > 0 ? m2(p.value) : null, shownValue: p.shownValue === null || p.shownValue === undefined ? null : Number(p.shownValue || 0), end: p.end || '', late: !!(p.end && String(p.end) < today && !TERMINAL.includes(p.stage) && !(Number(p.progress) >= 100)), lateSteps: Number(p.lateSteps || 0),
        costPeriod: per ? m2(perBy.get(nm)?.new.total ?? 0) : null, costTotal, budget: life ? (budget > 0 ? m2(budget) : null) : null,
        budgetUse: ratio === null ? null : Math.round(ratio * 1000) / 10, budgetState: ratio === null ? (life ? 'none' : null) : ratio > 1 ? 'over' : ratio >= warn ? 'warn' : 'ok',
        estProfit: costTotal !== null && Number(p.value) > 0 ? Money.of(m2(p.value)).minus(costTotal).toFixed(2) : null,
        accounting: st ? { revenue: m2(cc?.revenue), expenses: m2(cc?.expenses), profit: m2(cc?.profit) } : null,
      };
    });
    const act = rows.filter((r) => r.active && r.progress !== null), w = act.reduce((s, r) => s + (r.shownValue ?? 0), 0);
    const valued = rows.filter((r) => r.value !== null);
    const names = new Set(projs.map((p) => String(p.name || '').trim()));
    const unreg = per && !c.project && !scoped(u) ? per.rows.filter((r) => !names.has(r.name)) : [];
    return {
      asOf, today, filter: { from, to, projectId: c.project?.id || '', projectName: c.project?.name || '' }, shadow: st ? st.shadow : null,
      can: { costs: !!life, accounting: !!st }, rows,
      totals: {
        projects: rows.length, active: rows.filter((r) => r.active).length, late: rows.filter((r) => r.late).length, lateSteps: rows.reduce((s, r) => s + r.lateSteps, 0),
        weightedProgress: w ? Math.round((act.reduce((s, r) => s + (r.progress as number) * (r.shownValue ?? 0), 0) / w) * 10) / 10 : null,
        costPeriod: per ? sum2(rows.map((r) => r.costPeriod)) : null, costTotal: life ? sum2(rows.map((r) => r.costTotal)) : null,
        withBudget: life ? rows.filter((r) => r.budgetUse !== null).length : null, warn: life ? rows.filter((r) => r.budgetState === 'warn' || r.budgetState === 'over').length : null, over: life ? rows.filter((r) => r.budgetState === 'over').length : null,
        value: sum2(valued.map((r) => r.value)), estProfit: life ? sum2(valued.map((r) => r.estProfit)) : null,
        accounting: st ? { revenue: sum2(rows.map((r) => r.accounting!.revenue)), expenses: sum2(rows.map((r) => r.accounting!.expenses)), profit: sum2(rows.map((r) => r.accounting!.profit)) } : null,
      },
      // تكاليف على أسماء مشاريع مش مسجّلة (زي شاشة التكلفة الشاملة) — عشان إجمالي التكلفة = K-05
      unregistered: per ? { names: unreg.map((r) => r.name), costPeriod: sum2(unreg.map((r) => r.new.total)) } : null,
    };
  }

  /**
   * 11.4: تقرير الموردين — صف لكل مورد: الرصيد (F-05) والفرق عن الطريقة القديمة، وأعمار الفواتير المفتوحة (من تاريخ الفاتورة)، وفواتير ومدفوعات الفترة.
   * نفس قواعد K-09/K-10/K-11، فالإجمالي = اللوحة. الأرصدة والمدفوعات بصلاحية المدفوعات، والأعمار والفواتير بصلاحية الفواتير (وإلا null).
   */
  async suppliersReport(u: AuthUser, q: KpisQuery) {
    const { asOf, today } = await this.repo.clock();
    const { from, to } = this.period(q, today);
    const [bal, open, inv, pay] = await Promise.all([soft(() => this.supplierBalances(u)), soft(() => this.agedInvoices(u)),
      soft(() => this.invoices.list(u, { from, to })), soft(() => this.payments.list(u, { from, to, direction: 'pay' }))]);
    if (!bal && !open) throw new ForbiddenException({ statusCode: 403, code: 'FORBIDDEN', message: '🔒 ماعندكش صلاحية' });
    const group = <T extends J>(xs: T[], k: string) => { const g = new Map<string, T[]>(); for (const x of xs) { const id = String(x[k] || ''); g.set(id, [...(g.get(id) ?? []), x]); } return g; };
    const openRows = ((open?.rows ?? []) as J[]).filter((r) => Number(r.remaining) > 0);
    const openBy = group(openRows, 'supplierId'), invBy = group((inv?.rows ?? []) as J[], 'supplierId'), payBy = group((pay?.rows ?? []) as J[], 'supplierId');
    const names = new Map<string, string>();
    for (const b of (bal ?? []) as J[]) names.set(b.supplierId, b.name);
    for (const r of [...((open?.rows ?? []) as J[]), ...((inv?.rows ?? []) as J[])]) if (!names.has(String(r.supplierId || ''))) names.set(String(r.supplierId || ''), r.supplierName || '');
    const balBy = new Map(((bal ?? []) as J[]).map((b) => [b.supplierId, b]));
    const age = (r: J) => days(String(r.date).slice(0, 10), today);
    const rows = [...names.entries()].map(([id, name]) => {
      const b = balBy.get(id), o = openBy.get(id) ?? [], iv = invBy.get(id) ?? [], py = payBy.get(id) ?? [];
      const aging: Values | null = open ? Object.fromEntries(AGING_BUCKETS.map(([k, lo, hi]) => [k, sum2(o.filter((r) => { const a = age(r); return a >= lo && a <= hi; }).map((r) => r.remaining))])) : null;
      return {
        supplierId: id, name: name || (id ? id : 'من غير مورد'),
        balance: bal ? m2(b?.balance ?? 0) : null, legacyBalance: bal ? m2(b?.legacyBalance ?? 0) : null, differs: bal ? !!b?.differs : null, lastActivity: b?.lastActivity || '',
        aging, openTotal: open ? sum2(o.map((r) => r.remaining)) : null, openInvoices: open ? o.length : null, oldestDays: open && o.length ? Math.max(...o.map(age)) : null,
        invoices: inv ? iv.length : null, invoicesNet: inv ? m2(invoiceTotals(iv as never[]).net) : null, payments: pay ? py.length : null, paid: pay ? sum2(py.filter((x) => !x.chequeBounced).map((x) => x.amount)) : null,
      };
    }).filter((r) => r.supplierId || r.openInvoices || r.invoices).sort((a, b) => a.name.localeCompare(b.name, 'ar'));
    return {
      asOf, today, filter: { from, to }, buckets: AGING_BUCKETS.map(([k, lo, hi]) => ({ key: k, from: lo, to: Number.isFinite(hi) ? hi : null })),
      can: { balances: !!bal, invoices: !!open, payments: !!pay }, rows,
      totals: {
        suppliers: rows.length, withBalance: bal ? rows.filter((r) => Number(r.balance) > 0).length : null, differs: bal ? rows.filter((r) => r.differs).length : null,
        balance: bal ? sum2(rows.map((r) => r.balance)) : null,
        aging: open ? Object.fromEntries(AGING_BUCKETS.map(([k]) => [k, sum2(rows.map((r) => (r.aging as Values)[k]))])) : null,
        openTotal: open ? sum2(rows.map((r) => r.openTotal)) : null, openInvoices: open ? openRows.length : null,
        invoices: inv ? inv.totals.count : null, invoicesNet: inv ? m2(inv.totals.net) : null, payments: pay ? pay.totals.count : null, paid: pay ? m2(pay.totals.total) : null,
      },
    };
  }

  /**
   * 11.4: تقرير المخازن — صف لكل صنف: الرصيد الحالي (والمحجوز والمتاح)، والحد الأدنى وهل هو تحته، وحركة الفترة (أول المدة، والوارد، والمنصرف، والتسويات،
   * والتحويلات، وآخر المدة). كل المخازن أو مخزن واحد. «تحت الحد الأدنى» على رصيد كل المخازن زي K-12، فالإجمالي = اللوحة. القيمة مؤجلة لحد B-20.
   */
  async warehousesReport(u: AuthUser, q: WarehousesReportQuery) {
    const { asOf, today } = await this.repo.clock();
    const { from, to } = this.period(q, today);
    const ov = await this.whOverview(u);
    const loc = q.locationId ? ov.locations.find((l) => l.id === q.locationId) : null;
    if (q.locationId && !loc) throw new NotFoundException({ statusCode: 404, code: 'NOT_FOUND', message: 'المخزن مش موجود' });
    const pm = new Map((await this.warehouses.periodByItem(u, from, to, loc?.id)).map((r) => [r.item_id, r]));
    const N = (v: unknown) => Number(v || 0);
    const rows = ov.items.map((i) => {
      const b = loc ? i.balances.filter((x) => x.locationId === loc.id) : i.balances;
      const qty = b.reduce((s, x) => s + N(x.balance), 0), reserved = b.reduce((s, x) => s + N(x.reserved), 0), p = pm.get(i.id);
      const mv = { opening: N(p?.opening), in: N(p?.in_qty), out: N(p?.out_qty), adjIn: N(p?.adj_in), adjOut: N(p?.adj_out), trIn: N(p?.tr_in), trOut: N(p?.tr_out), moves: p?.moves ?? 0 };
      return {
        id: i.id, code: i.code, name: i.name, unit: i.unit, category: i.category, minQty: N(i.minQty) > 0 ? N(i.minQty) : null,
        qty, reserved, available: qty - reserved, totalAll: N(i.total), belowMin: N(i.minQty) > 0 && N(i.total) < N(i.minQty), shortage: N(i.minQty) > 0 && N(i.total) < N(i.minQty) ? N(i.minQty) - N(i.total) : 0,
        ...mv, closing: mv.opening + mv.in - mv.out + mv.adjIn - mv.adjOut + mv.trIn - mv.trOut,
      };
    });
    return {
      asOf, today, filter: { from, to, locationId: loc?.id || '', locationName: loc?.name || '' }, locations: ov.locations.map((l) => ({ id: l.id, name: l.name })), rows,
      totals: {
        items: rows.length, belowMin: rows.filter((r) => r.belowMin).length, withMovement: rows.filter((r) => r.moves > 0).length, movements: rows.reduce((s, r) => s + r.moves, 0),
        in: rows.reduce((s, r) => s + r.in, 0), out: rows.reduce((s, r) => s + r.out, 0),
      },
      valueDeferred: 'القيمة مؤجلة لحد B-20 (تكلفة المخزون)',
    };
  }

  /** مشروع من الفلتر (في نطاقك) أو 404 — للتقارير اللي ليها فلتر مشروع */
  private async projectOf(c: Ctx, id?: string) {
    if (!id) return null;
    const p = (await this.projectRows(c)).find((x) => x.id === id);
    if (!p) throw new NotFoundException({ statusCode: 404, code: 'NOT_FOUND', message: 'المشروع مش موجود أو خارج نطاقك' });
    return p;
  }

  /**
   * 11.5: تقرير العمالة — صف لكل عامل ومشرف وسواق: أيام الحضور وعدد السجلات (والأجر الصافي لو مسموح لك بالأجور) في الفترة، والمستحق والمصروف في الفترة،
   * والرصيد لحد النهارده. نفس قواعد K-13 (اليوميات) وK-14 (المستحقات)، فالإجمالي = اللوحة.
   * فلتر المشروع على الحضور بس؛ المستحقات مش متقسمة بالمشروع، فبتختفي مع فلتر المشروع. اليوميات بصلاحيتها، والمستحقات بصلاحيتها (وإلا null).
   */
  async laborReport(u: AuthUser, q: KpisQuery) {
    const { asOf, today } = await this.repo.clock();
    const { from, to } = this.period(q, today);
    const c: Ctx = { u, from, to, today, project: null, memo: new Map() };
    if (q.projectId) {
      c.project = await soft(() => this.projectOf(c, q.projectId));
      if (!c.project) throw new NotFoundException({ statusCode: 404, code: 'NOT_FOUND', message: 'المشروع مش موجود أو خارج نطاقك' });
    }
    const proj = c.project ? String(c.project.name || '') : '';
    const tabs = [['workers', 'worker'], ['supervisors', 'supervisor'], ['drivers', 'driver']] as const;
    const [att, dues] = await Promise.all([
      soft(() => this.dailies.list(u, { from, to, project: proj })),
      // كل المدة والفترة من سياق مستحقات واحد
      c.project ? Promise.resolve(null) : soft(() => this.dues.tables(u, [...tabs.map(([tab]) => ({ tab })), ...tabs.map(([tab]) => ({ tab, from, to }))], { noLog: true })),
    ]);
    const life = dues ? dues.slice(0, tabs.length) : null, per = dues ? dues.slice(tabs.length) : null;
    if (!att && !life && !c.project) throw new ForbiddenException({ statusCode: 403, code: 'FORBIDDEN', message: '🔒 ماعندكش صلاحية' });
    if (!att && c.project) throw new ForbiddenException({ statusCode: 403, code: 'FORBIDDEN', message: '🔒 ماعندكش صلاحية' });
    const wages = !!att?.wages;
    const key = (k: string, id: string) => `${k}:${id}`;
    const people = new Map<string, J>();
    const person = (kind: string, id: string, code: string, name: string) => {
      const k = key(kind, id);
      if (!people.has(k)) people.set(k, { kind, id, code, name, days: 0, records: 0, absent: 0, net: wages ? '0.00' : null, due: null, paid: null, balance: null });
      return people.get(k)!;
    };
    tabs.forEach(([, kind], i) => {
      for (const r of ((life?.[i]?.rows ?? []) as J[])) { const x = person(kind, r.id, r.code, r.name); x.balance = m2(r.bal); }
      for (const r of ((per?.[i]?.rows ?? []) as J[])) { const x = person(kind, r.id, r.code, r.name); x.due = m2(kind === 'supervisor' ? r.totalDue : r.due); x.paid = m2(r.paid); }
    });
    for (const r of (att?.rows ?? []) as J[]) {
      const kind = String(r.kind || 'worker'), id = String(r.personId || r.workerId || '');
      const x = person(kind, id, '', r.personName || '');
      if (!x.name) x.name = r.personName || '';
      x.days = Math.round((x.days + Number(r.credit || 0)) * 100) / 100; x.records += 1;
      if (r.status === 'absent') x.absent += 1;
      if (wages) x.net = sum2([x.net, r.net]);
    }
    const order = { worker: 0, supervisor: 1, driver: 2 } as Record<string, number>;
    const rows = [...people.values()].filter((x) => !c.project || x.records > 0)
      .sort((a, b) => order[a.kind] - order[b.kind] || String(a.name).localeCompare(String(b.name), 'ar'));
    const byKind = (k: string) => rows.filter((r) => r.kind === k);
    return {
      asOf, today, filter: { from, to, projectId: c.project?.id || '', projectName: c.project?.name || '' },
      can: { attendance: !!att, wages, dues: !!life }, rows,
      totals: {
        people: rows.length, present: rows.filter((r) => r.records > 0).length,
        attendanceDays: att ? Math.round(rows.reduce((s, r) => s + r.days, 0) * 100) / 100 : null, records: att ? rows.reduce((s, r) => s + r.records, 0) : null,
        net: wages ? sum2(rows.map((r) => r.net)) : null,
        due: per ? sum2(rows.map((r) => r.due)) : null, paid: per ? sum2(rows.map((r) => r.paid)) : null,
        balance: life ? Object.fromEntries([...tabs.map(([tab, k]) => [tab, sum2(byKind(k).map((r) => r.balance))]), ['total', sum2(rows.map((r) => r.balance))]]) : null,
      },
    };
  }

  /**
   * 11.5: تقرير المعدات — صف لكل معدة: الحالة، وأيام وساعات وسجلات التشغيل والوقود، وتكلفة التشغيل في الفترة (DEC-0140، والقديمة جنبها).
   * نفس جدول يوميات المعدات وقواعد K-15، فالإجمالي = اللوحة. فلتر المشروع زي الجدول: المعدات اللي اشتغلت في المشروع بس.
   * والمستحق والمدفوع في الفترة والباقي لحد النهارده من المستحقات، بصلاحيتها (وإلا null)، ومن غير فلتر المشروع زي تقرير العمالة.
   */
  async equipmentReport(u: AuthUser, q: KpisQuery) {
    const { asOf, today } = await this.repo.clock();
    const { from, to } = this.period(q, today);
    const c: Ctx = { u, from, to, today, project: null, memo: new Map() };
    if (q.projectId) {
      c.project = await soft(() => this.projectOf(c, q.projectId));
      if (!c.project) throw new NotFoundException({ statusCode: 404, code: 'NOT_FOUND', message: 'المشروع مش موجود أو خارج نطاقك' });
    }
    const proj = c.project ? String(c.project.name || '') : '';
    const [list, grid, dues] = await Promise.all([
      this.equipment.list(u, {}), this.equipment.dailyGrid(u, { from, to, project: proj }),
      c.project ? Promise.resolve(null) : soft(() => this.dues.tables(u, [{ tab: 'equipment' }, { tab: 'equipment', from, to }], { noLog: true })),
    ]);
    const info = new Map((list.rows as J[]).map((e) => [e.id, e])), [life, per] = (dues ?? [null, null]).map((d) => new Map(((d?.rows ?? []) as J[]).map((r) => [r.id, r])));
    const rows = (grid.rows as J[]).map((g) => {
      const e = info.get(g.id) ?? {};
      const logs = (g.logs ?? []) as J[];
      return {
        id: g.id, code: g.code, name: g.name, typeLabel: g.typeLabel || '', status: e.status || '', statusLabel: e.statusLabel || '', outOfService: e.status === 'maintenance' || e.status === 'stopped',
        records: g.records, days: g.days, dates: g.dates, hours: g.hours, workRecords: logs.filter((d) => (d.kind || 'work') === 'work').length, idleRecords: logs.filter((d) => d.kind && d.kind !== 'work').length,
        fuel: Math.round(logs.reduce((s, d) => s + (Number(d.fuelLiters) || 0), 0) * 100) / 100, cost: m2(g.cost), legacyCost: g.legacyCost,
        costPerHour: g.hours > 0 ? Money.of(m2(g.cost)).div(String(g.hours)).toFixed(2) : null,
        due: dues ? m2(per.get(g.id)?.due ?? 0) : null, paid: dues ? m2(per.get(g.id)?.paid ?? 0) : null, balance: dues ? m2(life.get(g.id)?.bal ?? 0) : null,
      };
    });
    return {
      asOf, today, filter: { from, to, projectId: c.project?.id || '', projectName: c.project?.name || '' }, idlePercent: grid.idlePercent, can: { dues: !!dues }, rows,
      totals: {
        equipment: rows.length, total: (list.rows as J[]).length, outOfService: (list.rows as J[]).filter((e) => e.status === 'maintenance' || e.status === 'stopped').length,
        operated: rows.filter((r) => r.records > 0).length, records: rows.reduce((s, r) => s + r.records, 0), days: Math.round(rows.reduce((s, r) => s + r.days, 0) * 100) / 100,
        hours: grid.cards.hours, fuel: Math.round(rows.reduce((s, r) => s + r.fuel, 0) * 100) / 100, cost: m2(grid.cards.cost), legacyCost: grid.cards.legacyCost,
        due: dues ? sum2(rows.map((r) => r.due)) : null, paid: dues ? sum2(rows.map((r) => r.paid)) : null, balance: dues ? sum2(rows.map((r) => r.balance)) : null,
      },
    };
  }

  /**
   * 11.6: القوائم المالية للوحة (DEC-0149) — ملخص قائمة الدخل (بمجموعاتها) والميزانية من نفس خدمة القوائم (10.7)، والخزاين (K-18)
   * وفحوص التوازن والمطابقة (K-19). محتاج صلاحية تقارير المحاسبة؛ الخزاين والفحوص بصلاحيتها (وإلا null).
   */
  async financeReport(u: AuthUser, q: KpisQuery) {
    const { asOf, today } = await this.repo.clock();
    const { from, to } = this.period(q, today);
    const st = await this.statements(u, from, to);
    const [tr, tb, rc] = await Promise.all([soft(() => this.gl.treasuries(u)), soft(() => this.trialBalance(u, today)), soft(() => this.reconciliation(u, today))]);
    const groups = (sec: J) => ((sec.groups ?? []) as J[]).map((g) => ({ code: g.code, name: g.name, total: m2(g.total) }));
    const bs = st.balanceSheet as J | null;
    const trs = tr ? (tr.rows as J[]).filter((x) => x.active) : [];
    return {
      asOf, today, filter: { from, to }, shadow: st.shadow,
      income: { revenue: m2(st.income.revenue.total), expenses: m2(st.income.expenses.total), netProfit: m2(st.income.netProfit), revenueGroups: groups(st.income.revenue), expenseGroups: groups(st.income.expenses) },
      balanceSheet: bs ? { asOf: bs.asOf, assets: m2(bs.assets.total), liabilities: m2(bs.liabilities.total), equity: m2(bs.equity.total), unclosedProfit: m2(bs.unclosedProfit), totalLiabilitiesAndEquity: m2(bs.totalLiabilitiesAndEquity), balanced: !!bs.balanced } : null,
      treasuries: tr ? { total: sum2(trs.map((x) => x.balance)), count: trs.length } : null,
      checks: tb && rc ? { trialBalanced: !!tb.balanced, reconciled: !!rc.reconciled, unexplained: rc.unexplainedCount } : null,
    };
  }

  /** 11.6: الاعتمادات المستنية قراري — الأقدم الأول، بعمر كل طلب، والمتأخر (أكتر من حد التأخير في الإعدادات، 11.7). العدد = K-20 */
  async approvalsReport(u: AuthUser) {
    const [{ asOf, today }, th] = await Promise.all([this.repo.clock(), this.thresholds()]);
    const rows = ((await this.inbox(u)) as J[]).map((r) => {
      const d = r.submittedAt ? cairoDay(r.submittedAt) : '';
      const age = d ? days(d, today) : null;
      return { id: r.id, documentType: r.documentType, documentName: r.documentName, documentId: r.documentId, amount: r.amount === null || r.amount === undefined ? null : m2(r.amount),
        level: r.currentLevel, submittedBy: r.submittedBy, submittedAt: r.submittedAt, ageDays: age, stale: age !== null && age > th.approvalDays };
    }).sort((a, b) => (b.ageDays ?? -1) - (a.ageDays ?? -1));
    return { asOf, today, staleDays: th.approvalDays, rows, totals: { pending: rows.length, stale: rows.filter((r) => r.stale).length } };
  }

  /**
   * 11.6: تقرير سجل التدقيق — مين عمل إيه وإمتى: تعديلات البيانات، وأحداث الموديولات، وأحداث الأمان والإدارة، في فترة، بفلتر المستخدم والمصدر والسجل والبحث.
   * للمدير بس (قرار 11.7 — أضيق من شرط البرنامج القديم اللي كان بيفتحه لإدارة المستخدمين وشاشة النسخ الاحتياطي).
   */
  async auditReport(u: AuthUser, q: AuditQuery) {
    if (u.role !== 'admin') throw new ForbiddenException({ statusCode: 403, code: 'FORBIDDEN', message: '🔒 سجل التدقيق للمدير بس' });
    const { asOf, today } = await this.repo.clock();
    const { from, to } = this.period(q, today);
    const limit = Math.min(Math.max(Number(q.limit) || 200, 1), 1000), offset = Math.max(Number(q.offset) || 0, 0);
    const r = await this.repo.auditEntries({ from, to, source: q.source || undefined, userId: q.userId || undefined, entity: q.entity || undefined, q: (q.q || '').trim() || undefined, limit, offset });
    const diffs = await this.repo.auditDiffs(r.rows.filter((x) => x.source === 'data').map((x) => x.key.slice(1)));
    const userOf = (x: { username: string | null; user_name: string | null; user_id: string | null }) => x.user_name || x.username || (x.user_id ? x.user_id : 'النظام');
    return {
      asOf, today, filter: { from, to, source: q.source || '', userId: q.userId || '', entity: q.entity || '', q: q.q || '' }, limit, offset, sources: SOURCE_LABEL,
      totals: { entries: r.total, bySource: r.bySource, byUser: r.byUser.map((x) => ({ userId: x.user_id, user: userOf(x), username: x.username || '', count: x.n })) },
      rows: r.rows.map((x) => ({
        key: x.key, at: new Date(x.at).toISOString(), source: x.source, sourceLabel: SOURCE_LABEL[x.source] || x.source, userId: x.user_id, user: userOf(x), username: x.username || '',
        action: x.action, actionLabel: actionLabel(x.source, x.action), entity: x.entity || '', entityLabel: entityLabel(x.entity), entityId: x.entity_id || '',
        fields: x.source === 'data' ? ((x.details?.fields as string[] | undefined) ?? []) : [], details: x.source === 'security' ? x.details : null,
        values: x.source === 'data' ? dataChanges(diffs.get(x.key.slice(1))) : x.source === 'security' ? securityChanges(x.details) : [],
      })),
    };
  }

  private period(q: KpisQuery, today: string) {
    const to = q.to || today, from = q.from || `${to.slice(0, 7)}-01`;
    const real = (d: string) => !Number.isNaN(Date.parse(`${d}T00:00:00Z`)) && new Date(`${d}T00:00:00Z`).toISOString().slice(0, 10) === d;
    if (!real(from) || !real(to) || from > to) throw new BadRequestException({ statusCode: 400, code: 'VALIDATION', message: 'الفترة مش صحيحة' });
    return { from, to };
  }

  private async one(id: string, c: Ctx): Promise<{ values: Values; shadow?: boolean }> {
    switch (id) {
      case 'K-01': {
        const rows = await this.projOnly(c);
        return { values: { active: rows.filter((p) => !TERMINAL.includes(p.stage)).length, total: rows.length } };
      }
      case 'K-02': {
        const rows = (await this.projOnly(c)).filter((p) => !TERMINAL.includes(p.stage) && p.progress !== null && p.progress !== undefined && p.progress !== '');
        const w = rows.reduce((s, p) => s + Number(p.shownValue || 0), 0);
        const weighted = w ? Math.round((rows.reduce((s, p) => s + Number(p.progress) * Number(p.shownValue || 0), 0) / w) * 10) / 10 : null;
        const avg = rows.length ? Math.round((rows.reduce((s, p) => s + Number(p.progress), 0) / rows.length) * 10) / 10 : null;
        return { values: { weightedProgress: weighted, averageProgress: avg, projects: rows.length } };
      }
      case 'K-03': {
        const rows = await this.projOnly(c);
        return { values: { lateSteps: rows.reduce((s, p) => s + Number(p.lateSteps || 0), 0), projects: rows.filter((p) => Number(p.lateSteps || 0) > 0).length } };
      }
      case 'K-04': {
        const late = (await this.projOnly(c)).filter((p) => p.end && String(p.end) < c.today && !TERMINAL.includes(p.stage) && !(Number(p.progress) >= 100));
        return { values: { lateProjects: late.length } };
      }
      case 'K-05': {
        const { res, rows, filtered } = await this.costRows(c, true);
        const total = filtered ? sum2(rows.map((r) => r.new.total)) : m2(res.totals.new.total);
        return { values: { total, projects: rows.length, pendingDailies: rows.reduce((s, r) => s + Number(r.new.pendingDailies || 0), 0) } };
      }
      case 'K-06': {
        const { rows } = await this.costRows(c, false);
        const withBudget = rows.filter((r) => r.registered && Number(r.new.budget) > 0);
        const ratio = (r: J) => Number(r.new.total) / Number(r.new.budget);
        return { values: { withBudget: withBudget.length, over90: withBudget.filter((r) => ratio(r) >= c.th!.budgetWarnPct / 100).length, warnPct: c.th!.budgetWarnPct, over100: withBudget.filter((r) => ratio(r) > 1).length } };
      }
      case 'K-07': {
        const [projs, { rows }] = await Promise.all([this.projOnly(c), this.costRows(c, false)]);
        const cost = new Map(rows.map((r) => [r.name, r.new.total]));
        const valued = projs.filter((p) => Number(p.value) > 0);
        const value = sum2(valued.map((p) => Number(p.value))), spent = sum2(valued.map((p) => cost.get(String(p.name || '').trim()) ?? '0'));
        return { values: { projects: valued.length, value, cost: spent, profit: Money.of(value).minus(spent).toFixed(2) } };
      }
      case 'K-08': {
        const st = await this.statements(c.u, c.from, c.to);
        if (c.project) {
          const cc = (st.byCostCenter as J[]).find((x) => x.code === c.project!.code);
          return { shadow: st.shadow, values: { revenue: m2(cc?.revenue), expenses: m2(cc?.expenses), profit: m2(cc?.profit) } };
        }
        return { shadow: st.shadow, values: { revenue: m2(st.income.revenue.total), expenses: m2(st.income.expenses.total), profit: m2(st.income.netProfit) } };
      }
      case 'K-09': {
        const rows = await this.supplierBalances(c.u) as J[];
        return { values: { total: sum2(rows.map((r) => r.balance)), suppliers: rows.filter((r) => Number(r.balance) > 0).length, differs: rows.filter((r) => r.differs).length } };
      }
      case 'K-10': {
        const rows = ((await this.agedInvoices(c.u)).rows as J[]).filter((r) => Number(r.remaining) > 0);
        const v: Values = {};
        for (const [k, lo, hi] of AGING_BUCKETS) v[k] = sum2(rows.filter((r) => { const a = days(String(r.date).slice(0, 10), c.today); return a >= lo && a <= hi; }).map((r) => r.remaining));
        return { values: { ...v, total: sum2(rows.map((r) => r.remaining)), invoices: rows.length } };
      }
      case 'K-11': {
        const [inv, pay] = await Promise.all([this.invoices.list(c.u, { from: c.from, to: c.to }), this.payments.list(c.u, { from: c.from, to: c.to, direction: 'pay' })]);
        return { values: { invoices: inv.totals.count, invoicesNet: m2(inv.totals.net), payments: pay.totals.count, paid: m2(pay.totals.total) } };
      }
      case 'K-12': {
        const [ov, pc] = await Promise.all([this.whOverview(c.u), this.warehouses.periodCounts(c.u, c.from, c.to)]);
        const below = ov.items.filter((i) => Number(i.minQty) > 0 && Number(i.total) < Number(i.minQty));
        return { values: { items: ov.items.length, belowMin: below.length, movements: pc.movements, transfers: pc.transfers, movementsAll: ov.movementsCount } };
      }
      case 'K-13': {
        const proj = c.project ? String(c.project.name || '') : '';
        const [w, per, tod] = await Promise.all([this.workersList(c.u), this.dailies.list(c.u, { from: c.from, to: c.to, project: proj }), this.dailies.list(c.u, { from: c.today, to: c.today, project: proj })]);
        const credit = (r: J) => Number(r.credit || 0);
        return { values: { activeWorkers: (w.rows as J[]).filter((x) => x.statusTone === 'ok').length, attendanceDays: Math.round((per.rows as J[]).reduce((s, r) => s + credit(r), 0) * 100) / 100,
          records: per.rows.length, presentToday: (tod.rows as J[]).filter((r) => credit(r) > 0).length } };
      }
      case 'K-14': {
        const tabs = ['workers', 'supervisors', 'drivers'] as const;
        const res = await this.dues.tables(c.u, tabs.map((tab) => ({ tab })), { noLog: true });
        const bal = res.map((r) => m2((r.cards as J | null)?.bal));
        return { values: { workers: bal[0], supervisors: bal[1], drivers: bal[2], total: sum2(bal) } };
      }
      case 'K-15': {
        const proj = c.project ? String(c.project.name || '') : '';
        const [list, grid] = await Promise.all([this.equipment.list(c.u, {}), this.equipment.dailyGrid(c.u, { from: c.from, to: c.to, project: proj })]);
        const rows = list.rows as J[];
        return { values: { total: rows.length, outOfService: rows.filter((e) => e.status === 'maintenance' || e.status === 'stopped').length,
          operated: (grid.rows as J[]).filter((r) => r.records > 0).length, hours: grid.cards.hours, cost: m2(grid.cards.cost) } };
      }
      case 'K-16': {
        const res = await this.leaves.list(c.u, {});
        const onLeave = (res.rows as J[]).filter((l) => l.status === 'approved' && String(l.from || '') <= c.today && String(l.to || l.from || '') >= c.today);
        return { values: { pending: res.cards.pending, onLeaveToday: onLeave.length } };
      }
      case 'K-17': {
        const r = await this.fieldItems.report(c.u, { projectId: c.project?.id || '', from: c.from, to: c.to });
        return { values: { total: r.totals.total, open: r.totals.open, pending: r.totals.pending, overdue: r.totals.overdue, closed: r.totals.closed, avgCloseDays: r.totals.avgCloseDays } };
      }
      case 'K-18': {
        const t = await this.gl.treasuries(c.u);
        const rows = (t.rows as J[]).filter((x) => x.active);
        return { shadow: t.shadow, values: { total: sum2(rows.map((x) => x.balance)), count: rows.length, rows: rows.map((x) => ({ id: x.id, code: x.code, name: x.name, kind: x.kind, balance: x.balance })) } };
      }
      case 'K-19': {
        const [tb, rc] = await Promise.all([this.trialBalance(c.u, c.today), this.reconciliation(c.u, c.today)]);
        return { shadow: tb.shadow, values: { balanced: tb.balanced, reconciled: rc.reconciled, unexplained: rc.unexplainedCount } };
      }
      case 'K-20': {
        const rows = await this.inbox(c.u) as J[];
        const stale = rows.filter((r) => r.submittedAt && days(cairoDay(r.submittedAt), c.today) > c.th!.approvalDays);
        return { values: { pending: rows.length, stale: stale.length, staleDays: c.th!.approvalDays } };
      }
    }
    throw new Error(`KPI ${id} مالوش حساب`);
  }
}
