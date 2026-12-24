import { HttpClient } from '@angular/common/http';
import { Component, computed, inject, OnInit, signal } from '@angular/core';
import { fmtDate } from '../core/legacy-format';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { errorMessage, SessionService } from '../core/session.service';
import { PageToolsComponent, ToolsSpec } from './client-tools';

/* eslint-disable @typescript-eslint/no-explicit-any */
type P = any;
const money = (v: unknown) => Number(v || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/**
 * التحويلات البنكية (لوحة جوه «الخزاين والبنوك»): كل تحصيل أو دفعة بطريقة «تحويل بنكي»، واردة وصادرة، للقراءة والمراجعة.
 * التسجيل نفسه من «دفع جديد» (للصادر) ومن تحصيلات العملاء (للوارد) — السيرفر مصدر الأرقام (صلاحية «الخزاين والبنوك»).
 */
@Component({
  selector: 'app-gl-transfers',
  imports: [FormsModule, RouterLink, PageToolsComponent],
  template: `
    <div class="page" id="trfPage">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;margin-bottom:14px;">
        <div><a class="page-back" routerLink="/hub/banks" style="font-size:12.5px;color:var(--ink-soft);text-decoration:none;">→ الخزاين والبنوك</a>
          <h2 class="page-title" style="margin:0;">التحويلات البنكية</h2>
          <p class="page-sub" style="margin:4px 0 0;">كل تحصيل أو دفعة بتحويل بنكي — واردة وصادرة</p></div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">
          @if (canPay()) { <a class="btn btn-primary btn-sm" id="trfPayOut" routerLink="/accounting/pay" [queryParams]="{ method: 'تحويل بنكي' }">+ تحويل صادر (دفع)</a> }
          @if (canCollect()) { <a class="btn btn-outline btn-sm" id="trfAddIn" routerLink="/client-collections" [queryParams]="{ add: 1, method: 'تحويل بنكي' }">+ تحويل وارد (تحصيل عميل)</a> }
          <app-page-tools [spec]="spec()" />
        </div>
      </div>
      @if (error()) { <div class="err" role="alert" id="trfError">{{ error() }}</div> }
      @if (data(); as d) {
        <div class="stat-row" style="display:flex;gap:10px;flex-wrap:wrap;margin-bottom:12px;">
          <div class="stat-card"><div class="num" id="trfIn">{{ m(d.totals.in) }}</div><div class="lbl">إجمالي الوارد</div></div>
          <div class="stat-card"><div class="num" id="trfOut">{{ m(d.totals.out) }}</div><div class="lbl">إجمالي الصادر</div></div>
          <div class="stat-card"><div class="num">{{ d.totals.count }}</div><div class="lbl">عدد التحويلات</div></div>
        </div>
        <div class="filters-bar" style="margin-bottom:10px;">
          <select id="trfDir" class="input" [(ngModel)]="dir"><option value="">كل الاتجاهات</option><option value="in">وارد</option><option value="out">صادر</option></select>
          <input id="trfQ" class="input" type="search" placeholder="بحث بالطرف أو رقم التحويل أو المستند…" [(ngModel)]="q">
        </div>
        <div class="table-wrap"><table class="data-table" id="trfTable">
          <thead><tr><th>المستند</th><th>الاتجاه</th><th>النوع</th><th>الطرف</th><th>البنك</th><th>رقم التحويل</th><th>التاريخ</th><th>المبلغ</th></tr></thead>
          <tbody>
            @for (r of rows(); track r.sourceType + r.sourceId) {
              <tr><td style="font-family:monospace;">{{ r.code }}</td><td>{{ r.direction === 'in' ? 'وارد' : 'صادر' }}</td><td>{{ r.sourceTypeLabel }}</td><td>{{ r.partyName || '—' }}</td><td class="trf-bank">{{ r.bankName || '—' }}</td><td style="font-family:monospace;">{{ r.ref || '—' }}</td><td>{{ fmtDate(r.date) }}</td><td style="text-align:left;">{{ m(r.amount) }}</td></tr>
            } @empty { <tr><td colspan="8" style="text-align:center;color:var(--ink-soft);padding:24px;">مفيش تحويلات بنكية</td></tr> }
          </tbody>
        </table></div>
      }
    </div>`,
})
export class GlTransfersPage implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly session = inject(SessionService);
  readonly data = signal<P | null>(null);
  readonly error = signal('');
  dir = '';
  q = '';
  m = money; fmtDate = fmtDate;
  readonly canPay = () => this.session.can('ledger.payments', 'add') || this.session.can('subcontractors.home', 'add') || this.session.can('workerDues', 'add');
  readonly canCollect = () => this.session.can('clients.collections', 'add');
  readonly rows = computed<P[]>(() => {
    const q = this.q.trim().toLowerCase();
    return (this.data()?.rows ?? []).filter((r: P) => (!this.dir || r.direction === this.dir) && (!q || [r.partyName, r.bankName, r.ref, r.code].some((v) => String(v ?? '').toLowerCase().includes(q))));
  });
  readonly spec = computed<ToolsSpec>(() => ({ title: 'التحويلات البنكية', file: 'التحويلات-البنكية.xlsx', head: ['المستند', 'الاتجاه', 'النوع', 'الطرف', 'البنك', 'رقم التحويل', 'التاريخ', 'المبلغ'], numCols: [7],
    rows: this.rows().map((r: P) => [r.code, r.direction === 'in' ? 'وارد' : 'صادر', r.sourceTypeLabel, r.partyName, r.bankName, r.ref, r.date, r.amount]) }));
  async ngOnInit() {
    try { this.data.set(await firstValueFrom(this.http.get<P>('/api/v1/cheques/transfers'))); } catch (e) { this.error.set(errorMessage(e)); }
  }
}
