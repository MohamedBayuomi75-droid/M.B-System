import { HttpClient } from '@angular/common/http';
import { Component, inject, OnInit, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { errorMessage } from '../core/session.service';
import { PageToolsComponent, ToolsSpec } from './client-tools';
import { money } from './supplier-extras.shared';

/* eslint-disable @typescript-eslint/no-explicit-any */
type R = any;

/** تقارير العملاء والمشاريع (13م.6و، DEC-0156 م-4) — بدل pages-reports.js. قراءة بس من `/api/v1/client-reports/summary`: عقود، مستخلصات معتمدة، تحصيلات، متبقي، ومحتجز منفصل. مسار CRM مؤجّل لدفعة CRM. */
@Component({
  selector: 'app-client-reports',
  imports: [PageToolsComponent],
  template: `
    <div class="page" id="crpPage">
      <h2 class="page-title" style="margin:0 0 4px;">📊 تقارير العملاء والمشاريع</h2>
      <app-page-tools [spec]="toolsSpec()" />
      <p class="page-sub" style="margin:0 0 14px;">ملخص الدورة التجارية والأرصدة</p>
      @if (error()) { <div class="alert alert-danger" id="crpError">{{ error() }}</div> }
      @if (d(); as r) {
        <div class="stats-row" style="margin-bottom:14px;">
          <div class="stat-card"><div class="num" id="rpCustomers">{{ r.counts.customers }}</div><div class="lbl">عملاء</div></div>
          <div class="stat-card"><div class="num" id="rpSurveys">{{ r.counts.surveys }}</div><div class="lbl">حصر</div></div>
          <div class="stat-card"><div class="num" id="rpBoqs">{{ r.counts.boqs }}</div><div class="lbl">مقايسات</div></div>
          <div class="stat-card"><div class="num" id="rpContracts">{{ r.counts.contracts }}</div><div class="lbl">عقود</div></div>
          <div class="stat-card"><div class="num" id="rpContractValue">{{ money(r.totals.contractValue) }}</div><div class="lbl">قيمة العقود</div></div>
          <div class="stat-card"><div class="num" id="rpCerts">{{ r.counts.certificates }}</div><div class="lbl">مستخلصات معتمدة</div></div>
          <div class="stat-card"><div class="num" id="rpBilled">{{ money(r.totals.billed) }}</div><div class="lbl">المطلوب تحصيله</div></div>
          <div class="stat-card"><div class="num" id="rpCollected">{{ money(r.totals.collected) }}</div><div class="lbl">تحصيلات</div></div>
          <div class="stat-card"><div class="num" id="rpOutstanding">{{ money(r.totals.outstanding) }}</div><div class="lbl">متبقي على العملاء</div></div>
          <div class="stat-card"><div class="num" id="rpRetained">{{ money(r.totals.retained) }}</div><div class="lbl">محتجز (منفصل)</div></div>
        </div>
        <div class="table-wrap"><table class="data-table" id="rpTable">
          <thead><tr><th>العميل</th><th>عقود</th><th>قيمة العقود</th><th>مستخلصات</th><th>المطلوب</th><th>محصّل</th><th>متبقي</th><th>محتجز</th></tr></thead>
          <tbody>
            @for (x of r.rows; track x.customerId) {
              <tr><td><b>{{ x.name }}</b></td><td>{{ x.contracts }}</td><td>{{ money(x.contractValue) }}</td><td>{{ x.certificates }}</td><td>{{ money(x.billed) }}</td><td>{{ money(x.collected) }}</td><td><b>{{ money(x.outstanding) }}</b></td><td>{{ money(x.retained) }}</td></tr>
            } @empty { <tr><td colspan="8" style="text-align:center;color:var(--ink-soft);padding:24px;">لا بيانات</td></tr> }
          </tbody>
        </table></div>
        @if (bp(); as b) {
          <div class="section-title" style="margin-top:18px;">أرصدة العملاء حسب المشروع</div>
          <div class="table-wrap"><table class="data-table" id="rpByProject">
            <thead><tr><th>المشروع</th><th>العميل</th><th>مستخلصات</th><th>محصّل</th><th>الرصيد</th><th>محتجز</th></tr></thead>
            <tbody>
              @for (x of b.rows; track x.customerId + (x.projectId || '')) {
                <tr [attr.data-project]="x.projectId || ''"><td>{{ x.projectName }}</td><td>{{ x.customerName }}</td><td>{{ money(x.billed) }}</td><td>{{ money(x.collected) }}</td><td><b>{{ money(x.balance) }}</b></td><td>{{ money(x.retained) }}</td></tr>
              } @empty { <tr><td colspan="6" style="text-align:center;color:var(--ink-soft);padding:24px;">لا بيانات</td></tr> }
            </tbody>
            <tfoot><tr style="font-weight:700;"><td colspan="2">الإجمالي</td><td>{{ money(b.totals.billed) }}</td><td>{{ money(b.totals.collected) }}</td><td id="rpByProjectTotal">{{ money(b.totals.balance) }}</td><td>{{ money(b.totals.retained) }}</td></tr></tfoot>
          </table></div>
        }
      } @else if (!error()) { <p>جاري التحميل…</p> }
    </div>`,
})
export class ClientReportsPage implements OnInit {
  private readonly http = inject(HttpClient);
  readonly bp = signal<R>(null);
  readonly d = signal<R>(null); readonly error = signal('');
  money = money;
  async ngOnInit() {
    try { this.d.set(await firstValueFrom(this.http.get<R>('/api/v1/client-reports/summary'))); this.bp.set(await firstValueFrom(this.http.get<R>('/api/v1/client-reports/by-project'))); } catch (err) { this.error.set(errorMessage(err, 'تعذر تحميل التقارير')); }
  }
  toolsSpec = (): ToolsSpec => ({ title: 'تقارير العملاء والمشاريع', file: 'تقارير-العملاء.xlsx', head: ['العميل', 'عقود', 'قيمة العقود', 'مستخلصات', 'المطلوب', 'محصّل', 'متبقي', 'محتجز'], numCols: [2, 4, 5, 6, 7],
    rows: (this.d()?.rows ?? []).map((x: R) => [x.name, x.contracts, x.contractValue, x.certificates, x.billed, x.collected, x.outstanding, x.retained]) });
}
