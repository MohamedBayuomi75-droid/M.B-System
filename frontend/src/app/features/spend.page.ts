import { HttpClient, HttpParams } from '@angular/common/http';
import { Component, Input, computed, inject, OnInit, signal } from '@angular/core';
import { fmtDate } from '../core/legacy-format';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';

import { formatMoney } from '../core/money';
import { buildRows, exportReport } from '../core/report-export';
import { errorMessage, SessionService } from '../core/session.service';

interface Row { date: string; accountCode: string; accountName: string; code: string; title: string; project: string | null; due: string; paid: string | null; posted: boolean }
interface Summary {
  totals: { due: string; paid: string; outstanding: string; unposted: string };
  cards: { code: string; name: string; due: string; count: number }[];
  rows: Row[];
  projects: { id: string; name: string }[];
}

/** المصروفات (مجموعة 6) أو تكاليف المشروعات (مجموعة 5): المستحق والمدفوع. قراءة بس، والإدخال من صفحة السجلات. */
@Component({
  selector: 'app-spend',
  imports: [FormsModule, RouterLink],
  template: `
    <div [class.page]="!embedded">
      @if (!embedded) {
      <div class="sp-head">
        <div><h2 class="page-title" style="margin:0;">{{ cost ? 'تكاليف المشروعات' : 'المصروفات' }}</h2>
          <p class="page-sub" style="margin:4px 0 0;">{{ cost ? 'اللي بيتصرف على تنفيذ المشروعات' : 'الإداري والتسويق والتمويل وباقي مصروفات الشركة' }}</p></div>
        <div class="sp-actions">
          @if (data()) { <button type="button" class="btn btn-outline btn-sm" id="spExport" (click)="exportXlsx()">تصدير Excel</button> }
          @if (session.can('expenses', 'add')) { <a class="btn btn-primary btn-sm" id="spAdd" [routerLink]="side === 'cost' ? '/costs' : '/expenses'" [queryParams]="{ add: side }">+ {{ cost ? 'تكلفة جديدة' : 'مصروف جديد' }}</a> }
        </div>
      </div>
      <nav class="sp-actions sp-links">
        <a id="spDetails" [routerLink]="cost ? '/costs' : '/expenses'">السجلات التفصيلية</a>
        <a [routerLink]="cost ? '/expenses' : '/costs'">{{ cost ? 'المصروفات' : 'تكاليف المشروعات' }}</a>
      </nav>
      } @else if (data()) { <div class="sp-actions"><button type="button" class="btn btn-outline btn-sm" id="spExport" (click)="exportXlsx()">تصدير ملخص الفروع</button></div> }
      @if (error()) { <div class="alert alert-error" role="alert">{{ error() }}</div> }
      @if (data(); as d) {
        <div class="filters-bar sp-actions">
          <select class="input" id="spProject" [(ngModel)]="project" (ngModelChange)="load()">
            <option value="">كل المشروعات</option>
            @for (p of d.projects; track p.id) { <option [value]="p.id">{{ p.name }}</option> }
          </select>
          <label>من <input class="input" type="date" id="spFrom" [(ngModel)]="from" (ngModelChange)="load()"></label>
          <label>إلى <input class="input" type="date" id="spTo" [(ngModel)]="to" (ngModelChange)="load()"></label>
        </div>
        <div class="sp-grid">
          <div class="stat-card"><div class="num" id="spDue">{{ money(d.totals.due) }}</div><div class="lbl">الإجمالي</div></div>
          <div class="stat-card"><div class="num" id="spPaid">{{ money(d.totals.paid) }}</div><div class="lbl">المدفوع</div></div>
          <div class="stat-card"><div class="num" id="spOutstanding">{{ money(d.totals.outstanding) }}</div><div class="lbl">لسه عليك</div></div>
          <div class="stat-card"><div class="num" id="spUnposted">{{ money(d.totals.unposted) }}</div><div class="lbl">لسه مش مرحَّل</div></div>
        </div>
        <h3 class="sp-sub">الفروع</h3>
        <div class="sp-grid">
          <button type="button" class="stat-card sp-card" data-fam="" [class.on]="!family()" [attr.aria-pressed]="!family()" (click)="family.set('')"><div class="lbl">كل الفروع</div>@if (!embedded) { <div class="num">{{ money(d.totals.due) }}</div> }</button>
          @for (c of d.cards; track c.code) {
            <button type="button" class="stat-card sp-card" [attr.data-fam]="c.code" [class.on]="family() === c.code" [attr.aria-pressed]="family() === c.code" (click)="family.set(c.code)"><div class="lbl">{{ c.name }}</div><div class="num">{{ money(c.due) }}</div></button>
          }
        </div>
        <div class="table-wrap">
          <table class="table" id="spTable">
            <thead><tr><th>التاريخ</th><th>البند</th><th>البيان</th><th>المشروع</th><th>المبلغ</th><th>المدفوع</th><th>الدفتر</th></tr></thead>
            <tbody>
              @for (r of rows(); track $index) {
                <tr><td>{{ fmtDate(r.date) }}</td><td>{{ r.accountName }}</td><td>{{ r.title }} <small>{{ r.code }}</small></td><td>{{ r.project || '—' }}</td>
                  <td>{{ money(r.due) }}</td><td>{{ r.paid === null ? '—' : money(r.paid) }}</td>
                  <td><span class="badge" [class.badge-ok]="r.posted">{{ r.posted ? 'مرحَّل' : 'لسه' }}</span></td></tr>
              } @empty { <tr><td colspan="7" style="text-align:center;padding:24px;">مفيش حركات في الفترة دي.</td></tr> }
            </tbody>
          </table>
        </div>
        <p class="page-sub">هنا المصروفات المعتمدة ببند من الدليل والقيود المرحَّلة. اليوميات وسجلات الأشخاص اللي لسه ماترحّلتش موجودة في السجلات التفصيلية.</p>
      }
    </div>`,
  styles: `
    .sp-head { display:flex; justify-content:space-between; align-items:center; gap:10px; flex-wrap:wrap; }
    .sp-actions { display:flex; gap:8px; flex-wrap:wrap; align-items:center; }
    .sp-links { margin-top:8px; }
    .sp-links a { font-size:13px; color:var(--ink-soft, inherit); text-decoration:underline; }
    .filters-bar { margin:12px 0; }
    .sp-grid { display:grid; grid-template-columns:repeat(auto-fit,minmax(140px,1fr)); gap:10px; margin-bottom:12px; }
    .sp-card { cursor:pointer; text-align:start; font:inherit; color:inherit; }
    .sp-card.on { outline:2px solid var(--accent, #2563eb); }
    .sp-sub { margin:8px 0; font-size:15px; }
  `,
})
export class SpendPage implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly router = inject(Router);
  protected readonly session = inject(SessionService);
  /** جوه صفحة المصروفات: ملخص مجموعة 6 من غير رأس صفحة */
  @Input() embedded = false;
  /** الملخص المدمج جوه صفحة السجلات بياخد نوعه من هنا */
  @Input('side') embeddedSide?: 'cost' | 'expense';
  private readonly routeSide: 'cost' | 'expense' | undefined = inject(ActivatedRoute).snapshot.data['side'];
  protected get side(): 'cost' | 'expense' { return this.embedded ? this.embeddedSide ?? 'expense' : this.routeSide ?? 'expense'; }
  protected get cost(): boolean { return this.side === 'cost'; }

  readonly data = signal<Summary | null>(null);
  readonly error = signal('');
  readonly family = signal('');
  project = '';
  from = '';
  to = '';

  readonly rows = computed(() => (this.data()?.rows ?? []).filter((r) => r.accountCode.startsWith(this.family())));

  ngOnInit(): void {
    // من غير صلاحية التقارير: على طول لصفحة السجلات، عشان الإدخال مايضيعش
    if (!this.session.can('gl.reports')) { if (!this.embedded) void this.router.navigateByUrl(this.cost ? '/costs' : '/expenses', { replaceUrl: true }); return; }
    void this.load();
  }

  readonly fmtDate = fmtDate;
  money(v: string): string { return formatMoney(v); }

  private seq = 0;
  async load(): Promise<void> {
    const my = ++this.seq; // رد متأخر من فلتر سابق مايكتبش فوق الأحدث
    let params = new HttpParams().set('side', this.side);
    for (const [k, v] of [['projectId', this.project], ['from', this.from], ['to', this.to]]) if (v) params = params.set(k, v);
    try {
      const d = await firstValueFrom(this.http.get<Summary>('/api/v1/gl/spend/summary', { params }));
      if (my !== this.seq) return;
      this.data.set(d);
      this.error.set('');
    } catch (err) { if (my !== this.seq) return; this.data.set(null); this.error.set(errorMessage(err, 'تعذّر التحميل')); }
  }

  async exportXlsx(): Promise<void> {
    const name = this.cost ? 'تكاليف المشروعات' : 'المصروفات';
    const head = ['التاريخ', 'البند', 'البيان', 'الرقم', 'المشروع', 'المبلغ', 'المدفوع', 'الدفتر'];
    const b = buildRows(head, this.rows().map((r) => [r.date, r.accountName, r.title, r.code, r.project ?? '', r.due, r.paid ?? '', r.posted ? 'مرحَّل' : 'لسه']), [5, 6]);
    try { await exportReport({ title: name, sheet: name, file: name + '.xlsx', head, rows: b.rows, decimals: b.decimals, wide: [1, 2, 4] }); }
    catch (err) { this.error.set(errorMessage(err, 'تعذّر التصدير')); }
  }
}
