import { HttpClient, HttpParams } from '@angular/common/http';
import { fmtDate } from '../core/legacy-format';
import { Component, inject, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { exportReport } from '../core/report-export';
import { errorMessage } from '../core/session.service';
import { pageLabel } from '../core/page-labels';
import { DayPipe } from '../core/display.pipes';

/* eslint-disable @typescript-eslint/no-explicit-any */
type P = any;
const num = (n: unknown) => (n === null || n === undefined ? '—' : (Number(n) || 0).toLocaleString('en-US'));
const when = (iso: string) => `${fmtDate(new Date(iso).toLocaleDateString('en-CA', { timeZone: 'Africa/Cairo' }))} · ${new Date(iso).toLocaleTimeString('ar-EG-u-nu-latn', { timeZone: 'Africa/Cairo', hour: 'numeric', minute: '2-digit', second: '2-digit' }).replace(/[\u200e\u200f]/g, '')}`;

/**
 * تقرير سجل التدقيق (11.6، DEC-0150): مين عمل إيه وإمتى — تعديلات البيانات (changes)، وأحداث الموديولات (integration_events)،
 * وأحداث الأمان والإدارة (audit_log). الأرقام من `GET /api/v1/reports/audit` (لمدير النظام بس).
 */
@Component({
  selector: 'app-audit-report',
  imports: [FormsModule, RouterLink, DayPipe],
  template: `
    <div class="page-header">
      <div><h2 class="page-title">📄 سجل التدقيق</h2>
        <p class="page-sub">مين عمل إيه وإمتى — من <a routerLink="/dashboard">مركز المتابعة</a></p></div>
      <div class="page-header-actions no-print" style="display:flex;gap:6px;">
        <button type="button" class="btn btn-outline btn-sm" id="auExport" (click)="exportXlsx()" [disabled]="!r()">⬇️ Excel</button>
        <button type="button" class="btn btn-outline btn-sm" id="auPrint" (click)="print()" [disabled]="!r()">🖨️ طباعة</button>
      </div>
    </div>
    <div class="filters no-print" style="display:flex;gap:10px;flex-wrap:wrap;align-items:flex-end;margin-bottom:12px;">
      <label style="font-size:13px;">من <input id="auFrom" class="input" type="date" [(ngModel)]="f.from"></label>
      <label style="font-size:13px;">لحد <input id="auTo" class="input" type="date" [(ngModel)]="f.to"></label>
      <label style="font-size:13px;">المصدر <select id="auSource" class="input" [(ngModel)]="f.source"><option value="">الكل</option>
        <option value="data">تعديل بيانات</option><option value="event">حدث في موديول</option><option value="security">أمان وإدارة</option></select></label>
      <label style="font-size:13px;">المستخدم <select id="auUser" class="input" [(ngModel)]="f.userId"><option value="">الكل</option>
        @for (u of users(); track u.userId) { <option [value]="u.userId">{{ u.user || u.username }}</option> }</select></label>
      <label style="font-size:13px;">السجل <input id="auEntity" class="input" [(ngModel)]="f.entity" placeholder="مثلاً projects" style="width:120px;"></label>
      <label style="font-size:13px;">بحث <input id="auQ" class="input" [(ngModel)]="f.q" placeholder="رقم / حقل / نوع" style="width:140px;"></label>
      <button type="button" class="btn btn-primary btn-sm" id="auApply" (click)="apply()">تطبيق</button>
    </div>
    @if (error()) { <div class="alert alert-danger" id="auError">{{ error() }}</div> }
    @if (r(); as d) {
      <p style="font-size:12px;color:#666;margin:0 0 8px;" id="auFilter">الفترة: {{ d.filter.from | day }} ← {{ d.filter.to | day }} (بتوقيت القاهرة)</p>
      <div class="stats-row" id="auCards" style="display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:10px;margin-bottom:12px;">
        <div class="stat-card" data-k="entries"><div class="num">{{ num(d.totals.entries) }}</div><div class="lbl">كل السجلات</div></div>
        @for (s of srcIds; track s) { <div class="stat-card" [attr.data-k]="s"><div class="num">{{ num(d.totals.bySource[s]) }}</div><div class="lbl">{{ d.sources[s] }}</div></div> }
      </div>
      <div class="table-wrap">
        <table class="data-table" id="auTable">
          <thead><tr><th>الوقت</th><th>المستخدم</th><th>المصدر</th><th>العملية</th><th>السجل</th><th>الرقم</th><th>التفاصيل (قبل ← بعد)</th></tr></thead>
          <tbody>
            @for (x of d.rows; track x.key) {
              <tr [attr.data-id]="x.key" [attr.data-source]="x.source" [attr.data-action]="x.action" [attr.data-entity]="x.entity">
                <td style="white-space:nowrap;">{{ when(x.at) }}</td><td>{{ x.user || x.username || '—' }}</td><td>{{ x.sourceLabel }}</td><td [title]="x.action">{{ x.actionLabel }}</td>
                <td [title]="x.entity">{{ x.entityLabel || '—' }}</td><td style="font-size:11px;">{{ x.entityId || '—' }}</td>
                <td style="font-size:12px;">
                  @if (x.values?.length) {
                    <ul class="au-values">@for (v of x.values; track v.field) { <li><b [title]="v.field">{{ label(v) }}:</b> <span class="au-before">{{ v.before }}</span> <span aria-label="بقت">←</span> <span class="au-after">{{ v.after }}</span></li> }</ul>
                  } @else { {{ detail(x) }} }
                </td>
              </tr>
            } @empty { <tr><td colspan="7" class="empty">مفيش سجلات في الفترة دي</td></tr> }
          </tbody>
          <tfoot><tr><th colspan="7">المعروض {{ num(d.rows.length ? d.offset + 1 : 0) }}–{{ num(d.offset + d.rows.length) }} من {{ num(d.totals.entries) }}</th></tr></tfoot>
        </table>
      </div>
      <div class="no-print" style="display:flex;gap:6px;margin-top:8px;">
        <button type="button" class="btn btn-outline btn-sm" id="auPrev" (click)="page(-1)" [disabled]="d.offset === 0">‹ الأحدث</button>
        <button type="button" class="btn btn-outline btn-sm" id="auNext" (click)="page(1)" [disabled]="d.offset + d.rows.length >= d.totals.entries">الأقدم ›</button>
      </div>
      <p style="font-size:11px;color:#999;">الأحدث الأول. محتوى أحداث الموديولات (payload) مش بيظهر هنا — بس النوع والسجل والرقم. الـ Excel بيصدّر الصفحة المعروضة.</p>
    } @else if (!error()) { <p>جاري التحميل…</p> }`,
})
export class AuditReportPage implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly route = inject(ActivatedRoute);
  readonly r = signal<P>(null);
  readonly users = signal<P[]>([]);
  readonly error = signal('');
  f = { from: '', to: '', source: '', userId: '', entity: '', q: '' };
  offset = 0;
  readonly limit = 200;
  readonly srcIds = ['data', 'event', 'security'];
  num = num; when = when;

  label(v: P) { return String(v.field).startsWith('page:') ? `صفحة ${pageLabel(v.label)}` : v.label; }
  /** نص التفاصيل للـ Excel ولما مايبقاش فيه قيم قبل/بعد */
  detail(x: P) {
    if (x.values?.length) return x.values.map((v: P) => `${this.label(v)}: ${v.before} ← ${v.after}`).join(' | ');
    if (x.fields?.length) return x.fields.join('، ');
    if (x.details && typeof x.details === 'object') return Object.entries(x.details).filter(([k]) => k !== 'action').map(([k, v]) => `${k}: ${typeof v === 'object' ? JSON.stringify(v) : v}`).join(' · ');
    return '';
  }
  ngOnInit() {
    const q = this.route.snapshot.queryParamMap;
    this.f = { ...this.f, from: q.get('from') || '', to: q.get('to') || '' };
    void this.load();
  }
  apply() { this.offset = 0; void this.load(); }
  page(dir: number) { this.offset = Math.max(0, this.offset + dir * this.limit); void this.load(); }
  private seq = 0;
  async load() {
    const my = ++this.seq; // رد متأخر من فلتر سابق مايكتبش فوق الأحدث
    this.error.set('');
    let params = new HttpParams().set('limit', this.limit).set('offset', this.offset);
    for (const [k, v] of Object.entries(this.f)) if (v) params = params.set(k, v);
    try {
      const d = await firstValueFrom(this.http.get<P>('/api/v1/reports/audit', { params }));
      if (my !== this.seq) return;
      this.r.set(d); this.f.from = d.filter.from; this.f.to = d.filter.to;
      if (!this.f.userId) this.users.set(d.totals.byUser);
    } catch (err) { if (my !== this.seq) return; this.r.set(null); this.error.set(errorMessage(err, 'تعذر تحميل السجل')); }
  }
  print() { window.print(); }
  async exportXlsx() {
    const d = this.r(); if (!d) return;
    try {
      const head = ['الوقت', 'المستخدم', 'المصدر', 'العملية', 'السجل', 'الرقم', 'التفاصيل (قبل ← بعد)'];
      const rows = d.rows.map((x: P) => [when(x.at), x.user || x.username || '', x.sourceLabel, x.actionLabel, x.entityLabel, x.entityId || '', this.detail(x)]);
      await exportReport({ title: `سجل التدقيق — الفترة ${fmtDate(d.filter.from)} ← ${fmtDate(d.filter.to)} — ${d.offset + 1}–${d.offset + d.rows.length} من ${d.totals.entries}`, sheet: 'سجل التدقيق',
        file: `audit-log-${d.filter.from}-${d.filter.to}.xlsx`, head, rows, wide: [0, 6] });
    } catch (err) { this.error.set(errorMessage(err, 'تعذّر التصدير')); }
  }
}
