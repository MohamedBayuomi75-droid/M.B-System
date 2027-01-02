import { Component } from '@angular/core';
import { micro, show2, sum6 } from '../core/money6';
import { AccountingBase, GL_HEAD_END, GL_HEAD_START, GL_IMPORTS, GL_MODALS } from './accounting.base';

/** المحاسبة العامة — مطابقة الحسابات الفرعية (صفحة مستقلة؛ كانت تبويب جوه accounting.page.ts) */
@Component({
  selector: 'app-gl-reconciliation',
  imports: [...GL_IMPORTS],
  template: GL_HEAD_START + `` + GL_HEAD_END + `
      @switch (tab()) {
        @case ('recon') {
          <div class="filters-bar" id="glRecFilters">
            <label style="font-size:13px;">لحد تاريخ <input type="date" class="input" id="glRecAsOf" [(ngModel)]="rcf.asOf" (ngModelChange)="load()"></label>
            <label style="font-size:13px;"><input type="checkbox" id="glRecOnly" [ngModel]="rcf.onlyUnexplained === '1'" (ngModelChange)="rcf.onlyUnexplained = $event ? '1' : ''; load()"> اللي فيها فرق مش مفسّر بس</label>
          </div>
          @if (rc(); as rc) {
            <div class="stats-row" id="glRecCards" style="margin-bottom:12px;display:grid;grid-template-columns:repeat(auto-fill,minmax(160px,1fr));gap:10px;">
              <div class="stat-card" [class.debt]="!rc.reconciled"><div class="num" id="glRecStatus">{{ rc.reconciled ? 'متطابق' : 'فيه فروق' }}</div><div class="lbl">الحالة (لحد {{ rc.asOf }})</div></div>
              @for (g of groups; track g.key) { <div class="stat-card" [class.debt]="rc[g.key].summary.unexplainedCount"><div class="num" [attr.data-count]="g.key">{{ rc[g.key].summary.unexplainedCount }}</div><div class="lbl">{{ g.one }} بفرق مش مفسّر</div></div> }
              <div class="stat-card"><div class="num">{{ sum([rc.suppliers.summary.ledgerWithoutParty, rc.people.summary.ledgerWithoutParty, rc.customers.summary.ledgerWithoutParty, rc.subcontractors.summary.ledgerWithoutParty]) }}</div><div class="lbl">على حسابات المراقبة من غير طرف</div></div>
            </div>
            <p class="muted" style="font-size:12px;margin:0 0 8px;">الفرق المفسّر: الرصيد الافتتاحي اللي لسه ماترحّلش، والمستندات اللي لسه ماترحّلتش، والشهر اللي لسه ماخلصش. «مش مفسّر» سببه مكتوب جنب كل طرف، ولازم يبقى صفر قبل قفل الشهر.</p>
            @for (g of groups; track g.key) {
              <div class="section-title" style="margin-top:12px;">{{ g.title }}</div>
              <div style="margin-bottom:8px;"><app-page-tools [table]="'#' + g.id" [title]="'مطابقة ' + g.title" [file]="'مطابقة-' + g.title + '.xlsx'" /></div>
              <div class="table-wrap"><table class="data-table" [attr.id]="g.id">
                <thead><tr><th>{{ g.one }}</th><th>{{ g.sub }}</th><th>الرصيد في الأستاذ</th><th>افتتاحي لسه ماترحّلش</th><th>مش مترحّل</th><th>فرق مش مفسّر</th><th>سبب الفرق</th></tr></thead>
                <tbody>
                  @for (r of rc[g.key].rows; track r.partyType + r.partyId) {
                    <tr [attr.data-id]="r.partyId" [style.background]="r.ok ? null : 'rgba(220,38,38,.07)'"><td>{{ r.name }}@if (g.key === 'people') { <span class="muted" style="font-size:11px;"> ({{ kindLabel(r.partyType) }})</span> }</td><td>{{ money(r.subledger) }}</td><td>{{ money(r.ledger) }}</td><td>{{ money(r.opening) }}</td><td>{{ money(r.unposted) }}</td>
                      <td><span class="badge {{ r.ok ? 'badge-ok' : 'badge-err' }}">{{ r.ok ? '0.00' : money(r.unexplained) }}</span></td><td class="gl-why">@for (w of why(r); track w) { <div>{{ w }}</div> } @empty { — }</td></tr>
                  } @empty { <tr><td colspan="7" style="text-align:center;color:var(--ink-soft);padding:18px;">لا أطراف</td></tr> }
                </tbody>
                @if (rc[g.key].summary; as t) { <tfoot><tr style="font-weight:700;"><td>الإجمالي ({{ t.count }})</td><td>{{ money(t.subledger) }}</td><td>{{ money(t.ledger) }}</td><td>{{ money(t.opening) }}</td><td>{{ money(t.unposted) }}</td><td>{{ money(t.unexplained) }}</td><td></td></tr></tfoot> }
              </table></div>
            }
            @if (rc.stock; as k) {
              <div class="section-title" style="margin-top:12px;">المخزون</div>
              <div class="table-wrap"><table class="data-table" id="glRecStock">
                <thead><tr><th>قيمة المخزون (بالتكلفة)</th><th>رصيد حساب المخزون</th><th>حركات مش مترحّلة</th><th>حركات قيدها يدوي (من غير فاتورة)</th><th>فرق مش مفسّر</th><th>سبب الفرق</th></tr></thead>
                <tbody><tr><td>{{ money(k.valuation) }}</td><td>{{ money(k.ledger) }}</td><td>{{ money(k.unposted) }}</td><td>{{ money(k.manual) }}</td><td><span class="badge {{ k.ok ? 'badge-ok' : 'badge-err' }}">{{ money(k.unexplained) }}</span></td><td class="gl-why">@for (w of whyStock(k); track w) { <div>{{ w }}</div> } @empty { — }</td></tr></tbody>
              </table></div>
              <p class="muted" style="font-size:12px;margin:6px 0 0;">فرق المخزون للمراجعة بس، ومابيمنعش قفل الشهر.</p>
            }
          }
        }
      }
    </div>` + GL_MODALS,
})
export class GlReconciliationPage extends AccountingBase {
  readonly groups = [
    { key: 'suppliers', id: 'glRecSup', title: 'الموردون', one: 'مورد', sub: 'الرصيد في الموردين' },
    { key: 'customers', id: 'glRecCust', title: 'العملاء', one: 'عميل', sub: 'الرصيد في حسابات العملاء' },
    { key: 'subcontractors', id: 'glRecSubs', title: 'مقاولو الباطن', one: 'مقاول', sub: 'الرصيد في حسابات المقاولين' },
    { key: 'people', id: 'glRecPeople', title: 'العمالة والموظفون والمعدات', one: 'شخص / معدة', sub: 'الرصيد في المستحقات' },
  ] as const;
  sum(v: string[]) { return show2(sum6(v)); }
  /** سبب الفرق بمبلغه: من قبل تاريخ القطع، وقيود يدوية، واللي يفضل مستند اتعدّل أو اتمسح بعد ترحيله */
  why(r: { ok: boolean; unexplained: string; beforeOpening: string; manual: string }): string[] {
    return r.ok ? [] : this.reasons(r.unexplained, [[r.beforeOpening, 'من قبل تاريخ القطع ومش في القيد الافتتاحي'], [r.manual, 'قيود يدوية على حسابه مالهاش مستند']], 'مستند اتعدّل أو اتمسح بعد ترحيله');
  }
  whyStock(k: { ok: boolean; unexplained: string; beforeOpening: string }): string[] {
    return k.ok ? [] : this.reasons(k.unexplained, [[k.beforeOpening, 'مخزون من قبل تاريخ القطع ومش في القيد الافتتاحي']], 'حركة اتعدّلت أو اتمسحت بعد ترحيلها، أو قيد يدوي على حساب المخزون');
  }
  /** كل سبب بمبلغه، واللي يفضل بعدهم سببه `other` */
  private reasons(total: string, known: [string, string][], other: string): string[] {
    const list = known.map(([v, text]) => [micro(v) ?? 0n, text] as const), rest = list.reduce((t, [v]) => t - v, micro(total) ?? 0n);
    return [...list, [rest, other] as const].filter(([v]) => v !== 0n).map(([v, text]) => `${show2(v)} ${text}`);
  }
}
