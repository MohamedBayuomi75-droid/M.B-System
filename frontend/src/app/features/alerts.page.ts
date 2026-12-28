import { HttpClient, HttpParams } from '@angular/common/http';
import { Component, inject, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { exportReport } from '../core/report-export';
import { DayPipe } from '../core/display.pipes';
import { errorMessage } from '../core/session.service';

/* eslint-disable @typescript-eslint/no-explicit-any */
type P = any;
const num = (n: unknown) => (n === null || n === undefined ? '—' : (Number(n) || 0).toLocaleString('en-US'));
const TH = [
  { k: 'budgetWarnPct', label: 'تحذير الميزانية (%)', min: 50, max: 100 },
  { k: 'supplierAgeDays', label: 'عمر مستحق المورد (يوم)', min: 1, max: 3650 },
  { k: 'approvalDays', label: 'تأخير الاعتماد (يوم)', min: 1, max: 365 },
  { k: 'docSoonDays', label: 'قرب انتهاء المستندات (يوم)', min: 1, max: 365 },
] as const;

/**
 * مركز التنبيهات (11.7، DEC-0150 د-9): القواعد بحدودها من الإعدادات — الميزانية، ومستحقات الموردين القديمة، والاعتمادات المتأخرة، وخطوات المشاريع،
 * وبنود السلامة والجودة، ومستندات الأشخاص، ومستندات الأرشيف المنتهية والقريبة من الانتهاء، والأصناف تحت الحد الأدنى. كل تنبيه بيفتح المستند نفسه. الأرقام من `GET /api/v1/alerts`.
 */
@Component({
  selector: 'app-alerts',
  imports: [FormsModule, RouterLink, DayPipe],
  template: `
    <div class="page-header">
      <div><h2 class="page-title">🔔 مركز التنبيهات</h2>
        <p class="page-sub">الحاجات اللي محتاجة تتعمل دلوقتي — من <a routerLink="/dashboard">مركز المتابعة</a></p></div>
      <div class="page-header-actions no-print" style="display:flex;gap:6px;">
        <button type="button" class="btn btn-outline btn-sm" id="alExport" (click)="exportXlsx()" [disabled]="!r()">⬇️ Excel</button>
        <button type="button" class="btn btn-outline btn-sm" id="alPrint" (click)="print()" [disabled]="!r()">🖨️ طباعة</button>
      </div>
    </div>
    @if (error()) { <div class="alert alert-danger" id="alError">{{ error() }}</div> }
    @if (r(); as d) {
      <div class="stats-row" id="alCards" style="display:grid;grid-template-columns:repeat(auto-fill,minmax(170px,1fr));gap:10px;margin-bottom:12px;">
        <div class="stat-card" data-k="total" [class.active]="!f.rule && !f.level" style="cursor:pointer;" (click)="pick('', '')"><div class="num">{{ num(d.totals.total) }}</div><div class="lbl">كل التنبيهات</div></div>
        <div class="stat-card debt" data-k="danger" [class.active]="f.level === 'danger'" style="cursor:pointer;" (click)="pick('', 'danger')"><div class="num">{{ num(d.totals.danger) }}</div><div class="lbl">🔴 محتاج تصرف</div></div>
        <div class="stat-card" data-k="warn" [class.active]="f.level === 'warn'" style="cursor:pointer;" (click)="pick('', 'warn')"><div class="num">{{ num(d.totals.warn) }}</div><div class="lbl">🟠 تحذير</div></div>
      </div>
      <div class="no-print" id="alRules" style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:12px;">
        @for (x of d.rules; track x.id) {
          @if (x.available) {
            <button type="button" class="btn btn-sm" [class.btn-primary]="f.rule === x.id" [class.btn-outline]="f.rule !== x.id" [attr.data-rule]="x.id" (click)="pick(f.rule === x.id ? '' : x.id, f.level)">{{ x.icon }} {{ x.label }} ({{ num(x.count) }})</button>
          } @else { <span class="badge" [attr.data-rule]="x.id" data-off="1" title="مالكش صلاحية على مصدر القاعدة دي" style="opacity:.55;">{{ x.icon }} {{ x.label }} — مش متاحة</span> }
        }
      </div>
      <div class="table-wrap">
        <table class="data-table" id="alTable">
          <thead><tr><th></th><th>التنبيه</th><th>بخصوص</th><th>التفاصيل</th><th>التاريخ</th><th class="no-print"></th></tr></thead>
          <tbody>
            @for (x of d.rows; track x.key) {
              <tr [attr.data-id]="x.key" [attr.data-rule]="x.rule" [attr.data-level]="x.level">
                <td>{{ x.level === 'danger' ? '🔴' : '🟠' }}</td><td [style.color]="x.level === 'danger' ? '#c62828' : '#b26a00'">{{ x.title }}</td><td>{{ x.subject }}</td>
                <td style="font-size:12px;">{{ x.detail }}</td><td style="white-space:nowrap;">{{ x.date ? (x.date | day) : '—' }}</td>
                <td class="no-print"><a class="btn btn-outline btn-sm al-open" [routerLink]="x.link.path" [queryParams]="x.link.query">فتح</a></td>
              </tr>
            } @empty { <tr><td colspan="6" class="empty">مفيش تنبيهات 🎉</td></tr> }
          </tbody>
          <tfoot><tr><th colspan="6">المعروض {{ num(d.rows.length) }} من {{ num(d.totals.total) }}</th></tr></tfoot>
        </table>
      </div>
      <div class="no-print" id="alThresholds" style="margin-top:14px;">
        <strong>⚙️ حدود التنبيهات</strong>
        <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:flex-end;margin-top:8px;">
          @for (t of th; track t.k) {
            <label style="font-size:13px;">{{ t.label }} <input class="input" type="number" [id]="'alTh_' + t.k" [min]="t.min" [max]="t.max" style="width:90px;" [(ngModel)]="edit[t.k]" [disabled]="!d.canEditThresholds"></label>
          }
          @if (d.canEditThresholds) { <button type="button" class="btn btn-primary btn-sm" id="alThSave" [disabled]="saving()" (click)="save()">حفظ الحدود</button> }
        </div>
        @if (saved()) { <p style="color:#2e7d32;font-size:12px;" id="alThSaved">✓ الحدود اتحفظت، والتنبيهات اتحسبت من جديد</p> }
        <p style="font-size:11px;color:#999;">الحدود بتتحفظ في الإعدادات، وبتتطبق على التنبيهات وعلى مؤشرات اللوحة (الميزانية والاعتمادات).@if (!d.canEditThresholds) { التعديل للمدير أو المدير المالي. }</p>
      </div>
    } @else if (!error()) { <p>جاري التحميل…</p> }`,
})
export class AlertsPage implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly route = inject(ActivatedRoute);
  readonly r = signal<P>(null);
  readonly error = signal('');
  readonly saving = signal(false);
  readonly saved = signal(false);
  f = { rule: '', level: '' };
  edit: Record<string, number> = {};
  readonly th = TH;
  num = num;

  ngOnInit() {
    const q = this.route.snapshot.queryParamMap;
    this.f = { rule: q.get('rule') || '', level: q.get('level') || '' };
    void this.load();
  }
  pick(rule: string, level: string) { this.f = { rule, level }; void this.load(); }
  private seq = 0;
  async load() {
    const my = ++this.seq; // رد متأخر من فلتر سابق مايكتبش فوق الأحدث
    this.error.set('');
    let params = new HttpParams();
    for (const [k, v] of Object.entries(this.f)) if (v) params = params.set(k, v);
    try { const d = await firstValueFrom(this.http.get<P>('/api/v1/alerts', { params })); if (my !== this.seq) return; this.r.set(d); this.edit = { ...d.thresholds }; }
    catch (err) { if (my !== this.seq) return; this.r.set(null); this.error.set(errorMessage(err, 'تعذر تحميل التنبيهات')); }
  }
  async save() {
    this.saving.set(true); this.saved.set(false); this.error.set('');
    try {
      const body = Object.fromEntries(TH.map((t) => [t.k, Math.round(Number(this.edit[t.k]))]));
      await firstValueFrom(this.http.put<P>('/api/v1/alerts/thresholds', body));
      await this.load(); this.saved.set(true);
    } catch (err) { this.error.set(errorMessage(err, 'تعذر حفظ الحدود')); }
    finally { this.saving.set(false); }
  }
  print() { window.print(); }
  async exportXlsx() {
    const d = this.r(); if (!d) return;
    try {
      const rule = new Map((d.rules as P[]).map((x) => [x.id, x.label]));
      await exportReport({ title: `مركز التنبيهات — ${d.today} — ${d.rows.length} من ${d.totals.total}`, sheet: 'التنبيهات', file: `alerts-${d.today}.xlsx`,
        head: ['المستوى', 'القاعدة', 'التنبيه', 'بخصوص', 'التفاصيل', 'التاريخ'],
        rows: d.rows.map((x: P) => [x.level === 'danger' ? 'محتاج تصرف' : 'تحذير', rule.get(x.rule) || x.rule, x.title, x.subject, x.detail, x.date]), wide: [2, 3, 4] });
    } catch (err) { this.error.set(errorMessage(err, 'تعذّر التصدير')); }
  }
}
