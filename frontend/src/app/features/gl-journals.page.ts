import { Component } from '@angular/core';
import { AccountingBase, GL_HEAD_END, GL_HEAD_START, GL_IMPORTS, GL_MODALS } from './accounting.base';

/** المحاسبة العامة — القيود اليومية (صفحة مستقلة؛ كانت تبويب جوه accounting.page.ts) */
@Component({
  selector: 'app-gl-journals',
  imports: [...GL_IMPORTS],
  template: GL_HEAD_START + `@if (can('add')) { <button type="button" class="btn btn-primary btn-sm" id="btnAddJournal" (click)="openJournal(null)">+ قيد جديد</button> }` + GL_HEAD_END + `
      @switch (tab()) {
        @case ('journals') {
          @if (jr(); as d) {
            <div class="stats-row" id="glJCards" style="margin-bottom:12px;display:grid;grid-template-columns:repeat(auto-fill,minmax(140px,1fr));gap:10px;">
              <div class="stat-card"><div class="num">{{ d.cards.draft }}</div><div class="lbl">مسودة</div></div>
              <div class="stat-card"><div class="num">{{ d.cards.submitted }}</div><div class="lbl">في الاعتماد</div></div>
              <div class="stat-card"><div class="num">{{ d.cards.approved }}</div><div class="lbl">معتمد (مستني ترحيل)</div></div>
              <div class="stat-card"><div class="num">{{ d.cards.posted }}</div><div class="lbl">مرحّل</div></div>
            </div>
            <div class="filters-bar">
              <input type="search" id="glJSearch" class="input" placeholder="بحث: رقم القيد أو البيان..." style="min-width:200px;" [(ngModel)]="jf.q" (ngModelChange)="load()">
              <select id="glJStatus" class="input" [(ngModel)]="jf.status" (ngModelChange)="load()"><option value="">كل الحالات</option>@for (st of d.statuses; track st.code) { <option [value]="st.code">{{ st.label }}</option> }</select>
              <label style="font-size:13px;">من <input type="date" class="input" [(ngModel)]="jf.from" (ngModelChange)="load()"></label>
              <label style="font-size:13px;">لحد <input type="date" class="input" [(ngModel)]="jf.to" (ngModelChange)="load()"></label>
            </div>
            <div style="margin-bottom:8px;"><app-page-tools table="#glJTable" title="القيود اليومية" file="القيود-اليومية.xlsx" /></div>
            <div class="table-wrap"><table class="data-table" id="glJTable">
              <thead><tr><th>الرقم</th><th>التاريخ</th><th>البيان</th><th>الإجمالي</th><th>الحالة</th><th>عمله</th><th></th></tr></thead>
              <tbody>
                @for (r of d.rows; track r.id) {
                  <tr [attr.data-id]="r.id"><td style="font-family:monospace;white-space:nowrap;">{{ r.number || '—' }}@if (r.voucherNo) { <br><small class="gl-voucher">{{ r.voucherNo }}</small> }</td><td>{{ fmtDate(r.date) }}</td><td>{{ r.description }}</td><td style="text-align:left;">{{ money(r.total) }}</td>
                    <td><span class="badge {{ r.status === 'posted' ? 'badge-ok' : r.status === 'cancelled' ? 'badge-muted' : r.status === 'approved' ? 'badge-warn' : 'badge-muted' }}">{{ r.statusLabel }}</span></td><td>{{ r.createdBy }}</td>
                    <td><button type="button" class="icon-btn btn-view-j" [attr.data-id]="r.id" title="التفاصيل" (click)="openJournalDetail(r.id)">👁️</button></td></tr>
                } @empty { <tr><td colspan="7" style="text-align:center;color:var(--ink-soft);padding:24px;">لا قيود — اضغط «+ قيد جديد»</td></tr> }
              </tbody>
            </table></div>
          }
        }
      }
    </div>` + GL_MODALS,
})
export class GlJournalsPage extends AccountingBase {}
