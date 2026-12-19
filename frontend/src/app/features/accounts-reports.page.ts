import { HttpClient } from '@angular/common/http';
import { Component, inject, OnInit, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { errorMessage } from '../core/session.service';
import { PageToolsComponent, ToolsSpec } from './client-tools';
import { money } from './supplier-extras.shared';

/* eslint-disable @typescript-eslint/no-explicit-any */
type R = any;

/**
 * تقارير الحسابات (13م.6ح، DEC-0156 م-4/م-5) — بدل «تقارير الحسابات» القديمة (accounts/pages-reports.js). قراءة بس من `/api/v1/accounts-reports/summary`:
 * ربحية المشاريع من جهة العملاء (عقود/مستخلصات معتمدة/محصّل/متبقي/محتجز بـ Money)، والتكلفة والهامش بيظهروا بس لو عندك صلاحية التكاليف.
 * وروابط لباقي التقارير (موردين، مخازن، عمالة، محاسبة عامة…).
 */
export const ACCOUNTS_REPORT_LINKS = [
  { path: '/client-reports', label: 'تقارير العملاء' }, { path: '/client-accounts', label: 'حسابات العملاء' }, { path: '/supplier-reports', label: 'تقارير الموردين' },
  { path: '/reports/projects', label: 'تقرير المشاريع' }, { path: '/reports/warehouses', label: 'تقرير المخازن' }, { path: '/reports/labor', label: 'تقرير العمالة' },
  { path: '/reports/equipment', label: 'تقرير المعدات' }, { path: '/accounting/statements', label: 'القوائم المالية' },
];

@Component({
  selector: 'app-accounts-reports',
  imports: [RouterLink, PageToolsComponent],
  template: `
    <div class="page" id="arPage">
      <div class="page-header" id="arHeader" style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;margin-bottom:14px;">
        <div><a class="page-back" id="arBack" routerLink="/section/reports" style="font-size:12.5px;color:var(--ink-soft);text-decoration:none;">→ التقارير</a>
          <h2 class="page-title" style="margin:0;">📈 تقارير الحسابات</h2><p class="page-sub" style="margin:4px 0 0;">ربحية المشاريع من جهة العملاء · روابط باقي التقارير</p></div>
        <div class="btn-row page-header-actions" id="arHeaderActions"><app-page-tools [spec]="toolsSpec()" /></div>
      </div>
      @if (error()) { <div class="alert alert-danger" id="arError">{{ error() }}</div> }
      @if (d(); as s) {
        <div class="stats-row" style="margin-bottom:14px;">
          <div class="stat-card"><div class="num" id="arContracts">{{ money(s.totals.contractValue) }}</div><div class="lbl">قيمة العقود</div></div>
          <div class="stat-card"><div class="num" id="arCertified">{{ money(s.totals.certified) }}</div><div class="lbl">مستخلصات معتمدة</div></div>
          <div class="stat-card"><div class="num" id="arCollected">{{ money(s.totals.collected) }}</div><div class="lbl">محصّل</div></div>
          <div class="stat-card"><div class="num" id="arOutstanding">{{ money(s.totals.outstanding) }}</div><div class="lbl">متبقي للتحصيل</div></div>
          <div class="stat-card"><div class="num" id="arRetained">{{ money(s.totals.retained) }}</div><div class="lbl">محتجز</div></div>
          @if (s.costAvailable) {
            <div class="stat-card"><div class="num" id="arCost">{{ money(s.totals.cost) }}</div><div class="lbl">تكلفة المشاريع</div></div>
            <div class="stat-card"><div class="num" id="arMargin">{{ money(s.totals.margin) }}</div><div class="lbl">هامش (معتمد − تكلفة)</div></div>
          }
        </div>
        <div class="table-wrap"><table class="data-table" id="arTable">
          <thead><tr><th>المشروع</th><th>قيمة العقود</th><th>معتمد</th><th>محصّل</th><th>متبقي</th><th>محتجز</th>@if (s.costAvailable) { <th>تكلفة</th><th>هامش</th> }</tr></thead>
          <tbody>
            @for (r of s.rows; track r.projectId) {
              <tr [attr.data-proj]="r.projectId"><td>{{ r.name }}</td><td>{{ money(r.contractValue) }}</td><td>{{ money(r.certified) }}</td><td>{{ money(r.collected) }}</td><td>{{ money(r.outstanding) }}</td><td>{{ money(r.retained) }}</td>@if (s.costAvailable) { <td>{{ money(r.cost) }}</td><td class="ar-margin">{{ money(r.margin) }}</td> }</tr>
            } @empty { <tr><td colspan="8" style="text-align:center;color:var(--ink-soft);padding:24px;">لا بيانات مشاريع بعد</td></tr> }
          </tbody>
        </table></div>
        <p class="page-sub" id="arNote" style="margin-top:8px;">{{ s.note }}</p>
      } @else if (!error()) { <p>جاري التحميل…</p> }
      <h3 style="margin:18px 0 8px;">تقارير أخرى</h3>
      <div style="display:flex;gap:8px;flex-wrap:wrap;" id="arLinks">
        @for (l of links; track l.path) { <a class="btn btn-outline" [routerLink]="l.path">{{ l.label }}</a> }
      </div>
    </div>`,
})
export class AccountsReportsPage implements OnInit {
  private readonly http = inject(HttpClient);
  readonly d = signal<R>(null); readonly error = signal('');
  money = money;
  readonly links = ACCOUNTS_REPORT_LINKS;
  async ngOnInit() {
    try { this.d.set(await firstValueFrom(this.http.get<R>('/api/v1/accounts-reports/summary'))); } catch (err) { this.error.set(errorMessage(err, 'تعذر تحميل تقارير الحسابات')); }
  }
  toolsSpec = (): ToolsSpec => ({ title: 'تقارير الحسابات', file: 'تقارير-الحسابات.xlsx', head: ['المشروع', 'قيمة العقود', 'معتمد', 'محصّل', 'متبقي', 'محتجز', 'تكلفة', 'هامش'], numCols: [1, 2, 3, 4, 5, 6, 7],
    rows: (this.d()?.rows ?? []).map((r: R) => [r.name, r.contractValue, r.certified, r.collected, r.outstanding, r.retained, r.cost ?? '', r.margin ?? '']) });
}
