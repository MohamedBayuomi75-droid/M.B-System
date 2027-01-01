import { HttpClient, HttpParams } from '@angular/common/http';
import { Component, computed, inject, input, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Params, RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';

import { formatMoney } from '../core/money';
import { buildRows, exportReport } from '../core/report-export';
import { errorMessage } from '../core/session.service';

interface Line { code: string; name: string; party: string | null; amount: string }
interface Card { key: string; name: string; path: string; query?: Params; amount: string; lines: Line[] }
interface Summary { groups: { side: string; name: string; total: string; cards: Card[] }[]; net: string; balanced: boolean }

/** المركز المالي: معاك وليك وأصولك وعليك ورأس المال، من القيود المرحّلة لحد تاريخ. قراءة بس. تبويب جوه «القوائم المالية». */
@Component({
  selector: 'app-position',
  imports: [FormsModule, RouterLink],
  template: `
    <div [class.page]="!embedded()">
      <div class="fp-head">
        <div>@if (!embedded()) { <h2 class="page-title" style="margin:0;">المركز المالي</h2> }<p class="page-sub" style="margin:4px 0 0;">معاك إيه، ليك إيه، وعليك إيه</p></div>
        <div class="fp-actions">
          <label>لحد تاريخ <input class="input" type="date" id="fpAsOf" [(ngModel)]="asOf" (ngModelChange)="load()"></label>
          @if (data()) { <button type="button" class="btn btn-outline btn-sm" id="fpExport" (click)="exportXlsx()">تصدير Excel</button> }
        </div>
      </div>
      @if (error()) { <div class="alert alert-error" role="alert">{{ error() }}</div> }
      @if (data(); as d) {
        <div class="fp-grid fp-totals">
          @for (g of d.groups; track g.side) { <div class="stat-card"><div class="num" [attr.data-total]="g.side">{{ money(g.total) }}</div><div class="lbl">{{ g.name }}</div></div> }
          <div class="stat-card"><div class="num" id="fpNet">{{ money(d.net) }}</div><div class="lbl">الصافي بعد اللي عليك</div></div>
        </div>
        @if (!d.balanced) { <div class="alert alert-error" role="alert">الأرقام مش متوازنة، راجع ميزان المراجعة.</div> }
        @for (g of d.groups; track g.side) {
          <h3 class="fp-sub">{{ g.name }}</h3>
          <div class="fp-grid">
            @for (c of g.cards; track c.key) {
              <button type="button" class="stat-card fp-card" [attr.data-key]="c.key" [class.on]="selected() === c.key" [attr.aria-pressed]="selected() === c.key" (click)="selected.set(c.key)"><div class="lbl">{{ c.name }}</div><div class="num">{{ money(c.amount) }}</div></button>
            }
          </div>
        }
        @if (card(); as c) {
          <h3 class="fp-sub">تفاصيل: {{ c.name }} <a class="fp-link" id="fpOpen" [routerLink]="c.path" [queryParams]="c.query">افتح الصفحة ←</a></h3>
          <div class="table-wrap">
            <table class="table" id="fpTable">
              <thead><tr><th>الحساب</th><th>الطرف</th><th>الرصيد</th></tr></thead>
              <tbody>
                @for (l of c.lines; track $index) { <tr><td>{{ l.code }} — {{ l.name }}</td><td>{{ l.party || '—' }}</td><td>{{ money(l.amount) }}</td></tr> }
                @empty { <tr><td colspan="3" style="text-align:center;padding:24px;">مفيش أرصدة هنا.</td></tr> }
              </tbody>
            </table>
          </div>
        }
        <p class="page-sub">الأرقام من القيود المرحَّلة بس، فأي حاجة لسه ماترحّلتش مش داخلة.</p>
      }
    </div>`,
  styles: `
    .fp-head { display:flex; justify-content:space-between; align-items:center; gap:10px; flex-wrap:wrap; margin-bottom:12px; }
    .fp-actions { display:flex; gap:8px; flex-wrap:wrap; align-items:center; }
    .fp-grid { display:grid; grid-template-columns:repeat(auto-fit,minmax(150px,1fr)); gap:10px; margin-bottom:10px; }
    .fp-card { cursor:pointer; text-align:start; font:inherit; color:inherit; }
    .fp-card.on { outline:2px solid var(--accent, #2563eb); }
    .fp-sub { margin:10px 0 8px; font-size:15px; }
    .fp-link { font-size:13px; font-weight:400; margin-inline-start:8px; color:var(--ink-soft, inherit); }
  `,
})
export class PositionPage implements OnInit {
  private readonly http = inject(HttpClient);
  /** جوه «القوائم المالية»: من غير عنوان الصفحة */
  readonly embedded = input(false);
  readonly data = signal<Summary | null>(null);
  readonly error = signal('');
  readonly selected = signal('cash');
  asOf = '';
  readonly card = computed(() => this.data()?.groups.flatMap((g) => g.cards).find((c) => c.key === this.selected()) ?? null);

  ngOnInit(): void { void this.load(); }
  money(v: string): string { return formatMoney(v); }

  private seq = 0;
  async load(): Promise<void> {
    const my = ++this.seq; // رد متأخر من فلتر سابق مايكتبش فوق الأحدث
    const params = this.asOf ? new HttpParams().set('asOf', this.asOf) : new HttpParams();
    try {
      const d = await firstValueFrom(this.http.get<Summary>('/api/v1/gl/position/summary', { params }));
      if (my !== this.seq) return;
      this.data.set(d);
      this.error.set('');
    } catch (err) { if (my !== this.seq) return; this.data.set(null); this.error.set(errorMessage(err, 'تعذّر تحميل المركز المالي')); }
  }

  async exportXlsx(): Promise<void> {
    const head = ['المجموعة', 'البند', 'الكود', 'الحساب', 'الطرف', 'الرصيد'];
    const rows = (this.data()?.groups ?? []).flatMap((g) => g.cards.flatMap((c) => c.lines.map((l) => [g.name, c.name, l.code, l.name, l.party ?? '', l.amount])));
    const b = buildRows(head, rows, [5]);
    try { await exportReport({ title: 'المركز المالي', sheet: 'المركز المالي', file: 'المركز المالي.xlsx', head, rows: b.rows, decimals: b.decimals, wide: [1, 3, 4] }); }
    catch (err) { this.error.set(errorMessage(err, 'تعذّر التصدير')); }
  }
}
