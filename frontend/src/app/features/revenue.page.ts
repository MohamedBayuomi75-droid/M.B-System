import { HttpClient, HttpParams } from '@angular/common/http';
import { Component, computed, inject, OnInit, signal } from '@angular/core';
import { fmtDate } from '../core/legacy-format';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Params, RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';

import { formatMoney } from '../core/money';
import { buildRows, exportReport } from '../core/report-export';
import { errorMessage, SessionService } from '../core/session.service';
import { RevenueOtherComponent } from './revenue-other.component';

interface Row { date: string; family: string; code: string; title: string; project: string | null; customer: string | null; due: string; collected: string | null; posted: boolean }
interface Summary {
  totals: { due: string; collected: string; outstanding: string; unposted: string };
  cards: { code: string; name: string; due: string; count: number }[];
  rows: Row[];
  projects: { id: string; name: string }[];
  changeOrders: { date: string; code: string; title: string; amount: string; contract: string; project: string | null; customer: string | null }[];
}

/** رابط بصلاحية صفحته؛ والتسجيل بصلاحية الإضافة */
interface PageLink { page: string; action?: 'add'; path: string; query?: Params; label: string }

/** الإيرادات: كل مصادر الدخل، المستحق والمحصّل. قراءة بس — الإدخال من صفحة كل مستند (مفيش تسجيل مزدوج). */
@Component({
  selector: 'app-revenue',
  imports: [FormsModule, RouterLink, RevenueOtherComponent],
  template: `
    <div class="page">
      <div class="rv-head">
        <div><h2 class="page-title" style="margin:0;">الإيرادات</h2><p class="page-sub" style="margin:4px 0 0;">كل اللي الشركة بتكسبه، المستحق والمحصّل</p></div>
        <div class="rv-actions">
          @if (data()) { <button type="button" class="btn btn-outline btn-sm" id="rvExport" (click)="exportXlsx()">تصدير Excel</button> }
          <button type="button" class="btn btn-primary btn-sm" id="rvAdd" [attr.aria-expanded]="adding()" (click)="adding.set(!adding())">+ إيراد جديد</button>
        </div>
      </div>
      <div class="tk-tabs">
        <button type="button" id="rvTabAll" class="btn btn-sm" [class.btn-primary]="tab() === 'all'" [class.btn-outline]="tab() !== 'all'" (click)="show('all')">كل الإيرادات</button>
        <button type="button" id="rvTabContracting" class="btn btn-sm" [class.btn-primary]="tab() === 'contracting'" [class.btn-outline]="tab() !== 'contracting'" (click)="show('contracting')">المقاولات (قراءة بس)</button>
        <button type="button" id="rvTabOther" class="btn btn-sm" [class.btn-primary]="tab() === 'other'" [class.btn-outline]="tab() !== 'other'" (click)="show('other')">إيرادات غير المقاولات</button>
      </div>
      @if (adding()) {
        <div class="rv-actions rv-add" id="rvAddMenu">
          @for (a of addLinks(); track a.path) { <a class="btn btn-outline btn-sm" [routerLink]="a.path" [queryParams]="a.query">{{ a.label }}</a> }
        </div>
      }
      <nav class="rv-actions rv-links">
        @for (l of links(); track l.path) { <a [routerLink]="l.path" [queryParams]="l.query">{{ l.label }}</a> }
      </nav>
      @if (error()) { <div class="alert alert-error" role="alert">{{ error() }}</div> }
      @if (tab() === 'other' && data()) { <app-revenue-other [projects]="data()!.projects" (changed)="load()" /> }
      @if (data(); as d) {
       @if (tab() !== 'other') {
        <div class="filters-bar rv-actions">
          <select class="input" id="rvProject" [(ngModel)]="project" (ngModelChange)="load()">
            <option value="">كل المشروعات</option>
            @for (p of d.projects; track p.id) { <option [value]="p.id">{{ p.name }}</option> }
          </select>
          <label>من <input class="input" type="date" id="rvFrom" [(ngModel)]="from" (ngModelChange)="load()"></label>
          <label>إلى <input class="input" type="date" id="rvTo" [(ngModel)]="to" (ngModelChange)="load()"></label>
        </div>
        <div class="stats-row">
          <div class="stat-card"><div class="num" id="rvDue">{{ money(d.totals.due) }}</div><div class="lbl">المستحق</div></div>
          <div class="stat-card"><div class="num" id="rvCollected">{{ money(d.totals.collected) }}</div><div class="lbl">المحصّل</div></div>
          <div class="stat-card"><div class="num" id="rvOutstanding">{{ money(d.totals.outstanding) }}</div><div class="lbl">لسه عند العملاء</div></div>
          <div class="stat-card"><div class="num" id="rvUnposted">{{ money(d.totals.unposted) }}</div><div class="lbl">لسه مش مرحَّل</div></div>
        </div>
       @if (tab() === 'all') {
        <h3 class="rv-sub">مصادر الإيراد</h3>
        <div class="stats-row">
          <button type="button" class="stat-card rv-card" data-fam="" [class.on]="!family()" [attr.aria-pressed]="!family()" (click)="family.set('')"><div class="lbl">الكل</div><div class="num">{{ money(d.totals.due) }}</div></button>
          @for (c of d.cards; track c.code) {
            <button type="button" class="stat-card rv-card" [attr.data-fam]="c.code" [class.on]="family() === c.code" [attr.aria-pressed]="family() === c.code" (click)="family.set(c.code)"><div class="lbl">{{ c.name }}</div><div class="num">{{ money(c.due) }}</div></button>
          }
        </div>
       }
        <div class="table-wrap">
          <table class="table" id="rvTable">
            <thead><tr><th>التاريخ</th><th>البند</th><th>المشروع / العميل</th><th>المستحق</th><th>المحصّل</th><th>الدفتر</th></tr></thead>
            <tbody>
              @for (r of rows(); track r.code + r.title + $index) {
                <tr><td>{{ fmtDate(r.date) }}</td><td>{{ r.title }} <small>{{ r.code }}</small></td><td>{{ r.project || r.customer || '—' }}</td>
                  <td>{{ money(r.due) }}</td><td>{{ r.collected === null ? '—' : money(r.collected) }}</td>
                  <td><span class="badge" [class.badge-ok]="r.posted">{{ r.posted ? 'مرحَّل' : 'لسه' }}</span></td></tr>
              } @empty { <tr><td colspan="6" style="text-align:center;padding:24px;">مفيش إيرادات في الفترة دي.</td></tr> }
            </tbody>
          </table>
        </div>
        <p class="page-sub">المستحق = صافي المستخلص على العميل بعد الخصومات. تحصيل مستخلصات التوريد والقيود اليدوية مش متتبَّع هنا.</p>
        @if (tab() === 'contracting') {
          <h3 class="rv-sub">أوامر التغيير المعتمدة</h3>
          <div class="table-wrap">
            <table class="table" id="rvOrders">
              <thead><tr><th>التاريخ</th><th>أمر التغيير</th><th>العقد</th><th>المشروع / العميل</th><th>القيمة</th></tr></thead>
              <tbody>
                @for (o of d.changeOrders; track o.code) { <tr><td>{{ fmtDate(o.date) }}</td><td>{{ o.title }} <small>{{ o.code }}</small></td><td>{{ o.contract }}</td><td>{{ o.project || o.customer || '—' }}</td><td>{{ money(o.amount) }}</td></tr> }
                @empty { <tr><td colspan="5" style="text-align:center;padding:16px;">مفيش أوامر تغيير معتمدة في الفترة دي.</td></tr> }
              </tbody>
            </table>
          </div>
        }
       }
      }
    </div>`,
  styles: `
    .rv-head { display:flex; justify-content:space-between; align-items:center; gap:10px; flex-wrap:wrap; }
    .rv-actions { display:flex; gap:8px; flex-wrap:wrap; align-items:center; }
    .rv-add, .rv-links { margin-top:8px; }
    .rv-links a { font-size:13px; color:var(--ink-soft, inherit); text-decoration:underline; }
    .filters-bar { margin:12px 0; }
    .rv-sub { margin:8px 0; font-size:15px; }
  `,
})
export class RevenuePage implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly session = inject(SessionService);

  readonly data = signal<Summary | null>(null);
  readonly error = signal('');
  readonly family = signal('');
  readonly adding = signal(false);
  readonly tab = signal<'all' | 'contracting' | 'other'>('all');
  project = '';
  from = '';
  to = '';

  readonly rows = computed(() => (this.data()?.rows ?? []).filter((r) => (this.tab() === 'contracting' ? r.family === '411' : !this.family() || r.family === this.family())));
  readonly links = computed(() => this.allowed([
    { page: 'clients.invoices', path: '/client-certificates', label: 'المستخلصات' },
    { page: 'clients.collections', path: '/receivables', query: { tab: 'log', part: 'collections' }, label: 'التحصيلات' },
    { page: 'clients.accounts', path: '/client-accounts', label: 'حسابات العملاء' },
    { page: 'clients.guarantees', path: '/client-guarantees', label: 'خطابات الضمان' },
  ]));
  readonly addLinks = computed(() => this.allowed([
    { page: 'clients.invoices', path: '/client-certificates', label: 'مستخلص أعمال' },
    { page: 'clients.collections', action: 'add', path: '/receivables', query: { tab: 'receivable', collect: 1, kind: 'client' }, label: 'تحصيل من عميل' },
    { page: 'gl.journals', path: '/accounting/journals', label: 'إيراد تأجير أو خدمات أو غيره (قيد)' },
  ]));

  private readonly route = inject(ActivatedRoute);
  ngOnInit(): void { if (this.route.snapshot.queryParamMap.get('tab') === 'other') this.tab.set('other'); void this.load(); } // من القيد: فاتورة الإيراد

  readonly fmtDate = fmtDate;
  money(v: string): string { return formatMoney(v); }

  show(tab: 'all' | 'contracting' | 'other'): void { this.tab.set(tab); this.family.set(''); }

  private seq = 0;
  async load(): Promise<void> {
    const my = ++this.seq; // رد متأخر من فلتر سابق مايكتبش فوق الأحدث
    let params = new HttpParams();
    for (const [k, v] of [['projectId', this.project], ['from', this.from], ['to', this.to]]) if (v) params = params.set(k, v);
    try {
      const d = await firstValueFrom(this.http.get<Summary>('/api/v1/gl/revenue/summary', { params }));
      if (my !== this.seq) return;
      this.data.set(d);
      this.error.set('');
    } catch (err) { if (my !== this.seq) return; this.data.set(null); this.error.set(errorMessage(err, 'تعذّر تحميل الإيرادات')); }
  }

  async exportXlsx(): Promise<void> {
    const head = ['التاريخ', 'البند', 'الرقم', 'المشروع', 'العميل', 'المستحق', 'المحصّل', 'الدفتر'];
    const b = buildRows(head, this.rows().map((r) => [r.date, r.title, r.code, r.project ?? '', r.customer ?? '', r.due, r.collected ?? '', r.posted ? 'مرحَّل' : 'لسه']), [5, 6]);
    try { await exportReport({ title: 'الإيرادات', sheet: 'الإيرادات', file: 'الإيرادات.xlsx', head, rows: b.rows, decimals: b.decimals, wide: [1, 3, 4] }); }
    catch (err) { this.error.set(errorMessage(err, 'تعذّر التصدير')); }
  }

  private allowed(list: PageLink[]): PageLink[] { return list.filter((l) => this.session.can(l.page, l.action)); }
}
