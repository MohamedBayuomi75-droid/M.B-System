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
const KIND: Record<string, string> = { worker: 'عامل', supervisor: 'مشرف', driver: 'سائق' };

/**
 * تقرير العمالة (11.5، DEC-0150): لكل عامل ومشرف وسواق — أيام الحضور والسجلات والغياب (والأجر الصافي لو مسموح لك بالأجور) في الفترة،
 * والمستحق والمصروف في الفترة، والرصيد لحد النهارده. الأرقام من `GET /api/v1/reports/labor` (نفس قواعد K-13 وK-14). التصدير Excel والطباعة (د-10).
 */
@Component({
  selector: 'app-labor-report',
  imports: [FormsModule, RouterLink, DayPipe],
  template: `
    <div class="page-header">
      <div><h2 class="page-title">📄 تقرير العمالة</h2>
        <p class="page-sub">الحضور والأجور والمستحقات والصرف — الإجمالي = <a routerLink="/dashboard">مركز المتابعة</a></p></div>
      <div class="page-header-actions no-print" style="display:flex;gap:6px;">
        <button type="button" class="btn btn-outline btn-sm" id="lrExport" (click)="exportXlsx()" [disabled]="!r()">⬇️ Excel</button>
        <button type="button" class="btn btn-outline btn-sm" id="lrPrint" (click)="print()" [disabled]="!r()">🖨️ طباعة</button>
      </div>
    </div>
    <div class="filters no-print" style="display:flex;gap:10px;flex-wrap:wrap;align-items:flex-end;margin-bottom:12px;">
      <label style="font-size:13px;">من <input id="lrFrom" class="input" type="date" [(ngModel)]="f.from"></label>
      <label style="font-size:13px;">لحد <input id="lrTo" class="input" type="date" [(ngModel)]="f.to"></label>
      @if (projects().length) {
        <label style="font-size:13px;">المشروع <select id="lrProject" class="input" [(ngModel)]="f.projectId"><option value="">كل المشاريع</option>@for (p of projects(); track p.id) { <option [value]="p.id">{{ p.name }}</option> }</select></label>
      }
      <label style="font-size:13px;">النوع <select id="lrKind" class="input" [(ngModel)]="kind"><option value="">الكل</option><option value="worker">العمال</option><option value="supervisor">المشرفون</option><option value="driver">السواقين</option></select></label>
      <label style="font-size:13px;"><input type="checkbox" id="lrPresentOnly" [(ngModel)]="presentOnly"> اللي حضروا بس</label>
      <button type="button" class="btn btn-primary btn-sm" id="lrApply" (click)="load()">تطبيق</button>
    </div>
    @if (error()) { <div class="alert alert-danger" id="lrError">{{ error() }}</div> }
    @if (r(); as d) {
      <p style="font-size:12px;color:#666;margin:0 0 8px;" id="lrFilter">الحضور والمستحق والمصروف «في الفترة»: {{ d.filter.from | day }} ← {{ d.filter.to | day }} · الرصيد لحد النهارده ({{ d.today }})@if (d.filter.projectName) { · {{ d.filter.projectName }} (الحضور بس) }</p>
      <div class="stats-row" id="lrCards" style="display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:10px;margin-bottom:12px;">
        @if (d.can.attendance) {
          <div class="stat-card" data-k="attendanceDays"><div class="num">{{ num(d.totals.attendanceDays) }}</div><div class="lbl">أيام الحضور · {{ num(d.totals.present, 0) }} شخص</div></div>
          <div class="stat-card" data-k="records"><div class="num">{{ num(d.totals.records, 0) }}</div><div class="lbl">سجلات اليوميات</div></div>
        }
        @if (d.can.wages) { <div class="stat-card" data-k="net"><div class="num">{{ money(d.totals.net) }}</div><div class="lbl">الأجر الصافي في الفترة</div></div> }
        @if (d.totals.due !== null) {
          <div class="stat-card" data-k="due"><div class="num">{{ money(d.totals.due) }}</div><div class="lbl">المستحق في الفترة</div></div>
          <div class="stat-card" data-k="paid"><div class="num">{{ money(d.totals.paid) }}</div><div class="lbl">المصروف في الفترة</div></div>
        }
        @if (d.totals.balance) { <div class="stat-card" data-k="balance"><div class="num">{{ money(d.totals.balance.total) }}</div><div class="lbl">الرصيد المستحق لحد النهارده</div></div> }
      </div>
      <div class="table-wrap">
        <table class="data-table" id="lrTable">
          <thead><tr>
            <th>النوع</th><th>الكود</th><th>الاسم</th>
            @if (d.can.attendance) { <th>أيام الحضور</th><th>السجلات</th><th>غياب</th> }
            @if (d.can.wages) { <th>الأجر الصافي</th> }
            @if (d.totals.due !== null) { <th>المستحق في الفترة</th><th>المصروف في الفترة</th> }
            @if (d.totals.balance) { <th>الرصيد</th> }
          </tr></thead>
          <tbody>
            @for (x of shown(); track x.kind + x.id) {
              <tr [attr.data-id]="x.id" [attr.data-kind]="x.kind">
                <td>{{ KIND[x.kind] || x.kind }}</td><td>{{ x.code }}</td><td>{{ x.name }}</td>
                @if (d.can.attendance) { <td>{{ num(x.days) }}</td><td>{{ num(x.records, 0) }}</td><td [style.color]="x.absent ? '#b26a00' : null">{{ num(x.absent, 0) }}</td> }
                @if (d.can.wages) { <td>{{ money(x.net) }}</td> }
                @if (d.totals.due !== null) { <td>{{ money(x.due) }}</td><td>{{ money(x.paid) }}</td> }
                @if (d.totals.balance) { <td [style.color]="+x.balance > 0 ? '#b26a00' : null">{{ money(x.balance) }}</td> }
              </tr>
            } @empty { <tr><td colspan="10" class="empty">مفيش بيانات</td></tr> }
          </tbody>
          <tfoot><tr>
            <th colspan="3">الإجمالي ({{ num(shown().length, 0) }})</th>
            @if (d.can.attendance) { <th>{{ num(d.totals.attendanceDays) }}</th><th>{{ num(d.totals.records, 0) }}</th><th></th> }
            @if (d.can.wages) { <th>{{ money(d.totals.net) }}</th> }
            @if (d.totals.due !== null) { <th>{{ money(d.totals.due) }}</th><th>{{ money(d.totals.paid) }}</th> }
            @if (d.totals.balance) { <th>{{ money(d.totals.balance.total) }}</th> }
          </tr></tfoot>
        </table>
      </div>
      <p style="font-size:11px;color:#999;">الإجمالي لكل الأنواع، والاختيارات بتخفي الصفوف بس. فلتر المشروع على الحضور بس — المستحقات مش متقسمة بالمشروع فبتختفي معاه. رصيد المشرف شامل مستحقات عماله زي شاشة المستحقات.</p>
    } @else if (!error()) { <p>جاري التحميل…</p> }`,
})
export class LaborReportPage implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly route = inject(ActivatedRoute);
  readonly r = signal<P>(null);
  readonly projects = signal<{ id: string; name: string }[]>([]);
  readonly error = signal('');
  f = { from: '', to: '', projectId: '' };
  kind = '';
  presentOnly = false;
  num = num; money = money; KIND = KIND;

  shown() { const d = this.r(); return d ? d.rows.filter((x: P) => (!this.kind || x.kind === this.kind) && (!this.presentOnly || x.records > 0)) : []; }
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
    try { const d = await firstValueFrom(this.http.get<P>('/api/v1/reports/labor', { params })); if (my !== this.seq) return; this.r.set(d); this.f = { from: d.filter.from, to: d.filter.to, projectId: d.filter.projectId }; }
    catch (err) { if (my !== this.seq) return; this.r.set(null); this.error.set(errorMessage(err, 'تعذر تحميل التقرير')); }
  }
  print() { window.print(); }
  async exportXlsx() {
    const d = this.r(); if (!d) return;
    try {
      const head = ['النوع', 'الكود', 'الاسم'];
      if (d.can.attendance) head.push('أيام الحضور', 'السجلات', 'غياب');
      if (d.can.wages) head.push('الأجر الصافي');
      if (d.totals.due !== null) head.push('المستحق في الفترة', 'المصروف في الفترة');
      if (d.totals.balance) head.push('الرصيد');
      const line = (x: P, total: boolean) => {
        const r: unknown[] = total ? ['الإجمالي', '', ''] : [KIND[x.kind] || x.kind, x.code, x.name];
        if (d.can.attendance) r.push(total ? x.attendanceDays : x.days, x.records, total ? '' : x.absent);
        if (d.can.wages) r.push(xn(x.net));
        if (d.totals.due !== null) r.push(xn(x.due), xn(x.paid));
        if (d.totals.balance) r.push(xn(total ? x.balance.total : x.balance));
        return r;
      };
      await exportReport({ title: `تقرير العمالة — الفترة ${fmtDate(d.filter.from)} ← ${fmtDate(d.filter.to)}${d.filter.projectName ? ' — ' + d.filter.projectName + ' (الحضور بس)' : ''} — اتحسب ${d.asOf}`, sheet: 'العمالة',
        file: `labor-report-${d.filter.from}-${d.filter.to}.xlsx`, head, rows: this.shown().map((x: P) => line(x, false)), total: line(d.totals, true), wide: [2] });
    } catch (err) { this.error.set(errorMessage(err, 'تعذّر التصدير')); }
  }
}
