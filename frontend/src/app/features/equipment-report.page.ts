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
const num = (n: unknown, d = 2) => (n === null || n === undefined ? '—' : (Number(n) || 0).toLocaleString('en-US', { maximumFractionDigits: d }));
const money = (n: unknown) => formatMoney(n as string | number);

/**
 * تقرير المعدات (11.5، DEC-0150): لكل معدة — الحالة، وأيام وساعات وسجلات التشغيل (شغل / وقوف)، والوقود، وتكلفة التشغيل (DEC-0140)
 * وتكلفة الساعة في الفترة. الأرقام من `GET /api/v1/reports/equipment` (نفس جدول يوميات المعدات وقواعد K-15). التصدير Excel والطباعة (د-10).
 */
@Component({
  selector: 'app-equipment-report',
  imports: [FormsModule, RouterLink, DayPipe],
  template: `
    <div class="page-header">
      <div><h2 class="page-title">📄 تقرير المعدات</h2>
        <p class="page-sub">التشغيل والساعات والوقود والتكلفة — الإجمالي = <a routerLink="/dashboard">مركز المتابعة</a></p></div>
      <div class="page-header-actions no-print" style="display:flex;gap:6px;">
        <button type="button" class="btn btn-outline btn-sm" id="erExport" (click)="exportXlsx()" [disabled]="!r()">⬇️ Excel</button>
        <button type="button" class="btn btn-outline btn-sm" id="erPrint" (click)="print()" [disabled]="!r()">🖨️ طباعة</button>
      </div>
    </div>
    <div class="filters no-print" style="display:flex;gap:10px;flex-wrap:wrap;align-items:flex-end;margin-bottom:12px;">
      <label style="font-size:13px;">من <input id="erFrom" class="input" type="date" [(ngModel)]="f.from"></label>
      <label style="font-size:13px;">لحد <input id="erTo" class="input" type="date" [(ngModel)]="f.to"></label>
      @if (projects().length) {
        <label style="font-size:13px;">المشروع <select id="erProject" class="input" [(ngModel)]="f.projectId"><option value="">كل المشاريع</option>@for (p of projects(); track p.id) { <option [value]="p.id">{{ p.name }}</option> }</select></label>
      }
      <label style="font-size:13px;"><input type="checkbox" id="erOperatedOnly" [(ngModel)]="operatedOnly"> اللي اشتغلت بس</label>
      <button type="button" class="btn btn-primary btn-sm" id="erApply" (click)="load()">تطبيق</button>
    </div>
    @if (error()) { <div class="alert alert-danger" id="erError">{{ error() }}</div> }
    @if (r(); as d) {
      <p style="font-size:12px;color:#666;margin:0 0 8px;" id="erFilter">التشغيل «في الفترة»: {{ d.filter.from | day }} ← {{ d.filter.to | day }} · الحالة النهارده ({{ d.today }})@if (d.filter.projectName) { · {{ d.filter.projectName }} }</p>
      <div class="stats-row" id="erCards" style="display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:10px;margin-bottom:12px;">
        <div class="stat-card" data-k="operated"><div class="num">{{ num(d.totals.operated, 0) }} / {{ num(d.totals.total, 0) }}</div><div class="lbl">اشتغلت / كل المعدات</div></div>
        <div class="stat-card" data-k="outOfService" [class.debt]="d.totals.outOfService > 0"><div class="num">{{ num(d.totals.outOfService, 0) }}</div><div class="lbl">صيانة / عاطلة</div></div>
        <div class="stat-card" data-k="hours"><div class="num">{{ num(d.totals.hours, 1) }}</div><div class="lbl">ساعات التشغيل · {{ num(d.totals.days) }} يوم</div></div>
        <div class="stat-card" data-k="fuel"><div class="num">{{ num(d.totals.fuel) }}</div><div class="lbl">الوقود (لتر)</div></div>
        <div class="stat-card" data-k="cost"><div class="num">{{ money(d.totals.cost) }}</div><div class="lbl">تكلفة التشغيل</div></div>
      </div>
      <div class="table-wrap">
        <table class="data-table" id="erTable">
          <thead><tr><th>الكود</th><th>المعدة</th><th>النوع</th><th>الحالة</th><th>سجلات</th><th>شغل / وقوف</th><th>أيام</th><th>ساعات</th><th>وقود (لتر)</th><th>التكلفة</th><th>تكلفة الساعة</th>@if (d.can.dues) { <th>المستحق في الفترة</th><th>المدفوع في الفترة</th><th>الباقي النهارده</th> }</tr></thead>
          <tbody>
            @for (x of shown(); track x.id) {
              <tr [attr.data-id]="x.id" [attr.data-out]="x.outOfService" [attr.data-records]="x.records">
                <td>{{ x.code }}</td><td>{{ x.name }}</td><td>{{ x.typeLabel }}</td><td [style.color]="x.outOfService ? '#c62828' : null">{{ x.statusLabel || '—' }}</td>
                <td>{{ num(x.records, 0) }}</td><td>{{ num(x.workRecords, 0) }} / {{ num(x.idleRecords, 0) }}</td><td>{{ num(x.days) }}</td><td>{{ num(x.hours, 1) }}</td><td>{{ num(x.fuel) }}</td>
                <td>{{ money(x.cost) }}</td><td>{{ money(x.costPerHour) }}</td>@if (d.can.dues) { <td>{{ money(x.due) }}</td><td>{{ money(x.paid) }}</td><td>{{ money(x.balance) }}</td> }
              </tr>
            } @empty { <tr><td [attr.colspan]="d.can.dues ? 14 : 11" class="empty">مفيش معدات</td></tr> }
          </tbody>
          <tfoot><tr><th colspan="4">الإجمالي ({{ num(shown().length, 0) }})</th><th>{{ num(d.totals.records, 0) }}</th><th></th><th>{{ num(d.totals.days) }}</th><th>{{ num(d.totals.hours, 1) }}</th><th>{{ num(d.totals.fuel) }}</th><th>{{ money(d.totals.cost) }}</th><th></th>@if (d.can.dues) { <th>{{ money(d.totals.due) }}</th><th>{{ money(d.totals.paid) }}</th><th>{{ money(d.totals.balance) }}</th> }</tr></tfoot>
        </table>
      </div>
      <p style="font-size:11px;color:#999;">التكلفة بالطريقة الجديدة (DEC-0140، الوقوف بـ {{ d.idlePercent }}% من اليومية)، والقديمة {{ money(d.totals.legacyCost) }}. بفلتر مشروع بتظهر المعدات اللي اشتغلت فيه بس (زي جدول اليوميات). الإجمالي لكل المعدات، و«اللي اشتغلت بس» بتخفي الصفوف بس.</p>
    } @else if (!error()) { <p>جاري التحميل…</p> }`,
})
export class EquipmentReportPage implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly route = inject(ActivatedRoute);
  readonly r = signal<P>(null);
  readonly projects = signal<{ id: string; name: string }[]>([]);
  readonly error = signal('');
  f = { from: '', to: '', projectId: '' };
  operatedOnly = false;
  num = num; money = money;

  shown() { const d = this.r(); return d ? d.rows.filter((x: P) => !this.operatedOnly || x.records > 0) : []; }
  ngOnInit() {
    const q = this.route.snapshot.queryParamMap;
    this.f = { from: q.get('from') || '', to: q.get('to') || '', projectId: q.get('projectId') || '' };
    void this.load();
    firstValueFrom(this.http.get<P>('/api/v1/projects')).then((x) => this.projects.set((x.rows || []).map((p: P) => ({ id: p.id, name: p.name || p.code })))).catch(() => undefined);
  }
  private seq = 0;
  async load() {
    const my = ++this.seq; // رد متأخر من فلتر سابق مايكتبش فوق الأحدث
    this.error.set('');
    let params = new HttpParams();
    for (const [k, v] of Object.entries(this.f)) if (v) params = params.set(k, v);
    try { const d = await firstValueFrom(this.http.get<P>('/api/v1/reports/equipment', { params })); if (my !== this.seq) return; this.r.set(d); this.f = { from: d.filter.from, to: d.filter.to, projectId: d.filter.projectId }; }
    catch (err) { if (my !== this.seq) return; this.r.set(null); this.error.set(errorMessage(err, 'تعذر تحميل التقرير')); }
  }
  print() { window.print(); }
  async exportXlsx() {
    const d = this.r(); if (!d) return;
    try {
      const head = ['الكود', 'المعدة', 'النوع', 'الحالة', 'سجلات', 'شغل', 'وقوف', 'أيام', 'ساعات', 'وقود (لتر)', 'التكلفة', 'تكلفة الساعة', ...(d.can.dues ? ['المستحق في الفترة', 'المدفوع في الفترة', 'الباقي النهارده'] : [])];
      const rows = this.shown().map((x: P) => [x.code, x.name, x.typeLabel, x.statusLabel, x.records, x.workRecords, x.idleRecords, x.days, x.hours, x.fuel, xn(x.cost), xn(x.costPerHour), ...(d.can.dues ? [xn(x.due), xn(x.paid), xn(x.balance)] : [])]);
      const t = d.totals;
      await exportReport({ title: `تقرير المعدات — الفترة ${fmtDate(d.filter.from)} ← ${fmtDate(d.filter.to)}${d.filter.projectName ? ' — ' + d.filter.projectName : ''} — اتحسب ${d.asOf}`, sheet: 'المعدات',
        file: `equipment-report-${d.filter.from}-${d.filter.to}.xlsx`, head, rows, total: ['الإجمالي', '', '', '', t.records, '', '', t.days, t.hours, t.fuel, xn(t.cost), '', ...(d.can.dues ? [xn(t.due), xn(t.paid), xn(t.balance)] : [])], wide: [1] });
    } catch (err) { this.error.set(errorMessage(err, 'تعذّر التصدير')); }
  }
}
