import { HttpClient, HttpParams } from '@angular/common/http';
import { Component, computed, inject, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { DayPipe } from '../core/display.pipes';

import { fmtDate } from '../core/legacy-format';
import { printReport, ReportSection } from '../core/print-doc';
import { buildRows, exportReport } from '../core/report-export';
import { errorMessage, SessionService } from '../core/session.service';
import { ProjectPath, ProjectPathTrackComponent } from './project-path-track.component';
import { formatCost } from '../core/money';

/** مبالغ السيرفر نصوص — التحويل هنا للعرض بس */
const money = (v: unknown) => formatCost((v ?? 0) as string | number);
const n = (v: unknown) => (Number(v) || 0).toLocaleString('en-US', { maximumFractionDigits: 2 });
/** جمع مبالغ من غير أرقام عشرية عائمة: بوحدات من ست خانات */
export function addMoney(xs: (string | null | undefined)[]): string {
  let total = 0n;
  for (const x of xs) {
    const [int, frac = ''] = String(x || '0').replace('-', '').split('.');
    const v = BigInt(int || '0') * 1000000n + BigInt(frac.padEnd(6, '0').slice(0, 6));
    total += String(x).startsWith('-') ? -v : v;
  }
  const a = total < 0n ? -total : total;
  const frac = String(a % 1000000n).padStart(6, '0').replace(/0+$/, '');
  return `${total < 0n ? '-' : ''}${a / 1000000n}${frac ? `.${frac}` : ''}`;
}

const TYPES: Record<string, string> = { labor: 'يوميات عمالة', equip: 'يوميات معدات', fuel: 'وقود', maint: 'صيانة', expense: 'مصروفات', cost: 'تكاليف', daily: 'يومية مشروع', subcontract: 'مقاولو الباطن', supplier: 'فواتير موردين', warehouse: 'صرف مخازن' };
const KINDS: Record<string, string> = { worker: 'عامل', supervisor: 'مشرف', driver: 'سائق', employee: 'موظف', equipment: 'معدة' };
const STATUS: Record<string, string> = { present: 'حاضر', absent: 'غائب', late: 'متأخر', half: 'نصف يوم', leave: 'إجازة', holiday: 'عطلة' };
const BUDGET: Record<string, string> = { ok: '🟢 تحت الميزانية', warn: '🟡 قريب من الميزانية', over: '🔴 تجاوز الميزانية' };

interface Row { date: string; type: string; who: string; kind: string; status?: string; days?: number; hours?: number; note: string; amount: string }
interface Person { kind: string; id: string; name: string; code: string; join: string; leave: string; current: boolean; days: number; absent: number; labor: string | null; costs: string | null; advances: string | null }
interface Details {
  project: { id: string; code: string; name: string; customerName: string; location: string; contractNo: string; start: string; end: string; notes: string };
  can: { costs: boolean };
  totals: Record<'labor' | 'equip' | 'fuel' | 'maint' | 'expenses' | 'costs' | 'suppliers' | 'warehouse' | 'total', string> & { pendingDailies: number } | null;
  collected: string | null; netCollected: string | null; ledger: Row[] | null; advances: Row[] | null;
  people: Person[];
  engineers: { id: string; name: string; code: string; title: string; since: string }[];
  equipment: { id: string; name: string; code: string; join: string; current: boolean; days: number; cost: string | null }[];
}
/** نفس صف «تقرير المشاريع» (= مؤشرات الداشبورد K-02…K-07) */
interface Head { stage: string; progress: number | null; lateSteps: number; value: string | null; costTotal: string | null; budget: string | null; budgetUse: number | null; budgetState: string | null; estProfit: string | null }

const date = (d: string) => (d ? fmtDate(d) : '—');
const detail = (r: Row) => [r.type === 'labor' ? `${STATUS[r.status || ''] || r.status} — ${n(r.days)} يوم` : '', r.type === 'equip' ? [r.days ? `${n(r.days)} يوم` : '', r.hours ? `${n(r.hours)} ساعة` : ''].filter(Boolean).join(' ') : '', r.note].filter(Boolean).join(' — ');

const EXPORT_HEAD = ['التاريخ', 'النوع', 'الاسم / المعدة', 'التفاصيل', 'المبلغ'];
/** خلية بتبدأ بعلامة معادلة بتتسبق بـ ' عشان مايتنفذش منها حاجة في Excel (المبالغ السالبة مستثناة) */
export const csvText = (rows: string[][]) => rows.map((r) => r.map((v) => '"' + (/^[=+@\t\r]|^-(?!\d)/.test(v) ? "'" + v : v).replace(/"/g, '""') + '"').join(',')).join('\r\n');
/** «النتيجة» زي جدول الربحية القديم */
const verdict = (v: string | null) => (v === null ? '—' : v.startsWith('-') ? '❌ خسارة' : /^0(\.0+)?$/.test(v) ? '➖ متعادل' : '✅ رابح');

/** أقسام الصفحة للشاشة والطباعة */
function sectionsOf(d: Details, ledger: Row[]): ReportSection[] {
  const out: ReportSection[] = [];
  const costs = d.can.costs;
  out.push({ title: 'مهندسو المشروع', head: ['الاسم', 'الوظيفة', 'الكود', 'تاريخ الانضمام'], rows: d.engineers.map((e) => [e.name, e.title, e.code, date(e.since)]) });
  const people = (title: string, list: Person[]) => out.push({
    title,
    head: ['الاسم', 'الفئة', 'الكود', 'تاريخ الانضمام', 'آخر يوم', 'أيام العمل', 'غياب', ...(costs ? ['أجور الفترة', 'تكاليف', 'سلف'] : [])],
    rows: list.map((p) => [p.name, KINDS[p.kind] || p.kind, p.code, date(p.join), p.current ? 'على المشروع' : date(p.leave), n(p.days), n(p.absent), ...(costs ? [money(p.labor), money(p.costs), money(p.advances)] : [])]),
    foot: [`الإجمالي (${n(list.length)})`, '', '', '', '', n(list.reduce((a, p) => a + p.days, 0)), '', ...(costs ? [money(addMoney(list.map((p) => p.labor))), money(addMoney(list.map((p) => p.costs))), money(addMoney(list.map((p) => p.advances)))] : [])],
  });
  people('مشرفو المشروع', d.people.filter((p) => p.kind === 'supervisor'));
  people('العمالة', d.people.filter((p) => p.kind !== 'supervisor'));
  out.push({
    title: 'المعدات على المشروع', head: ['المعدة', 'الكود', 'تاريخ الانضمام', 'أيام', ...(costs ? ['التكلفة'] : [])],
    rows: d.equipment.map((e) => [e.name, e.code, date(e.join), n(e.days), ...(costs ? [money(e.cost)] : [])]),
    ...(costs ? { foot: ['إجمالي المعدات', '', '', '', money(addMoney(d.equipment.map((e) => e.cost)))] } : {}),
  });
  if (!costs) return out;
  const movements = (title: string, list: Row[]) => out.push({
    title, head: ['التاريخ', 'الاسم', 'التفاصيل', 'المبلغ'],
    rows: list.map((r) => [date(r.date), r.who || '—', detail(r), money(r.amount)]),
    foot: [`الإجمالي (${n(list.length)})`, '', '', money(addMoney(list.map((r) => r.amount)))],
  });
  const all = d.ledger || [];
  movements('التكاليف', all.filter((r) => r.type === 'cost' || r.type === 'subcontract'));
  movements('المصروفات', all.filter((r) => r.type === 'expense'));
  movements('الموردون', all.filter((r) => r.type === 'supplier'));
  movements('صرف المخازن', all.filter((r) => r.type === 'warehouse'));
  movements('سلف على المشروع (مش ضمن التكلفة)', d.advances || []);
  out.push({
    title: 'دفتر حركات المشروع', head: ['التاريخ', 'النوع', 'الاسم / المعدة', 'التفاصيل', 'المبلغ'],
    rows: ledger.map((r) => [date(r.date), TYPES[r.type] || r.type, r.who || '—', detail(r), money(r.amount)]),
    foot: [`إجمالي الحركات المعروضة (${n(ledger.length)})`, '', '', '', money(addMoney(ledger.map((r) => r.amount)))],
  });
  return out;
}

/** «تفاصيل المشروع»: الأرقام كلها من السيرفر — العناوين من تقرير المشاريع (= الداشبورد)، والدفتر من GET /v1/project-cost/details */
@Component({
  selector: 'app-project-details',
  imports: [FormsModule, RouterLink, ProjectPathTrackComponent, DayPipe],
  template: `
    <div class="page">
      @if (error()) { <div class="err" role="alert" id="pdError">{{ error() }}</div> }
      @if (data(); as d) {
        <div class="pv-hero" id="pdHero">
          <div>
            <h2>{{ d.project.code ? d.project.code + ' — ' : '' }}{{ d.project.name }}</h2>
            <div class="pv-sub" id="pdSub">
              @if (d.project.customerName) { <span>👤 العميل: {{ d.project.customerName }}</span> }
              @if (d.project.location) { <span>📍 {{ d.project.location }}</span> }
              @if (d.project.contractNo) { <span>📄 عقد: {{ d.project.contractNo }}</span> }
              @if (d.project.start) { <span>📅 بداية: {{ day(d.project.start) }}</span> }
              @if (d.project.end) { <span>🏁 نهاية: {{ day(d.project.end) }}</span> }
            </div>
            <div class="pv-badges" style="margin-top:8px;">
              @if (head()?.stage) { <span class="pv-badge">📌 {{ head()!.stage }}</span> }
              @if (budgetLabel()) { <span class="pv-badge">{{ budgetLabel() }}</span> }
            </div>
          </div>
          @if (head()?.budgetUse != null) {
            <div class="pv-budget" id="pdBudget" [class.over]="head()!.budgetState === 'over'">
              <div style="font-size:12.5px;">التكلفة مقابل الميزانية</div>
              <div class="pv-bar"><i [style.width.%]="min(head()!.budgetUse!, 100)"></i></div>
              <div style="font-size:13px;font-weight:800;">{{ budgetLine() }}</div>
            </div>
          }
          <div class="btn-row" style="display:flex;gap:8px;flex-wrap:wrap;">
            @if (d.can.costs) {
              <button type="button" class="btn btn-outline btn-sm" id="btnProjXlsx" (click)="excel()">إكسيل</button>
              <button type="button" class="btn btn-outline btn-sm" id="btnProjCsv" (click)="csv()">CSV</button>
            }
            <button type="button" class="btn btn-outline" id="btnPrintProj" (click)="print()">🖨️ طباعة</button>
            @if (canEdit) { <a class="btn btn-outline" id="btnEditProj" routerLink="/projects" [queryParams]="{ open: d.project.id }">✏️ تعديل المشروع</a> }
          </div>
        </div>
        <div class="pv-section-title">🛣️ مسار المشروع</div>
        <app-project-path-track [projectId]="d.project.id" [canEdit]="canEdit" (changed)="onPath($event)" />
        <div class="pv-section-title">📊 أرقام المشروع</div>
        <div class="stats-row" id="pdHead" style="margin-bottom:12px;">
          @for (c of headCards(); track c[1]) { <div class="stat-card"><div class="num">{{ c[0] }}</div><div class="lbl">{{ c[1] }}</div></div> }
        </div>
        <div class="filters-bar">
          <label style="font-size:13px;">الفترة <select id="pdPreset" class="input" [(ngModel)]="preset" (change)="onPreset()"><option value="all">كل الفترات</option><option value="month">هذا الشهر</option><option value="prevMonth">الشهر السابق</option><option value="year">هذه السنة</option><option value="custom">فترة مخصصة</option></select></label>
          <label style="font-size:13px;">من <input type="date" id="pdFrom" class="input" [(ngModel)]="from" [disabled]="preset !== 'custom'" (change)="load()"></label>
          <label style="font-size:13px;">إلى <input type="date" id="pdTo" class="input" [(ngModel)]="to" [disabled]="preset !== 'custom'" (change)="load()"></label>
          @if (d.can.costs) {
            <input type="search" id="pdQ" class="input" placeholder="بحث في الدفتر: اسم، تفاصيل..." [ngModel]="q()" (ngModelChange)="q.set($event)">
            <select id="pdType" class="input" title="نوع الحركة" [ngModel]="type()" (ngModelChange)="type.set($event)"><option value="">النوع: الكل</option>@for (t of types; track t[0]) { <option [value]="t[0]">{{ t[1] }}</option> }</select>
          }
          <button type="button" class="btn btn-outline btn-sm" id="pdClear" (click)="clear()">مسح الفلاتر</button>
        </div>
        @if (d.totals?.pendingDailies) { <p class="page-sub">فيه {{ d.totals!.pendingDailies }} يومية لسه غير معتمدة.</p> }
        <div class="stats-row" id="pdCards" style="margin-bottom:12px;">
          @for (c of cards(); track c[1]) { <div class="stat-card"><div class="num">{{ c[0] }}</div><div class="lbl">{{ c[1] }}</div></div> }
        </div>
        <div id="pdTimeline" class="project-timeline card" style="margin-bottom:12px;padding:6px 14px;">
          <strong>🕘 الجدول الزمني للمشروع ({{ history().length }})</strong>
          <ul style="margin:4px 0;padding-inline-start:18px;max-height:240px;overflow:auto;font-size:12.5px;">
            @for (h of history(); track h.id) { <li>{{ h.at.slice(0, 10) | day }} — {{ h.action }} — {{ h.label }}@if (h.note) { ({{ h.note }}) } <small>{{ h.user }}</small></li> } @empty { <li>لا توجد أحداث بعد</li> }
          </ul>
        </div>
        @for (x of sections(); track x.title) {
          <div class="section-title" style="margin-top:18px;">{{ x.title }}</div>
          <div class="table-wrap" style="overflow:auto;max-height:460px;"><table class="data-table" [attr.data-sec]="x.title">
            <thead><tr>@for (h of x.head; track $index) { <th>{{ h }}</th> }</tr></thead>
            <tbody>
              @for (r of x.rows; track $index) { <tr>@for (c of r; track $index) { <td>{{ c }}</td> }</tr> }
              @empty { <tr><td [attr.colspan]="x.head.length">لا سجلات</td></tr> }
            </tbody>
            @if (x.foot) { <tfoot><tr>@for (c of x.foot; track $index) { <th>{{ c }}</th> }</tr></tfoot> }
          </table></div>
        }
        @if (profit(); as p) {
          <div class="section-title" style="margin-top:18px;">{{ p.title }}</div>
          <div class="table-wrap"><table class="data-table" id="pdProfit">
            <thead><tr>@for (h of p.head; track h) { <th>{{ h }}</th> }</tr></thead>
            <tbody>@for (r of p.rows; track $index) { <tr>@for (c of r; track $index) { <td>{{ c }}</td> }</tr> }</tbody>
          </table></div>
        }
        @if (d.project.notes) { <p class="page-sub">ملاحظات: {{ d.project.notes }}</p> }
      } @else if (!error()) { <p>جاري التحميل…</p> }
    </div>`,
})
export class ProjectDetailsPage implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly id = inject(ActivatedRoute).snapshot.paramMap.get('id') || '';
  readonly canEdit = inject(SessionService).can('projects', 'edit');
  readonly types = Object.entries(TYPES);
  readonly data = signal<Details | null>(null);
  readonly head = signal<Head | null>(null);
  readonly history = signal<ProjectPath['history']>([]);
  readonly error = signal('');
  readonly q = signal('');
  readonly type = signal('');
  preset = 'all'; from = ''; to = '';
  private seq = 0;
  min = Math.min;

  readonly ledger = computed(() => {
    const q = this.q().trim(), type = this.type();
    return (this.data()?.ledger || []).filter((r) => (!type || r.type === type) && (!q || [r.who, detail(r), TYPES[r.type], KINDS[r.kind]].join(' ').includes(q)));
  });
  readonly sections = computed(() => { const d = this.data(); return d ? sectionsOf(d, this.ledger()) : []; });
  /** أرقام كل المدة: نفس الداشبورد وتقرير المشاريع */
  readonly headCards = computed<[string, string][]>(() => {
    const h = this.head(); if (!h) return [];
    const out: [string, string][] = [[h.progress === null ? '—' : `${n(h.progress)}%`, 'نسبة التنفيذ'], [n(h.lateSteps), 'خطوات متأخرة']];
    if (h.value !== null) out.push([money(h.value), 'قيمة المشروع']);
    if (h.costTotal !== null) out.push([money(h.costTotal), 'التكلفة (كل المدة)'], [h.budget === null ? '—' : money(h.budget), 'الميزانية'],
      [h.budgetUse === null ? '—' : `${n(h.budgetUse)}%`, BUDGET[h.budgetState || ''] || 'استهلاك الميزانية'], [h.estProfit === null ? '—' : money(h.estProfit), 'الربحية التقديرية']);
    return out;
  });
  readonly cards = computed<[string, string][]>(() => {
    const d = this.data(); if (!d) return [];
    const out: [string, string][] = [[n(d.people.length), 'أشخاص'], [n(d.people.reduce((a, p) => a + p.days, 0)), 'أيام العمل (الفترة)']];
    const t = d.totals;
    if (t) out.push([money(t.labor), 'أجور العمالة (الفترة)'], [money(addMoney([t.equip, t.fuel, t.maint])), 'معدات + وقود + صيانة (الفترة)'],
      [money(addMoney([t.expenses, t.costs])), 'مصروفات + تكاليف (الفترة)'], [money(addMoney([t.suppliers, t.warehouse])), 'موردين + مخازن (الفترة)'], [money(t.total), 'إجمالي التكلفة (الفترة)']);
    return out;
  });
  readonly profit = computed<ReportSection | null>(() => {
    const d = this.data(), h = this.head(); if (!d?.can.costs || !h) return null;
    const or = (v: string | null) => (v === null ? '—' : money(v));
    return { title: 'ربحية المشروع (كل المدة)', head: ['البند', 'المبلغ', 'النتيجة'], rows: [
      ['قيمة المشروع', or(h.value), ''], ['المحصّل من العميل', or(d.collected), ''], ['تكلفة المشروع', or(h.costTotal), ''],
      ['صافي التحصيل (المحصّل − التكلفة)', or(d.netCollected), verdict(d.netCollected)], ['الربحية التقديرية (القيمة − التكلفة)', or(h.estProfit), verdict(h.estProfit)],
    ] };
  });
  day = (d: string) => fmtDate(d);
  budgetLabel() { return ({ ok: '🟢 تحت الميزانية', warn: '🟡 قريب من الميزانية', over: '🔴 تجاوز الميزانية' } as Record<string, string>)[this.head()?.budgetState || ''] || ''; }
  budgetLine() { const h = this.head()!; return `${h.costTotal === null ? '—' : money(h.costTotal)} / ${h.budget === null ? '—' : money(h.budget)} (${n(h.budgetUse!)}%)`; }
  readonly subtitle = computed(() => {
    const d = this.data(); if (!d) return '';
    const p = d.project;
    return [this.head()?.stage, p.customerName && `العميل: ${p.customerName}`, p.location, p.contractNo && `عقد: ${p.contractNo}`, p.start && `بداية: ${fmtDate(p.start)}`, p.end && `نهاية: ${fmtDate(p.end)}`].filter(Boolean).join(' · ');
  });

  ngOnInit() {
    void this.load();
    this.loadHead();
  }
  private loadHead() {
    void firstValueFrom(this.http.get<{ rows: Head[] }>('/api/v1/reports/projects', { params: new HttpParams().set('projectId', this.id) })).then((r) => this.head.set(r.rows[0] || null)).catch(() => this.head.set(null));
  }
  private rev = 0;
  /** أول تحميل للمسار بيملا الجدول الزمني بس؛ أي إجراء بعده بيحدّث أرقام التنفيذ كمان */
  onPath(p: ProjectPath) {
    this.history.set(p.history);
    if (this.rev && this.rev !== p.rev) this.loadHead();
    this.rev = p.rev;
  }
  private ledgerRows(): string[][] { return this.ledger().map((r) => [r.date, TYPES[r.type] || r.type, r.who, detail(r), r.amount]); }
  excel() {
    const d = this.data(); if (!d) return;
    const b = buildRows(EXPORT_HEAD, this.ledgerRows(), [4]);
    void exportReport({ title: 'تفاصيل المشروع — ' + d.project.name, sheet: 'دفتر الحركات', file: d.project.name + '.xlsx', head: EXPORT_HEAD, rows: b.rows, wide: [2, 3], decimals: b.decimals }).catch(() => this.error.set('تعذّر التصدير'));
  }
  csv() {
    const d = this.data(); if (!d) return;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['\ufeff' + csvText([EXPORT_HEAD, ...this.ledgerRows()])], { type: 'text/csv;charset=utf-8' }));
    a.download = d.project.name + '.csv'; a.click(); URL.revokeObjectURL(a.href);
  }
  async load() {
    const seq = ++this.seq;
    this.error.set('');
    let params = new HttpParams();
    for (const [k, v] of Object.entries({ from: this.from, to: this.to })) if (v) params = params.set(k, v);
    try {
      const r = await firstValueFrom(this.http.get<Details>(`/api/v1/project-cost/details/${encodeURIComponent(this.id)}`, { params }));
      if (seq === this.seq) this.data.set(r);
    } catch (e) { if (seq === this.seq) this.error.set(errorMessage(e, 'تعذر تحميل تفاصيل المشروع')); }
  }
  onPreset() {
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    const [y, m] = today.split('-').map(Number);
    const iso = (year: number, month: number, day: number) => new Date(Date.UTC(year, month, day)).toISOString().slice(0, 10);
    if (this.preset === 'custom') return;
    const range: Record<string, [string, string]> = { all: ['', ''], month: [iso(y, m - 1, 1), iso(y, m, 0)], prevMonth: [iso(y, m - 2, 1), iso(y, m - 1, 0)], year: [`${y}-01-01`, `${y}-12-31`] };
    [this.from, this.to] = range[this.preset];
    void this.load();
  }
  clear() { this.q.set(''); this.type.set(''); this.preset = 'all'; this.onPreset(); }
  print() {
    const d = this.data(); if (!d) return;
    const head: ReportSection[] = this.headCards().length ? [{ title: 'ملخص (كل المدة)', head: ['البند', 'القيمة'], rows: this.headCards().map((c) => [c[1], c[0]]) }] : [];
    const profit = this.profit();
    printReport({
      title: `تفاصيل المشروع — ${d.project.name}`,
      subtitle: `الفترة: ${this.from ? fmtDate(this.from) : 'كل الفترات'}${this.to ? ` → ${fmtDate(this.to)}` : ''}`,
      sections: [...head, ...this.sections(), ...(profit ? [profit] : [])],
    });
  }
}
