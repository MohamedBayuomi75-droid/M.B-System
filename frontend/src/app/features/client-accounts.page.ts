import { HttpClient, HttpParams } from '@angular/common/http';
import { Component, inject, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { fmtDate } from '../core/legacy-format';
import { errorMessage } from '../core/session.service';
import { PageToolsComponent, ToolsSpec } from './client-tools';
import { money } from './supplier-extras.shared';

/* eslint-disable @typescript-eslint/no-explicit-any */
type R = any;

/**
 * حسابات العملاء (13م.6و، DEC-0156 م-4) — بدل «حسابات العملاء» القديمة (pages-accounts.js). قراءة بس من `/api/v1/client-accounts`:
 * مدين = مستخلصات معتمدة (المطلوب تحصيله)، دائن = تحصيلات مسجّلة، والمحتجز رصيد منفصل. الرصيد الافتتاحي من بطاقة العميل وغير معتمد محاسبيًا.
 */
@Component({
  selector: 'app-client-accounts',
  imports: [FormsModule, RouterLink, PageToolsComponent],
  template: `
    <div class="page" id="acPage">
      <div class="page-header" id="acHeader" style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;margin-bottom:14px;">
        <div><a class="page-back" id="acBack" routerLink="/revenue" style="font-size:12.5px;color:var(--ink-soft);text-decoration:none;">→ الإيرادات</a>
          <h2 class="page-title" style="margin:0;">📒 حسابات العملاء</h2><p class="page-sub" style="margin:4px 0 0;">كشف حساب · مدين/دائن · رصيد · المحتجز لوحده</p></div>
        <div class="btn-row page-header-actions" id="acHeaderActions"><app-page-tools [spec]="toolsSpec()" /></div>
      </div>
      @if (error()) { <div class="alert alert-danger" id="acError">{{ error() }}</div> }
      <div class="filters-bar">
        <select id="acCustomer" class="input" [(ngModel)]="customerId" (ngModelChange)="pick()"><option value="">— ملخص كل العملاء —</option>@for (r of sum()?.rows ?? []; track r.customerId) { <option [value]="r.customerId">{{ r.name }}</option> }</select>
        <label style="font-size:13px;">من <input type="date" class="input" id="acFrom" [(ngModel)]="from" /></label>
        <label style="font-size:13px;">إلى <input type="date" class="input" id="acTo" [(ngModel)]="to" /></label>
        <button type="button" class="btn btn-outline btn-sm" id="acApply" (click)="pick()">عرض</button>
      </div>
      @if (!customerId && sum(); as s) {
        <div class="stats-row" style="margin-bottom:12px;">
          <div class="stat-card"><div class="num" id="acTotBilled">{{ money(s.totals.billed) }}</div><div class="lbl">مستخلصات معتمدة</div></div>
          <div class="stat-card"><div class="num" id="acTotColl">{{ money(s.totals.collected) }}</div><div class="lbl">تحصيلات</div></div>
          <div class="stat-card"><div class="num" id="acTotBal">{{ money(s.totals.balance) }}</div><div class="lbl">الرصيد</div></div>
          <div class="stat-card"><div class="num" id="acTotRet">{{ money(s.totals.retained) }}</div><div class="lbl">محتجز (منفصل)</div></div>
        </div>
        <div class="table-wrap"><table class="data-table" id="acSumTable">
          <thead><tr><th>العميل</th><th>افتتاحي</th><th>مدين</th><th>دائن</th><th>الرصيد</th><th>محتجز</th></tr></thead>
          <tbody>
            @for (r of s.rows; track r.customerId) {
              <tr class="ac-pick" [attr.data-id]="r.customerId" style="cursor:pointer;" (click)="customerId = r.customerId; pick()">
                <td><b>{{ r.name }}</b></td><td>{{ money(r.opening) }}</td><td>{{ money(r.billed) }}</td><td>{{ money(r.collected) }}</td><td><b>{{ money(r.balance) }}</b></td><td>{{ money(r.retained) }}</td>
              </tr>
            } @empty { <tr><td colspan="6" style="text-align:center;color:var(--ink-soft);padding:24px;">لا عملاء</td></tr> }
          </tbody>
        </table></div>
      }
      @if (customerId && st(); as t) {
        <div class="stats-row" style="margin-bottom:12px;">
          <div class="stat-card"><div class="num" id="acOpening">{{ money(t.opening) }}</div><div class="lbl">رصيد افتتاحي</div></div>
          <div class="stat-card"><div class="num" id="acDebit">{{ money(t.periodDebit) }}</div><div class="lbl">مدين الفترة</div></div>
          <div class="stat-card"><div class="num" id="acCredit">{{ money(t.periodCredit) }}</div><div class="lbl">دائن الفترة</div></div>
          <div class="stat-card"><div class="num" id="acClosing">{{ money(t.closing) }}</div><div class="lbl">الرصيد الختامي</div></div>
          <div class="stat-card"><div class="num" id="acRetained">{{ money(t.retained) }}</div><div class="lbl">محتجز (منفصل)</div></div>
        </div>
        <p style="font-size:.85em;color:var(--ink-soft);">الرصيد الافتتاحي مأخوذ من بطاقة العميل وغير معتمد محاسبيًا لحد اعتماد الأرصدة الافتتاحية.</p>
        <div class="table-wrap"><table class="data-table" id="acStmt">
          <thead><tr><th>التاريخ</th><th>النوع</th><th>المرجع</th><th>مدين</th><th>دائن</th><th>الرصيد</th></tr></thead>
          <tbody>
            @for (r of t.rows; track $index) {
              <tr><td>{{ fmtDate(r.date) }}</td><td>{{ r.type }}</td><td>{{ r.ref }}</td><td>{{ Number(r.debit) ? money(r.debit) : '' }}</td><td>{{ Number(r.credit) ? money(r.credit) : '' }}</td><td><b>{{ money(r.balance) }}</b></td></tr>
            } @empty { <tr><td colspan="6" style="text-align:center;color:var(--ink-soft);padding:24px;">لا حركات في الفترة</td></tr> }
          </tbody>
        </table></div>
      }
    </div>`,
})
export class ClientAccountsPage implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly route = inject(ActivatedRoute);
  readonly sum = signal<R>(null); readonly st = signal<R>(null); readonly error = signal('');
  customerId = ''; from = ''; to = '';
  fmtDate = fmtDate; money = money; Number = Number;

  async ngOnInit() {
    try { this.sum.set(await firstValueFrom(this.http.get<R>('/api/v1/client-accounts'))); } catch (err) { this.error.set(errorMessage(err, 'تعذر تحميل حسابات العملاء')); }
    const c = this.route.snapshot.queryParamMap.get('customerId'); if (c) { this.customerId = c; await this.pick(); }
  }
  private seq = 0;
  async pick() {
    const my = ++this.seq; // رد متأخر من فلتر سابق مايكتبش فوق الأحدث
    this.error.set('');
    if (!this.customerId) { this.st.set(null); return; }
    let p = new HttpParams();
    if (this.from) p = p.set('from', this.from);
    if (this.to) p = p.set('to', this.to);
    try { const d = await firstValueFrom(this.http.get<R>(`/api/v1/client-accounts/${encodeURIComponent(this.customerId)}/statement`, { params: p })); if (my === this.seq) this.st.set(d); }
    catch (err) { if (my === this.seq) this.error.set(errorMessage(err, 'تعذر تحميل كشف الحساب')); }
  }
  toolsSpec = (): ToolsSpec => {
    const t = this.st(); const s = this.sum();
    if (this.customerId && t) return { title: 'كشف حساب عميل', file: 'كشف-حساب-عميل.xlsx', head: ['التاريخ', 'النوع', 'المرجع', 'مدين', 'دائن', 'الرصيد'], numCols: [3, 4, 5],
      rows: (t.rows ?? []).map((r: R) => [r.date, r.type, r.ref, r.debit, r.credit, r.balance]) };
    return { title: 'ملخص حسابات العملاء', file: 'حسابات-العملاء.xlsx', head: ['العميل', 'افتتاحي', 'مدين', 'دائن', 'الرصيد', 'محتجز'], numCols: [1, 2, 3, 4, 5],
      rows: (s?.rows ?? []).map((r: R) => [r.name, r.opening, r.billed, r.collected, r.balance, r.retained]) };
  };
}
