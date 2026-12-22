import { HttpClient, HttpHeaders, HttpParams } from '@angular/common/http';
import { afterRenderEffect, Component, computed, Directive, effect, ElementRef, inject, input, OnInit, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { NavService } from '../core/nav.service';
import { errorMessage, SessionService } from '../core/session.service';
import { DashboardChartsComponent, MonthPoint } from './dashboard-charts';
import { DashboardTablesComponent } from './dashboard-tables';
import { AR_NUM, CountUpDirective, fromAr } from './count-up.directive';
import { DashDatesComponent } from './dash-dates.component';
import { DashCostComponent } from './dash-cost.component';
import { DashProjectsComponent } from './dash-projects.component';

/* eslint-disable @typescript-eslint/no-explicit-any */
type P = any;
interface Kpi { kpiId: string; name: string; owner: string; status: string; note?: string; shadow?: boolean; appliesPeriod: boolean; appliesProject: boolean; filter: P; values: P }
interface Line { label: string; value: string; tone?: string }
interface View { main: string; mainLabel: string; tone?: string; lines: Line[]; path: string; qp: (k: Kpi) => Record<string, string> }

const num = (n: unknown, d = 0) => (Number(n) || 0).toLocaleString('ar-EG', { maximumFractionDigits: d });
const money = (n: unknown) => `${(Number(n) || 0).toLocaleString('ar-EG', { minimumFractionDigits: 0, maximumFractionDigits: 2 })} ج.م`;
/** عرض بس: المبلغ من مليون وطالع بيتكتب «3.91 مليون»، والقيمة الكاملة في تلميح الكارت */
const compact = (s: string) => {
  const m = s.endsWith('ج.م') ? AR_NUM.exec(s) : null;
  if (!m || fromAr(m[0]) < 1_000_000) return s;
  return s.replace(m[0], `${(fromAr(m[0]) / 1_000_000).toLocaleString('ar-EG', { maximumFractionDigits: 2 })} مليون`);
};

const pct = (n: unknown) => (n === null || n === undefined ? '—' : `${num(n, 1)}%`);
const period = (k: Kpi) => ({ from: k.filter.from, to: k.filter.to });
const REPORTS = [
  { id: 'dashProjReport', section: 'projects', label: 'تقرير المشاريع', path: '/reports/projects', kpis: ['K-01', 'K-02', 'K-03', 'K-04'], project: true },
  { id: 'dashSupReport', section: 'suppliers', label: 'تقرير الموردين', path: '/reports/suppliers', kpis: ['K-09', 'K-10', 'K-11'], project: false },
  { id: 'dashWhReport', section: 'suppliers', label: 'تقرير المخازن', path: '/reports/warehouses', kpis: ['K-12'], project: false },
  { id: 'dashLaborReport', section: 'people', label: 'تقرير العمالة', path: '/reports/labor', kpis: ['K-13', 'K-14'], project: true },
  { id: 'dashEqReport', section: 'people', label: 'تقرير المعدات', path: '/reports/equipment', kpis: ['K-15'], project: true },
];
const AUDIT = { id: 'dashAuditReport', section: 'control', label: 'سجل التدقيق', path: '/reports/audit', kpis: [] as string[], project: false };
const withProject = (k: Kpi, extra: Record<string, string>) => (k.filter.projectId ? { ...extra, projectId: k.filter.projectId } : extra);

/** الأقسام بترتيب الكتالوج (KPI_CATALOG.md) */
const SECTIONS: { id: string; label: string; ids: string[] }[] = [
  { id: 'projects', label: '🏗️ المشاريع', ids: ['K-01', 'K-02', 'K-03', 'K-04'] },
  { id: 'cost', label: '💰 التكلفة والربحية', ids: ['K-05', 'K-06', 'K-07', 'K-08'] },
  { id: 'suppliers', label: '🚚 الموردين والمخازن', ids: ['K-09', 'K-10', 'K-11', 'K-12'] },
  { id: 'people', label: '👷 العمالة والمعدات', ids: ['K-13', 'K-14', 'K-15', 'K-16'] },
  { id: 'control', label: '🛡️ المتابعة والمحاسبة', ids: ['K-17', 'K-18', 'K-19', 'K-20'] },
  { id: 'deferred', label: '⏳ مؤجل', ids: ['K-21', 'K-22'] },
];

/** تبويبات اللوحة بأقسام البرنامج. «مركز المتابعة» فيه كل الكروت بأقسام الكتالوج، وكل تبويب فيه كروت قسمه */
/** نفس ترتيب أقسام البرنامج (nav-sections) */
const TABS: { id: string; label: string; ids: string[] }[] = [
  { id: 'hr', label: '👷 الموارد البشرية', ids: ['K-13', 'K-14', 'K-16'] },
  { id: 'equip', label: '🚜 المعدات', ids: ['K-15'] },
  { id: 'cli', label: '🤝 العملاء والعقود', ids: ['K-21'] },
  { id: 'proj', label: '🏗️ المشاريع', ids: ['K-01', 'K-02', 'K-03', 'K-04'] },
  { id: 'cost', label: '💰 تكلفة المشاريع', ids: [] },
  { id: 'sup', label: '🚚 الموردين', ids: ['K-09', 'K-10', 'K-11'] },
  { id: 'stock', label: '📦 المخازن', ids: ['K-12'] },
  { id: 'safety', label: '🛡️ السلامة والجودة', ids: ['K-17'] },
  { id: 'acc', label: '💵 الحسابات والخزنة', ids: ['K-18', 'K-19'] },
  { id: 'fin', label: '📑 الإدارة المالية', ids: ['K-20', 'K-22'] },
];
const ICONS: Record<string, string> = { 'K-01': '🏗️', 'K-02': '📊', 'K-03': '⏱️', 'K-04': '🚨', 'K-05': '🧮', 'K-06': '💸', 'K-07': '📐', 'K-08': '📈', 'K-09': '🚚', 'K-10': '🗓️', 'K-11': '🧾', 'K-12': '📦', 'K-13': '🗓️', 'K-14': '💰', 'K-15': '🚜', 'K-16': '🌴', 'K-17': '🛡️', 'K-18': '🏦', 'K-19': '✅', 'K-20': '✍️', 'K-21': '📄', 'K-22': '🛒' };

/** قواعد مركز التنبيهات اللي تخص كل تبويب (مركز المتابعة فيه الكل) */
const DATE_RULES: Record<string, string[]> = { proj: ['budget', 'project-steps', 'project-end'], sup: ['supplier-age', 'cheque-due'], stock: ['stock-min'], equip: ['equip-doc'], hr: ['person-doc'], safety: ['field-item'] };

/** قسم البرنامج اللي يخص كل تبويب: التبويب مابيظهرش لو القسم نفسه مش ظاهر للمستخدم (الفلوس محكومة بمؤشرات السيرفر) */
const TAB_SECTION: Record<string, string> = { hr: 'hr', equip: 'equipment', cli: 'clients', proj: 'projects', sup: 'warehouses', stock: 'warehouses', safety: 'safety' };

/** شكل كل كارت، والشاشة اللي بيفتحها بنفس الفلتر (د-2 في 11.2) */
const VIEWS: Record<string, (v: P) => View> = {
  'K-01': (v) => ({ main: num(v.active), mainLabel: 'مشروع جاري', lines: [{ label: 'كل المشاريع', value: num(v.total) }], path: '/projects', qp: () => ({}) }),
  'K-02': (v) => ({ main: pct(v.weightedProgress), mainLabel: 'متوسط مرجّح بالقيمة', lines: [{ label: 'المتوسط البسيط', value: pct(v.averageProgress) }, { label: 'مشاريع ليها نسبة', value: num(v.projects) }], path: '/projects', qp: () => ({}) }),
  'K-03': (v) => ({ main: num(v.lateSteps), mainLabel: 'خطوة متأخرة', tone: v.lateSteps ? 'warn' : '', lines: [{ label: 'في مشاريع', value: num(v.projects) }], path: '/projects', qp: () => ({ late: 'steps' }) }),
  'K-04': (v) => ({ main: num(v.lateProjects), mainLabel: 'مشروع فات ميعاد نهايته', tone: v.lateProjects ? 'warn' : '', lines: [], path: '/projects', qp: () => ({ late: '1' }) }),
  'K-05': (v) => ({ main: money(v.total), mainLabel: 'تكلفة الفترة (الحساب الجديد)', lines: [{ label: 'مشاريع', value: num(v.projects) }, { label: 'يوميات مستنية مراجعة', value: num(v.pendingDailies), tone: v.pendingDailies ? 'warn' : '' }],
    path: '/costs', qp: (k) => ({ view: 'comprehensive', ...period(k) }) }),
  'K-06': (v) => ({ main: num(v.over100), mainLabel: 'مشروع متجاوز الميزانية', tone: v.over100 ? 'err' : '', lines: [{ label: `${v.warnPct ?? 90}% أو أكتر`, value: num(v.over90), tone: v.over90 ? 'warn' : '' }, { label: 'ليها ميزانية', value: num(v.withBudget) }],
    path: '/costs', qp: () => ({ view: 'comprehensive' }) }),
  'K-07': (v) => ({ main: money(v.profit), mainLabel: 'القيمة − التكلفة', tone: Number(v.profit) < 0 ? 'err' : '', lines: [{ label: 'قيمة المشاريع', value: money(v.value) }, { label: 'التكلفة', value: money(v.cost) }],
    path: '/costs', qp: () => ({ view: 'comprehensive' }) }),
  'K-08': (v) => ({ main: money(v.profit), mainLabel: 'صافي الربح (القوائم)', tone: Number(v.profit) < 0 ? 'err' : '', lines: [{ label: 'الإيرادات', value: money(v.revenue) }, { label: 'المصروفات', value: money(v.expenses) }],
    path: '/accounting/statements', qp: (k) => period(k) }),
  'K-09': (v) => ({ main: money(v.total), mainLabel: 'رصيد الموردين (F-05)', lines: [{ label: 'موردين ليهم رصيد', value: num(v.suppliers) }, { label: 'بيختلف عن الحساب القديم', value: num(v.differs), tone: v.differs ? 'warn' : '' }],
    path: '/suppliers', qp: () => ({}) }),
  'K-10': (v) => ({ main: money(v.total), mainLabel: 'متبقي على الفواتير', lines: [{ label: '0–30 يوم', value: money(v.d0_30) }, { label: '31–60', value: money(v.d31_60) }, { label: '61–90', value: money(v.d61_90) }, { label: 'أكتر من 90', value: money(v.d90p), tone: Number(v.d90p) ? 'warn' : '' }],
    path: '/supplier-invoices', qp: () => ({}) }),
  'K-11': (v) => ({ main: money(v.invoicesNet), mainLabel: 'صافي فواتير الفترة', lines: [{ label: 'فواتير', value: num(v.invoices) }, { label: 'المدفوع', value: money(v.paid) }, { label: 'دفعات', value: num(v.payments) }],
    path: '/supplier-invoices', qp: (k) => period(k) }),
  'K-12': (v) => ({ main: num(v.belowMin), mainLabel: 'صنف تحت حد الطلب', tone: v.belowMin ? 'warn' : '', lines: [{ label: 'الأصناف', value: num(v.items) }, { label: 'حركات الفترة', value: num(v.movements) }, { label: 'منها تحويلات', value: num(v.transfers) }],
    path: '/warehouses', qp: (): Record<string, string> => (v.belowMin ? { low: '1' } : {}) }),
  'K-13': (v) => ({ main: num(v.attendanceDays, 2), mainLabel: 'يوم حضور في الفترة', lines: [{ label: 'عمال نشطين', value: num(v.activeWorkers) }, { label: 'حاضرين النهارده', value: num(v.presentToday) }, { label: 'يوميات', value: num(v.records) }],
    path: '/worker-attendance', qp: (k) => withProject(k, period(k)) }),
  'K-14': (v) => ({ main: money(v.total), mainLabel: 'المتبقي للعمالة', lines: [{ label: 'العمال', value: money(v.workers) }, { label: 'المشرفين', value: money(v.supervisors) }, { label: 'السواقين', value: money(v.drivers) }],
    path: '/worker-dues', qp: () => ({}) }),
  'K-15': (v) => ({ main: money(v.cost), mainLabel: 'تكلفة تشغيل الفترة', lines: [{ label: 'المعدات', value: num(v.total) }, { label: 'صيانة / متوقفة', value: num(v.outOfService), tone: v.outOfService ? 'warn' : '' }, { label: 'اشتغلت في الفترة', value: num(v.operated) }, { label: 'ساعات', value: num(v.hours, 1) }],
    path: '/equipment', qp: () => ({ view: 'daily' }) }),
  'K-16': (v) => ({ main: num(v.pending), mainLabel: 'طلب إجازة معلّق', tone: v.pending ? 'warn' : '', lines: [{ label: 'في إجازة النهارده', value: num(v.onLeaveToday) }], path: '/leaves', qp: () => ({}) }),
  'K-17': (v) => ({ main: num(v.open), mainLabel: 'بند مفتوح', lines: [{ label: 'متأخر', value: num(v.overdue), tone: v.overdue ? 'err' : '' }, { label: 'مستني تحقق', value: num(v.pending) }, { label: 'متوسط أيام الإغلاق', value: v.avgCloseDays === null ? '—' : num(v.avgCloseDays, 1) }],
    path: '/field-items', qp: (k) => withProject(k, { view: 'report', ...period(k) }) }),
  'K-18': (v) => ({ main: money(v.total), mainLabel: 'رصيد الخزاين والبنوك', lines: (v.rows || []).slice(0, 4).map((r: P) => ({ label: r.name, value: money(r.balance) })), path: '/accounting/treasury', qp: () => ({}) }),
  'K-19': (v) => ({ main: v.balanced && v.reconciled ? 'سليمة' : 'فيها فروق', mainLabel: 'الميزان والمطابقة', tone: v.balanced && v.reconciled ? 'ok' : 'err',
    lines: [{ label: 'الميزان', value: v.balanced ? 'متوازن' : 'مش متوازن', tone: v.balanced ? '' : 'err' }, { label: 'فروق مش مفسّرة', value: num(v.unexplained), tone: v.unexplained ? 'err' : '' }], path: '/accounting/reconciliation', qp: () => ({}) }),
  'K-20': (v) => ({ main: num(v.pending), mainLabel: 'طلب مستني قرارك', tone: v.pending ? 'warn' : '', lines: [{ label: `أقدم من ${v.staleDays ?? 3} أيام`, value: num(v.stale), tone: v.stale ? 'err' : '' }], path: '/approvals', qp: () => ({}) }),
};

/**
 * اللوحة التنفيذية (11.2، DEC-0150 د-1): الصفحة الرئيسية للواجهة الجديدة. الأرقام كلها من محرك المؤشرات (`GET /api/v1/kpis`، 11.1):
 * الكروت حسب صلاحيتك (المؤشر اللي مالكش صلاحية على مصدره مابيرجعش)، وفلتر الفترة والمشروع، والضغط على الكارت بيفتح شاشة المصدر بنفس الفلتر.
 * «مركز المتابعة» في البرنامج القديم زي ما هو.
 */
@Component({
  selector: 'app-dashboard',
  imports: [FormsModule, RouterLink, CountUpDirective, DashboardChartsComponent, DashboardTablesComponent, DashDatesComponent, DashCostComponent, DashProjectsComponent],
  template: `
    <div class="dz">
    <div class="dz-bar">
      <div class="dz-hello">
        <h2 class="page-title">أهلًا {{ me()?.name }} 👋</h2>
        <p id="dashSub">{{ todayText() }}@if (data(); as d) { · آخر تحديث {{ asOfText(d.asOf) }} }</p>
        @if (data(); as d) { <span class="dz-period" id="dashFilter">📅 الفترة: {{ d.filter.from }} ← {{ d.filter.to }}@if (d.filter.projectName) { · المشروع: <strong>{{ d.filter.projectName }}</strong> }</span> }
      </div>
      <div class="filters dz-filters">
        <div class="dz-presets" role="group" aria-label="فترات جاهزة">
          <button type="button" id="dashReset" [class.on]="preset() === 'month'" (click)="reset()" [disabled]="loading()">الشهر الحالي</button>
          @for (p of presets; track p.id) { <button type="button" [attr.data-preset]="p.id" [class.on]="preset() === p.id" (click)="usePreset(p.id)" [disabled]="loading()">{{ p.label }}</button> }
        </div>
        <label>من <input id="dashFrom" class="input" type="date" [(ngModel)]="f.from" (ngModelChange)="preset.set('')"></label>
        <label>لحد <input id="dashTo" class="input" type="date" [(ngModel)]="f.to" (ngModelChange)="preset.set('')"></label>
        @if (projects().length) {
          <label>المشروع <select id="dashProject" class="input" [(ngModel)]="f.projectId"><option value="">كل المشاريع</option>@for (p of projects(); track p.id) { <option [value]="p.id">{{ p.name }}</option> }</select></label>
        }
        <button type="button" class="btn btn-primary btn-sm" id="dashApply" (click)="load()" [disabled]="loading()">تطبيق</button>
      </div>
    </div>
    @if (error()) { <div class="alert alert-danger" id="dashError">{{ error() }}</div> }
    @if (data(); as d) {
      @if (!d.kpis.length) { <div class="empty" id="dashEmpty">مفيش مؤشرات متاحة لصلاحياتك.</div> }
      <nav class="dz-tabs" id="dashTabs" role="tablist" #nav>
        <span class="dz-ink" aria-hidden="true" #ink></span>
        @for (t of tabs(); track t.id) {
          <button type="button" role="tab" [attr.data-tab]="t.id" [attr.aria-selected]="tab() === t.id" (click)="pick(t.id)">{{ t.label }}</button>
        }
      </nav>
        @if (moneyCards().length) {
          <section class="dash-money" id="dashMoney">
            <h3>💰 الفلوس <small>{{ tab() === 'stock' ? 'تقييم المخزون' : 'من حسابات العملاء' }}</small></h3>
            <div class="dz-grid">
              @for (m of moneyCards(); track m.id; let i = $index) {
                <a class="stat-card" [attr.data-money-card]="m.id" [routerLink]="m.path" [style.animation-delay.ms]="i * 60" [title]="m.label + ': ' + m.full">
                  <div class="dz-head">{{ m.icon }} {{ m.label }}</div><div class="num kpi-main" [dzCount]="compact(m.full)"></div><div class="lbl">{{ m.note }}</div>
                </a>
              }
            </div>
          </section>
        }
      @for (s of shown(); track s.id) {
        <section class="dash-section" [attr.data-section]="s.id" style="margin-bottom:16px;">
          <h3 style="margin:6px 0 8px;font-size:15px;">{{ s.label }}@for (l of s.links; track l.id) { <a [id]="l.id" [routerLink]="l.path" [queryParams]="l.qp" style="font-size:12px;font-weight:normal;margin-inline-start:8px;">📄 {{ l.label }}</a> }</h3>
          <div class="dz-grid">
            @for (k of s.kpis; track k.kpiId; let i = $index) {
              @if (k.status === 'deferred') {
                <!-- مؤشر موديوله لسه مش في اللوحة: مايتعرضش -->
              } @else {
                @let v = view(k);
                <a class="stat-card kpi-card" [attr.data-kpi]="k.kpiId" data-status="ok" [routerLink]="v.path" [queryParams]="v.params" [title]="'افتح الشاشة: ' + k.name + ' — ' + v.main" [style.animation-delay.ms]="i * 60"
                   style="display:block;text-decoration:none;color:inherit;cursor:pointer;" [class.debt]="v.tone === 'err'">
                  <div class="dz-head"><span>{{ icon(k) }} {{ k.name }}</span>
                    @if (k.shadow) { <span class="badge badge-warn kpi-shadow" title="المحاسبة لسه في وضع الظل — الأرقام مش رسمية">وضع ظل</span> }</div>
                  <div class="num kpi-main" [style.color]="v.tone === 'warn' ? '#b26a00' : v.tone === 'err' ? '#c62828' : v.tone === 'ok' ? '#2e7d32' : null" [dzCount]="compact(v.main)"></div>
                  <div class="lbl">{{ v.mainLabel }}</div>
                  @if (spark(k.kpiId); as sp) {
                    <svg class="dz-spark" viewBox="0 0 100 24" preserveAspectRatio="none" aria-hidden="true"><polyline [attr.points]="sp.points" pathLength="1" /></svg>
                    @if (sp.change) { <div class="dz-change">{{ sp.change }}</div> }
                  }
                  <div class="dz-more">
                  @if (v.lines.length) {
                    <div>
                      @for (l of v.lines; track l.label) { <div style="display:flex;justify-content:space-between;gap:8px;" class="kpi-line"><span>{{ l.label }}</span><span [style.color]="l.tone === 'warn' ? '#b26a00' : l.tone === 'err' ? '#c62828' : null">{{ l.value }}</span></div> }
                    </div>
                  }
                  <div class="dz-meta">@if (k.appliesPeriod) { بالفترة } @else { لحد النهارده }@if (d.filter.projectId) { @if (k.appliesProject) { · بالمشروع } @else { · (الشركة كلها) } } · المسؤول: {{ k.owner }}</div>
                  </div>
                </a>
              }
            }
          </div>
        </section>
      }
      @if (tab() === 'cost') { <app-dash-cost [stamp]="d.asOf" [projectId]="d.filter.projectId" [gross]="grossProfit()" /> }
      @if (tab() === 'proj') { <app-dash-projects [stamp]="d.asOf + d.filter.projectId" [today]="today()" [projectId]="d.filter.projectId" [projects]="ends()?.rows ?? []" /> }
      @if (dateRules().length) { <app-dash-dates [alerts]="alerts()" [ends]="ends()" [rules]="dateRules()" [manage]="true" [depts]="false" /> }
      <app-dash-charts [tab]="tab()" [stamp]="d.asOf + d.filter.projectId" [today]="today()" [projectId]="d.filter.projectId" [projects]="ends()?.rows ?? []" (series)="months.set($event)" [stock]="valuation()?.totals?.byCategory ?? []" />
      <app-dash-tables [tab]="tab()" [stamp]="d.asOf" />
      @if (tab() === 'fin' && fin(); as fz) {
        <section class="dash-section" data-section="finance" id="dashFinance" style="margin-bottom:16px;">
          <h3 style="margin:6px 0 8px;font-size:15px;">📑 القوائم المالية <span class="badge badge-warn fin-shadow" title="المحاسبة لسه في وضع الظل — الأرقام للمتابعة لحد التفعيل">وضع ظل</span>
            <a id="dashFinLink" routerLink="/accounting/statements" [queryParams]="{ from: fz.filter.from, to: fz.filter.to }" style="font-size:12px;font-weight:normal;margin-inline-start:8px;">📄 فتح القوائم</a></h3>
          <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(180px,1fr));gap:10px;">
            <div class="stat-card" data-fin="revenue"><div class="num">{{ money(fz.income.revenue) }}</div><div class="lbl">الإيرادات (الفترة)</div></div>
            <div class="stat-card" data-fin="expenses"><div class="num">{{ money(fz.income.expenses) }}</div><div class="lbl">المصروفات (الفترة)</div></div>
            <div class="stat-card" data-fin="netProfit" [class.debt]="+fz.income.netProfit < 0"><div class="num">{{ money(fz.income.netProfit) }}</div><div class="lbl">صافي الربح (الفترة)</div></div>
            @if (fz.balanceSheet; as bs) {
              <div class="stat-card" data-fin="assets"><div class="num">{{ money(bs.assets) }}</div><div class="lbl">الأصول (لحد {{ bs.asOf }})</div></div>
              <div class="stat-card" data-fin="balanced" [class.debt]="!bs.balanced"><div class="num">{{ money(bs.totalLiabilitiesAndEquity) }}</div><div class="lbl">الالتزامات وحقوق الملكية · {{ bs.balanced ? 'متوازنة ✓' : 'مش متوازنة ✗' }}</div></div>
            }
          </div>
        </section>
      }
      <!-- 13م.2: «آخر العمليات» زي مركز المتابعة القديم (fcLogHtml). المهام والاعتمادات في قسم «الاعتمادات والمهام» -->
      @if (tab() === 'fin' && log()?.rows?.length) {
        <section class="dash-section" data-section="log" id="dashLog" style="margin-bottom:16px;">
          <h3 style="margin:6px 0 8px;font-size:15px;">🕘 آخر العمليات <a id="dashAuditReport" routerLink="/reports/audit" style="font-size:12px;font-weight:normal;margin-inline-start:8px;">عرض السجل الكامل</a></h3>
          <ul class="fc-log">
            @for (x of log().rows.slice(0, 14); track $index) {
              <li><div class="fc-log-body"><b>{{ x.actionLabel }} — {{ x.entityLabel }}</b><span>{{ x.entityId || '' }}</span></div>
                <div class="fc-log-meta"><span>{{ x.user || x.username || '—' }}</span><em>{{ when(x.at) }}</em></div></li>
            }
          </ul>
        </section>
      }
    } @else if (loading()) { <div class="dz-skel" role="status" aria-label="جاري التحميل"><i></i><i></i><i></i><i></i><i></i><i></i></div> }
    </div>`,
  styles: [`
    .dz { background: #f6f1e9; color: #2b2620; border-radius: 16px; padding: 14px; }
    .dz .dz-tabs { position: sticky; top: 0; z-index: 5; display: flex; flex-wrap: wrap; gap: 6px; padding: 8px 0; background: #f6f1e9; }
    .dz .dz-tabs button { font: inherit; cursor: pointer; border: 1px solid #e6dfd3; background: #fff; color: #2b2620; border-radius: 999px; padding: 6px 14px; }
    .dz .dz-tabs button { position: relative; z-index: 1; background: transparent; transition: color .45s ease; flex: 1 1 auto; white-space: nowrap; text-align: center; }
    .dz .dz-tabs button[aria-selected='true'] { border-color: transparent; color: #fff; }
    .dz .dz-ink { position: absolute; top: 0; left: 0; border-radius: 999px; background: #2b2620; }
    .dz .dash-section, .dz #dashFinance .stat-card { animation: dzIn .45s both; }
    .dz a.stat-card, .dz .kpi-card { position: relative; animation: dzIn .45s both; transition: box-shadow .4s cubic-bezier(.4, 0, .2, 1), border-color .4s cubic-bezier(.4, 0, .2, 1); }
    .dz .kpi-card:hover, .dz .kpi-card:focus-visible { box-shadow: 0 8px 20px rgba(176, 138, 46, .2); z-index: 6; }
    .dz .kpi-main { font-size: 28px; min-height: 1.3em; }
    .dz .dz-more { position: absolute; top: calc(100% - 6px); inset-inline: -1px; background: #fff; border: 1px solid #d97757; border-top: 0; border-radius: 0 0 12px 12px; padding: 8px 16px 10px; font-size: 12px; opacity: 0; pointer-events: none; transition: opacity .18s ease; box-shadow: 0 12px 22px rgba(43, 38, 32, .12); }
    .dz .kpi-card:hover .dz-more, .dz .kpi-card:focus-visible .dz-more { opacity: 1; }
    .dz .dz-meta { font-size: 11px; color: #999; margin-top: 4px; }
    .dz tbody tr { transition: background .15s ease; }
    .dz .dz-spark { width: 100%; height: 28px; margin-top: 6px; overflow: visible; }
    .dz .dz-spark polyline { fill: none; stroke: #d97757; stroke-width: 2; vector-effect: non-scaling-stroke; stroke-linejoin: round; stroke-linecap: round; animation: dzFade 1s ease-out both; }
    .dz .dz-change { font-size: 11px; color: #7a6f62; }
    @keyframes dzFade { from { transform: translateY(6px); } }
    .dz .dz-work { display: flex; flex-wrap: wrap; gap: 8px 22px; align-items: center; margin-bottom: 14px; color: inherit; text-decoration: none; animation: dzIn .45s both; transition: border-color .18s ease; }
    .dz .dz-work:hover { border-color: #d97757; }
    .dz .dz-work strong { font-size: 18px; margin-inline-start: 4px; }
    .dz .dz-work .dz-go { margin-inline-start: auto; font-size: 13px; }
    .dz .dash-money { margin-bottom: 14px; }
    .dz .dash-money h3 small { font-size: 12px; font-weight: 400; color: #7a6f62; }
    .dz a.stat-card { color: inherit; text-decoration: none; }
    .dz a.stat-card:hover { box-shadow: 0 8px 20px rgba(176, 138, 46, .2); }
    /* كروت اللوحة: حبر وذهب. التاني في كل صف بيبقى الكارت الداكن البارز (شكل بس) */
    .dz .dz-grid > a.stat-card:nth-child(2) { background: linear-gradient(135deg, #2b2620, #4a3f33) !important; border-color: #2b2620 !important; color: #fff; }
    .dz .dz-grid > a.stat-card:nth-child(2) .dz-head, .dz .dz-grid > a.stat-card:nth-child(2) .lbl, .dz .dz-grid > a.stat-card:nth-child(2) .dz-change { color: rgba(255, 255, 255, .75) !important; }
    .dz .dz-grid > a.stat-card:nth-child(2) .num { color: #e4c95c !important; }
    .dz .dz-grid > a.stat-card:nth-child(2):hover { box-shadow: none !important; }
    .dz .dz-grid > a.stat-card:nth-child(2) .dz-spark polyline { stroke: #e4c95c; }
    .dz .dz-grid > a.stat-card:nth-child(2) .dz-more { color: #2b2620; }
    .dz .dz-grid > a.stat-card { border-radius: 22px !important; }
    :host { display: block; margin-top: 0; }
    .dz .dz-bar { display: flex; flex-wrap: wrap; gap: 14px 24px; align-items: center; justify-content: space-between; margin-bottom: 14px; padding: 18px 22px; border-radius: 18px; background: linear-gradient(120deg, #2b2620, #4a3b30); color: #fff; box-shadow: 0 8px 24px rgba(43, 38, 32, .18); }
    .dz .dz-hello h2 { margin: 0; font-size: 24px; color: #fff; }
    .dz .dz-hello p { margin: 2px 0 8px; font-size: 13px; color: #e6dfd3; }
    .dz .dz-hello .dz-period { display: inline-block; margin: 0; font-size: 12px; color: #2b2620; background: #fbeade; border-radius: 999px; padding: 3px 12px; }
    .dz .dz-title h2 { margin: 0; } .dz .dz-title p { margin: 2px 0 0; }
    .dz .dz-filters { display: flex; flex-wrap: wrap; gap: 8px 10px; align-items: center; margin: 0; background: #fff; border: 1px solid #e6dfd3; border-radius: 16px; padding: 6px 10px; }
    .dz .dz-filters label { display: flex; align-items: center; gap: 6px; font-size: 13px; margin: 0; }
    .dz .dz-filters .input { width: auto; margin: 0; }
    .dz .dz-presets { display: flex; flex-wrap: wrap; gap: 2px; background: #f6f1e9; border-radius: 999px; padding: 3px; }
    .dz .dz-presets button { font: inherit; font-size: 13px; cursor: pointer; border: 0; border-radius: 999px; background: transparent; color: #2b2620; padding: 5px 12px; transition: background .2s ease, color .2s ease; }
    .dz .dz-presets button:hover { background: #fbeade; }
    .dz .dz-presets button.on { background: #2b2620; color: #fff; }
    @media (max-width: 600px) {
      :host { margin-top: 0; }
      .dz .dz-bar > * { min-width: 0; max-width: 100%; }
      .dz .dz-filters { width: 100%; box-sizing: border-box; }
      .dz .dz-filters label { flex: 1 1 100%; min-width: 0; }
      .dz .dz-filters .input { flex: 1; min-width: 0; max-width: 100%; width: 100%; }
    }
    @keyframes dzIn { from { transform: translateY(18px); } }
    .dz a.stat-card, .dz .kpi-card, .dz .dash-section, .dz .dz-work { animation-duration: .55s !important; animation-timing-function: cubic-bezier(.22, .61, .36, 1) !important; }
    .dz .dz-grid > :nth-child(2) { animation-delay: .07s !important; } .dz .dz-grid > :nth-child(3) { animation-delay: .14s !important; } .dz .dz-grid > :nth-child(4) { animation-delay: .21s !important; } .dz .dz-grid > :nth-child(n+5) { animation-delay: .28s !important; }
    @media (hover: none) { .dz .dz-more { position: static; opacity: 1; pointer-events: auto; border: 0; border-top: 1px dashed #ddd; border-radius: 0; box-shadow: none; padding: 6px 0 0; margin-top: 6px; background: transparent; }
      .dz .dz-grid > a.stat-card:nth-child(2) .dz-more { color: #f3ecd8; border-top-color: rgba(243, 236, 216, .25); } }
    @media (prefers-reduced-motion: no-preference) { .dz .dz-ink { transition: transform .55s cubic-bezier(.22, .61, .36, 1), width .55s cubic-bezier(.22, .61, .36, 1); } }
    @media (prefers-reduced-motion: reduce) { .dz * { animation: none !important; transition: none !important; } }
    .dz .dash-section h3 { margin: 6px 0 8px; font-size: 15px; }
    .dz .dz-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(230px, 1fr)); gap: 12px; }
    .dz .stat-card { background: #fff; border: 1px solid #e6dfd3; border-radius: 12px; box-shadow: none; padding: 14px 16px; text-align: right; }
    .dz a.stat-card:hover { border-color: #d97757; }
    .dz .stat-card .num { font-size: 24px; font-weight: 700; margin: 4px 0; text-align: right; }
    .dz .dz-head { display: flex; justify-content: space-between; gap: 6px; font-size: 13px; color: #7a6f62; }
    .dz .dz-act { display: flex; flex-wrap: wrap; gap: 6px; min-width: 170px; }
    .dz .dz-act input { flex: 1 1 100%; width: 100%; min-width: 0; }
    .dz .dz-box { background: #fff; border: 1px solid #e6dfd3; border-radius: 12px; padding: 14px 16px; overflow-x: auto; }
    @media (max-width: 600px) {
      :host { margin-top: 0; }
      .dz { padding: 8px; }
      .dz .dz-filters label { max-width: 100%; min-width: 0; }
      .dz .dz-filters .input { min-width: 0; max-width: 100%; flex: 1; }
      .dz .dz-tabs { flex-wrap: nowrap; overflow-x: auto; scrollbar-width: none; }
      .dz .dz-tabs button { flex: 1 0 auto; }
      .dz #dashApprTable thead { display: none; }
      .dz #dashApprTable tbody, .dz #dashApprTable tr, .dz #dashApprTable td { display: block; width: auto; }
      .dz #dashApprTable tr { border-bottom: 1px solid #e6dfd3; padding: 6px 0; }
      .dz #dashApprTable td { border: 0; padding: 2px 4px; }
      .dz #dashApprTable td.dz-act { display: flex; }
      .dz #dashApprTable td[data-l]::before { content: attr(data-l) ': '; color: #7a6f62; }
    }
  `],
})
export class DashboardPage implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly session = inject(SessionService);
  readonly me = this.session.me;
  readonly data = signal<{ asOf: string; today: string; filter: P; kpis: Kpi[] } | null>(null);
  readonly projects = signal<{ id: string; name: string }[]>([]);
  readonly fin = signal<P>(null);
  readonly alerts = signal<P>(null);
  readonly log = signal<P>(null);
  /** وقت العملية بالعربي (زي fcLogHtml) */
  when = (iso: string) => { try { const d = new Date(iso); return d.toLocaleDateString('ar-EG', { day: 'numeric', month: 'short' }) + ' · ' + d.toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' }); } catch { return String(iso || '').slice(0, 16); } };
  readonly loading = signal(false);
  num = num; money = money;
  readonly error = signal('');
  f = { from: '', to: '', projectId: '' };

  readonly sections = computed(() => {
    const ks = this.data()?.kpis ?? [];
    return SECTIONS.map((s) => ({ ...s, kpis: s.ids.map((id) => ks.find((k) => k.kpiId === id)).filter((k): k is Kpi => !!k) })).filter((s) => s.kpis.length);
  });
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  /** التبويب المختار محفوظ في الرابط (?tab=) عشان الرجوع يرجّعك لنفس المكان */
  private readonly chosen = signal(this.route.snapshot.queryParamMap.get('tab') ?? '');
  /** أول تبويب متاح لو المختار مش موجود (أو رابط قديم لـ ?tab=home) */
  readonly tab = computed(() => (this.tabs().some((t) => t.id === this.chosen()) ? this.chosen() : this.tabs()[0]?.id ?? ''));
  private readonly allKpis = computed(() => this.data()?.kpis ?? []);
  private kpisOf(ids: string[]) { return ids.map((id) => this.allKpis().find((k) => k.kpiId === id)).filter((k): k is Kpi => !!k); }
  /** التبويب بيظهر لو ليه محتوى راجع من السيرفر (الصلاحيات هناك) */
  private readonly navService = inject(NavService);
  readonly tabs = computed(() => {
    const sections = new Set(this.navService.sections().map((x) => x.id));
    return TABS.filter((t) => {
      if (TAB_SECTION[t.id] && !sections.has(TAB_SECTION[t.id])) return false;
      const kpis = this.kpisOf(t.ids);
      // مؤشر «مستني موديول» لوحده مايفتحش تبويب الإدارة المالية
      if (t.id === 'fin') return !!this.fin() || kpis.some((k) => k.status !== 'deferred');
      // تبويب التكلفة من غير كروت مؤشرات (لوحته هي المحتوى)، وظهوره بصلاحية مؤشر التكلفة
      if (t.id === 'cost') return !!this.kpisOf(['K-05']).length;
      return !!kpis.length;
    });
  });
  readonly shown = computed(() => {
    const t = TABS.find((x) => x.id === this.tab());
    if (!t) return [];
    const kpis = this.kpisOf(t.ids);
    // الروابط وباراميتراتها بتتحسب مرة هنا (مش مع كل فحص للقالب) عشان الـ routerLink ما يتعاد حسابه كل مرة
    return kpis.length ? [{ id: t.id, label: t.label, ids: t.ids, kpis, links: this.reportLinks({ id: t.id, kpis }).map((l) => ({ ...l, qp: this.reportQp(l.project) })) }] : [];
  });
  readonly ends = signal<P>(null);
  readonly clientAccounts = signal<P>(null);
  readonly valuation = signal<P>(null);
  /** مجمل ربح المشاريع (K-07) من السيرفر — بيظهر في تبويب التكلفة */
  readonly grossProfit = computed<string>(() => String(this.allKpis().find((k) => k.kpiId === 'K-07')?.values?.profit ?? ''));

  readonly moneyCards = computed(() => {
    const c = this.clientAccounts(), out: { id: string; icon: string; label: string; full: string; note: string; path: string }[] = [];
    if (c?.totals) out.push({ id: 'receivable', icon: '🤝', label: 'مستحق لنا', full: money(c.totals.balance), note: 'أرصدة العملاء', path: '/client-accounts' });
    if (this.tab() === 'cli') return out;
    const t = this.valuation()?.totals;
    return this.tab() === 'stock' && t ? [{ id: 'stock-value', icon: '💎', label: 'قيمة المخزون', full: money(t.value), note: t.withoutCost ? `${num(t.withoutCost)} صنف من غير تكلفة` : `${num(t.items)} صنف برصيد`, path: '/warehouses/inventory' }] : [];
  });
  readonly today = computed(() => String(this.alerts()?.today ?? this.data()?.asOf ?? new Date().toISOString()).slice(0, 10));
  readonly months = signal<MonthPoint[]>([]);
  /** رسمة 6 شهور للكروت اللي ليها تاريخ، والتغيّر بين آخر شهرين مقفولين */
  readonly sparks = computed(() => {
    const out: Record<string, { points: string; change: string }> = {};
    const list = this.months();
    for (const [id, field] of [['K-05', 'cost'], ['K-11', 'invoices'], ['K-13', 'attendance']] as const) {
      const v = list.map((p) => p[field]);
      if (list.length < 3 || v.some((x) => x === null) || v.filter((x) => x).length < 2) continue;
      const max = Math.max(...(v as number[]));
      const points = (v as number[]).map((x, i) => `${100 - (i * 100) / (v.length - 1)},${22 - (x / max) * 20}`).join(' ');
      const last = v[v.length - 2]!, before = v[v.length - 3]!;
      const pctText = before ? `${last >= before ? '▲' : '▼'} ${num(Math.abs((last - before) / before) * 100, 1)}% آخر شهر كامل (${list[list.length - 2].label}) عن ${list[list.length - 3].label}` : '';
      out[id] = { points, change: pctText };
    }
    return out;
  });
  spark(id: string) { return this.sparks()[id] ?? null; }
  /** تقييم المخزون بيتطلب لما تفتح تبويب المخازن بس */
  private async loadValuation() { if (!this.valuation()) this.valuation.set(await firstValueFrom(this.http.get<P>('/api/v1/inventory/valuation')).catch(() => null)); }
  pick(id: string) {
    this.chosen.set(id);
    if (id === 'stock') void this.loadValuation();
    void this.router.navigate([], { relativeTo: this.route, queryParams: { tab: id }, queryParamsHandling: 'merge', replaceUrl: true });
  }
  readonly compact = compact;
  readonly dateRules = computed(() => DATE_RULES[this.tab()] ?? []);
  private readonly nav = viewChild<ElementRef<HTMLElement>>('nav');
  private readonly ink = viewChild<ElementRef<HTMLElement>>('ink');
  /** مقاس شريط التبويبات بيتغيّر مع حجم الشاشة، فالعلامة لازم تتحسب من جديد */
  private readonly navSize = signal(0);
  private readonly watchNav = effect((onCleanup) => {
    const nav = this.nav()?.nativeElement;
    if (!nav || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => this.navSize.set(nav.offsetWidth * 10000 + nav.offsetHeight));
    ro.observe(nav);
    onCleanup(() => ro.disconnect());
  });
  /** علامة التبويب المختار بتتزحلق لمكانه */
  private readonly moveInk = afterRenderEffect(() => {
    this.tab(); this.tabs(); this.navSize();
    const nav = this.nav()?.nativeElement, ink = this.ink()?.nativeElement;
    const on = nav?.querySelector<HTMLElement>(`[data-tab="${this.tab()}"]`);
    if (!ink || !on) return;
    ink.style.width = `${on.offsetWidth}px`; ink.style.height = `${on.offsetHeight}px`;
    ink.style.transform = `translate(${on.offsetLeft}px, ${on.offsetTop}px)`;
  });
  icon(k: Kpi) { return ICONS[k.kpiId] ?? '📌'; }
  /** ملخص الكارت بيتحسب مرة لكل قراءة من السيرفر (كان بيتحسب من جديد مع كل فحص للقالب وبيرجّع كائنات جديدة) */
  private readonly viewCache = new WeakMap<Kpi, View & { params: P }>();
  view(k: Kpi): View & { params: P } {
    let c = this.viewCache.get(k);
    if (!c) { const v = VIEWS[k.kpiId](k.values || {}); c = { ...v, params: v.qp(k) }; this.viewCache.set(k, c); }
    return c;
  }
  todayText() { return new Date().toLocaleDateString('ar-EG', { timeZone: 'Africa/Cairo', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }); }
  asOfText(iso: string) { const d = new Date(iso); return Number.isNaN(d.getTime()) ? iso : d.toLocaleString('ar-EG', { timeZone: 'Africa/Cairo', hour: '2-digit', minute: '2-digit', day: 'numeric', month: 'numeric' }); }

  ngOnInit() {
    void this.load();
    firstValueFrom(this.http.get<P>('/api/v1/projects')).then((r) => this.projects.set((r.rows || []).map((p: P) => ({ id: p.id, name: p.name || p.code || p.id })))).catch(() => this.projects.set([]));
  }
  /** تقارير القسم (11.3/11.4): اللينك بيظهر لو مؤشرات التقرير راجعة لك (يعني عندك صلاحية مصدره) */
  reportLinks(s: { id: string; kpis: Kpi[] }) {
    const has = (...ids: string[]) => s.kpis.some((k) => ids.includes(k.kpiId) && k.status !== 'deferred');
    const out = REPORTS.filter((r) => has(...r.kpis));
    return s.id === 'control' && this.canAudit() ? [...out, AUDIT] : out;
  }
  /** سجل التدقيق: للمدير بس (قرار 11.7؛ القرار على السيرفر) */
  canAudit() { return this.me()?.role === 'admin'; }
  reportQp(project = false) { const f = this.data()?.filter || {}; return Object.fromEntries(Object.entries({ from: f.from, to: f.to, projectId: project ? f.projectId : '' }).filter(([, v]) => v)); }
  readonly preset = signal('month');
  readonly presets = [{ id: 'prev', label: 'الشهر اللي فات' }, { id: 'quarter', label: 'آخر 3 شهور' }, { id: 'year', label: 'من أول السنة' }];
  usePreset(id: string) {
    const [y, m] = this.today().split('-').map(Number);
    const day = (mm: number, d: number) => new Date(Date.UTC(y, mm, d)).toISOString().slice(0, 10);
    this.f.from = id === 'prev' ? day(m - 2, 1) : id === 'quarter' ? day(m - 3, 1) : day(0, 1);
    this.f.to = id === 'prev' ? day(m - 1, 0) : this.today();
    this.preset.set(id);
    void this.load();
  }
  reset() { this.preset.set('month'); this.f = { from: '', to: '', projectId: '' }; void this.load(); }
  async load() {
    this.loading.set(true); this.error.set('');
    let params = new HttpParams();
    for (const [k, v] of Object.entries(this.f)) if (v) params = params.set(k, v);
    try {
      // 11.8: نفس معرّف التحميل مع الطلبات الأربعة — السيرفر بيحسب المشترك بينهم مرة واحدة جوه التحميل ده بس
      const headers = { 'x-load-id': `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}` };
      const soft = (u: string, p?: HttpParams) => firstValueFrom(this.http.get<P>(u, { params: p, headers })).catch(() => null);
      const fp = new HttpParams({ fromObject: Object.fromEntries(Object.entries({ from: this.f.from, to: this.f.to }).filter(([, v]) => v)) });
      // سجل التدقيق للمدير بس (السيرفر بيرفض غيره) — مانطلبهوش لغيره عشان مايبقاش فيه 403
      const isAdmin = this.session.me()?.role === 'admin';
      const canCli = this.session.can('clients.accounts', 'view');
      const [d, fin, al, pj, lg, ca] = await Promise.all([firstValueFrom(this.http.get<P>('/api/v1/kpis', { params, headers })), soft('/api/v1/reports/finance', fp), soft('/api/v1/alerts'),
        soft('/api/v1/reports/projects', new HttpParams({ fromObject: this.f.projectId ? { projectId: this.f.projectId } : {} })), isAdmin ? soft('/api/v1/reports/audit', new HttpParams().set('limit', 14)) : Promise.resolve(null),
        canCli ? soft('/api/v1/client-accounts') : Promise.resolve(null)]); // بالتوازي بدل ما يستنى اللي قبله
      // خانات الفترة تتملى مع أول ظهور للكروت، قبل أي طلب إضافي
      this.f.from = d.filter.from; this.f.to = d.filter.to;
      this.data.set(d); this.fin.set(fin); this.alerts.set(al); this.ends.set(pj);
      this.clientAccounts.set(ca); this.valuation.set(null); this.log.set(lg);
      if (this.tab() === 'stock') void this.loadValuation();
    } catch (err) { this.error.set(errorMessage(err, 'تعذر تحميل المؤشرات')); }
    finally { this.loading.set(false); }
  }
}
