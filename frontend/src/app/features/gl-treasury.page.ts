import { Component } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { AccountingBase, GL_HEAD_END, GL_HEAD_START, GL_MODALS } from './accounting.base';

/** المحاسبة العامة — الخزاين والبنوك (صفحة مستقلة؛ كانت تبويب جوه accounting.page.ts) */
@Component({
  selector: 'app-gl-treasury',
  imports: [FormsModule, RouterLink],
  template: GL_HEAD_START + `` + GL_HEAD_END + `
      @switch (tab()) {
        @case ('treasury') {
          @if (trs(); as d) {
            <div class="filters-bar"><a class="btn btn-outline btn-sm" id="btnCheques" routerLink="/accounting/cheques">📄 الشيكات (تحت التحصيل / الصرف)</a> <a class="btn btn-outline btn-sm" routerLink="/accounting/transfers">🔁 التحويلات</a> <a class="btn btn-outline btn-sm" routerLink="/accounting/pay">💸 دفع جديد</a> <a class="btn btn-outline btn-sm" routerLink="/accounting/bank-rec">⚖️ المطابقة البنكية</a> @if (can('add')) { <button type="button" class="btn btn-primary btn-sm" id="btnAddTreasury" (click)="openTreasury(null)">+ خزنة / بنك / عُهدة</button> }<span class="badge badge-muted">الرصيد من القيود المرحّلة — وضع ظل</span></div>
            <div class="table-wrap"><table class="data-table" id="glTrTable">
              <thead><tr><th>الكود</th><th>الاسم</th><th>النوع</th><th>الحساب في الدليل</th><th>البنك / رقم الحساب</th><th>الرصيد</th><th>المتاح</th><th>الحالة</th><th></th></tr></thead>
              <tbody>
                @for (r of d.rows; track r.id) {
                  <tr [attr.data-code]="r.code"><td style="font-family:monospace;">{{ r.code }}</td><td>{{ r.name }}</td><td>{{ r.kindLabel }}@if (r.custodian) { <br><small class="muted">{{ r.custodian }}</small> }</td><td>{{ r.accountCode }} — {{ r.accountName }}</td>
                    <td>{{ r.bankName || '—' }}{{ r.accountNo ? ' / ' + r.accountNo : '' }}</td><td style="text-align:left;">{{ money(r.balance) }}</td><td style="text-align:left;" class="tr-available">{{ money(r.available) }}</td>
                    <td><span class="badge {{ r.active ? 'badge-ok' : 'badge-muted' }}">{{ r.active ? 'شغّالة' : 'موقوفة' }}</span></td>
                    <td style="white-space:nowrap;">@if (can('add') && r.active) { <button type="button" class="btn btn-outline btn-sm btn-voucher-in" [attr.data-code]="r.code" title="سند قبض (إيداع)" (click)="openVoucher('RV', r)">⬇ قبض</button> <button type="button" class="btn btn-outline btn-sm btn-voucher-out" [attr.data-code]="r.code" title="سند صرف (سحب)" (click)="openVoucher('PV', r)">⬆ صرف</button> <button type="button" class="btn btn-outline btn-sm btn-voucher-tv" [attr.data-code]="r.code" [title]="'تحويل من ' + r.name" (click)="openVoucher('TV', r)">⇄ تحويل</button> }{{ ' ' }}@if (can('edit')) { <button type="button" class="icon-btn btn-edit-tr" [attr.data-code]="r.code" title="تعديل" (click)="openTreasury(r)">✏️</button> }{{ ' ' }}<a class="btn btn-outline btn-sm" [routerLink]="['/accounting/reports']" [queryParams]="{ account: r.accountId }">🧾 كشف</a></td></tr>
                } @empty { <tr><td colspan="9" style="text-align:center;color:var(--ink-soft);padding:24px;">لا خزاين — اضغط «+ خزنة / حساب بنك». من أول خزنة، الدفعات الجديدة لازم تختار الخزنة.</td></tr> }
              </tbody>
            </table></div>
          }
        }
      }
    </div>` + GL_MODALS,
})
export class GlTreasuryPage extends AccountingBase {}
