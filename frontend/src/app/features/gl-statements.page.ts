import { Component } from '@angular/core';
import { ParamMap } from '@angular/router';
import { balanceRows, cashRows, incomeRows, lastYear } from '../core/statement-rows';
import { AccountingBase, GL_HEAD_END, GL_HEAD_START, GL_IMPORTS, GL_MODALS } from './accounting.base';
import { PositionPage } from './position.page';
import { DayPipe } from '../core/display.pipes';

type View = 'income' | 'balance' | 'cash' | 'position';
const VIEWS: readonly [View, string][] = [['income', 'قائمة الدخل'], ['balance', 'الميزانية'], ['cash', 'التدفقات النقدية'], ['position', 'المركز المالي']];

/** المحاسبة العامة — القوائم المالية: الدخل والميزانية والتدفقات النقدية (بمقارنة فترتين)، والمركز المالي */
@Component({
  selector: 'app-gl-statements',
  imports: [...GL_IMPORTS, PositionPage, DayPipe],
  template: GL_HEAD_START + `` + GL_HEAD_END + `
      @switch (tab()) {
        @case ('statements') {
          <div class="tabs no-print" id="glFsTabs" style="margin-bottom:10px;">@for (v of views; track v[0]) { <button type="button" class="tab-btn" [attr.data-tab]="v[0]" [class.active]="fsView() === v[0]" (click)="show(v[0])">{{ v[1] }}</button> }</div>
          @if (fsView() === 'position') { <app-position [embedded]="true" /> }
          @else {
            <div class="filters-bar" id="glFsFilters">
              @if (fsView() !== 'balance' || cmp.on) { <label style="font-size:13px;">من <input type="date" class="input" id="glFsFrom" [(ngModel)]="sf.from" (ngModelChange)="load()"></label> }
              <label style="font-size:13px;">لحد <input type="date" class="input" id="glFsTo" [(ngModel)]="sf.to" (ngModelChange)="load()"></label>
              @if (fsView() === 'income') { <select id="glFsCc" class="input" [(ngModel)]="sf.costCenterId" (ngModelChange)="load()"><option value="">الشركة كلها</option>@for (c of jopts()?.costCenters || []; track c.id) { <option [value]="c.id">{{ c.code }} — {{ c.name }}</option> }</select> }
              <label style="font-size:13px;"><input type="checkbox" id="glFsCompare" [ngModel]="cmp.on" (ngModelChange)="compare($event)"> مقارنة بفترة تانية</label>
              @if (cmp.on) {
                <label style="font-size:13px;">الفترة التانية من <input type="date" class="input" id="glFsCmpFrom" [(ngModel)]="cmp.from" (ngModelChange)="load()"></label>
                <label style="font-size:13px;">لحد <input type="date" class="input" id="glFsCmpTo" [(ngModel)]="cmp.to" (ngModelChange)="load()"></label>
              }
            </div>
            @if (fsView() === 'income') {
              @if (fs(); as f) {
                <div class="section-title">قائمة الدخل <span style="font-weight:600;font-size:12px;color:var(--ink-soft);">({{ f.from | day }} ← {{ f.to | day }})</span></div>
                <div style="margin-bottom:8px;"><app-page-tools table="#glIsTable" title="قائمة الدخل" file="قائمة-الدخل.xlsx" /></div>
                <div class="table-wrap"><table class="data-table" id="glIsTable">
                <thead><tr><th>البند</th><th>المبلغ</th>@if (period(f.compare)) { <th>{{ period(f.compare) }}</th><th>التغيّر</th> }</tr></thead>
                <tbody>@for (r of incomeRows(f); track $index) {
                  <tr [attr.data-code]="r.code || null" [style.font-weight]="r.kind === 'row' ? null : 700" [style.background]="r.kind === 'net' ? 'rgba(0,0,0,.045)' : null">
                    <td [style.padding-inline-start.px]="r.kind === 'row' ? 22 : null">{{ r.label }}</td><td [attr.id]="r.id || null">{{ r.amount === undefined ? '' : money(r.amount) }}</td>
                    @if (period(f.compare)) { <td>{{ r.previous === undefined ? '' : money(r.previous) }}</td><td>{{ r.change ?? '' }}</td> }</tr>
                }</tbody>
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
                <div class="section-title" style="margin-top:14px;">الربحية حسب مركز التكلفة (المشروع)</div>
                <div class="table-wrap"><table class="data-table" id="glCcProfit">
                  <thead><tr><th>المركز</th><th>الإيرادات</th><th>التكاليف والمصروفات</th><th>الربح</th></tr></thead>
                  <tbody>
                    @for (r of f.byCostCenter; track r.code) { <tr [attr.data-code]="r.code"><td>{{ r.code }} — {{ r.name }}</td><td>{{ money(r.revenue) }}</td><td>{{ money(r.expenses) }}</td><td>{{ money(r.profit) }}</td></tr> }
                    @empty { <tr><td colspan="4" style="text-align:center;color:var(--ink-soft);padding:24px;">لا إيرادات أو مصروفات مرحّلة في الفترة دي</td></tr> }
                  </tbody>
                </table></div>
              }
            }
            @if (fsView() === 'balance') {
              @if (fs()?.balanceSheet; as b) {
                <div class="section-title">الميزانية في {{ b.asOf }} <span class="badge {{ b.balanced ? 'badge-ok' : 'badge-err' }}" id="glBsBalanced">{{ b.balanced ? 'متوازنة' : 'مش متوازنة' }}</span></div>
                <div style="margin-bottom:8px;"><app-page-tools table="#glBsTable" title="الميزانية" file="الميزانية.xlsx" /></div>
                <div class="table-wrap"><table class="data-table" id="glBsTable">
                <thead><tr><th>البند</th><th>المبلغ</th>@if (b.previous?.asOf) { <th>{{ b.previous?.asOf }}</th><th>التغيّر</th> }</tr></thead>
                <tbody>@for (r of balanceRows(b); track $index) {
                  <tr [attr.data-code]="r.code || null" [style.font-weight]="r.kind === 'row' ? null : 700" [style.background]="r.kind === 'net' ? 'rgba(0,0,0,.045)' : null">
                    <td [style.padding-inline-start.px]="r.kind === 'row' ? 22 : null">{{ r.label }}</td><td [attr.id]="r.id || null">{{ r.amount === undefined ? '' : money(r.amount) }}</td>
                    @if (b.previous?.asOf) { <td>{{ r.previous === undefined ? '' : money(r.previous) }}</td><td>{{ r.change ?? '' }}</td> }</tr>
                }</tbody>
              </table></div>
              }
            }
            @if (fsView() === 'cash') {
              @if (cf(); as c) {
                <div class="section-title">قائمة التدفقات النقدية <span style="font-weight:600;font-size:12px;color:var(--ink-soft);">({{ c.from | day }} ← {{ c.to | day }})</span> <span class="badge {{ c.balanced ? 'badge-ok' : 'badge-err' }}" id="glCfBalanced">{{ c.balanced ? 'مطابقة لرصيد الخزائن' : 'مش مطابقة لرصيد الخزائن' }}</span></div>
                <div style="margin-bottom:8px;"><app-page-tools table="#glCfTable" title="قائمة التدفقات النقدية" file="التدفقات-النقدية.xlsx" /></div>
                <div class="table-wrap"><table class="data-table" id="glCfTable">
                <thead><tr><th>البند</th><th>المبلغ</th>@if (period(c.previous)) { <th>{{ period(c.previous) }}</th><th>التغيّر</th> }</tr></thead>
                <tbody>@for (r of cashRows(c); track $index) {
                  <tr [attr.data-code]="r.code || null" [style.font-weight]="r.kind === 'row' ? null : 700" [style.background]="r.kind === 'net' ? 'rgba(0,0,0,.045)' : null">
                    <td [style.padding-inline-start.px]="r.kind === 'row' ? 22 : null">{{ r.label }}</td><td [attr.id]="r.id || null">{{ r.amount === undefined ? '' : money(r.amount) }}</td>
                    @if (period(c.previous)) { <td>{{ r.previous === undefined ? '' : money(r.previous) }}</td><td>{{ r.change ?? '' }}</td> }</tr>
                }</tbody>
              </table></div>
                <p class="muted" style="font-size:12px;margin:6px 0 0;">من القيود المرحّلة على الخزائن والبنوك والعُهد. التحويل بين الخزائن مش داخل لأنه مابيغيّرش النقدية.</p>
              }
            }
          }
        }
      }
    </div>` + GL_MODALS,
})
export class GlStatementsPage extends AccountingBase {
  readonly incomeRows = incomeRows; readonly balanceRows = balanceRows; readonly cashRows = cashRows;
  // المركز المالي بصلاحية تقارير المحاسبة (نفس شرط السيرفر)
  readonly views = VIEWS.filter(([k]) => k !== 'position' || this.session.can('gl.reports', 'view'));
  /** `?view=income|balance|cash|position` (رابط «المركز المالي» القديم بيوصل هنا) */
  protected override readQuery(q: ParamMap): void { const v = this.views.find(([k]) => k === q.get('view')); if (v) this.fsView.set(v[0]); }
  show(v: View) { this.fsView.set(v); void this.load(); }
  period(p: { from: string; to: string } | null | undefined): string { return p ? `${p.from} ← ${p.to}` : ''; }
  /** أول تشغيل: نفس الفترة من السنة اللي فاتت، والتاريخين بيتغيّروا براحتك */
  compare(on: boolean) {
    const f = this.fsView() === 'cash' ? this.cf() : this.fs();
    this.cmp = on ? { on, from: this.cmp.from || lastYear(this.sf.from || f?.from || ''), to: this.cmp.to || lastYear(this.sf.to || f?.to || '') } : { ...this.cmp, on };
    void this.load();
  }
}
