import { HttpClient, HttpParams } from '@angular/common/http';
import { Component, computed, inject, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute } from '@angular/router';
import { firstValueFrom } from 'rxjs';

import { fmtDate } from '../core/legacy-format';
import { printReport, ReportSection } from '../core/print-doc';
import { errorMessage } from '../core/session.service';
import { formatCost } from '../core/money';

/** مبالغ السيرفر نصوص جاهزة — التحويل هنا للعرض بس */
const money = (v: unknown) => formatCost((v ?? 0) as string | number);
const n = (v: unknown) => (Number(v) || 0).toLocaleString('en-US', { maximumFractionDigits: 2 });
const STATUS: Record<string, string> = { present: 'حاضر', absent: 'غائب', late: 'متأخر', half: 'نصف يوم', leave: 'إجازة', holiday: 'عطلة' };

interface Totals { baseDue: string; extras: string; bonus: string; costs: string; due: string; penalty: string; expenses: string; paid: string; opening: string; bal: string }
interface WorkerRow extends Totals { id: string; code: string; name: string; dailyWage: string; days: number; absent: number }
interface Statement {
  supervisor: { id: string; code: string; name: string; dailyWage: string };
  projects: string[]; workerCount: number; days: number;
  workers: Totals; own: Totals & { days: number }; equipment: { cost: string; paid: string; opening: string; bal: string }; openingDate: string; total: Omit<Totals, 'extras'>;
  groups: { project: string; days: number; rows: WorkerRow[]; totals: Totals }[];
  ownLogs: { date: string; status: string; days: number; wage: string; deduction: string; net: string; project: string }[];
  equipmentLogs: { date: string; name: string; code: string; project: string; days: number; hours: number; fuel: number; cost: string }[];
  expenses: { date: string; type: string; amount: string; project: string; notes: string }[];
  costs: { date: string; name: string; item: string; project: string; notes: string; amount: string }[];
  multiSite: { date: string; name: string; sites: string[]; days: number }[];
}
type View = '' | 'workers' | 'own' | 'equipment' | 'expenses' | 'costs';
type Section = ReportSection & { key: View | 'summary' | 'multiSite' };

const WORKER_HEAD = ['العامل', 'الكود', 'اليومية', 'أيام العمل', 'غياب', 'الأجر', 'تكاليف وإضافات', 'خصم', 'مصاريف', 'المدفوع', 'المتبقي'];
/** عمود «أول المدة» بيظهر في «كل المدة» بعد ترحيل الافتتاحي بس */
const withOpen = (head: string[], s: Statement) => (s.openingDate ? [...head.slice(0, -1), 'أول المدة', head[head.length - 1]] : head);
const workerCells = (t: Totals, s: Statement) => [money(t.baseDue), money(t.extras), money(t.penalty), money(t.expenses), money(t.paid), ...(s.openingDate ? [money(t.opening)] : []), money(t.bal)];

/** كل أقسام الكشف (للشاشة والطباعة) حسب «عرض في الكشف» */
function sectionsOf(s: Statement, view: View): Section[] {
  const out: Section[] = [];
  const has = (k: View) => !view || view === k;
  const { workers: w, own: o, equipment: e, total: t } = s;
  if (!view) out.push({
    key: 'summary', title: 'ملخص الحساب', head: ['البند', 'العمال', 'المشرف نفسه', 'المعدات', 'الإجمالي'],
    rows: [
      ...(s.openingDate ? [[`رصيد أول المدة (${fmtDate(s.openingDate)})`, money(w.opening), money(o.opening), money(e.opening), money(t.opening)]] : []),
      ['الأجور (اليوميات / تكلفة التشغيل)', money(w.baseDue), money(o.baseDue), money(e.cost), money(t.baseDue)],
      ['بدلات ومكافآت', money(w.bonus), money(o.bonus), '—', money(t.bonus)],
      ['التكاليف (مستحقة لهم)', money(w.costs), money(o.costs), '—', money(t.costs)],
      ['إجمالي المستحق', money(w.due), money(o.due), money(e.cost), money(t.due)],
      ['(−) خصومات وجزاءات', money(w.penalty), money(o.penalty), '—', money(t.penalty)],
      ['(−) مصاريف', money(w.expenses), money(o.expenses), '—', money(t.expenses)],
      ['(−) المدفوع', money(w.paid), money(o.paid), money(e.paid), money(t.paid)],
    ],
    foot: ['المتبقي', money(w.bal), money(o.bal), money(e.bal), money(t.bal)],
  });
  if (has('costs')) out.push({
    key: 'costs', title: 'التكاليف (المشرف والعمال)', head: ['التاريخ', 'الاسم', 'البند', 'المشروع', 'البيان', 'المبلغ'],
    rows: s.costs.map((c) => [fmtDate(c.date), c.name, c.item || '—', c.project || '—', c.notes, money(c.amount)]),
    foot: ['الإجمالي', '', '', '', '', money(t.costs)],
  });
  if (has('expenses') && (view || s.expenses.length)) out.push({
    key: 'expenses', title: 'مصاريف المشرف', head: ['التاريخ', 'النوع', 'المشروع', 'البيان', 'المبلغ'],
    rows: s.expenses.map((x) => [fmtDate(x.date), x.type || '—', x.project || '—', x.notes, money(x.amount)]),
    foot: ['إجمالي المصاريف', '', '', '', money(o.expenses)],
  });
  if (has('equipment')) out.push({
    key: 'equipment', title: 'يومية المعدات التابعة للمشرف', head: ['التاريخ', 'المعدة', 'الكود', 'المشروع', 'أيام', 'ساعات', 'وقود (ل)', 'تكلفة اليوم'],
    rows: s.equipmentLogs.map((l) => [fmtDate(l.date), l.name, l.code, l.project || '—', n(l.days), n(l.hours), n(l.fuel), money(l.cost)]),
    foot: ['إجمالي تكلفة المعدات', '', '', '', '', '', '', money(e.cost)],
  });
  if (has('own')) out.push({
    key: 'own', title: 'حساب المشرف نفسه', head: withOpen(['المشرف', 'الكود', 'اليومية', 'أيام العمل', 'الأجر', 'تكاليف وإضافات', 'خصم', 'مصاريف', 'المدفوع', 'المتبقي'], s),
    rows: [[s.supervisor.name, s.supervisor.code, money(s.supervisor.dailyWage), n(o.days), ...workerCells(o, s)]],
  });
  if (has('workers')) {
    for (const g of s.groups) out.push({
      key: 'workers', title: `📍 عمال ${g.project} — ${n(g.days)} يوم · ${n(g.rows.length)} عامل`, head: withOpen(WORKER_HEAD, s),
      rows: g.rows.map((r) => [r.name, r.code, money(r.dailyWage), n(r.days), n(r.absent), ...workerCells(r, s)]),
      foot: [`إجمالي ${g.project}`, '', '', '', '', ...workerCells(g.totals, s)],
    });
    out.push({ key: 'workers', title: 'الإجمالي العام للعمال', head: withOpen(['', 'الأجر', 'تكاليف وإضافات', 'خصم', 'مصاريف', 'المدفوع', 'المتبقي'], s), rows: [['كل العمال', ...workerCells(w, s)]] });
  }
  // زي القديمة: التنبيه آخر الكشف، في عرض «الكل» بس
  if (!view && s.multiSite?.length) out.push({
    key: 'multiSite', title: '⚑ تنبيه: تواجد في أكثر من موقع في نفس اليوم', head: ['اليوم', 'الاسم', 'المواقع', 'عدد المواقع', 'الأيام المحسوبة'],
    rows: s.multiSite.map((m) => [fmtDate(m.date), m.name, m.sites.join(' + '), n(m.sites.length), n(m.days)]),
  });
  return out;
}

/** كروت الكشف — تتغير مع نوع العرض */
function cardsOf(s: Statement, view: View): [string, string][] {
  const { workers: w, own: o, equipment: e, total: t } = s;
  const openCard = (v: string): [string, string][] => (s.openingDate ? [[money(v), 'رصيد أول المدة']] : []);
  if (view === 'workers') return [[n(s.workerCount), 'عمال تابعين'], [money(w.due), 'مستحق العمال'], [money(w.penalty), 'خصومات وجزاءات'], [money(w.expenses), 'مصاريف'], [money(w.paid), 'المدفوع'], ...openCard(w.opening), [money(w.bal), 'المتبقي']];
  if (view === 'own') return [[n(o.days), 'أيام عمل المشرف'], [money(o.due), 'مستحق المشرف'], [money(o.penalty), 'خصومات وجزاءات'], [money(o.expenses), 'مصاريف'], [money(o.paid), 'المدفوع'], ...openCard(o.opening), [money(o.bal), 'المتبقي']];
  if (view === 'equipment') return [[n(s.equipmentLogs.length), 'يوميات المعدات'], [money(e.cost), 'تكلفة المعدات'], [money(e.paid), 'المدفوع للمعدات'], ...openCard(e.opening), [money(e.bal), 'المتبقي']];
  if (view === 'expenses') return [[n(s.expenses.length), 'عدد المصاريف'], [money(o.expenses), 'مصاريف المشرف'], [money(w.expenses), 'مصاريف العمال'], [money(t.expenses), 'إجمالي المصاريف']];
  if (view === 'costs') return [[n(s.costs.length), 'عدد التكاليف'], [money(t.costs), 'إجمالي التكاليف']];
  return [[n(s.workerCount), 'عمال تابعين'], [n(s.days), 'أيام العمل (عمال + مشرف)'], [money(t.due), 'إجمالي المستحق'], [money(t.penalty), 'خصومات وجزاءات'], [money(t.expenses), 'مصاريف'], [money(t.paid), 'المدفوع'], ...openCard(t.opening), [money(t.bal), 'المتبقي']];
}

/** كشف حساب مشرف (renderSupervisorStatementPage): الأرقام كلها من GET /v1/dues/supervisor-statement */
@Component({
  selector: 'app-supervisor-statement',
  imports: [FormsModule],
  template: `
    <div class="page">
      @if (error()) { <div class="err" role="alert" id="stmtError">{{ error() }}</div> }
      @if (data(); as s) {
        <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;margin-bottom:16px;">
          <div>
            <h2 class="page-title" style="margin:0;">كشف حساب مشرف: {{ s.supervisor.name }}</h2>
            <p class="page-sub" style="margin:4px 0 0;">المستحق (عمال + مشرف + معدات) − الخصومات − المصاريف − المدفوع = المتبقي@if (project) { — مشروع: {{ project }} (الحركات المربوطة بالمشروع بس) }</p>
          </div>
          <div class="btn-row">
            <button type="button" class="btn btn-outline" id="btnPrintSupDays" (click)="printDays()">طباعة كشف أيام</button>
            <button type="button" class="btn btn-outline" id="btnPrintSupStmt" (click)="print()">طباعة كشف الحساب</button>
          </div>
        </div>
        <div class="filters-bar">
          <label style="font-size:13px;">من <input type="date" id="supStmtFrom" class="input" [(ngModel)]="from" (change)="load()"></label>
          <label style="font-size:13px;">إلى <input type="date" id="supStmtTo" class="input" [(ngModel)]="to" (change)="load()"></label>
          <label style="font-size:13px;">عرض في الكشف
            <select id="supStmtShow" class="input" style="min-width:150px;" [ngModel]="view()" (ngModelChange)="view.set($event)">@for (v of views; track v[0]) { <option [value]="v[0]">{{ v[1] }}</option> }</select>
          </label>
          <label style="font-size:13px;">المشروع
            <select id="supStmtProject" class="input" style="min-width:160px;" [(ngModel)]="project" (change)="load()"><option value="">كل المشاريع</option>@for (p of s.projects; track p) { <option [value]="p">{{ p }}</option> }</select>
          </label>
        </div>
        <div class="stats-row" id="supStmtCards" style="margin-bottom:16px;">
          @for (c of cards(); track c[1]) { <div class="stat-card"><div class="num">{{ c[0] }}</div><div class="lbl">{{ c[1] }}</div></div> }
        </div>
        @for (x of sections(); track x.title) {
          <div class="section-title" style="margin-top:18px;">{{ x.title }}</div>
          <div class="table-wrap" style="overflow:auto;"><table class="data-table" [attr.data-sec]="x.key">
            <thead><tr>@for (h of x.head; track $index) { <th>{{ h }}</th> }</tr></thead>
            <tbody>
              @for (r of x.rows; track $index) { <tr>@for (c of r; track $index) { <td>{{ c }}</td> }</tr> }
              @empty { <tr><td [attr.colspan]="x.head.length">لا سجلات</td></tr> }
            </tbody>
            @if (x.foot) { <tfoot><tr>@for (c of x.foot; track $index) { <th>{{ c }}</th> }</tr></tfoot> }
          </table></div>
        }
      } @else if (!error()) { <p>جاري التحميل…</p> }
    </div>`,
})
export class SupervisorStatementPage implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly id = inject(ActivatedRoute).snapshot.paramMap.get('id') || '';
  readonly views: [View, string][] = [['', 'الكل'], ['workers', 'العمال'], ['own', 'المشرف نفسه'], ['equipment', 'المعدات'], ['expenses', 'المصاريف'], ['costs', 'التكاليف']];
  readonly data = signal<Statement | null>(null);
  readonly error = signal('');
  readonly view = signal<View>('');
  from = ''; to = ''; project = '';
  private seq = 0;
  readonly sections = computed(() => { const s = this.data(); return s ? sectionsOf(s, this.view()) : []; });
  readonly cards = computed(() => { const s = this.data(); return s ? cardsOf(s, this.view()) : []; });

  ngOnInit() { void this.load(); }
  async load() {
    const seq = ++this.seq;
    this.error.set('');
    let params = new HttpParams();
    for (const [k, v] of Object.entries({ from: this.from, to: this.to, project: this.project })) if (v) params = params.set(k, v);
    try {
      const r = await firstValueFrom(this.http.get<Statement>(`/api/v1/dues/supervisor-statement/${encodeURIComponent(this.id)}`, { params }));
      if (seq === this.seq) this.data.set(r);
    } catch (e) { if (seq === this.seq) this.error.set(errorMessage(e, 'تعذر تحميل الكشف')); }
  }
  private period() {
    const view = this.views.find((v) => v[0] === this.view());
    return `الفترة: ${this.from ? fmtDate(this.from) : 'الكل'} → ${this.to ? fmtDate(this.to) : 'الكل'}${this.project ? ` — المشروع: ${this.project}` : ''}${this.view() ? ` — العرض: ${view?.[1]}` : ''}`;
  }
  print() {
    const s = this.data(); if (!s) return;
    printReport({ title: `كشف حساب مشرف — ${s.supervisor.name}`, subtitle: this.period(), sections: this.sections() });
  }
  printDays() {
    const s = this.data(); if (!s) return;
    printReport({
      title: `كشف أيام مشرف — ${s.supervisor.name}`, subtitle: this.period(),
      sections: [{
        title: 'تفصيل الأيام', head: ['م', 'التاريخ', 'الموقع / المشروع', 'الحالة', 'الأيام', 'اليومية', 'خصم', 'المستحق'],
        rows: s.ownLogs.map((l, i) => [n(i + 1), fmtDate(l.date), l.project || 'غير محدد', STATUS[l.status] || l.status, n(l.days), money(l.wage), money(l.deduction), money(l.net)]),
        foot: ['الإجمالي', '', '', '', n(s.own.days), '', '', money(s.own.baseDue)],
      }],
    });
  }
}
