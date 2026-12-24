import { Component } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { AccountingBase, GL_HEAD_END, GL_HEAD_START, GL_MODALS } from './accounting.base';

/** المحاسبة العامة — السنة المالية والفترات (صفحة مستقلة؛ كانت تبويب جوه accounting.page.ts) */
@Component({
  selector: 'app-gl-periods',
  imports: [FormsModule, RouterLink],
  template: GL_HEAD_START + `@if (can('add')) { <label style="font-size:13px;">سنة جديدة <input class="input" id="glNewYear" type="number" min="2000" max="2100" style="width:100px;" [(ngModel)]="newYear"></label> <button type="button" class="btn btn-primary btn-sm" id="btnAddYear" [disabled]="saving()" (click)="createYear()">إنشاء السنة (12 فترة)</button> }` + GL_HEAD_END + `
      @switch (tab()) {
        @case ('periods') {
          @if (fy(); as f) {
            @for (y of f.years; track y.year) {
              <div class="section-title" style="margin-top:12px;">السنة المالية {{ y.year }} <span style="font-weight:600;font-size:12px;color:var(--ink-soft);">({{ fmtDate(y.startDate) }} ← {{ fmtDate(y.endDate) }})</span>
                @if (session.can('gl.journals', 'add')) { {{ ' ' }}<button type="button" class="btn btn-outline btn-sm btn-year-closing" [attr.data-year]="y.year" [disabled]="saving()" (click)="yearClosing(y.year)">قيد إقفال السنة</button> }</div>
              <div class="table-wrap"><table class="data-table glPeriods" [attr.data-year]="y.year">
                <thead><tr><th>الفترة</th><th>من</th><th>لحد</th><th>الحالة</th><th>قفلها</th><th></th></tr></thead>
                <tbody>
                  @for (p of y.periods; track p.id) {
                    <tr [attr.data-id]="p.id"><td>{{ p.label }}</td><td>{{ fmtDate(p.startDate) }}</td><td>{{ fmtDate(p.endDate) }}</td>
                      <td><span class="badge {{ p.status === 'closed' ? 'badge-muted' : 'badge-ok' }}">{{ p.statusLabel }}</span></td>
                      <td>{{ p.closedBy ? p.closedBy + ' — ' + fmtTime(p.closedAt) : '—' }}</td>
                      <td>@if (can('edit')) { @if (p.status === 'open') { <button type="button" class="btn btn-outline btn-sm btn-close-period" [attr.data-id]="p.id" [disabled]="saving()" (click)="closePeriod(p)">قفل</button> } @else { <button type="button" class="btn btn-outline btn-sm btn-reopen-period" [attr.data-id]="p.id" [disabled]="saving()" (click)="reopenPeriod(p)">فتح تاني</button> } }</td></tr>
                  }
                </tbody>
              </table></div>
              @if (y.history.length) {
                <details style="margin-top:6px;"><summary style="cursor:pointer;font-size:13px;">سجل القفل والفتح ({{ y.history.length }})</summary>
                  <table class="data-table glHistory"><thead><tr><th>الوقت</th><th>بواسطة</th><th>الفترة</th><th>الحدث</th><th>السبب</th></tr></thead><tbody>
                    @for (h of y.history; track $index) { <tr><td>{{ fmtTime(h.at) }}</td><td>{{ h.by }}</td><td>{{ h.period }}</td><td>{{ h.action === 'closed' ? 'اتقفلت' : 'اتفتحت تاني' }}</td><td>{{ h.reason || '' }}</td></tr> }
                  </tbody></table></details>
              }
            } @empty { <p class="muted" id="glNoYears" style="padding:18px;text-align:center;">لا سنين مالية — أنشئ سنة {{ newYear }} (تاريخ الأرصدة الافتتاحية 1/1/2027)</p> }
          }
        }
      }
    </div>` + GL_MODALS,
})
export class GlPeriodsPage extends AccountingBase {}
