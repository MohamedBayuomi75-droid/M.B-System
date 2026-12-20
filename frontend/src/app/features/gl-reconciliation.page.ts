import { Component } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { PageToolsComponent } from './client-tools';
import { AccountingBase, GL_HEAD_END, GL_HEAD_START, GL_MODALS } from './accounting.base';

/** المحاسبة العامة — مطابقة الحسابات الفرعية (صفحة مستقلة؛ كانت تبويب جوه accounting.page.ts) */
@Component({
  selector: 'app-gl-reconciliation',
  imports: [FormsModule, RouterLink, PageToolsComponent],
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
              <div class="stat-card"><div class="num">{{ rc.suppliers.summary.unexplainedCount }}</div><div class="lbl">مورد بفرق مش مفسّر</div></div>
              <div class="stat-card"><div class="num">{{ rc.people.summary.unexplainedCount }}</div><div class="lbl">شخص / معدة بفرق مش مفسّر</div></div>
              <div class="stat-card"><div class="num">{{ money(rc.suppliers.summary.ledgerWithoutParty) }} / {{ money(rc.people.summary.ledgerWithoutParty) }}</div><div class="lbl">سطور على حسابات المراقبة من غير طرف</div></div>
            </div>
            <p class="muted" style="font-size:12px;margin:0 0 8px;">الفرق المفسّر: الرصيد الافتتاحي (مكانه 10.6)، والمستندات اللي لسه ماترحّلتش (بنفس القوالب)، والشهر اللي لسه ماخلصش. «مش مفسّر» = مستند اتعدّل بعد ترحيله، أو قيد يدوي على الطرف — لازم يبقى صفر قبل التفعيل.</p>
            <div class="section-title">الموردين</div>
            <div style="margin-bottom:8px;"><app-page-tools table="#glRecSup" title="مطابقة حسابات الموردين" file="مطابقة-الموردين.xlsx" /></div>
            <div class="table-wrap"><table class="data-table" id="glRecSup">
              <thead><tr><th>المورد</th><th>الرصيد في الموردين (F-05)</th><th>الرصيد في الأستاذ</th><th>افتتاحي (10.6)</th><th>مش مترحّل</th><th>فرق مش مفسّر</th></tr></thead>
              <tbody>
                @for (r of rc.suppliers.rows; track r.partyType + r.partyId) {
                  <tr [attr.data-id]="r.partyId" [style.background]="r.ok ? null : 'rgba(220,38,38,.07)'"><td>{{ r.name }}</td><td>{{ money(r.subledger) }}</td><td>{{ money(r.ledger) }}</td><td>{{ money(r.opening) }}</td><td>{{ money(r.unposted) }}</td>
                    <td><span class="badge {{ r.ok ? 'badge-ok' : 'badge-err' }}">{{ r.ok ? '0.00' : money(r.unexplained) }}</span></td></tr>
                } @empty { <tr><td colspan="6" style="text-align:center;color:var(--ink-soft);padding:18px;">لا أطراف</td></tr> }
              </tbody>
              <tfoot><tr style="font-weight:700;"><td>الإجمالي ({{ rc.suppliers.summary.count }})</td><td>{{ money(rc.suppliers.summary.subledger) }}</td><td>{{ money(rc.suppliers.summary.ledger) }}</td><td>{{ money(rc.suppliers.summary.opening) }}</td><td>{{ money(rc.suppliers.summary.unposted) }}</td><td>{{ money(rc.suppliers.summary.unexplained) }}</td></tr></tfoot>
            </table></div>
            <div class="section-title" style="margin-top:12px;">العمالة والموظفين والمعدات</div>
            <div class="table-wrap"><table class="data-table" id="glRecPeople">
              <thead><tr><th>الشخص / المعدة</th><th>الرصيد في المستحقات</th><th>الرصيد في الأستاذ</th><th>افتتاحي (10.6)</th><th>مش مترحّل</th><th>فرق مش مفسّر</th></tr></thead>
              <tbody>
                @for (r of rc.people.rows; track r.partyType + r.partyId) {
                  <tr [attr.data-id]="r.partyId" [style.background]="r.ok ? null : 'rgba(220,38,38,.07)'"><td>{{ r.name }} <span class="muted" style="font-size:11px;">({{ kindLabel(r.partyType) }})</span></td><td>{{ money(r.subledger) }}</td><td>{{ money(r.ledger) }}</td><td>{{ money(r.opening) }}</td><td>{{ money(r.unposted) }}</td>
                    <td><span class="badge {{ r.ok ? 'badge-ok' : 'badge-err' }}">{{ r.ok ? '0.00' : money(r.unexplained) }}</span></td></tr>
                } @empty { <tr><td colspan="6" style="text-align:center;color:var(--ink-soft);padding:18px;">لا أطراف</td></tr> }
              </tbody>
              <tfoot><tr style="font-weight:700;"><td>الإجمالي ({{ rc.people.summary.count }})</td><td>{{ money(rc.people.summary.subledger) }}</td><td>{{ money(rc.people.summary.ledger) }}</td><td>{{ money(rc.people.summary.opening) }}</td><td>{{ money(rc.people.summary.unposted) }}</td><td>{{ money(rc.people.summary.unexplained) }}</td></tr></tfoot>
            </table></div>
          }
        }
      }
    </div>` + GL_MODALS,
})
export class GlReconciliationPage extends AccountingBase {}
