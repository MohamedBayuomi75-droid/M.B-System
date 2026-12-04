import { HttpClient, HttpParams } from '@angular/common/http';
import { Component, inject, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { errorMessage } from '../core/session.service';

/* eslint-disable @typescript-eslint/no-explicit-any */
type P = any;
const num = (n: unknown, d = 0) => (Number(n) || 0).toLocaleString('ar-EG', { maximumFractionDigits: d });
const money = (n: unknown) => (n === null || n === undefined ? '—' : (Number(n) || 0).toLocaleString('ar-EG', { maximumFractionDigits: 2 }));
const fmtDate = (v: unknown) => { const m = String(v || '').match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? `${Number(m[3])}/${Number(m[2])}/${m[1]}` : '—'; };
const BUDGET: Record<string, string> = { ok: 'في الحدود', warn: '90% أو أكتر', over: 'متجاوز', none: 'من غير ميزانية' };

/**
 * تقرير المشاريع (11.3، DEC-0150): لكل مشروع وللمحفظة — الموقف ونسبة التنفيذ، والتأخير، والتكلفة (الفترة وكل المدة) والميزانية،
 * والربحية التقديرية (القيمة − التكلفة)، والمحاسبية (ظل). الأرقام من `GET /api/v1/reports/projects` (نفس قواعد مؤشرات اللوحة K-01…K-08).
 * التصدير Excel (SheetJS اللي مع البرنامج) والطباعة (د-10).
 */
@Component({
  selector: 'app-project-report',
  imports: [FormsModule, RouterLink],
  template: `
    <div class="page-header">
      <div><h2 class="page-title">📄 تقرير المشاريع</h2>
        <p class="page-sub">الموقف والتنفيذ والتأخير والتكلفة والميزانية والربحية — الإجمالي = <a routerLink="/dashboard">لوحة الإدارة</a></p></div>
      <div class="page-header-actions no-print" style="display:flex;gap:6px;">
        <button type="button" class="btn btn-outline btn-sm" id="prExport" (click)="exportXlsx()" [disabled]="!r()">⬇️ Excel</button>
        <button type="button" class="btn btn-outline btn-sm" id="prPrint" (click)="print()" [disabled]="!r()">🖨️ طباعة</button>
      </div>
    </div>
    <div class="filters no-print" style="display:flex;gap:10px;flex-wrap:wrap;align-items:flex-end;margin-bottom:12px;">
      <label style="font-size:13px;">من <input id="prFrom" class="input" type="date" [(ngModel)]="f.from"></label>
      <label style="font-size:13px;">لحد <input id="prTo" class="input" type="date" [(ngModel)]="f.to"></label>
      <label style="font-size:13px;">المشروع <select id="prProject" class="input" [(ngModel)]="f.projectId"><option value="">كل المشاريع</option>@for (p of projects(); track p.id) { <option [value]="p.id">{{ p.name }}</option> }</select></label>
      <label style="font-size:13px;"><input type="checkbox" id="prActiveOnly" [(ngModel)]="activeOnly"> الجارية بس</label>
      <button type="button" class="btn btn-primary btn-sm" id="prApply" (click)="load()">تطبيق</button>
    </div>
    @if (error()) { <div class="alert alert-danger">{{ error() }}</div> }
    @if (r(); as d) {
      <p style="font-size:12px;color:#666;margin:0 0 8px;" id="prFilter">التكلفة «في الفترة»: {{ d.filter.from }} ← {{ d.filter.to }} · الباقي لحد النهارده ({{ d.today }})@if (d.filter.projectName) { · {{ d.filter.projectName }} }</p>
      <div class="stats-row" id="prCards" style="display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:10px;margin-bottom:12px;">
        <div class="stat-card" data-k="active"><div class="num">{{ num(d.totals.active) }} / {{ num(d.totals.projects) }}</div><div class="lbl">جاري / الكل</div></div>
        <div class="stat-card" data-k="progress"><div class="num">{{ d.totals.weightedProgress === null ? '—' : num(d.totals.weightedProgress, 1) + '%' }}</div><div class="lbl">التنفيذ (مرجّح بالقيمة)</div></div>
        <div class="stat-card" data-k="late" [class.debt]="d.totals.late > 0"><div class="num">{{ num(d.totals.late) }}</div><div class="lbl">مشاريع متأخرة · {{ num(d.totals.lateSteps) }} خطوة</div></div>
        @if (d.can.costs) {
          <div class="stat-card" data-k="costPeriod"><div class="num">{{ money(d.totals.costPeriod) }}</div><div class="lbl">تكلفة الفترة</div></div>
          <div class="stat-card" data-k="over" [class.debt]="d.totals.over > 0"><div class="num">{{ num(d.totals.over) }}</div><div class="lbl">متجاوز الميزانية · {{ num(d.totals.warn) }} من 90%</div></div>
          <div class="stat-card" data-k="estProfit" [class.debt]="+d.totals.estProfit < 0"><div class="num">{{ money(d.totals.estProfit) }}</div><div class="lbl">الربحية التقديرية</div></div>
        }
        @if (d.can.accounting) { <div class="stat-card" data-k="accProfit"><div class="num">{{ money(d.totals.accounting.profit) }}</div><div class="lbl">الربحية المحاسبية @if (d.shadow) { <span class="badge badge-warn">وضع ظل</span> }</div></div> }
      </div>
      <div class="table-wrap">
        <table class="data-table" id="prTable">
          <thead><tr>
            <th>الكود</th><th>المشروع</th><th>المرحلة</th><th>التنفيذ</th><th>ميعاد النهاية</th><th>خطوات متأخرة</th><th>القيمة</th>
            @if (d.can.costs) { <th>تكلفة الفترة</th><th>التكلفة (كل المدة)</th><th>الميزانية</th><th>الاستهلاك</th><th>الربحية التقديرية</th> }
            @if (d.can.accounting) { <th>الربحية المحاسبية (ظل)</th> }
          </tr></thead>
          <tbody>
            @for (x of shown(); track x.id) {
              <tr [attr.data-id]="x.id" [attr.data-late]="x.late" [attr.data-budget]="x.budgetState">
                <td>{{ x.code }}</td><td><a [routerLink]="'/projects'" [queryParams]="{}">{{ x.name }}</a></td><td>{{ x.stage }}</td>
                <td>{{ x.progress === null ? '—' : num(x.progress) + '%' }}</td>
                <td [style.color]="x.late ? '#c62828' : null">{{ fmtDate(x.end) }}@if (x.late) { ⚠️ }</td>
                <td [style.color]="x.lateSteps ? '#b26a00' : null">{{ num(x.lateSteps) }}</td><td>{{ money(x.value) }}</td>
                @if (d.can.costs) {
                  <td>{{ money(x.costPeriod) }}</td><td>{{ money(x.costTotal) }}</td><td>{{ money(x.budget) }}</td>
                  <td [style.color]="x.budgetState === 'over' ? '#c62828' : x.budgetState === 'warn' ? '#b26a00' : null">{{ x.budgetUse === null ? BUDGET[x.budgetState] : num(x.budgetUse, 1) + '%' }}</td>
                  <td [style.color]="+x.estProfit < 0 ? '#c62828' : null">{{ money(x.estProfit) }}</td>
                }
                @if (d.can.accounting) { <td>{{ money(x.accounting.profit) }}</td> }
              </tr>
            } @empty { <tr><td colspan="13" class="empty">مفيش مشاريع</td></tr> }
          </tbody>
          <tfoot><tr>
            <th colspan="6">الإجمالي ({{ num(shown().length) }})</th><th>{{ money(d.totals.value) }}</th>
            @if (d.can.costs) { <th>{{ money(d.totals.costPeriod) }}</th><th>{{ money(d.totals.costTotal) }}</th><th></th><th></th><th>{{ money(d.totals.estProfit) }}</th> }
            @if (d.can.accounting) { <th>{{ money(d.totals.accounting.profit) }}</th> }
          </tr></tfoot>
        </table>
      </div>
      @if (d.unregistered?.names?.length) { <p style="font-size:12px;color:#777;margin-top:6px;" id="prUnreg">تكاليف على أسماء مشاريع مش مسجّلة ({{ d.unregistered.names.join('، ') }}): {{ money(d.unregistered.costPeriod) }} في الفترة — داخلة في «تكلفة المشاريع» في اللوحة.</p> }
      <p style="font-size:11px;color:#999;">الإجمالي فوق للمحفظة كلها (بفلتر المشروع)، و«الجارية بس» بتخفي الصفوف من الجدول بس.</p>
    } @else { <p>جاري التحميل…</p> }`,
})
export class ProjectReportPage implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly route = inject(ActivatedRoute);
  readonly r = signal<P>(null);
  readonly projects = signal<{ id: string; name: string }[]>([]);
  readonly error = signal('');
  f = { from: '', to: '', projectId: '' };
  activeOnly = false;
  num = num; money = money; fmtDate = fmtDate; BUDGET = BUDGET;

  shown() { const d = this.r(); return d ? (this.activeOnly ? d.rows.filter((x: P) => x.active) : d.rows) : []; }
  ngOnInit() {
    const q = this.route.snapshot.queryParamMap;
    this.f = { from: q.get('from') || '', to: q.get('to') || '', projectId: q.get('projectId') || '' };
    void this.load();
    firstValueFrom(this.http.get<P>('/api/v1/projects')).then((x) => this.projects.set((x.rows || []).map((p: P) => ({ id: p.id, name: p.name || p.code })))).catch(() => undefined);
  }
  async load() {
    this.error.set('');
    let params = new HttpParams();
    for (const [k, v] of Object.entries(this.f)) if (v) params = params.set(k, v);
    try { const d = await firstValueFrom(this.http.get<P>('/api/v1/reports/projects', { params })); this.r.set(d); this.f.from = d.filter.from; this.f.to = d.filter.to; }
    catch (err) { this.error.set(errorMessage(err, 'تعذر تحميل التقرير')); }
  }
  print() { window.print(); }
  private xlsx(): Promise<P> {
    const w = window as P;
    if (w.XLSX) return Promise.resolve(w.XLSX);
    return new Promise((resolve, reject) => { const sc = document.createElement('script'); sc.src = '/legacy/vendor/xlsx.full.min.js'; sc.onload = () => resolve(w.XLSX); sc.onerror = () => reject(new Error('تعذّر تحميل مكتبة Excel')); document.head.appendChild(sc); });
  }
  /** نفس أعمدة الجدول، والأرقام كأرقام (مش نص) */
  async exportXlsx() {
    const d = this.r(); if (!d) return;
    try {
      const X = await this.xlsx();
      const n = (v: unknown) => (v === null || v === undefined || v === '' ? '' : Number(v));
      const head = ['الكود', 'المشروع', 'المرحلة', 'التنفيذ %', 'ميعاد النهاية', 'متأخر', 'خطوات متأخرة', 'القيمة'];
      if (d.can.costs) head.push('تكلفة الفترة', 'التكلفة (كل المدة)', 'الميزانية', 'الاستهلاك %', 'حالة الميزانية', 'الربحية التقديرية');
      if (d.can.accounting) head.push('الربحية المحاسبية (ظل)');
      const rows = this.shown().map((x: P) => {
        const r: unknown[] = [x.code, x.name, x.stage, n(x.progress), x.end, x.late ? 'نعم' : '', x.lateSteps, n(x.value)];
        if (d.can.costs) r.push(n(x.costPeriod), n(x.costTotal), n(x.budget), n(x.budgetUse), x.budgetState ? BUDGET[x.budgetState] : '', n(x.estProfit));
        if (d.can.accounting) r.push(n(x.accounting.profit));
        return r;
      });
      const tot: unknown[] = ['الإجمالي', '', '', n(d.totals.weightedProgress), '', d.totals.late, d.totals.lateSteps, n(d.totals.value)];
      if (d.can.costs) tot.push(n(d.totals.costPeriod), n(d.totals.costTotal), '', '', '', n(d.totals.estProfit));
      if (d.can.accounting) tot.push(n(d.totals.accounting.profit));
      const meta = [[`تقرير المشاريع — الفترة ${d.filter.from} ← ${d.filter.to}${d.filter.projectName ? ' — ' + d.filter.projectName : ''} — اتحسب ${d.asOf}`], []];
      const ws = X.utils.aoa_to_sheet([...meta, head, ...rows, tot]);
      ws['!cols'] = head.map((h, i) => ({ wch: i === 1 ? 28 : Math.max(10, h.length + 2) }));
      const wb = X.utils.book_new(); wb.Workbook = { Views: [{ RTL: true }] }; X.utils.book_append_sheet(wb, ws, 'المشاريع');
      X.writeFile(wb, `projects-report-${d.filter.from}-${d.filter.to}.xlsx`);
    } catch (err) { this.error.set(errorMessage(err, 'تعذّر التصدير')); }
  }
}
