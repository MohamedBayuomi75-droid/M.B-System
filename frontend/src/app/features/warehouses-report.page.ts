import { HttpClient, HttpParams } from '@angular/common/http';
import { fmtDate } from '../core/legacy-format';
import { Component, inject, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { exportReport } from '../core/report-export';
import { errorMessage } from '../core/session.service';
import { DayPipe } from '../core/display.pipes';

/* eslint-disable @typescript-eslint/no-explicit-any */
type P = any;
const qty = (n: unknown) => (n === null || n === undefined ? '—' : (Number(n) || 0).toLocaleString('en-US', { maximumFractionDigits: 3 }));

/**
 * تقرير المخازن (11.4، DEC-0150): لكل صنف — حركة الفترة (أول المدة، والوارد، والمنصرف، والتسويات، والتحويلات، وآخر المدة)، والرصيد الحالي
 * والمحجوز والمتاح، والحد الأدنى والعجز. كل المخازن أو مخزن واحد. الأرقام من `GET /api/v1/reports/warehouses` (نفس قواعد K-12 ورصيد B-50).
 * القيمة مؤجلة لحد B-20. التصدير Excel والطباعة (د-10).
 */
@Component({
  selector: 'app-warehouses-report',
  imports: [FormsModule, RouterLink, DayPipe],
  template: `
    <div class="page-header">
      <div><h2 class="page-title">📄 تقرير المخازن</h2>
        <p class="page-sub">حركة الأصناف والأرصدة والأصناف تحت الحد الأدنى — الإجمالي = <a routerLink="/dashboard">مركز المتابعة</a></p>
        <p class="page-sub no-print" id="wrMore"><a routerLink="/warehouses/journals" id="wrJournals">📒 المشتريات والتحويلات وحركة الصنف</a> · <a routerLink="/warehouses/inventory" [queryParams]="{ tab: 'valuation' }" id="wrValuation">💰 تقييم المخزون</a></p></div>
      <div class="page-header-actions no-print" style="display:flex;gap:6px;">
        <button type="button" class="btn btn-outline btn-sm" id="wrExport" (click)="exportXlsx()" [disabled]="!r()">⬇️ Excel</button>
        <button type="button" class="btn btn-outline btn-sm" id="wrPrint" (click)="print()" [disabled]="!r()">🖨️ طباعة</button>
      </div>
    </div>
    <div class="filters no-print" style="display:flex;gap:10px;flex-wrap:wrap;align-items:flex-end;margin-bottom:12px;">
      <label style="font-size:13px;">من <input id="wrFrom" class="input" type="date" [(ngModel)]="f.from"></label>
      <label style="font-size:13px;">لحد <input id="wrTo" class="input" type="date" [(ngModel)]="f.to"></label>
      <label style="font-size:13px;">المخزن <select id="wrLocation" class="input" [(ngModel)]="f.locationId"><option value="">كل المخازن</option>@for (l of locations(); track l.id) { <option [value]="l.id">{{ l.name }}</option> }</select></label>
      <label style="font-size:13px;"><input type="checkbox" id="wrBelowOnly" [(ngModel)]="belowOnly"> تحت الحد الأدنى بس</label>
      <label style="font-size:13px;"><input type="checkbox" id="wrMovedOnly" [(ngModel)]="movedOnly"> اللي اتحركت بس</label>
      <button type="button" class="btn btn-primary btn-sm" id="wrApply" (click)="load()">تطبيق</button>
    </div>
    @if (error()) { <div class="alert alert-danger" id="wrError">{{ error() }}</div> }
    @if (r(); as d) {
      <p style="font-size:12px;color:#666;margin:0 0 8px;" id="wrFilter">الحركة «في الفترة»: {{ d.filter.from | day }} ← {{ d.filter.to | day }} · الرصيد والحد الأدنى لحد النهارده ({{ d.today }})@if (d.filter.locationName) { · {{ d.filter.locationName }} }</p>
      <div class="stats-row" id="wrCards" style="display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:10px;margin-bottom:12px;">
        <div class="stat-card" data-k="items"><div class="num">{{ qty(d.totals.items) }}</div><div class="lbl">الأصناف</div></div>
        <div class="stat-card" data-k="belowMin" [class.debt]="d.totals.belowMin > 0"><div class="num">{{ qty(d.totals.belowMin) }}</div><div class="lbl">تحت الحد الأدنى (كل المخازن)</div></div>
        <div class="stat-card" data-k="movements"><div class="num">{{ qty(d.totals.movements) }}</div><div class="lbl">حركات الفترة · {{ qty(d.totals.withMovement) }} صنف</div></div>
      </div>
      <div class="table-wrap">
        <table class="data-table" id="wrTable">
          <thead><tr>
            <th>الكود</th><th>الصنف</th><th>الوحدة</th><th>أول المدة</th><th>وارد</th><th>منصرف</th><th>تسوية +</th><th>تسوية −</th>
            @if (d.filter.locationId) { <th>تحويل وارد</th><th>تحويل منصرف</th> }
            <th>آخر المدة</th><th>الرصيد الحالي</th><th>المحجوز</th><th>المتاح</th><th>الحد الأدنى</th><th>العجز</th>
          </tr></thead>
          <tbody>
            @for (x of shown(); track x.id) {
              <tr [attr.data-id]="x.id" [attr.data-below]="x.belowMin" [attr.data-moves]="x.moves">
                <td>{{ x.code }}</td><td>{{ x.name }}</td><td>{{ x.unit }}</td><td>{{ qty(x.opening) }}</td><td>{{ qty(x.in) }}</td><td>{{ qty(x.out) }}</td><td>{{ qty(x.adjIn) }}</td><td>{{ qty(x.adjOut) }}</td>
                @if (d.filter.locationId) { <td>{{ qty(x.trIn) }}</td><td>{{ qty(x.trOut) }}</td> }
                <td><strong>{{ qty(x.closing) }}</strong></td><td>{{ qty(x.qty) }}</td><td>{{ qty(x.reserved) }}</td><td>{{ qty(x.available) }}</td><td>{{ qty(x.minQty) }}</td>
                <td [style.color]="x.belowMin ? '#c62828' : null">@if (x.belowMin) { {{ qty(x.shortage) }} ⚠️ } @else { — }</td>
              </tr>
            } @empty { <tr><td colspan="16" class="empty">مفيش أصناف</td></tr> }
          </tbody>
          <tfoot><tr><th colspan="4">الإجمالي ({{ qty(shown().length) }} صنف)</th><th>{{ qty(d.totals.in) }}</th><th>{{ qty(d.totals.out) }}</th><th [attr.colspan]="d.filter.locationId ? 10 : 8"></th></tr></tfoot>
        </table>
      </div>
      <p style="font-size:11px;color:#999;">«تحت الحد الأدنى» على رصيد كل المخازن (زي اللوحة). من غير مخزن معيّن التحويلات مابتتحسبش (صافيها صفر). {{ d.valueDeferred }}. الإجمالي لكل الأصناف، والاختيارات بتخفي الصفوف بس. الكميات بوحدات مختلفة، فإجمالي الوارد والمنصرف للمتابعة بس.</p>
    } @else if (!error()) { <p>جاري التحميل…</p> }`,
})
export class WarehousesReportPage implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly route = inject(ActivatedRoute);
  readonly r = signal<P>(null);
  readonly locations = signal<{ id: string; name: string }[]>([]);
  readonly error = signal('');
  f = { from: '', to: '', locationId: '' };
  belowOnly = false;
  movedOnly = false;
  qty = qty;

  shown() { const d = this.r(); return d ? d.rows.filter((x: P) => (!this.belowOnly || x.belowMin) && (!this.movedOnly || x.moves > 0)) : []; }
  ngOnInit() {
    const q = this.route.snapshot.queryParamMap;
    this.f = { from: q.get('from') || '', to: q.get('to') || '', locationId: q.get('locationId') || '' };
    this.belowOnly = q.get('below') === '1';
    void this.load();
  }
  private seq = 0;
  async load() {
    const my = ++this.seq; // رد متأخر من فلتر سابق مايكتبش فوق الأحدث
    this.error.set('');
    let params = new HttpParams();
    for (const [k, v] of Object.entries(this.f)) if (v) params = params.set(k, v);
    try { const d = await firstValueFrom(this.http.get<P>('/api/v1/reports/warehouses', { params })); if (my !== this.seq) return; this.r.set(d); this.locations.set(d.locations); this.f = { from: d.filter.from, to: d.filter.to, locationId: d.filter.locationId }; }
    catch (err) { if (my !== this.seq) return; this.r.set(null); this.error.set(errorMessage(err, 'تعذر تحميل التقرير')); }
  }
  print() { window.print(); }
  async exportXlsx() {
    const d = this.r(); if (!d) return;
    try {
      const loc = !!d.filter.locationId;
      const head = ['الكود', 'الصنف', 'الوحدة', 'أول المدة', 'وارد', 'منصرف', 'تسوية +', 'تسوية −', ...(loc ? ['تحويل وارد', 'تحويل منصرف'] : []), 'آخر المدة', 'الرصيد الحالي', 'المحجوز', 'المتاح', 'الحد الأدنى', 'تحت الحد', 'العجز', 'حركات الفترة'];
      const rows = this.shown().map((x: P) => [x.code, x.name, x.unit, x.opening, x.in, x.out, x.adjIn, x.adjOut, ...(loc ? [x.trIn, x.trOut] : []), x.closing, x.qty, x.reserved, x.available,
        x.minQty ?? '', x.belowMin ? 'نعم' : '', x.belowMin ? x.shortage : '', x.moves]);
      await exportReport({ title: `تقرير المخازن — الفترة ${fmtDate(d.filter.from)} ← ${fmtDate(d.filter.to)}${loc ? ' — ' + d.filter.locationName : ' — كل المخازن'} — اتحسب ${d.asOf}`, sheet: 'المخازن',
        file: `warehouses-report-${d.filter.from}-${d.filter.to}.xlsx`, head, rows, wide: [1] });
    } catch (err) { this.error.set(errorMessage(err, 'تعذّر التصدير')); }
  }
}
