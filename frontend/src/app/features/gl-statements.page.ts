import { Component } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { PageToolsComponent } from './client-tools';
import { AccountingBase, GL_HEAD_END, GL_HEAD_START, GL_MODALS } from './accounting.base';

/** المحاسبة العامة — القوائم المالية (صفحة مستقلة؛ كانت تبويب جوه accounting.page.ts) */
@Component({
  selector: 'app-gl-statements',
  imports: [FormsModule, RouterLink, PageToolsComponent],
  template: GL_HEAD_START + `` + GL_HEAD_END + `
      @switch (tab()) {
        @case ('statements') {
          <div class="filters-bar" id="glFsFilters">
            <label style="font-size:13px;">من <input type="date" class="input" id="glFsFrom" [(ngModel)]="sf.from" (ngModelChange)="load()"></label>
            <label style="font-size:13px;">لحد <input type="date" class="input" id="glFsTo" [(ngModel)]="sf.to" (ngModelChange)="load()"></label>
            <select id="glFsCc" class="input" [(ngModel)]="sf.costCenterId" (ngModelChange)="load()"><option value="">الشركة كلها</option>@for (c of jopts()?.costCenters || []; track c.id) { <option [value]="c.id">{{ c.code }} — {{ c.name }}</option> }</select>
          </div>
          @if (fs(); as f) {
            <div class="section-title">قايمة الدخل <span style="font-weight:600;font-size:12px;color:var(--ink-soft);">({{ f.from }} ← {{ f.to }})</span> <span class="badge badge-muted">وضع ظل — مش رسمي</span></div>
            <div style="margin-bottom:8px;"><app-page-tools table="#glIsTable" title="قايمة الدخل (وضع ظل)" file="قايمة-الدخل.xlsx" /></div>
            <div class="table-wrap"><table class="data-table" id="glIsTable">
              <thead><tr><th>البند</th><th>المبلغ</th></tr></thead>
              <tbody>
                <tr style="font-weight:700;"><td colspan="2">الإيرادات</td></tr>
                @for (g of f.income.revenue.groups; track g.code) { <tr [attr.data-code]="g.code"><td>{{ g.code }} — {{ g.name }}</td><td>{{ money(g.total) }}</td></tr> }
                <tr style="font-weight:700;"><td>إجمالي الإيرادات</td><td id="glIsRevenue">{{ money(f.income.revenue.total) }}</td></tr>
                <tr style="font-weight:700;"><td colspan="2">المصروفات</td></tr>
                @for (g of f.income.expenses.groups; track g.code) { <tr [attr.data-code]="g.code"><td>{{ g.code }} — {{ g.name }}</td><td>{{ money(g.total) }}</td></tr> }
                <tr style="font-weight:700;"><td>إجمالي المصروفات</td><td id="glIsExpenses">{{ money(f.income.expenses.total) }}</td></tr>
              </tbody>
              <tfoot><tr style="font-weight:700;"><td>{{ +f.income.netProfit < 0 ? 'صافي الخسارة' : 'صافي الربح' }}</td><td id="glIsNet">{{ money(f.income.netProfit) }}</td></tr></tfoot>
            </table></div>
            @if (f.costCenterId && f.income.projectLayout; as pl) {
              <div class="section-title">قائمة دخل المشروع (إجمالي الربح وصافيه)</div>
              <div class="table-wrap"><table class="data-table" id="glPlTable">
                <thead><tr><th>البيان</th><th>المبلغ</th></tr></thead>
                <tbody>
                  <tr style="font-weight:700;"><td>إيراد الأعمال</td><td id="glPlRevenue">{{ money(pl.revenue) }}</td></tr>
                  @for (g of pl.direct.groups; track g.code) { <tr><td>{{ g.name }}</td><td>− {{ money(g.total) }}</td></tr> }
                  <tr style="font-weight:700;"><td>إجمالي الربح</td><td id="glPlGross">{{ money(pl.grossProfit) }}</td></tr>
                  @for (g of pl.indirect.groups; track g.code) { <tr><td>{{ g.name }}</td><td>− {{ money(g.total) }}</td></tr> }
                </tbody>
                <tfoot><tr style="font-weight:700;"><td>صافي الربح</td><td id="glPlNet">{{ money(pl.netProfit) }}</td></tr></tfoot>
              </table></div>
            }
            @if (f.balanceSheet; as b) {
              <div class="section-title" style="margin-top:14px;">الميزانية في {{ b.asOf }} <span class="badge {{ b.balanced ? 'badge-ok' : 'badge-err' }}" id="glBsBalanced">{{ b.balanced ? 'متوازنة' : 'مش متوازنة' }}</span></div>
              <div style="margin-bottom:8px;"><app-page-tools table="#glBsTable" title="الميزانية (وضع ظل)" file="الميزانية.xlsx" /></div>
              <div class="table-wrap"><table class="data-table" id="glBsTable">
                <thead><tr><th>البند</th><th>المبلغ</th></tr></thead>
                <tbody>
                  <tr style="font-weight:700;"><td colspan="2">الأصول</td></tr>
                  @for (g of b.assets.groups; track g.code) { <tr [attr.data-code]="g.code"><td>{{ g.code }} — {{ g.name }}</td><td>{{ money(g.total) }}</td></tr> }
                  <tr style="font-weight:700;"><td>إجمالي الأصول</td><td id="glBsAssets">{{ money(b.assets.total) }}</td></tr>
                  <tr style="font-weight:700;"><td colspan="2">الالتزامات</td></tr>
                  @for (g of b.liabilities.groups; track g.code) { <tr [attr.data-code]="g.code"><td>{{ g.code }} — {{ g.name }}</td><td>{{ money(g.total) }}</td></tr> }
                  <tr style="font-weight:700;"><td colspan="2">حقوق الملكية</td></tr>
                  @for (g of b.equity.groups; track g.code) { <tr [attr.data-code]="g.code"><td>{{ g.code }} — {{ g.name }}</td><td>{{ money(g.total) }}</td></tr> }
                  <tr><td>ربح / خسارة لسه ماتقفلتش</td><td id="glBsUnclosed">{{ money(b.unclosedProfit) }}</td></tr>
                </tbody>
                <tfoot><tr style="font-weight:700;"><td>إجمالي الالتزامات وحقوق الملكية</td><td id="glBsRight">{{ money(b.totalLiabilitiesAndEquity) }}</td></tr></tfoot>
              </table></div>
            } @else { <div style="color:var(--ink-soft);font-size:13px;margin-top:10px;">الميزانية بتطلع للشركة كلها بس (من غير اختيار مركز تكلفة).</div> }
            <div class="section-title" style="margin-top:14px;">الربحية حسب مركز التكلفة (المشروع)</div>
            <div class="table-wrap"><table class="data-table" id="glCcProfit">
              <thead><tr><th>المركز</th><th>الإيرادات</th><th>المصروفات</th><th>الربح</th></tr></thead>
              <tbody>
                @for (r of f.byCostCenter; track r.code) { <tr [attr.data-code]="r.code"><td>{{ r.code }} — {{ r.name }}</td><td>{{ money(r.revenue) }}</td><td>{{ money(r.expenses) }}</td><td>{{ money(r.profit) }}</td></tr> }
                @empty { <tr><td colspan="4" style="text-align:center;color:var(--ink-soft);padding:24px;">لا إيرادات أو مصروفات مرحّلة في الفترة دي</td></tr> }
              </tbody>
            </table></div>
          }
        }
      }
    </div>` + GL_MODALS,
})
export class GlStatementsPage extends AccountingBase {}
