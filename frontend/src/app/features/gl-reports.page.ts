import { Component } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { PageToolsComponent } from './client-tools';
import { AccountingBase, GL_HEAD_END, GL_HEAD_START, GL_MODALS } from './accounting.base';

/** المحاسبة العامة — ميزان المراجعة وكشف الحساب (صفحة مستقلة؛ كانت تبويب جوه accounting.page.ts) */
@Component({
  selector: 'app-gl-reports',
  imports: [FormsModule, RouterLink, PageToolsComponent],
  template: GL_HEAD_START + `` + GL_HEAD_END + `
      @switch (tab()) {
        @case ('reports') {
          <div class="filters-bar" id="glRepFilters">
            <label style="font-size:13px;">من <input type="date" class="input" id="glRepFrom" [(ngModel)]="rf.from" (ngModelChange)="load()"></label>
            <label style="font-size:13px;">لحد <input type="date" class="input" id="glRepTo" [(ngModel)]="rf.to" (ngModelChange)="load()"></label>
            <select id="glRepCc" class="input" [(ngModel)]="rf.costCenterId" (ngModelChange)="load()"><option value="">كل مراكز التكلفة</option>@for (c of jopts()?.costCenters || []; track c.id) { <option [value]="c.id">{{ c.code }} — {{ c.name }}</option> }</select>
          </div>
          @if (tb(); as b) {
            <div class="section-title">ميزان المراجعة <span class="badge {{ b.balanced ? 'badge-ok' : 'badge-err' }}" id="glTbBalanced">{{ b.balanced ? 'متوازن' : 'مش متوازن' }}</span> <span class="badge badge-muted">وضع ظل — مش رسمي</span></div>
            <div style="margin-bottom:8px;"><app-page-tools table="#glTbTable" title="ميزان المراجعة (وضع ظل)" file="ميزان-المراجعة.xlsx" /></div>
            <div class="table-wrap"><table class="data-table" id="glTbTable">
              <thead><tr><th rowspan="2">الكود</th><th rowspan="2">الحساب</th><th colspan="2">الافتتاحي</th><th colspan="2">الحركة</th><th colspan="2">الختامي</th></tr><tr><th>مدين</th><th>دائن</th><th>مدين</th><th>دائن</th><th>مدين</th><th>دائن</th></tr></thead>
              <tbody>
                @for (r of b.rows; track r.accountId) {
                  <tr [attr.data-code]="r.code"><td style="font-family:monospace;"><a href="#" class="tb-acc" [attr.data-code]="r.code" (click)="$event.preventDefault(); openStatement(r.accountId)">{{ r.code }}</a></td><td>{{ r.name }}</td>
                    <td>{{ money(r.openDebit) }}</td><td>{{ money(r.openCredit) }}</td><td>{{ money(r.debit) }}</td><td>{{ money(r.credit) }}</td><td>{{ money(r.closeDebit) }}</td><td>{{ money(r.closeCredit) }}</td></tr>
                } @empty { <tr><td colspan="8" style="text-align:center;color:var(--ink-soft);padding:24px;">لا قيود مرحّلة في الفترة دي</td></tr> }
              </tbody>
              <tfoot><tr style="font-weight:700;" id="glTbTotals"><td colspan="2">الإجمالي</td><td>{{ money(b.totals.openDebit) }}</td><td>{{ money(b.totals.openCredit) }}</td><td>{{ money(b.totals.debit) }}</td><td>{{ money(b.totals.credit) }}</td><td>{{ money(b.totals.closeDebit) }}</td><td>{{ money(b.totals.closeCredit) }}</td></tr></tfoot>
            </table></div>
          }
          @if (st(); as s) {
            <div class="section-title" style="margin-top:14px;" id="glStTitle">كشف حساب {{ s.account.code }} — {{ s.account.name }} <span style="font-weight:600;font-size:12px;color:var(--ink-soft);">({{ s.account.typeLabel }}{{ s.account.includesChildren ? '، شامل الفروع' : '' }})</span></div>
            <div class="table-wrap"><table class="data-table" id="glStTable">
              <thead><tr><th>التاريخ</th><th>القيد</th><th>البيان</th><th>الحساب</th><th>مركز التكلفة</th><th>مدين</th><th>دائن</th><th>الرصيد</th></tr></thead>
              <tbody>
                <tr style="font-weight:700;"><td colspan="7">الرصيد الافتتاحي</td><td id="glStOpening">{{ money(s.opening) }}</td></tr>
                @for (r of s.rows; track $index) { <tr><td>{{ fmtDate(r.date) }}</td><td style="font-family:monospace;">{{ r.number }}</td><td>{{ r.description }}</td><td>{{ r.accountCode }}</td><td>{{ r.costCenter }}</td><td>{{ money(r.debit) }}</td><td>{{ money(r.credit) }}</td><td>{{ money(r.balance) }}</td></tr> }
                <tr style="font-weight:700;"><td colspan="5">الإجمالي والرصيد الختامي</td><td>{{ money(s.totals.debit) }}</td><td>{{ money(s.totals.credit) }}</td><td id="glStClosing">{{ money(s.closing) }}</td></tr>
              </tbody>
            </table></div>
          }
        }
      }
    </div>` + GL_MODALS,
})
export class GlReportsPage extends AccountingBase {}
