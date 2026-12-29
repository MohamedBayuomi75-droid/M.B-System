import { HttpClient } from '@angular/common/http';
import { Component, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { errorMessage } from '../core/session.service';
import { AccountingBase, GL_IMPORTS, GL_MODALS } from './accounting.base';
import type { ToolsSpec } from './client-tools';

interface Move { id: string; code: string; date: string; fromName: string; toName: string; amount: string; description: string; status: string; statusLabel: string }

/** تبويب «الأرصدة والتحويلات الداخلية» في الخزائن والبنوك والشيكات: رصيد كل خزنة وبنك وسنداتها، والتحويلات بينهم (سند TV) */
@Component({
  selector: 'app-gl-treasury',
  imports: [...GL_IMPORTS],
  template: `
      @if (error() && !modal()) { <div class="err" role="alert" id="glError">{{ error() }}</div> }
      @if (trs(); as d) {
        <p class="page-sub" style="margin:0 0 10px;">الرصيد من القيود المرحّلة</p>
        <div class="table-wrap"><table class="data-table" id="glTrTable">
          <thead><tr><th>الكود</th><th>الاسم</th><th>النوع</th><th>الحساب في الدليل</th><th>البنك / رقم الحساب</th><th>الرصيد</th><th>المتاح</th><th>الحالة</th><th></th></tr></thead>
          <tbody>
            @for (r of d.rows; track r.id) {
              <tr [attr.data-code]="r.code"><td style="font-family:monospace;">{{ r.code }}</td><td>{{ r.name }}</td><td>{{ r.kindLabel }}@if (r.custodian) { <br><small class="muted">{{ r.custodian }}</small> }</td><td>{{ r.accountCode }} — {{ r.accountName }}</td>
                <td>{{ r.bankName || '—' }}{{ r.accountNo ? ' / ' + r.accountNo : '' }}</td><td>{{ money(r.balance) }}</td><td class="tr-available">{{ money(r.available) }}</td>
                <td><span class="badge {{ r.active ? 'badge-ok' : 'badge-muted' }}">{{ r.active ? 'شغّالة' : 'موقوفة' }}</span></td>
                <td style="white-space:nowrap;">@if (canVoucher && r.active) { <button type="button" class="btn btn-outline btn-sm btn-voucher-in" [attr.data-code]="r.code" title="سند قبض (إيداع)" (click)="openVoucher('RV', r)">⬇ قبض</button> <button type="button" class="btn btn-outline btn-sm btn-voucher-out" [attr.data-code]="r.code" title="سند صرف (سحب)" (click)="openVoucher('PV', r)">⬆ صرف</button> <button type="button" class="btn btn-outline btn-sm btn-voucher-tv" [attr.data-code]="r.code" [title]="'تحويل من ' + r.name" (click)="openVoucher('TV', r)">⇄ تحويل</button> }{{ ' ' }}@if (can('edit')) { <button type="button" class="icon-btn btn-edit-tr" [attr.data-code]="r.code" title="تعديل" (click)="openTreasury(r)">✏️</button> }{{ ' ' }}@if (canLedger) { <a class="btn btn-outline btn-sm" [routerLink]="['/accounting/reports']" [queryParams]="{ account: r.accountId }">🧾 كشف</a> }</td></tr>
            } @empty { <tr><td colspan="9" style="text-align:center;color:var(--ink-soft);padding:24px;">لا خزائن — اضغط «+ خزنة / بنك / عُهدة». من أول خزنة، الدفعات الجديدة لازم تختار الخزنة.</td></tr> }
          </tbody>
        </table></div>
        <h3 style="margin:20px 0 8px;">التحويلات الداخلية بين الخزائن والبنوك</h3>
        <div class="table-wrap"><table class="data-table" id="glMoves">
          <thead><tr><th>السند</th><th>التاريخ</th><th>من</th><th>إلى</th><th>المبلغ</th><th>البيان</th><th>الحالة</th></tr></thead>
          <tbody>
            @for (r of moves(); track r.id) {
              <tr [attr.data-id]="r.id"><td style="white-space:nowrap;">@if (canJournal) { <a href="#" (click)="$event.preventDefault(); openJournalDetail(r.id)">{{ r.code }}</a> } @else { {{ r.code }} }</td><td>{{ fmtDate(r.date) }}</td><td>{{ r.fromName || '—' }}</td><td>{{ r.toName || '—' }}</td><td>{{ money(r.amount) }}</td><td>{{ r.description || '—' }}</td>
                <td><span class="badge {{ r.status === 'posted' ? 'badge-ok' : 'badge-warn' }}">{{ r.statusLabel }}</span></td></tr>
            } @empty { <tr><td colspan="7" style="text-align:center;color:var(--ink-soft);padding:24px;">مفيش تحويلات داخلية لسه. اعمل واحد من زرار «⇄ تحويل» قدام الخزنة أو البنك.</td></tr> }
          </tbody>
        </table></div>
      }` + GL_MODALS,
})
export class GlTreasuryPage extends AccountingBase {
  private readonly api = inject(HttpClient);
  readonly moves = signal<Move[]>([]);
  /** سند القبض والصرف والتحويل قيد: السيرفر بيطلب صلاحية القيود */
  readonly canVoucher = this.session.can('gl.journals', 'add');
  readonly canJournal = this.session.can('gl.journals');
  readonly canLedger = this.session.can('gl.reports');

  override async load() {
    await super.load();
    try { this.moves.set((await firstValueFrom(this.api.get<{ rows: Move[] }>('/api/v1/gl/payments-log/internal'))).rows); }
    catch (err) { if (!this.error()) this.error.set(errorMessage(err, 'تعذّر تحميل التحويلات الداخلية')); }
  }
  toolsSpec(): ToolsSpec {
    return { title: 'أرصدة الخزائن والبنوك', file: 'أرصدة-الخزائن-والبنوك.xlsx', numCols: [5, 6], head: ['الكود', 'الاسم', 'النوع', 'الحساب في الدليل', 'البنك / رقم الحساب', 'الرصيد', 'المتاح', 'الحالة'],
      rows: (this.trs()?.['rows'] ?? []).map((r: Record<string, string>) => [r['code'], r['name'], r['kindLabel'], `${r['accountCode']} — ${r['accountName']}`, [r['bankName'], r['accountNo']].filter(Boolean).join(' / '), r['balance'], r['available'], r['active'] ? 'شغّالة' : 'موقوفة']) };
  }
}
