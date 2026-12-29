import { HttpClient, HttpParams } from '@angular/common/http';
import { Component, inject, OnInit, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { firstValueFrom } from 'rxjs';

import { fmtDate } from '../core/legacy-format';
import { formatCost } from '../core/money';
import { errorMessage } from '../core/session.service';

interface Row { id: string | null; name: string; registered: boolean; cost: string; ledger: string; difference: string; budget: string; budgetStatus: string; share: string; withShare: string; collected: string; net: string }
interface Center { id: string | null; code: string; name: string; kindLabel: string; cost: string; ledger: string; difference: string; share: string; withShare: string }
interface Overview {
  pool: string; poolAdmin: string; poolShared: string; rows: Row[]; centers: Center[]; unregistered: string[];
  categories: { key: string; label: string; count: number; amount: string; pct: string }[];
  totals: { cost: string; projects: string; centers: string; ledger: string; difference: string; budget: string; remaining: string; share: string; withShare: string; collected: string; net: string };
}

/** تبويب «تكلفة وربحية المشاريع والتشغيل»: كل الأرقام من حساب واحد على السيرفر (مفيش أي جمع هنا) */
@Component({
  selector: 'app-cost-overview',
  imports: [FormsModule],
  template: `
    <div class="filters-bar filters-bar-inline co-bar">
      <label>من <input class="input gx-date" type="date" id="coFrom" [attr.data-text]="dateText(from)" [(ngModel)]="from" (ngModelChange)="load()"></label>
      <label>إلى <input class="input gx-date" type="date" id="coTo" [attr.data-text]="dateText(to)" [(ngModel)]="to" (ngModelChange)="load()"></label>
      @if (from || to) { <button type="button" class="btn btn-outline btn-sm" id="coClear" (click)="from = ''; to = ''; load()">كل الفترات</button> }
      <button type="button" class="btn btn-outline btn-sm" id="btnCostDetail" (click)="detail.emit()">تفصيل كل مشروع بالفئات وقيود الأستاذ</button>
    </div>
    @if (error()) { <div class="alert alert-error" role="alert">{{ error() }}</div> }
    @if (data(); as d) {
      <!-- data-cu: من غير عدّ تصاعدي، عشان الرقم المعروض يبقى النهائي من أول لحظة -->
      <div class="stats-row co-cards" id="costCards">
        <div class="stat-card debt"><div class="num" id="costGrand" data-cu="1">{{ money(d.totals.cost) }}</div><div class="lbl">إجمالي التكاليف الفعلية</div><small>مشاريع {{ money(d.totals.projects) }} + تشغيل {{ money(d.totals.centers) }}</small></div>
        <div class="stat-card"><div class="num" id="costLedger" data-cu="1">{{ money(d.totals.ledger) }}</div><div class="lbl">المرحّل في الأستاذ</div><small>قيود المجموعة 5</small></div>
        <div class="stat-card"><div class="num" id="costDiff" data-cu="1">{{ money(d.totals.difference) }}</div><div class="lbl">الفرق</div><small>تكلفة لسه ماترحّلتش</small></div>
        <div class="stat-card"><div class="num" id="costBudget" data-cu="1">{{ money(d.totals.budget) }}</div><div class="lbl">موازنة المشاريع</div><small>المتبقي منها {{ money(d.totals.remaining) }}</small></div>
      </div>
      <h3 class="co-title">المشاريع ومراكز التشغيل <small class="co-soft">(المبالغ بالجنيه)</small></h3>
      <div class="table-wrap"><table class="data-table" id="caProjects">
        <thead><tr><th>المشروع / المركز</th><th>التكلفة الفعلية</th><th>المرحّل في الأستاذ</th><th>الفرق</th><th>الموازنة</th><th>نصيب الإداري والمشترك</th><th>التكلفة بعد التوزيع</th><th>المحصّل</th><th>المحصّل − التكلفة</th></tr></thead>
        <tbody>
          @for (r of d.rows; track r.name) {
            <tr [attr.data-project]="r.id">
              <td>@if (r.id) { <button type="button" class="co-link" title="بنود المقايسة والموازنة" (click)="pick.emit(r.id)">{{ r.name }}</button> } @else { {{ r.name }} <small class="co-soft">(اسم غير مسجّل كمشروع)</small> }</td>
              <td><strong>{{ num(r.cost) }}</strong></td><td>{{ num(r.ledger) }}</td><td>{{ num(r.difference) }}</td>
              <td>@if (zero(r.budget)) { — } @else { {{ num(r.budget) }} @if (r.budgetStatus === 'over') { <span class="badge badge-danger">تجاوز</span> } @else if (r.budgetStatus === 'warn') { <span class="badge badge-warn">قارب</span> } }</td>
              <td>{{ num(r.share) }}</td><td>{{ num(r.withShare) }}</td><td>{{ num(r.collected) }}</td><td [class.co-neg]="r.net.startsWith('-')">{{ num(r.net) }}</td>
            </tr>
          } @empty { <tr><td colspan="9" class="co-none">مفيش مشاريع.</td></tr> }
          @for (c of d.centers; track c.id) {
            <tr class="co-center" [attr.data-center]="c.code"><td>{{ c.name }}@if (c.kindLabel && !c.name.includes(c.kindLabel)) { <small class="co-soft"> {{ c.kindLabel }}</small> }</td><td><strong>{{ num(c.cost) }}</strong></td><td>{{ num(c.ledger) }}</td><td>{{ num(c.difference) }}</td><td>—</td><td>{{ num(c.share) }}</td><td>{{ num(c.withShare) }}</td><td>—</td><td>—</td></tr>
          }
        </tbody>
        <tfoot><tr><th>الإجمالي</th><th id="costTotalRow">{{ num(d.totals.cost) }}</th><th>{{ num(d.totals.ledger) }}</th><th>{{ num(d.totals.difference) }}</th><th>{{ num(d.totals.budget) }}</th><th>{{ num(d.totals.share) }}</th><th>{{ num(d.totals.withShare) }}</th><th>{{ num(d.totals.collected) }}</th><th>{{ num(d.totals.net) }}</th></tr></tfoot>
      </table></div>
      <p class="page-sub co-note">التوزيع للعرض بس ومفيش عليه قيود: مصروفات إدارية {{ money(d.poolAdmin) }} + تشغيل مشترك {{ money(d.poolShared) }}، بنسبة تكلفة كل مشروع. والفرق بالسالب معناه قيود مرحّلة على المركز مالهاش سند تكلفة (زي وقود أو مرتبات من غير مشروع).</p>
      <h3 class="co-title">نسب الفئات من الإجمالي <small class="co-soft">(المبالغ بالجنيه)</small></h3>
      <div class="table-wrap"><table class="data-table" id="costSplit">
        <thead><tr><th>الفئة</th><th>مشاريع / مراكز</th><th>المبلغ</th><th>النسبة</th></tr></thead>
        <tbody>@for (c of d.categories; track c.key) { <tr [attr.data-cat]="c.key"><td>{{ c.label }}</td><td>{{ c.count }}</td><td><strong>{{ num(c.amount) }}</strong></td><td><div class="co-pct"><span class="co-bar-bg"><i [style.width.%]="c.pct"></i></span>{{ c.pct }}%</div></td></tr> }</tbody>
        <tfoot><tr><th>الإجمالي</th><th></th><th>{{ num(d.totals.cost) }}</th><th>{{ zero(d.totals.cost) ? '0' : '100' }}%</th></tr></tfoot>
      </table></div>
    } @else if (!error()) { <p>جاري التحميل…</p> }
  `,
  styles: `
    .co-bar { margin-bottom:12px; }
    .co-cards { display:grid; grid-template-columns:repeat(4,minmax(0,1fr)); gap:10px; margin-bottom:14px; }
    @media (max-width:900px) { .co-cards { grid-template-columns:repeat(2,minmax(0,1fr)); } }
    @media (max-width:480px) { .co-cards { grid-template-columns:1fr; } }
    .co-cards .num { line-height:1.5; white-space:nowrap; }
    .co-soft { color:var(--ink-soft); font-size:11.5px; font-weight:400; }
    .co-cards small { color:var(--ink-soft); font-size:11.5px; } .co-cards .stat-card:nth-child(2) small { color:#e8ddc0; }
    #caProjects td, #caProjects th { white-space:nowrap; } #caProjects td:first-child { white-space:normal; }
    .co-title { font-size:15px; margin:16px 0 8px; }
    .co-link { background:none; border:0; padding:0; font:inherit; color:inherit; text-decoration:underline; cursor:pointer; text-align:start; }
    .co-neg { color:var(--danger,#b3261e); }
    .co-note { margin:8px 0 0; }
    .co-none { text-align:center; padding:16px; }
    .co-pct { display:flex; gap:8px; align-items:center; }
    .co-bar-bg { flex:1; min-width:70px; height:8px; border-radius:6px; background:var(--line-soft,#efe9d9); overflow:hidden; }
    .co-bar-bg i { display:block; height:100%; background:var(--accent,#2f6f4e); }
  `,
})
export class CostOverviewComponent implements OnInit {
  private readonly http = inject(HttpClient);
  /** اسم المشروع ← موازنة بنوده */
  readonly pick = output<string>();
  readonly detail = output<void>();
  readonly data = signal<Overview | null>(null);
  readonly error = signal('');
  from = ''; to = '';
  readonly money = formatCost;
  /** جوه الجدول من غير «ج.م» عشان الأعمدة ماتنزلش سطرين */
  readonly num = (v: string) => formatCost(v).replace(' ج.م', '');

  ngOnInit(): void { void this.load(); }
  dateText(v: string): string { return fmtDate(v) || 'يوم/شهر/سنة'; }
  zero(v: string): boolean { return /^-?0*(\.0*)?$/.test(v); }

  private seq = 0;
  async load(): Promise<void> {
    const my = ++this.seq; // رد متأخر من فترة سابقة مايكتبش فوق الأحدث
    let params = new HttpParams();
    if (this.from) params = params.set('from', this.from);
    if (this.to) params = params.set('to', this.to);
    try {
      const d = await firstValueFrom(this.http.get<Overview>('/api/v1/project-cost/analysis', { params }));
      if (my === this.seq) { this.data.set(d); this.error.set(''); }
    } catch (err) { if (my === this.seq) { this.data.set(null); this.error.set(errorMessage(err, 'تعذّر تحميل التكاليف')); } }
  }
}
