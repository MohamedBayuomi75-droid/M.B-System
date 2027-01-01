import { Component, computed, inject, input, output } from '@angular/core';
import { RouterLink } from '@angular/router';
import { fmtDate } from '../core/legacy-format';
import { formatMoney } from '../core/money';
import { NavService } from '../core/nav.service';
import { inBucket, linesOf, OpenDoc, openLink, OpenParty } from '../core/open-parties';
import { cash } from '../core/pay-check';
import { SessionService } from '../core/session.service';
import { PAY_CARDS, PAY_LINKS, PAY_STYLES } from './pay-styles';

/** كشف حساب الجهة بصلاحية صفحته */
const SUPPLIER = { page: 'ledger.suppliers', path: '/supplier-statement', key: 'supplierId', label: 'كشف حساب المورد' }, CLIENT = { page: 'clients.accounts', path: '/client-accounts', key: 'customerId', label: 'كشف حساب العميل' }, SUB = { page: 'subcontractors.home', path: '/subcontractors', key: 'open', label: 'حساب المقاول' };
const STATEMENT: Record<string, typeof SUPPLIER> = { supplier: SUPPLIER, supplierBack: SUPPLIER, client: CLIENT, credit: CLIENT, sub: SUB, subBack: SUB };
/** فلوسنا عند الجهة دي؛ والباقي فلوسها عندنا */
const OURS = ['client', 'supplierBack', 'subBack', 'advance'];

/** اسم الجهة في «علينا» أو «لنا»: مستنداتها المفتوحة بعمر كل مستند وباقيه، والدفع أو التحصيل أو الربط على مستند بعينه */
@Component({
  selector: 'app-party-items',
  imports: [RouterLink],
  styles: [PAY_STYLES, PAY_CARDS, PAY_LINKS, `
    .pi-num { font-variant-numeric: tabular-nums; white-space: nowrap; font-weight: 700; }
    .pi-total { display: flex; justify-content: space-between; margin: 12px 0 0; padding: 12px 16px; border: 1px solid #d8cdaf; border-radius: 12px; background: #faf6ea; } .pi-total b { font-size: 18px; font-variant-numeric: tabular-nums; }
  `],
  template: `
    @let p = party();
    <div class="modal-overlay" id="piModal">
      <div class="modal wide" role="dialog" aria-modal="true" aria-labelledby="piTitle">
        <div class="modal-header"><h3 id="piTitle">{{ p.name }} — {{ ours() ? 'المفتوح لنا عنده' : 'المفتوح له عندنا' }}</h3><button type="button" class="modal-close" aria-label="إغلاق" (click)="closed.emit()">×</button></div>
        <div class="modal-body">
          <div class="table-wrap"><table class="data-table pay-cards" id="piTable">
            <thead><tr><th class="no-sort">المستند</th><th class="no-sort">النوع</th><th class="no-sort">التاريخ</th><th class="no-sort">العمر</th><th class="no-sort">الباقي</th><th></th></tr></thead>
            <tbody>
              @for (x of lines(); track $index) {
                <tr>
                  <td class="pay-top">@if (link(x.doc); as l) { <a [routerLink]="l.path" [queryParams]="l.queryParams">{{ x.ref }}</a> } @else { {{ x.ref }} }</td><td>{{ x.kind }}</td><td>{{ x.date ? fmtDate(x.date) : '—' }}</td><td>{{ x.age || '—' }}</td><td class="pi-num">{{ money(x.amount) }}</td>
                  <td class="pay-full">@if (todo()(x.doc); as t) { <button type="button" class="btn btn-outline btn-sm pi-do" (click)="act.emit(x.doc)">{{ t }}</button> }</td>
                </tr>
              }
            </tbody>
          </table></div>
          <p class="pi-total"><span>الإجمالي</span><b id="piTotal">{{ total('') }}</b></p>
          @if (split()) { <p class="pay-hint" id="piSplit">منهم {{ total('due') }} مستحق دلوقتي، و{{ total('held') }} محتجز ضمان أعمال.</p> }
          @if (hint(); as t) { <p class="pay-hint" id="piHint">{{ t }}</p> }
        </div>
        <div class="modal-footer">@if (statement(); as s) { <a class="btn btn-outline" id="piStatement" [routerLink]="s.path" [queryParams]="s.queryParams">{{ s.label }}</a> }<button type="button" class="btn btn-outline" id="piClose" (click)="closed.emit()">إغلاق</button></div>
      </div>
    </div>`,
})
export class PartyItemsComponent {
  private readonly nav = inject(NavService);
  private readonly session = inject(SessionService);
  readonly party = input.required<OpenParty>();
  /** اسم الزرار على المستند؛ فاضي = مفيش. نفس شرط زرار السطر */
  readonly todo = input.required<(d: OpenDoc) => string>();
  readonly act = output<OpenDoc>();
  readonly closed = output<void>();
  readonly fmtDate = fmtDate; readonly money = formatMoney;
  readonly ours = computed(() => OURS.includes(this.party().type));
  readonly lines = computed(() => linesOf(this.party().docs));
  total(bucket: string): string { return cash(inBucket(this.party(), bucket)); }
  readonly split = computed(() => ['due', 'held'].every((b) => inBucket(this.party(), b) > 0n));
  /** الفلوس اللي مالهاش زرار: بترجع إزاي */
  readonly hint = computed(() => {
    const p = this.party(), docs = p.docs;
    switch (p.type) {
      case 'client': return docs.some((d) => d.action.type === 'retention') ? 'المحتجز بيرجع بمستخلص ختامي نسبة الاحتجاز فيه صفر: بيدخل ساعتها في المستحق على العميل، وبيتحصّل زي أي مستخلص.' : '';
      case 'credit': return 'بتتخصم لوحدها من مستخلصاته الجاية.';
      case 'subBack': return 'بتتخصم لوحدها من مستخلصه الجاي.';
      case 'supplierBack': return `بتتخصم لوحدها من فواتيره الجاية${docs.some((d) => this.todo()(d)) ? '، و«ربط بفاتورة» بيقفل بيها فاتورة بعينها' : ''}.`;
      default: return '';
    }
  });
  readonly statement = computed(() => { const p = this.party(), s = STATEMENT[p.type]; return s && this.session.can(s.page) ? { path: s.path, queryParams: { [s.key]: p.id }, label: s.label } : null; });
  link(d: OpenDoc) { const l = openLink(d); return l && this.nav.canFollow(l) ? l : null; }
}
