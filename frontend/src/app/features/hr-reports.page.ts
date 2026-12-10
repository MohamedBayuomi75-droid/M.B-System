import { HttpClient, HttpParams } from '@angular/common/http';
import { Component, inject, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { firstValueFrom } from 'rxjs';
import { fmtDate } from '../core/legacy-format';
import { legacyUrl } from '../core/page-routes';
import { exportReport } from '../core/report-export';
import { errorMessage } from '../core/session.service';
import { money } from './supplier-extras.shared';

/* eslint-disable @typescript-eslint/no-explicit-any */
type R = any;
const MONTHS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
const SHOW_KIND = new Set(['expenses', 'performance', 'transfers', 'penalties']);
const SHOW_TYPE = new Set(['expenses', 'penalties', 'leaves']);
const SHOW_PROJECT = new Set(['expenses', 'transfers']);
const SHOW_Q = new Set(['expenses', 'performance', 'transfers', 'penalties', 'leaves', 'attendance', 'daily']);
const KINDS = [['', 'كل الفئات'], ['employee', 'موظفين'], ['supervisor', 'مشرفين'], ['worker', 'عمال'], ['driver', 'سائقين'], ['equipment', 'معدات']];
const FULL = ['overview', 'alerts', 'alertsSummary', 'docsmatrix', 'person', 'employees', 'supervisors', 'workers', 'drivers', 'equipment', 'dues'];

/**
 * تقارير الموارد البشرية — 13م.4هـ، DEC-0156 م-2 (ق-4: التقارير بتتحسب في السيرفر). بنفس شكل renderReportsPage (pages-reports.js):
 * الفترة (سنة/شهر أو من-إلى) وتبويبات التقارير التشغيلية بفلاترها، والجداول والإجماليات، وExcel وCSV والطباعة.
 * البيانات من `/api/v1/hr-reports` (نفس السجلات، قراءة بس). تبويبات النظرة العامة والتنبيهات ومصفوفة الأوراق والتقرير الفردي وقوائم الأشخاص
 * الكاملة لسه في «الشاشة الكاملة» القديمة (رابط واضح).
 */
@Component({
  selector: 'app-hr-reports',
  imports: [FormsModule],
  template: `
    <div class="page" id="repPage">
      <div style="display:flex;justify-content:space-between;align-items:flex-start;flex-wrap:wrap;gap:12px;margin-bottom:14px;">
        <div>
          <h2 class="page-title" style="margin:0;">التقارير</h2>
          <p class="page-sub" style="margin:4px 0 0;">تقارير تشغيلية قابلة للطباعة والتصدير — الفترة: <strong id="repPeriod">{{ d()?.period?.label || '—' }}</strong></p>
        </div>
        <div class="btn-row page-header-actions" style="display:flex;gap:8px;align-items:center;">
          <button type="button" class="btn btn-outline btn-sm" id="btnRepXlsx" [disabled]="!d()" (click)="xlsx()">إكسيل</button>
          <button type="button" class="btn btn-outline btn-sm" id="btnRepCsv" [disabled]="!d()" (click)="csv()">CSV</button>
          <button type="button" class="btn btn-primary btn-sm" id="btnRepPrint" (click)="print()">طباعة</button>
        </div>
      </div>
      <div class="filters-bar">
        <label style="font-size:13px;">السنة <input type="number" class="input" id="repYear" style="width:90px;" [(ngModel)]="year" /></label>
        <label style="font-size:13px;">الشهر
          <select class="input" id="repMonth" style="min-width:120px;" [(ngModel)]="month"><option value="0">كل السنة</option>@for (m of months; track $index) { <option [value]="'' + ($index + 1)">{{ m }}</option> }</select>
        </label>
        <label style="font-size:13px;">من <input type="date" class="input" id="repFrom" [(ngModel)]="from" /></label>
        <label style="font-size:13px;">إلى <input type="date" class="input" id="repTo" [(ngModel)]="to" /></label>
        <button type="button" class="btn btn-outline btn-sm" id="btnRepApply" (click)="apply()">تطبيق</button>
        <button type="button" class="btn btn-outline btn-sm" id="btnRepClearDates" (click)="clearDates()">مسح التواريخ</button>
      </div>
      <div class="btn-row" style="flex-wrap:wrap;gap:6px;margin-bottom:16px;" id="repTabs">
        @for (t of tabsList(); track t.id) { <button type="button" class="btn btn-sm rep-tab" [class.btn-primary]="tab === t.id" [class.btn-outline]="tab !== t.id" [attr.data-tab]="t.id" (click)="go(t.id)">{{ t.label }}</button> }
        <a class="btn btn-outline btn-sm" id="repFullLink" [href]="fullUrl" title="النظرة العامة والتنبيهات ومصفوفة الأوراق والتقرير الفردي وقوائم الأشخاص">الشاشة الكاملة (باقي التقارير)</a>
      </div>
      @if (error()) { <div class="alert alert-danger" id="repError">{{ error() }}</div> }
      @if (d(); as d) {
        <div id="repContent">
          <div class="stats-row" style="margin-bottom:14px;">
            @for (s of d.stats; track s.label) { <div class="stat-card"><div class="num rep-stat">{{ s.money ? money(s.value) : s.value }}</div><div class="lbl">{{ s.label }}</div></div> }
          </div>
          @if (showFilters()) {
            <div class="filters-bar" id="repOps">
              @if (showKind) { <select class="input" id="repKind" [(ngModel)]="kind" (ngModelChange)="load()">@for (k of kinds; track k[0]) { <option [value]="k[0]">{{ k[1] }}</option> }</select> }
              @if (showType) { <select class="input" id="repType" [(ngModel)]="type" (ngModelChange)="load()"><option value="">كل الأنواع</option>@for (x of d.options.types; track x) { <option [value]="x">{{ x }}</option> }</select> }
              @if (tab === 'leaves') { <select class="input" id="repStatus" [(ngModel)]="status" (ngModelChange)="load()"><option value="">كل الحالات</option>@for (x of d.options.statuses; track x) { <option [value]="x">{{ x }}</option> }</select> }
              @if (showProject) { <select class="input" id="repProject" [(ngModel)]="project" (ngModelChange)="load()"><option value="">كل المشاريع</option>@for (x of d.options.projects; track x) { <option [value]="x">{{ x }}</option> }</select> }
              @if (showQ) { <input type="search" class="input" id="repQ" placeholder="بحث بالاسم..." [(ngModel)]="q" (keydown.enter)="load()" /> <button type="button" class="btn btn-outline btn-sm" id="repQApply" (click)="load()">بحث</button> }
            </div>
          }
          <div class="table-wrap"><table class="data-table" id="repTable"><thead><tr>@for (c of d.columns; track c.key) { <th>{{ c.label }}</th> }</tr></thead>
            <tbody>
              @for (r of d.rows; track $index) { <tr>@for (c of d.columns; track c.key) { <td>{{ cell(c, r) }}</td> }</tr> }
              @empty { <tr><td [attr.colspan]="d.columns.length">لا نتائج</td></tr> }
            </tbody></table></div>
          @if (d.truncated) { <p class="page-sub" id="repTrunc">معروض أول 300 من {{ d.total }} — ضيّق الفترة أو الفلاتر أو صدّر الكل من الشاشة الكاملة.</p> }
        </div>
      }
    </div>`,
})
export class HrReportsPage implements OnInit {
  private readonly http = inject(HttpClient);
  readonly d = signal<R>(null); readonly error = signal('');
  tab = 'expenses'; year = new Date().getFullYear(); month = '0'; from = ''; to = ''; kind = ''; q = ''; type = ''; project = ''; status = '';
  months = MONTHS; kinds = KINDS; fmtDate = fmtDate; money = money;
  readonly fullUrl = legacyUrl('reports');
  private fallbackTabs = [['expenses', 'المصاريف'], ['leaves', 'الإجازات'], ['performance', 'تقييم الأداء'], ['transfers', 'حركة الموارد'], ['penalties', 'خصومات وجزاءات'], ['attendance', 'حضور الموظفين'], ['daily', 'اليوميات'], ['projects', 'المشاريع'], ['departments', 'الأقسام']].map(([id, label]) => ({ id, label }));
  tabsList() { return this.d()?.tabs ?? this.fallbackTabs; }
  get showKind() { return SHOW_KIND.has(this.tab); } get showType() { return SHOW_TYPE.has(this.tab); } get showProject() { return SHOW_PROJECT.has(this.tab); } get showQ() { return SHOW_Q.has(this.tab); }
  showFilters() { return this.showKind || this.showType || this.showProject || this.showQ || this.tab === 'leaves'; }
  async ngOnInit() { await this.load(); }
  go(t: string) { this.tab = t; this.kind = ''; this.q = ''; this.type = ''; this.project = ''; this.status = ''; void this.load(); }
  apply() { void this.load(); }
  clearDates() { this.from = ''; this.to = ''; void this.load(); }
  cell(c: R, r: R) { const v = r[c.key]; if (c.money) return this.money(v); if (c.key === 'date' || c.key === 'from' || c.key === 'to') return v && /^\d{4}-/.test(String(v)) ? fmtDate(v) : (v ?? ''); return v ?? ''; }
  async load() {
    this.error.set('');
    let p = new HttpParams().set('tab', this.tab).set('year', String(this.year || new Date().getFullYear())).set('month', String(Number(this.month) || 0));
    if (this.from && this.to) p = p.set('from', this.from).set('to', this.to);
    for (const [k, v] of [['kind', this.kind], ['q', this.q], ['type', this.type], ['project', this.project], ['status', this.status]]) if (v) p = p.set(k, v);
    try { this.d.set(await firstValueFrom(this.http.get<R>('/api/v1/hr-reports', { params: p }))); }
    catch (err) { this.error.set(errorMessage(err, 'تعذر تحميل التقرير')); }
  }
  private table(): { head: string[]; rows: string[][] } { const d = this.d(); return { head: d.columns.map((c: R) => c.label), rows: d.rows.map((r: R) => d.columns.map((c: R) => String(r[c.key] ?? ''))) }; }
  async xlsx() { const d = this.d(); const t = this.table(); try { await exportReport({ title: `تقرير ${d.label}`, sheet: d.label, file: `تقرير-${d.label}.xlsx`, head: t.head, rows: t.rows, wide: [1, 2] }); } catch (err) { this.error.set(errorMessage(err, 'تعذّر التصدير')); } }
  csv() {
    const d = this.d(); const t = this.table();
    const esc = (s: string) => `"${String(s).replace(/"/g, '""')}"`;
    const body = '﻿' + [t.head, ...t.rows].map((r) => r.map(esc).join(',')).join('\r\n');
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([body], { type: 'text/csv;charset=utf-8' })); a.download = `تقرير-${d.label}.csv`; a.click(); URL.revokeObjectURL(a.href);
  }
  print() { window.print(); }
}
export const HR_REPORT_FULL_TABS = FULL;
