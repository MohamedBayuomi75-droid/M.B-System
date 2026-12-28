import { HttpClient, HttpParams } from '@angular/common/http';
import { fmtDate } from '../core/legacy-format';
import { Component, inject, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { exportReport, xn } from '../core/report-export';
import { errorMessage } from '../core/session.service';
import { formatMoney } from '../core/money';
import { DayPipe } from '../core/display.pipes';

/* eslint-disable @typescript-eslint/no-explicit-any */
type P = any;
const num = (n: unknown) => (Number(n) || 0).toLocaleString('en-US');
const money = (n: unknown) => formatMoney(n as string | number);
const BUCKET: Record<string, string> = { d0_30: '0–30 يوم', d31_60: '31–60 يوم', d61_90: '61–90 يوم', d90p: 'أكتر من 90 يوم' };

/**
 * تقرير الموردين (11.4، DEC-0150): لكل مورد — الرصيد (F-05) والفرق عن الطريقة القديمة، وأعمار الفواتير المفتوحة (من تاريخ الفاتورة)،
 * وفواتير ومدفوعات الفترة. الأرقام من `GET /api/v1/reports/suppliers` (نفس قواعد مؤشرات اللوحة K-09…K-11). التصدير Excel والطباعة (د-10).
 */
@Component({
  selector: 'app-suppliers-report',
  imports: [FormsModule, RouterLink, DayPipe],
  template: `
    <div class="page">
    <div class="page-header">
      <div><h2 class="page-title">📄 تقرير الموردين</h2>
        <p class="page-sub">الأرصدة وأعمار المستحقات وحركة الفترة — الإجمالي = <a routerLink="/dashboard">مركز المتابعة</a></p></div>
      <div class="page-header-actions no-print" style="display:flex;gap:6px;">
        <button type="button" class="btn btn-outline btn-sm" id="srExport" (click)="exportXlsx()" [disabled]="!r()">⬇️ Excel</button>
        <button type="button" class="btn btn-outline btn-sm" id="srPrint" (click)="print()" [disabled]="!r()">🖨️ طباعة</button>
      </div>
    </div>
    <div class="filters no-print" style="display:flex;gap:10px;flex-wrap:wrap;align-items:flex-end;margin-bottom:12px;">
      <label style="font-size:13px;">من <input id="srFrom" class="input" type="date" [(ngModel)]="f.from"></label>
      <label style="font-size:13px;">لحد <input id="srTo" class="input" type="date" [(ngModel)]="f.to"></label>
      <label style="font-size:13px;"><input type="checkbox" id="srOpenOnly" [(ngModel)]="openOnly"> اللي عليهم مستحقات بس</label>
      <button type="button" class="btn btn-primary btn-sm" id="srApply" (click)="load()">تطبيق</button>
    </div>
    @if (error()) { <div class="alert alert-danger" id="srError">{{ error() }}</div> }
    @if (r(); as d) {
      <p style="font-size:12px;color:#666;margin:0 0 8px;" id="srFilter">الفواتير والمدفوعات «في الفترة»: {{ d.filter.from | day }} ← {{ d.filter.to | day }} · الأرصدة والأعمار لحد النهارده ({{ d.today }})</p>
      <div class="stats-row" id="srCards" style="display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:10px;margin-bottom:12px;">
        @if (d.can.balances) {
          <div class="stat-card" data-k="balance"><div class="num">{{ money(d.totals.balance) }}</div><div class="lbl">أرصدة الموردين · {{ num(d.totals.withBalance) }} مورد</div></div>
          <div class="stat-card" data-k="differs" [class.debt]="d.totals.differs > 0"><div class="num">{{ num(d.totals.differs) }}</div><div class="lbl">رصيد مختلف عن الطريقة القديمة</div></div>
        }
        @if (d.can.invoices) {
          @for (b of d.buckets; track b.key) { <div class="stat-card" [attr.data-k]="b.key" [class.debt]="b.key === 'd90p' && +d.totals.aging[b.key] > 0"><div class="num">{{ money(d.totals.aging[b.key]) }}</div><div class="lbl">مستحق {{ BUCKET[b.key] }}</div></div> }
          <div class="stat-card" data-k="invoicesNet"><div class="num">{{ money(d.totals.invoicesNet) }}</div><div class="lbl">فواتير الفترة · {{ num(d.totals.invoices) }}</div></div>
        }
        @if (d.can.payments) { <div class="stat-card" data-k="paid"><div class="num">{{ money(d.totals.paid) }}</div><div class="lbl">مدفوعات الفترة · {{ num(d.totals.payments) }}</div></div> }
      </div>
      <div class="table-wrap">
        <table class="data-table" id="srTable">
          <thead><tr>
            <th>المورد</th>
            @if (d.can.balances) { <th>الرصيد</th> }
            @if (d.can.invoices) { @for (b of d.buckets; track b.key) { <th>{{ BUCKET[b.key] }}</th> } <th>المستحق</th><th>أقدم فاتورة (يوم)</th><th>فواتير الفترة</th> }
            @if (d.can.payments) { <th>مدفوعات الفترة</th> }
          </tr></thead>
          <tbody>
            @for (x of shown(); track x.supplierId) {
              <tr [attr.data-id]="x.supplierId" [attr.data-differs]="x.differs">
                <td>{{ x.name }}@if (x.differs) { <span class="badge badge-warn" title="الرصيد بالطريقة القديمة {{ money(x.legacyBalance) }}">فرق</span> }</td>
                @if (d.can.balances) { <td>{{ money(x.balance) }}</td> }
                @if (d.can.invoices) {
                  @for (b of d.buckets; track b.key) { <td [style.color]="b.key === 'd90p' && +x.aging[b.key] > 0 ? '#c62828' : null">{{ money(x.aging[b.key]) }}</td> }
                  <td>{{ money(x.openTotal) }}</td><td>{{ x.oldestDays === null ? '—' : num(x.oldestDays) }}</td><td>{{ money(x.invoicesNet) }} ({{ num(x.invoices) }})</td>
                }
                @if (d.can.payments) { <td>{{ money(x.paid) }} ({{ num(x.payments) }})</td> }
              </tr>
            } @empty { <tr><td colspan="12" class="empty">مفيش موردين</td></tr> }
          </tbody>
          <tfoot><tr>
            <th>الإجمالي ({{ num(shown().length) }})</th>
            @if (d.can.balances) { <th>{{ money(d.totals.balance) }}</th> }
            @if (d.can.invoices) { @for (b of d.buckets; track b.key) { <th>{{ money(d.totals.aging[b.key]) }}</th> } <th>{{ money(d.totals.openTotal) }}</th><th></th><th>{{ money(d.totals.invoicesNet) }}</th> }
            @if (d.can.payments) { <th>{{ money(d.totals.paid) }}</th> }
          </tr></tfoot>
        </table>
      </div>
      <p style="font-size:11px;color:#999;">العمر من تاريخ الفاتورة لحد النهارده. الإجمالي لكل الموردين، و«اللي عليهم مستحقات بس» بتخفي الصفوف من الجدول والملف بس.</p>
    } @else if (!error()) { <p>جاري التحميل…</p> }
    </div>`,
})
export class SuppliersReportPage implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly route = inject(ActivatedRoute);
  readonly r = signal<P>(null);
  readonly error = signal('');
  f = { from: '', to: '' };
  openOnly = false;
  num = num; money = money; BUCKET = BUCKET;

  shown() { const d = this.r(); return d ? (this.openOnly ? d.rows.filter((x: P) => Number(x.openTotal) > 0 || Number(x.balance) > 0) : d.rows) : []; }
  ngOnInit() { const q = this.route.snapshot.queryParamMap; this.f = { from: q.get('from') || '', to: q.get('to') || '' }; void this.load(); }
  private seq = 0;
  async load() {
    const my = ++this.seq; // رد متأخر من فلتر سابق مايكتبش فوق الأحدث
    this.error.set('');
    let params = new HttpParams();
    for (const [k, v] of Object.entries(this.f)) if (v) params = params.set(k, v);
    try { const d = await firstValueFrom(this.http.get<P>('/api/v1/reports/suppliers', { params })); if (my !== this.seq) return; this.r.set(d); this.f = { from: d.filter.from, to: d.filter.to }; }
    catch (err) { if (my !== this.seq) return; this.r.set(null); this.error.set(errorMessage(err, 'تعذر تحميل التقرير')); }
  }
  print() { window.print(); }
  async exportXlsx() {
    const d = this.r(); if (!d) return;
    try {
      const head = ['المورد'];
      if (d.can.balances) head.push('الرصيد', 'فيه فرق');
      if (d.can.invoices) head.push(...d.buckets.map((b: P) => BUCKET[b.key]), 'المستحق', 'فواتير مفتوحة', 'أقدم فاتورة (يوم)', 'عدد فواتير الفترة', 'صافي فواتير الفترة');
      if (d.can.payments) head.push('عدد مدفوعات الفترة', 'مدفوعات الفترة');
      const line = (x: P, total: boolean) => {
        const r: unknown[] = [total ? 'الإجمالي' : x.name];
        if (d.can.balances) r.push(xn(x.balance), total ? x.differs : x.differs ? 'نعم' : '');
        if (d.can.invoices) r.push(...d.buckets.map((b: P) => xn(x.aging[b.key])), xn(x.openTotal), x.openInvoices, total ? '' : xn(x.oldestDays), x.invoices, xn(x.invoicesNet));
        if (d.can.payments) r.push(x.payments, xn(x.paid));
        return r;
      };
      await exportReport({ title: `تقرير الموردين — الفترة ${fmtDate(d.filter.from)} ← ${fmtDate(d.filter.to)} — الأرصدة والأعمار لحد ${d.today} — اتحسب ${d.asOf}`, sheet: 'الموردين',
        file: `suppliers-report-${d.filter.from}-${d.filter.to}.xlsx`, head, rows: this.shown().map((x: P) => line(x, false)), total: line(d.totals, true), wide: [0] });
    } catch (err) { this.error.set(errorMessage(err, 'تعذّر التصدير')); }
  }
}
