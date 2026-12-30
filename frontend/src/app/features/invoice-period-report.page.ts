import { HttpClient, HttpParams } from '@angular/common/http';
import { Component, computed, inject, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { exportReport, xn } from '../core/report-export';
import { errorMessage } from '../core/session.service';
import { EXPORT_HEAD, exportRow, InvTableComponent, money, MONTHS, num, PAGE, QUARTERS, SORTS, STATUS } from './supplier-extras.shared';

/* eslint-disable @typescript-eslint/no-explicit-any */
type R = any;
const EMPTY = { q: '', supplierId: '', month: '', category: '', project: '', kind: '', status: '', withheld: '', min: '', max: '', sort: '' };

/**
 * إشعارات الخصم (ledger.quarterly) والتقارير الدورية (ledger.reports) — 13م.3، DEC-0156 م-3، بنفس شكل الواجهة القديمة:
 * renderer/modules/ledger/pages-quarterly.js (renderQuarterlyPage) و pages-reports.js (lgRenderReportsPage).
 * الأرقام من `GET /api/v1/supplier-reports/withholding|periodic`. ق-1: مبلغ الإشعار بعد طرح المرتجعات المربوطة.
 * التصدير Excel للنتايج الظاهرة (القديمة: «تصدير إشعارات PDF» للإشعارات، و Excel للتقارير).
 */
@Component({
  selector: 'app-invoice-period-report',
  imports: [FormsModule, InvTableComponent],
  template: `
    <div class="page">
    <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;margin-bottom:14px;">
      <div><h2 class="page-title" style="margin:0;">{{ notice ? 'تقرير إشعارات الخصم' : 'تقارير الموردين' }}</h2>
      <p class="page-sub" style="margin:4px 0 0;">{{ notice ? 'اختر السنة ثم الربع أو السنة كاملة لعرض الفواتير الخاضعة للخصم — التصدير يعتمد على النتائج الظاهرة أمامك (بحث / فترة)' : 'توزيع كل الفواتير على أرباع السنة حسب تاريخ كل فاتورة، مع إمكانية عرض فواتير سنة كاملة وتصديرها إلى Excel' }}</p></div>
      <div class="btn-row page-header-actions">
        <button type="button" class="btn btn-gold" id="rpExport" title="النتائج الظاهرة" (click)="exportXlsx()">تصدير Excel</button>
        <button type="button" class="btn btn-outline" id="rpPrint" (click)="print()">🖨️ طباعة / PDF</button>
      </div>
    </div>
    <div class="tk-tabs" id="rpPeriods" role="tablist" aria-label="الفترة">
      @for (p of quarters; track p.key) { <button type="button" role="tab" [class.on]="p.key === period" [attr.aria-selected]="p.key === period" [attr.data-period]="p.key" [title]="p.key === 'ALL' ? '' : p.months" (click)="period = p.key; reload()">{{ p.label }}</button> }
    </div>
    <div class="filters-row flt-grid" id="rpFilters">
      <div class="field" [class.flt-3]="notice" [class.flt-2]="!notice"><label for="rpSearch">بحث</label><input id="rpSearch" [(ngModel)]="f.q" (keyup.enter)="reload()" (change)="reload()" placeholder="مورد، رقم ضريبي، رقم فاتورة، بيان..." title="كلمات متعددة = كلها مطلوبة" /></div>
      <div class="field"><label>المورد</label><select id="rpSupplier" [(ngModel)]="f.supplierId" (ngModelChange)="reload()"><option value="">كل الموردين</option>@for (s of r()?.options?.suppliers ?? []; track s.id) { <option [value]="s.id">{{ s.name }}</option> }</select></div>
      <div class="field"><label>التصنيف</label><select id="rpCategory" [(ngModel)]="f.category" (ngModelChange)="reload()"><option value="">كل التصنيفات</option>@for (c of r()?.options?.categories ?? []; track c) { <option [value]="c">{{ c }}</option> }</select></div>
      <div class="field"><label>المشروع</label><select id="rpProject" [(ngModel)]="f.project" (ngModelChange)="reload()"><option value="">كل المشاريع</option>@for (c of r()?.options?.projects ?? []; track c) { <option [value]="c">{{ c }}</option> }</select></div>
      @if (!notice) {
        <div class="field"><label>النوع</label><select id="rpKind" [(ngModel)]="f.kind" (ngModelChange)="reload()"><option value="">فواتير ومرتجعات</option><option value="invoice">فواتير فقط</option><option value="return">مرتجعات فقط</option></select></div>
        <div class="field"><label>الحالة</label><select id="rpStatus" [(ngModel)]="f.status" (ngModelChange)="reload()">@for (s of statuses; track s[0]) { <option [value]="s[0]">{{ s[1] }}</option> }</select></div>
        <div class="field"><label>الخصم</label><select id="rpWithheld" [(ngModel)]="f.withheld" (ngModelChange)="reload()"><option value="">الكل</option><option value="yes">عليها خصم</option><option value="no">بدون خصم</option></select></div>
      }
      <div class="field"><label>السنة</label><select id="rpYear" [(ngModel)]="year" (ngModelChange)="reload()">@for (y of r()?.years ?? []; track y) { <option [ngValue]="y">{{ y }}</option> }</select></div>
      <div class="field"><label>الشهر</label><select id="rpMonth" [(ngModel)]="f.month" (ngModelChange)="reload()"><option value="">كل الشهور</option>@for (m of months; track $index) { <option [value]="pad($index + 1)">{{ m }}</option> }</select></div>
      <div class="field"><label>من تاريخ</label><input type="date" id="rpFrom" [(ngModel)]="from" (change)="reload()"></div>
      <div class="field"><label>إلى تاريخ</label><input type="date" id="rpTo" [(ngModel)]="to" (change)="reload()"></div>
      <div class="field"><label>الصافي من</label><input id="rpMin" inputmode="decimal" [(ngModel)]="f.min" (change)="reload()"></div>
      <div class="field"><label>الصافي إلى</label><input id="rpMax" inputmode="decimal" [(ngModel)]="f.max" (change)="reload()"></div>
      <div class="field" [class.flt-2]="notice"><label>الترتيب</label><select id="rpSort" [(ngModel)]="f.sort" (ngModelChange)="reload()">@for (s of sorts; track s[0]) { <option [value]="s[0]">{{ s[1] }}</option> }</select></div>
      <button type="button" class="btn btn-outline" [class.flt-2]="notice" id="rpReset" (click)="reset()">مسح الفلاتر</button>
    </div>
    @if (error()) { <div class="alert alert-danger" id="rpError">{{ error() }}</div> }
    @if (r(); as d) {
      @if (notice) {
        <div class="stats-row" id="rpStats" style="grid-template-columns:repeat(3,1fr);margin-top:14px;">
          <div class="stat-card"><div class="num" data-stat="count">{{ num(d.totals.count) }}</div><div class="lbl">عدد الفواتير الخاضعة للخصم</div></div>
          <div class="stat-card"><div class="num" data-stat="base">{{ money(d.totals.base ?? 0) }} ج.م</div><div class="lbl">إجمالي قيمة الفواتير</div></div>
          <div class="stat-card debt"><div class="num" data-stat="withheld">{{ money(d.totals.withheld ?? 0) }} ج.م</div><div class="lbl">إجمالي المبلغ المخصوم</div></div>
        </div>
        @if (d.hasPostReturn) { <p id="rpPostReturn" style="font-size:12px;color:var(--ink-soft);margin:8px 0 0;">ℹ️ الإجماليين فوق مخصوم منهم قيمة أي مرتجعات جزئية مرتبطة بفواتير الفترة دي — عمودي «أساس/مخصوم الإشعار» بيوضحوا المبلغ بعد المرتجع.</p> }
      } @else {
        <div class="stats-row" id="rpStats" style="grid-template-columns:repeat(5,1fr);margin-top:14px;">
          <div class="stat-card"><div class="num" data-stat="count">{{ num(d.totals.count) }}</div><div class="lbl">عدد الفواتير</div></div>
          <div class="stat-card"><div class="num" data-stat="base">{{ money(d.totals.base) }}</div><div class="lbl">إجمالي القيمة</div></div>
          <div class="stat-card"><div class="num" data-stat="vat">{{ money(d.totals.vat) }}</div><div class="lbl">إجمالي الضريبة</div></div>
          <div class="stat-card debt"><div class="num" data-stat="withheld">{{ money(d.totals.withheld) }}</div><div class="lbl">إجمالي المخصوم</div></div>
          <div class="stat-card"><div class="num" data-stat="net">{{ money(d.totals.net) }}</div><div class="lbl">إجمالي الصافي (بعد خصم المرتجعات)</div></div>
        </div>
      }
      <app-inv-table tableId="rpTable" [rows]="pageRows()" [notice]="notice" [empty]="emptyMsg()" />
      @if (pages() > 1) {
        <div class="pager" id="rpPager" style="display:flex;gap:6px;align-items:center;justify-content:center;margin-top:10px;">
          <button type="button" class="btn btn-outline btn-sm" [disabled]="page() <= 1" (click)="page.set(page() - 1)">السابق</button>
          <span>{{ num(page()) }} / {{ num(pages()) }}</span>
          <button type="button" class="btn btn-outline btn-sm" [disabled]="page() >= pages()" (click)="page.set(page() + 1)">التالي</button>
        </div>
      }
      @if (!notice) {
        <div class="ast-summary" style="margin-top:12px;">
          <div class="box"><div class="v">{{ money(d.totals.base) }}</div><div class="l">إجمالي القيمة</div></div>
          <div class="box"><div class="v">{{ money(d.totals.withheld) }}</div><div class="l">إجمالي المخصوم</div></div>
          <div class="box"><div class="v">{{ money(d.totals.net) }}</div><div class="l">إجمالي الصافي</div></div>
        </div>
      }
    } @else if (!error()) { <p>جاري التحميل…</p> }
    </div>`,
})
export class InvoicePeriodReportPage implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly route = inject(ActivatedRoute);
  readonly notice = this.route.snapshot.data['kind'] === 'withholding';
  readonly r = signal<R>(null);
  readonly error = signal('');
  readonly page = signal(1);
  year: number | null = null;
  period = 'Q1';
  from = ''; to = '';
  f = { ...EMPTY, sort: '' };
  quarters = QUARTERS; months = MONTHS; statuses = STATUS; sorts = SORTS; money = money; num = num;
  readonly pages = computed(() => Math.max(1, Math.ceil((this.r()?.rows?.length ?? 0) / PAGE)));
  readonly pageRows = computed(() => (this.r()?.rows ?? []).slice((this.page() - 1) * PAGE, this.page() * PAGE));
  pad = (n: number) => String(n).padStart(2, '0');

  ngOnInit() { this.f.sort = this.notice ? 'old' : 'new'; void this.reload(); }
  active() { return Object.entries(this.f).filter(([k, v]) => v && !(k === 'sort' && v === (this.notice ? 'old' : 'new'))).length; }
  reset() { this.from = ''; this.to = ''; this.f = { ...EMPTY, sort: this.notice ? 'old' : 'new' }; void this.reload(); }
  emptyMsg() {
    const q = QUARTERS.find((x) => x.key === this.period);
    const label = q?.key === 'ALL' ? `السنة ${this.r()?.year ?? ''}` : `${q?.label ?? ''} ${this.r()?.year ?? ''}`;
    return (this.notice ? `لا توجد فواتير خصم في ${label}` : 'لا توجد فواتير في هذه الفترة') + (this.active() ? ' — تأكد من الفلاتر أو اضغط «مسح الفلاتر»' : '');
  }
  private seq = 0;
  async reload() {
    const my = ++this.seq; // رد متأخر من فلتر سابق مايكتبش فوق الأحدث
    this.error.set('');
    let p = new HttpParams().set('period', this.period);
    if (this.year) p = p.set('year', String(this.year));
    if (this.from) p = p.set('from', this.from);
    if (this.to) p = p.set('to', this.to);
    for (const [k, v] of Object.entries(this.f)) if (v && (!this.notice || !['kind', 'status', 'withheld'].includes(k))) p = p.set(k, v);
    try {
      const d = await firstValueFrom(this.http.get<R>(`/api/v1/supplier-reports/${this.notice ? 'withholding' : 'periodic'}`, { params: p }));
      if (my !== this.seq) return;
      this.year = d.year; this.period = d.period; this.r.set(d); this.page.set(1);
    } catch (err) { if (my !== this.seq) return; this.r.set(null); this.error.set(errorMessage(err, 'تعذر تحميل التقرير')); }
  }
  print() { window.print(); }
  async exportXlsx() {
    const d = this.r(); if (!d) return;
    if (!d.rows.length) { this.error.set(this.notice ? 'لا توجد فواتير خصم ظاهرة للتصدير' : 'لا فواتير مطابقة للفترة الظاهرة'); return; }
    const head = this.notice ? [...EXPORT_HEAD, 'أساس الإشعار', 'مخصوم الإشعار'] : EXPORT_HEAD;
    const rows = d.rows.map((x: R) => (this.notice ? [...exportRow(x, xn), xn(x.noticeBase), xn(x.noticeWithheld)] : exportRow(x, xn)));
    try {
      await exportReport({ title: `${this.notice ? 'إشعارات الخصم' : 'تقرير الفواتير'} — ${d.year} ${QUARTERS.find((q) => q.key === d.period)?.label ?? ''}`, sheet: this.notice ? 'إشعارات الخصم' : 'التقرير',
        file: `${this.notice ? 'إشعارات-الخصم' : 'تقرير-فواتير'}-${d.year}-${d.period}.xlsx`, head, rows, wide: [4] });
    } catch (err) { this.error.set(errorMessage(err, 'تعذّر التصدير')); }
  }
}
