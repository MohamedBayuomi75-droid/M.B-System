import { Component, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { fmtDate } from '../core/legacy-format';
import { formatMoney } from '../core/money';

/* eslint-disable @typescript-eslint/no-explicit-any */
/** 13م.3: حاجات مشتركة بين إشعارات الخصم والتقارير الدورية والأرشيف (نفس قوايم الواجهة القديمة) */
export const QUARTERS: { key: string; label: string; months: string }[] = [
  { key: 'Q1', label: 'الربع الأول', months: 'يناير - مارس' }, { key: 'Q2', label: 'الربع الثاني', months: 'أبريل - يونيو' },
  { key: 'Q3', label: 'الربع الثالث', months: 'يوليو - سبتمبر' }, { key: 'Q4', label: 'الربع الرابع', months: 'أكتوبر - ديسمبر' },
  { key: 'ALL', label: 'السنة كاملة', months: 'يناير - ديسمبر' },
];
export const MONTHS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
export const STATUS: [string, string][] = [['', 'كل الحالات'], ['paid', 'مسددة'], ['partial', 'مسددة جزئياً'], ['unpaid', 'غير مسددة'], ['overdue', 'متأخرة'], ['return', 'مرتجعات']];
export const SORTS: [string, string][] = [['new', 'الأحدث أولاً'], ['old', 'الأقدم أولاً'], ['amount_desc', 'الأعلى قيمة'], ['amount_asc', 'الأقل قيمة'], ['supplier', 'المورد'], ['no', 'رقم الفاتورة']];
export const STATUS_LABEL: Record<string, string> = { paid: 'مسددة', partial: 'مسددة جزئياً', unpaid: 'غير مسددة', return: 'مرتجع', overdue: 'متأخرة' };
export const money = (n: unknown) => formatMoney(n as string | number);
export const num = (n: unknown) => (Number(n) || 0).toLocaleString('en-US');
export const PAGE = 20;

/** جدول الفواتير (invoiceTableRowHtml مختصر). notice = أعمدة مبلغ الإشعار بعد المرتجعات (ق-1) */
@Component({
  selector: 'app-inv-table',
  imports: [RouterLink],
  template: `
    <div class="table-wrap"><table [attr.id]="tableId()">
      <thead><tr>
        <th>رقم الفاتورة</th><th>الرقم الداخلي</th><th>التاريخ</th><th>المورد</th><th>الرقم الضريبي</th><th>التصنيف</th><th>المشروع</th>
        <th>القيمة الأساسية</th><th>الضريبة</th><th>الإجمالي</th><th>المخصوم</th><th>الصافي</th>
        @if (notice()) { <th>أساس الإشعار</th><th>مخصوم الإشعار</th> }
        <th>الحالة</th>
      </tr></thead>
      <tbody>
        @for (r of rows(); track r.id) {
          <tr [attr.data-id]="r.id" [class.is-return]="r.isReturn">
            <td style="font-weight:800;"><a [routerLink]="['/supplier-invoices']" [queryParams]="{ open: r.id }">{{ r.invoiceNo || '—' }}</a>@if (r.isReturn) { <span class="badge">مرتجع</span> }</td>
            <td>{{ r.internalNo || '—' }}</td><td>{{ fmtDate(r.date) || '—' }}</td><td>{{ r.supplierName || '—' }}</td><td>{{ r.supplierTaxId || '—' }}</td>
            <td>{{ r.category || '—' }}</td><td>{{ r.project || '—' }}</td>
            <td>{{ money(r.baseValue) }}</td><td>{{ money(r.vat) }}</td><td>{{ money(r.totalInvoice) }}</td>
            <td style="color:var(--debt);">{{ money(r.withheld) }}</td><td style="font-weight:800;">{{ money(r.netInvoice) }}</td>
            @if (notice()) { <td data-col="noticeBase">{{ money(r.noticeBase) }}</td><td data-col="noticeWithheld" style="color:var(--debt);font-weight:800;">{{ money(r.noticeWithheld) }}@if (r.postReturnWht) { <span title="بعد خصم مرتجع مربوط"> ↩</span> }</td> }
            <td>{{ statusLabel[r.status] || '—' }}</td>
          </tr>
        } @empty { <tr><td [attr.colspan]="notice() ? 15 : 13" class="table-empty">{{ empty() }}</td></tr> }
      </tbody>
    </table></div>`,
})
export class InvTableComponent {
  readonly rows = input<any[]>([]);
  readonly notice = input(false);
  readonly empty = input('لا توجد فواتير');
  readonly tableId = input('invTable');
  money = money; fmtDate = fmtDate; statusLabel = STATUS_LABEL;
}

/** صفوف التصدير (invoiceExportHeaders/invoiceExportRow مختصر) */
export const EXPORT_HEAD = ['رقم الفاتورة', 'الرقم الداخلي', 'التاريخ', 'النوع', 'المورد', 'الرقم الضريبي', 'التصنيف', 'المشروع', 'القيمة الأساسية', 'الضريبة', 'الدمغة', 'الإجمالي', 'المخصوم', 'الصافي', 'الحالة'];
export const exportRow = (r: any, xn: (v: unknown) => unknown) => [r.invoiceNo, r.internalNo ?? '', r.date, r.isReturn ? 'مرتجع' : 'فاتورة', r.supplierName, r.supplierTaxId, r.category ?? '', r.project ?? '',
  xn(r.baseValue), xn(r.vat), xn(r.stampDuty), xn(r.totalInvoice), xn(r.withheld), xn(r.netInvoice), STATUS_LABEL[r.status] ?? ''];
