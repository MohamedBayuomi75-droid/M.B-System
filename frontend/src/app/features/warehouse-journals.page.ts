import { HttpClient, HttpParams } from '@angular/common/http';
import { Component, inject, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { exportReport } from '../core/report-export';
import { errorMessage } from '../core/session.service';
import { AmountPipe, DayPipe } from '../core/display.pipes';

/* eslint-disable @typescript-eslint/no-explicit-any */
type P = any;
type Kind = 'purchases' | 'transfers' | 'conversions' | 'items' | 'item';

/** يوميات المخازن: المشتريات، التحويلات بين المخازن، تحويل الخامات، وحركة صنف برصيد جاري. القراءة من `GET /api/v1/inventory/journals`. */
@Component({
  selector: 'app-warehouse-journals',
  imports: [FormsModule, RouterLink, AmountPipe, DayPipe],
  template: `
    <div class="page-header">
      <div><h2 class="page-title">📒 يوميات المخازن</h2>
        <p class="page-sub">المشتريات والتحويلات وتحويل الخامات وحركة الصنف — <a routerLink="/warehouses">رجوع للمخازن</a></p></div>
      <div class="page-header-actions no-print" style="display:flex;gap:6px;">
        <button type="button" class="btn btn-outline btn-sm" id="wjExport" (click)="exportXlsx()" [disabled]="!r()">⬇️ Excel</button>
        <button type="button" class="btn btn-outline btn-sm" id="wjPrint" (click)="print()" [disabled]="!r()">🖨️ طباعة</button>
      </div>
    </div>
    <div class="btn-row no-print" style="margin-bottom:10px;gap:6px;flex-wrap:wrap;" id="wjTabs">
      @for (t of tabs; track t[0]) { <button type="button" class="btn btn-sm" [class.btn-primary]="kind() === t[0]" [class.btn-outline]="kind() !== t[0]" [attr.data-kind]="t[0]" (click)="setKind(t[0])">{{ t[1] }}</button> }
    </div>
    <div class="filters no-print" style="display:flex;gap:10px;flex-wrap:wrap;align-items:flex-end;margin-bottom:12px;">
      <label style="font-size:13px;">من <input id="wjFrom" class="input" type="date" [(ngModel)]="f.from"></label>
      <label style="font-size:13px;">لحد <input id="wjTo" class="input" type="date" [(ngModel)]="f.to"></label>
      @if (kind() !== 'conversions') { <label style="font-size:13px;">المخزن <select id="wjLoc" class="input" [(ngModel)]="f.locationId"><option value="">كل المخازن</option>@for (l of locs(); track l.id) { <option [value]="l.id">{{ l.name }}</option> }</select></label> }
      @if (kind() === 'item') { <label style="font-size:13px;">الصنف <select id="wjItem" class="input" [(ngModel)]="f.itemId"><option value="">— اختر —</option>@for (i of items(); track i.id) { <option [value]="i.id">{{ i.code }} {{ i.name }}</option> }</select></label> }
      <button type="button" class="btn btn-primary btn-sm" id="wjApply" (click)="load()">تطبيق</button>
    </div>
    @if (error()) { <div class="alert alert-danger" id="wjError">{{ error() }}</div> }
    @if (r(); as d) {
      <div class="table-wrap">
        @switch (d.kind) {
          @case ('purchases') {
            <table class="data-table" id="wjTable"><thead><tr><th>التاريخ</th><th>رقم</th><th>الكود</th><th>الصنف</th><th>المخزن</th><th>الكمية</th><th>تكلفة الوحدة</th><th>القيمة</th><th>المورد</th><th>الفاتورة</th></tr></thead>
              <tbody>@for (x of d.rows; track x.id) { <tr><td>{{ x.date | day }}</td><td>{{ x.id }}</td><td>{{ x.code }}</td><td>{{ x.name }}</td><td>{{ x.fromName }}</td><td>{{ x.qty }}</td><td>{{ x.unitCost | amount }}</td><td>{{ x.value | amount }}</td><td>{{ x.supplier }}</td><td>{{ x.invoice }}</td></tr> } @empty { <tr><td colspan="10" class="empty">مفيش مشتريات في الفترة</td></tr> }</tbody>
              <tfoot><tr><th colspan="7">الإجمالي ({{ d.totals.count }} حركة)</th><th>{{ d.totals.value | amount }}</th><th colspan="2"></th></tr></tfoot></table>
          }
          @case ('transfers') {
            <table class="data-table" id="wjTable"><thead><tr><th>التاريخ</th><th>رقم</th><th>الكود</th><th>الصنف</th><th>من مخزن</th><th>إلى مخزن</th><th>الكمية</th><th>ملاحظات</th></tr></thead>
              <tbody>@for (x of d.rows; track x.id) { <tr><td>{{ x.date | day }}</td><td>{{ x.id }}</td><td>{{ x.code }}</td><td>{{ x.name }}</td><td>{{ x.fromName }}</td><td>{{ x.toName }}</td><td>{{ x.qty }}</td><td>{{ x.notes }}</td></tr> } @empty { <tr><td colspan="8" class="empty">مفيش تحويلات في الفترة</td></tr> }</tbody></table>
          }
          @case ('conversions') {
            <table class="data-table" id="wjTable"><thead><tr><th>التاريخ</th><th>رقم</th><th>الصنف الناتج</th><th>الكمية</th><th>تكلفة الوحدة</th><th>الخامات</th></tr></thead>
              <tbody>@for (x of d.rows; track x.id) { <tr><td>{{ x.date | day }}</td><td>{{ x.id }}</td><td>{{ x.outputName }}</td><td>{{ x.qty }}</td><td>{{ x.unitCost | amount }}</td><td>@for (i of x.inputs; track i.itemId) { <div>{{ i.name }} × {{ i.qty }} @ {{ i.unitCost | amount }}</div> }</td></tr> } @empty { <tr><td colspan="6" class="empty">مفيش تحويلات خامات في الفترة</td></tr> }</tbody></table>
            <h4 style="margin:14px 0 6px;">إجمالي الأصناف المحوّلة (الناتج)</h4>
            <table class="data-table" id="wjByOutput"><thead><tr><th>الصنف</th><th>عدد العمليات</th><th>الكمية</th><th>القيمة</th></tr></thead>
              <tbody>@for (x of d.byOutput; track x.id) { <tr><td>{{ x.name }}</td><td>{{ x.count }}</td><td>{{ x.qty }}</td><td>{{ x.value | amount }}</td></tr> } @empty { <tr><td colspan="4">مفيش</td></tr> }</tbody>
              <tfoot><tr><th colspan="3">الإجمالي</th><th>{{ d.totals.outputValue | amount }}</th></tr></tfoot></table>
            <h4 style="margin:14px 0 6px;">إجمالي خامات الأصناف المحوّلة (المصروف)</h4>
            <table class="data-table" id="wjByInput"><thead><tr><th>الخامة</th><th>عدد العمليات</th><th>الكمية</th><th>القيمة</th></tr></thead>
              <tbody>@for (x of d.byInput; track x.id) { <tr><td>{{ x.name }}</td><td>{{ x.count }}</td><td>{{ x.qty }}</td><td>{{ x.value | amount }}</td></tr> } @empty { <tr><td colspan="4">مفيش</td></tr> }</tbody>
              <tfoot><tr><th colspan="3">الإجمالي</th><th>{{ d.totals.inputValue | amount }}</th></tr></tfoot></table>
          }
          @case ('items') {
            <table class="data-table" id="wjTable"><thead><tr><th>الكود</th><th>الصنف</th><th>أول المدة</th><th>وارد</th><th>منصرف</th><th>تحويل</th><th>تسوية+</th><th>تسوية-</th><th>آخر المدة</th></tr></thead>
              <tbody>@for (x of d.rows; track x.itemId) { <tr><td>{{ x.code }}</td><td>{{ x.name }}</td><td>{{ x.opening }}</td><td>{{ x.in }}</td><td>{{ x.out }}</td><td>{{ x.transfer }}</td><td>{{ x.adjIn }}</td><td>{{ x.adjOut }}</td><td><strong>{{ x.closing }}</strong></td></tr> } @empty { <tr><td colspan="9">مفيش حركات</td></tr> }</tbody>
              <tfoot><tr><th colspan="9">{{ d.totals.items }} صنف</th></tr></tfoot></table>
          }
          @default {
            <p id="wjOpening" style="font-size:13px;">رصيد أول المدة: <strong>{{ d.opening }}</strong></p>
            <table class="data-table" id="wjTable"><thead><tr><th>التاريخ</th><th>رقم</th><th>النوع</th><th>المخزن</th><th>الكمية (±)</th><th>الرصيد</th><th>المرجع</th></tr></thead>
              <tbody>@for (x of d.rows; track x.id) { <tr><td>{{ x.date | day }}</td><td>{{ x.id }}</td><td>{{ x.type }}</td><td>{{ x.fromName }}{{ x.toName ? ' ← ' + x.toName : '' }}</td><td>{{ x.qty }}</td><td><strong>{{ x.balance }}</strong></td><td>{{ x.ref }}</td></tr> } @empty { <tr><td colspan="7" class="empty">مفيش حركات في الفترة</td></tr> }</tbody>
              <tfoot><tr><th colspan="5">رصيد آخر المدة</th><th id="wjClosing">{{ d.closing }}</th><th></th></tr></tfoot></table>
          }
        }
      </div>
    }`,
})
export class WarehouseJournalsPage implements OnInit {
  private readonly http = inject(HttpClient);
  readonly tabs: [Kind, string][] = [['purchases', 'يومية المشتريات'], ['transfers', 'يومية التحويلات'], ['conversions', 'يومية تحويل الخامات'], ['items', 'حركة الأصناف مجمّعة'], ['item', 'حركة صنف']];
  readonly kind = signal<Kind>('purchases');
  readonly r = signal<P>(null);
  readonly error = signal('');
  readonly items = signal<P[]>([]);
  readonly locs = signal<P[]>([]);
  f = { from: '', to: '', locationId: '', itemId: '' };

  async ngOnInit() {
    try { const o = await firstValueFrom(this.http.get<P>('/api/v1/inventory/options')); this.items.set(o.items ?? []); this.locs.set(o.locations ?? []); } catch (e) { this.error.set(errorMessage(e, 'تعذر التحميل')); }
    await this.load();
  }
  setKind(k: Kind) { this.kind.set(k); this.r.set(null); this.seq++; if (k !== 'item') void this.load(); }
  private seq = 0;
  async load() {
    const my = ++this.seq; // رد متأخر من فلتر سابق مايكتبش فوق الأحدث
    this.error.set('');
    if (this.kind() === 'item' && !this.f.itemId) { this.error.set('اختار الصنف'); return; }
    let params = new HttpParams().set('kind', this.kind());
    for (const [k, v] of Object.entries(this.f)) if (v && !(k === 'locationId' && this.kind() === 'conversions') && !(k === 'itemId' && this.kind() !== 'item')) params = params.set(k, v);
    try { const d = await firstValueFrom(this.http.get<P>('/api/v1/inventory/journals', { params })); if (my === this.seq) this.r.set(d); } catch (e) { if (my !== this.seq) return; this.r.set(null); this.error.set(errorMessage(e, 'تعذر تحميل اليومية')); }
  }
  print() { window.print(); }
  async exportXlsx() {
    const d = this.r(); if (!d) return;
    const title = this.tabs.find((t) => t[0] === d.kind)![1];
    let head: string[] = []; let rows: unknown[][] = [];
    if (d.kind === 'purchases') { head = ['التاريخ', 'رقم', 'الكود', 'الصنف', 'المخزن', 'الكمية', 'تكلفة الوحدة', 'القيمة', 'المورد', 'الفاتورة']; rows = d.rows.map((x: P) => [x.date, x.id, x.code, x.name, x.fromName, x.qty, x.unitCost, x.value, x.supplier, x.invoice]); }
    else if (d.kind === 'transfers') { head = ['التاريخ', 'رقم', 'الكود', 'الصنف', 'من مخزن', 'إلى مخزن', 'الكمية', 'ملاحظات']; rows = d.rows.map((x: P) => [x.date, x.id, x.code, x.name, x.fromName, x.toName, x.qty, x.notes]); }
    else if (d.kind === 'conversions') { head = ['التاريخ', 'رقم', 'الصنف الناتج', 'الكمية', 'تكلفة الوحدة', 'الخامات']; rows = d.rows.map((x: P) => [x.date, x.id, x.outputName, x.qty, x.unitCost, x.inputs.map((i: P) => `${i.name} × ${i.qty}`).join('، ')]); }
    else if (d.kind === 'items') { head = ['الكود', 'الصنف', 'أول المدة', 'وارد', 'منصرف', 'تحويل', 'تسوية+', 'تسوية-', 'آخر المدة']; rows = d.rows.map((x: P) => [x.code, x.name, x.opening, x.in, x.out, x.transfer, x.adjIn, x.adjOut, x.closing]); }
    else { head = ['التاريخ', 'رقم', 'النوع', 'المخزن', 'الكمية', 'الرصيد', 'المرجع']; rows = d.rows.map((x: P) => [x.date, x.id, x.type, x.fromName + (x.toName ? ' ← ' + x.toName : ''), x.qty, x.balance, x.ref]); }
    try { await exportReport({ title: `${title} — ${this.f.from || 'من البداية'} ← ${this.f.to || 'النهارده'}`, sheet: title, file: `warehouse-${d.kind}.xlsx`, head, rows, wide: [1] }); } catch (e) { this.error.set(errorMessage(e, 'تعذّر التصدير')); }
  }
}
