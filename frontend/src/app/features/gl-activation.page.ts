import { Component } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { AccountingBase, GL_HEAD_END, GL_HEAD_START, GL_MODALS } from './accounting.base';

/** المحاسبة العامة — بوابة التفعيل (صفحة مستقلة؛ كانت تبويب جوه accounting.page.ts) */
@Component({
  selector: 'app-gl-activation',
  imports: [FormsModule, RouterLink],
  template: GL_HEAD_START + `` + GL_HEAD_END + `
      @switch (tab()) {
        @case ('activation') {
          @if (act(); as a) {
            <div class="section-title">الحالة: <span class="badge {{ a.mode === 'active' ? 'badge-ok' : 'badge-muted' }}" id="glActMode">{{ a.modeLabel }}</span>
              <span class="badge {{ a.ready ? 'badge-ok' : 'badge-err' }}" id="glActReady">{{ a.ready ? 'جاهز للتفعيل' : 'مش جاهز للتفعيل' }}</span>
              @if (a.changedBy) { <span style="font-weight:600;font-size:12px;color:var(--ink-soft);">(آخر تغيير: {{ a.changedBy }} — {{ fmtTime(a.changedAt) }})</span> }</div>
            <div style="font-size:13px;color:var(--ink-soft);margin-bottom:8px;">التفعيل بيخلّي القوائم والأرصدة رسمية. <b>مفيش ترحيل آلي حي</b> — الترحيل لسه بدفعات بتتعتمد. الفحوصات بتتحسب من البيانات وقت فتح الصفحة.</div>
            <div class="table-wrap"><table class="data-table" id="glActGates">
              <thead><tr><th></th><th>الفحص</th><th>التفصيل</th></tr></thead>
              <tbody>@for (g of a.gates; track g.code) { <tr [attr.data-code]="g.code" [attr.data-ok]="g.ok"><td>{{ g.ok ? '✅' : '❌' }}</td><td>{{ g.label }}</td><td>{{ g.detail }}</td></tr> }</tbody>
            </table></div>
            @if (can('edit')) {
              <div class="section-title" style="margin-top:14px;">تسجيل مستند للبوابة</div>
              <div class="filters-bar" id="glActRecordForm">
                <select id="glActKind" class="input" [(ngModel)]="actForm.kind">@for (k of a.recordKinds; track k.code) { @if (k.code !== 'cfo-signoff' || a.canSign) { <option [value]="k.code">{{ k.label }}</option> } }</select>
                <input class="input" id="glActRef" style="min-width:260px;" placeholder="مرجع المستند (رقم المحضر / الخطاب / التقرير الموقّع) *" [(ngModel)]="actForm.reference">
                <input class="input" id="glActNotes" style="min-width:220px;" placeholder="ملاحظات" [(ngModel)]="actForm.notes">
                <button type="button" class="btn btn-primary btn-sm" id="btnActRecord" [disabled]="saving() || !(actForm.reference || '').trim()" (click)="actRecord()">تسجيل</button>
              </div>
              @if (!a.canSign) { <div style="font-size:12px;color:var(--ink-soft);">التوقيع الكتابي بيسجّله المدير المالي بنفسه من حسابه.</div> }
            }
            @if (a.canActivate) {
              <div class="section-title" style="margin-top:14px;">مفتاح التفعيل (مدير النظام)</div>
              <div class="filters-bar" id="glActSwitch">
                <input class="input" id="glActReason" style="min-width:320px;" placeholder="السبب / مرجع إقرار المدير المالي *" [(ngModel)]="actForm.reason">
                @if (a.mode !== 'active') { <button type="button" class="btn btn-primary btn-sm" id="btnActivate" [disabled]="saving() || !a.ready || !(actForm.reason || '').trim()" (click)="actSwitch('activate')">تفعيل المحاسبة</button> }
                @else { <button type="button" class="btn btn-outline btn-sm" id="btnDeactivate" [disabled]="saving() || !(actForm.reason || '').trim()" (click)="actSwitch('deactivate')">رجوع لوضع الظل</button> }
              </div>
            }
            <div class="section-title" style="margin-top:14px;">سجل البوابة</div>
            <div class="table-wrap"><table class="data-table" id="glActLog">
              <thead><tr><th>الوقت</th><th>الحدث</th><th>المرجع / السبب</th><th>ملاحظات</th><th>بواسطة</th></tr></thead>
              <tbody>@for (l of a.log; track l.id) { <tr [attr.data-kind]="l.kind"><td>{{ fmtTime(l.at) }}</td><td>{{ l.kindLabel }}</td><td>{{ l.reference }}</td><td>{{ l.notes }}</td><td>{{ l.by }}</td></tr> }
                @empty { <tr><td colspan="5" style="text-align:center;color:var(--ink-soft);padding:24px;">لسه مفيش — سجّل البروفة الأول</td></tr> }</tbody>
            </table></div>
          }
        }
      }
    </div>` + GL_MODALS,
})
export class GlActivationPage extends AccountingBase {}
