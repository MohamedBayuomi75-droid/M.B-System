import { HttpClient, HttpParams } from '@angular/common/http';
import { Component, computed, inject, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { errorMessage, SessionService } from '../core/session.service';

/* eslint-disable @typescript-eslint/no-explicit-any */
type P = any;
interface Kpi { kpiId: string; name: string; owner: string; status: string; note?: string; shadow?: boolean; appliesPeriod: boolean; appliesProject: boolean; filter: P; values: P }
interface Line { label: string; value: string; tone?: string }
interface View { main: string; mainLabel: string; tone?: string; lines: Line[]; path: string; qp: (k: Kpi) => Record<string, string> }

const num = (n: unknown, d = 0) => (Number(n) || 0).toLocaleString('ar-EG', { maximumFractionDigits: d });
const money = (n: unknown) => `${(Number(n) || 0).toLocaleString('ar-EG', { minimumFractionDigits: 0, maximumFractionDigits: 2 })} ج.م`;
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

/** شكل كل كارت، والشاشة اللي بيفتحها بنفس الفلتر (د-2 في 11.2) */
const VIEWS: Record<string, (v: P) => View> = {
  'K-01': (v) => ({ main: num(v.active), mainLabel: 'مشروع جاري', lines: [{ label: 'كل المشاريع', value: num(v.total) }], path: '/projects', qp: () => ({}) }),
  'K-02': (v) => ({ main: pct(v.weightedProgress), mainLabel: 'متوسط مرجّح بالقيمة', lines: [{ label: 'المتوسط البسيط', value: pct(v.averageProgress) }, { label: 'مشاريع ليها نسبة', value: num(v.projects) }], path: '/projects', qp: () => ({}) }),
  'K-03': (v) => ({ main: num(v.lateSteps), mainLabel: 'خطوة متأخرة', tone: v.lateSteps ? 'warn' : '', lines: [{ label: 'في مشاريع', value: num(v.projects) }], path: '/projects', qp: () => ({}) }),
  'K-04': (v) => ({ main: num(v.lateProjects), mainLabel: 'مشروع فات ميعاد نهايته', tone: v.lateProjects ? 'warn' : '', lines: [], path: '/projects', qp: () => ({}) }),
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
    path: '/warehouses', qp: () => ({}) }),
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
  imports: [FormsModule, RouterLink],
  template: `
    <div class="page-header">
      <div><h2 class="page-title">📊 لوحة الإدارة</h2>
        <p class="page-sub" id="dashSub">أهلًا {{ me()?.name }} — الأرقام بتتحسب وقت فتح الصفحة@if (data(); as d) { (آخر تحديث {{ asOfText(d.asOf) }})}</p></div>
    </div>
    <div class="filters" style="display:flex;gap:10px;flex-wrap:wrap;align-items:flex-end;margin-bottom:12px;">
      <label style="font-size:13px;">من <input id="dashFrom" class="input" type="date" [(ngModel)]="f.from"></label>
      <label style="font-size:13px;">لحد <input id="dashTo" class="input" type="date" [(ngModel)]="f.to"></label>
      @if (projects().length) {
        <label style="font-size:13px;">المشروع <select id="dashProject" class="input" [(ngModel)]="f.projectId"><option value="">كل المشاريع</option>@for (p of projects(); track p.id) { <option [value]="p.id">{{ p.name }}</option> }</select></label>
      }
      <button type="button" class="btn btn-primary btn-sm" id="dashApply" (click)="load()" [disabled]="loading()">تطبيق</button>
      <button type="button" class="btn btn-outline btn-sm" id="dashReset" (click)="reset()" [disabled]="loading()">الشهر الحالي</button>
    </div>
    @if (error()) { <div class="alert alert-danger" id="dashError">{{ error() }}</div> }
    @if (data(); as d) {
      <p style="font-size:12px;color:#666;margin:0 0 10px;" id="dashFilter">الفترة: {{ d.filter.from }} ← {{ d.filter.to }}@if (d.filter.projectName) { · المشروع: <strong>{{ d.filter.projectName }}</strong> }</p>
      @if (!d.kpis.length) { <div class="empty" id="dashEmpty">مفيش مؤشرات متاحة لصلاحياتك.</div> }
      @if (alerts()?.totals?.total) {
        <a id="dashAlerts" routerLink="/alerts" class="dash-alerts" style="display:flex;gap:12px;align-items:center;flex-wrap:wrap;padding:8px 12px;margin-bottom:12px;border-radius:8px;border:1px solid #f5c26b;background:#fff8e6;color:inherit;text-decoration:none;">
          <b>🔔 التنبيهات ({{ num(alerts().totals.total) }})</b>
          @if (alerts().totals.danger) { <span data-lvl="danger" style="color:#c62828;">🔴 {{ num(alerts().totals.danger) }} محتاج تصرف</span> }
          @if (alerts().totals.warn) { <span data-lvl="warn" style="color:#b26a00;">🟠 {{ num(alerts().totals.warn) }} تحذير</span> }
          <span style="margin-inline-start:auto;font-size:12px;">فتح مركز التنبيهات ←</span>
        </a>
      }
      @for (s of sections(); track s.id) {
        <section class="dash-section" [attr.data-section]="s.id" style="margin-bottom:16px;">
          <h3 style="margin:6px 0 8px;font-size:15px;">{{ s.label }}@for (l of reportLinks(s); track l.id) { <a [id]="l.id" [routerLink]="l.path" [queryParams]="reportQp(l.project)" style="font-size:12px;font-weight:normal;margin-inline-start:8px;">📄 {{ l.label }}</a> }</h3>
          <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(230px,1fr));gap:10px;">
            @for (k of s.kpis; track k.kpiId) {
              @if (k.status === 'deferred') {
                <div class="stat-card kpi-card" [attr.data-kpi]="k.kpiId" data-status="deferred" style="opacity:.7;text-align:right;">
                  <div style="font-size:12px;color:#777;">{{ k.kpiId }}</div><div class="lbl" style="font-weight:600;">{{ k.name }}</div>
                  <div style="font-size:12px;margin-top:6px;" class="kpi-note">{{ k.note }}</div>
                </div>
              } @else {
                @let v = view(k);
                <a class="stat-card kpi-card" [attr.data-kpi]="k.kpiId" data-status="ok" [routerLink]="v.path" [queryParams]="v.qp(k)" [title]="'افتح الشاشة: ' + k.name"
                   style="display:block;text-align:right;text-decoration:none;color:inherit;cursor:pointer;" [class.debt]="v.tone === 'err'">
                  <div style="display:flex;justify-content:space-between;gap:6px;font-size:12px;color:#777;"><span>{{ k.kpiId }} · {{ k.name }}</span>
                    @if (k.shadow) { <span class="badge badge-warn kpi-shadow" title="المحاسبة لسه في وضع الظل — الأرقام مش رسمية">وضع ظل</span> }</div>
                  <div class="num kpi-main" [style.color]="v.tone === 'warn' ? '#b26a00' : v.tone === 'err' ? '#c62828' : v.tone === 'ok' ? '#2e7d32' : null">{{ v.main }}</div>
                  <div class="lbl">{{ v.mainLabel }}</div>
                  @if (v.lines.length) {
                    <div style="margin-top:6px;font-size:12px;border-top:1px dashed #ddd;padding-top:4px;">
                      @for (l of v.lines; track l.label) { <div style="display:flex;justify-content:space-between;gap:8px;" class="kpi-line"><span>{{ l.label }}</span><span [style.color]="l.tone === 'warn' ? '#b26a00' : l.tone === 'err' ? '#c62828' : null">{{ l.value }}</span></div> }
                    </div>
                  }
                  <div style="font-size:11px;color:#999;margin-top:4px;">@if (k.appliesPeriod) { بالفترة } @else { لحد النهارده }@if (k.appliesProject && d.filter.projectId) { · بالمشروع } · المسؤول: {{ k.owner }}</div>
                </a>
              }
            }
          </div>
        </section>
      }
      @if (fin(); as fz) {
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
            @if (fz.treasuries; as tr) { <div class="stat-card" data-fin="treasuries"><div class="num">{{ money(tr.total) }}</div><div class="lbl">الخزاين والبنوك ({{ num(tr.count) }})</div></div> }
            @if (fz.checks; as ck) { <div class="stat-card" data-fin="checks" [class.debt]="!ck.trialBalanced || !ck.reconciled"><div class="num">{{ ck.trialBalanced && ck.reconciled ? '✓' : '✗' }}</div><div class="lbl">ميزان المراجعة {{ ck.trialBalanced ? 'متوازن' : 'مش متوازن' }} · المطابقة {{ ck.reconciled ? 'تمام' : num(ck.unexplained) + ' فرق' }}</div></div> }
          </div>
        </section>
      }
      @if (appr()?.rows?.length) {
        <section class="dash-section" data-section="approvals" id="dashApprovals" style="margin-bottom:16px;">
          <h3 style="margin:6px 0 8px;font-size:15px;">⏳ بانتظار اعتمادي ({{ num(appr().totals.pending) }}@if (appr().totals.stale) { · <span style="color:#c62828;">{{ num(appr().totals.stale) }} أقدم من {{ num(appr().staleDays) }} أيام</span> })
            <a routerLink="/approvals" style="font-size:12px;font-weight:normal;margin-inline-start:8px;">فتح الصندوق</a></h3>
          <table class="data-table" id="dashApprTable"><thead><tr><th>المستند</th><th>الرقم</th><th>المبلغ</th><th>المستوى</th><th>من</th></tr></thead><tbody>
            @for (a of appr().rows.slice(0, 5); track a.id) {
              <tr [attr.data-id]="a.id" [attr.data-stale]="a.stale"><td>{{ a.documentName || a.documentType }}</td><td>{{ a.documentId }}</td><td>{{ a.amount === null ? '—' : money(a.amount) }}</td><td>{{ num(a.level) }}</td>
                <td [style.color]="a.stale ? '#c62828' : null">{{ a.ageDays === null ? '—' : a.ageDays === 0 ? 'النهارده' : num(a.ageDays) + ' يوم' }}</td></tr>
            }
          </tbody></table>
        </section>
      }
      <!-- 13م.2: كارت «مهامي» و«آخر العمليات» زي مركز المتابعة القديم (fcTasksHtml / fcLogHtml) -->
      @if (tasks(); as tk) {
        <section class="dash-section" data-section="tasks" id="dashTasks" style="margin-bottom:16px;">
          <h3 style="margin:6px 0 8px;font-size:15px;">✅ مهامي <a routerLink="/my-tasks" id="dashTasksLink" style="font-size:12px;font-weight:normal;margin-inline-start:8px;">فتح كل المهام</a></h3>
          <div class="fc-mini-row">
            <div class="fc-mini"><span>⏳</span><b data-stat="mineOpen">{{ num(tk.counts.mineOpen) }}</b><em>مفتوحة ليك النهارده</em></div>
            <div class="fc-mini"><span>📝</span><b data-stat="daily">{{ num(tk.counts.daily) }}</b><em>مهام اليوم المكتوبة</em></div>
            <div class="fc-mini"><span>✅</span><b data-stat="assigned">{{ num(tk.counts.assigned) }}</b><em>مهام معيّنة</em></div>
          </div>
        </section>
      }
      @if (log()?.rows?.length) {
        <section class="dash-section" data-section="log" id="dashLog" style="margin-bottom:16px;">
          <h3 style="margin:6px 0 8px;font-size:15px;">🕘 آخر العمليات <a routerLink="/reports/audit" style="font-size:12px;font-weight:normal;margin-inline-start:8px;">عرض السجل الكامل</a></h3>
          <ul class="fc-log">
            @for (x of log().rows.slice(0, 14); track $index) {
              <li><div class="fc-log-body"><b>{{ x.actionLabel }} — {{ x.entityLabel }}</b><span>{{ x.entityId || '' }}</span></div>
                <div class="fc-log-meta"><span>{{ x.user || x.username || '—' }}</span><em>{{ when(x.at) }}</em></div></li>
            }
          </ul>
        </section>
      }
    } @else if (loading()) { <p>جاري التحميل…</p> }`,
})
export class DashboardPage implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly session = inject(SessionService);
  readonly me = this.session.me;
  readonly data = signal<{ asOf: string; today: string; filter: P; kpis: Kpi[] } | null>(null);
  readonly projects = signal<{ id: string; name: string }[]>([]);
  readonly fin = signal<P>(null);
  readonly alerts = signal<P>(null);
  readonly appr = signal<P>(null);
  readonly tasks = signal<P>(null);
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
  view(k: Kpi): View { return VIEWS[k.kpiId](k.values || {}); }
  asOfText(iso: string) { const d = new Date(iso); return Number.isNaN(d.getTime()) ? iso : d.toLocaleString('ar-EG', { timeZone: 'Africa/Cairo', hour: '2-digit', minute: '2-digit', day: 'numeric', month: 'numeric' }); }

  ngOnInit() {
    void this.load();
    firstValueFrom(this.http.get<P>('/api/v1/projects')).then((r) => this.projects.set((r.rows || []).map((p: P) => ({ id: p.id, name: p.name || p.code || p.id })))).catch(() => this.projects.set([]));
  }
  /** تقارير القسم (11.3/11.4): اللينك بيظهر لو مؤشرات التقرير راجعة لك (يعني عندك صلاحية مصدره) */
  reportLinks(s: { id: string; kpis: Kpi[] }) {
    const has = (...ids: string[]) => s.kpis.some((k) => ids.includes(k.kpiId) && k.status !== 'deferred');
    const out = REPORTS.filter((r) => r.section === s.id && has(...r.kpis));
    return s.id === 'control' && this.canAudit() ? [...out, AUDIT] : out;
  }
  /** سجل التدقيق: للمدير بس (قرار 11.7؛ القرار على السيرفر) */
  canAudit() { return this.me()?.role === 'admin'; }
  reportQp(project = false) { const f = this.data()?.filter || {}; return Object.fromEntries(Object.entries({ from: f.from, to: f.to, projectId: project ? f.projectId : '' }).filter(([, v]) => v)); }
  reset() { this.f = { from: '', to: '', projectId: '' }; void this.load(); }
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
      const [d, fin, appr, al, tk, lg] = await Promise.all([firstValueFrom(this.http.get<P>('/api/v1/kpis', { params, headers })), soft('/api/v1/reports/finance', fp), soft('/api/v1/reports/approvals'), soft('/api/v1/alerts'),
        soft('/api/v1/my-tasks'), isAdmin ? soft('/api/v1/reports/audit', new HttpParams().set('limit', 14)) : Promise.resolve(null)]);
      this.data.set(d); this.fin.set(fin); this.appr.set(appr); this.alerts.set(al); this.tasks.set(tk); this.log.set(lg); this.f.from = d.filter.from; this.f.to = d.filter.to;
    } catch (err) { this.error.set(errorMessage(err, 'تعذر تحميل المؤشرات')); }
    finally { this.loading.set(false); }
  }
}
