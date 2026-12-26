import { Component } from '@angular/core';
import { AccountingBase, GL_HEAD_END, GL_HEAD_START, GL_IMPORTS, GL_MODALS } from './accounting.base';

/** المحاسبة العامة — دليل الحسابات (صفحة مستقلة؛ كانت تبويب جوه accounting.page.ts) */
@Component({
  selector: 'app-gl-accounts',
  imports: [...GL_IMPORTS],
  template: GL_HEAD_START + `@if (acc(); as a) { @if (!a.empty) { <button type="button" class="btn btn-outline btn-sm" id="btnExportChart" (click)="exportChart()">تصدير Excel</button> } @if (can('add')) { @if (a.empty) { <button type="button" class="btn btn-primary btn-sm" id="btnLoadTemplate" [disabled]="saving()" (click)="loadTemplate()">تحميل الدليل المقترح</button> } <button type="button" class="btn btn-outline btn-sm" id="btnAddRootAcc" (click)="openAccount(null, null)">+ حساب رئيسي</button> } }` + GL_HEAD_END + `
      @switch (tab()) {
        @case ('accounts') {
          @if (acc(); as a) {
            @if (a.empty) {
              <div class="card" id="glEmpty" style="padding:22px;text-align:center;">
                <p style="margin:0 0 10px;">الدليل فاضي. تقدر تحمّل <b>الدليل المقترح لشركة مقاولات</b> (5 مجموعات، 4 مستويات) وبعدين المحاسب يراجعه ويعدّله، أو تبدأ بحساب رئيسي.</p>
                <p class="muted" style="margin:0;">الأزرار (تحميل الدليل المقترح / + حساب رئيسي) في الهيدر فوق.</p>
              </div>
            } @else {
              <div class="stats-row" id="glAccCards" style="margin-bottom:12px;display:grid;grid-template-columns:repeat(auto-fill,minmax(140px,1fr));gap:10px;">
                <div class="stat-card"><div class="num">{{ a.cards.total }}</div><div class="lbl">حساب</div></div>
                <div class="stat-card"><div class="num">{{ a.cards.postable }}</div><div class="lbl">تحليلي (بيترحّل عليه)</div></div>
                <div class="stat-card"><div class="num">{{ a.cards.withCostCenter }}</div><div class="lbl">مركز التكلفة إلزامي</div></div>
                <div class="stat-card"><div class="num">{{ a.cards.inactive }}</div><div class="lbl">موقوف</div></div>
              </div>
              <div class="filters-bar">
                <input type="search" id="glAccSearch" class="input" placeholder="بحث بالكود أو الاسم..." style="min-width:200px;" [(ngModel)]="q">
                <select id="glAccType" class="input" [(ngModel)]="typeF"><option value="">كل الأنواع</option>@for (t of a.types; track t.code) { @if (t.code === 'expense') { <option value="cost">تكاليف المشروعات والتشغيل</option> } <option [value]="t.code">{{ t.label }}</option> }</select>
                <label style="font-size:13px;"><input type="checkbox" id="glPostableOnly" [(ngModel)]="postableOnly"> التحليلي بس</label>
              </div>
              <div class="table-wrap"><table class="data-table" id="glAccTable">
                <thead><tr><th>الكود</th><th>اسم الحساب</th><th>النوع</th><th>الطبيعة</th><th>المستوى</th><th>مركز التكلفة</th><th>الحالة</th><th></th></tr></thead>
                <tbody>
                  @for (r of filtered(accRows()); track r.id) {
                    <tr [attr.data-code]="r.code" [style.opacity]="r.active ? null : .55">
                      <td style="white-space:nowrap;font-family:monospace;"><span [style.padding-inline-start.px]="(r.level - 1) * 14">{{ r.code }}</span></td>
                      <td [style.font-weight]="r.postable ? 400 : 700"><span [style.padding-inline-start.px]="(r.level - 1) * 14">{{ r.name }}</span>@if (r.systemKey) { {{ ' ' }}<span class="badge badge-muted" style="margin-inline-start:6px;" title="مربوط بقوالب الترحيل">قالب</span> }</td>
                      <td>{{ r.typeLabel }}</td><td>{{ r.normalSideLabel }}</td><td>{{ r.level }}</td>
                      <td>{{ r.requiresCostCenter ? 'إلزامي' : '—' }}</td>
                      <td><span class="badge {{ r.active ? 'badge-ok' : 'badge-muted' }}">{{ r.active ? 'شغّال' : 'موقوف' }}</span></td>
                      <td style="white-space:nowrap;">
                        @if (can('add') && r.level < 4 && r.active) { <button type="button" class="icon-btn btn-add-child" [attr.data-code]="r.code" title="حساب فرعي" (click)="openAccount(null, r)">➕</button> }
                        @if (can('edit')) { <button type="button" class="icon-btn btn-edit-acc" [attr.data-code]="r.code" title="تعديل" (click)="openAccount(r, null)">✏️</button> }
                        @if (can('delete') && r.postable && !r.systemKey) { <button type="button" class="icon-btn icon-del btn-del-acc" [attr.data-code]="r.code" title="مسح" (click)="deleteAccount(r)">🗑️</button> }
                      </td>
                    </tr>
                  } @empty { <tr><td colspan="8" style="text-align:center;color:var(--ink-soft);padding:24px;">لا حسابات بالفلتر ده</td></tr> }
                </tbody>
              </table></div>
            }
          }
        }
      }
    </div>` + GL_MODALS,
})
export class GlAccountsPage extends AccountingBase {}
