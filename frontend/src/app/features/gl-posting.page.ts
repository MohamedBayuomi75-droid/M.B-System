import { Component } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { AccountingBase, GL_HEAD_END, GL_HEAD_START, GL_MODALS } from './accounting.base';

/** المحاسبة العامة — الترحيل من المستندات (صفحة مستقلة؛ كانت تبويب جوه accounting.page.ts) */
@Component({
  selector: 'app-gl-posting',
  imports: [FormsModule, RouterLink],
  template: GL_HEAD_START + `` + GL_HEAD_END + `
      @switch (tab()) {
        @case ('posting') {
          @if (pt(); as t) {
            <div class="section-title">قوالب الترحيل <span class="badge badge-muted">مقترحة — كل نسخة لازم تتعتمد قبل التوليد</span></div>
            <div class="table-wrap"><table class="data-table" id="glTplTable">
              <thead><tr><th>المستند</th><th>المصدر</th><th>السطور</th><th>الحسابات</th><th>الحالة</th><th></th></tr></thead>
              <tbody>
                @for (r of t.rows; track r.docType) {
                  <tr [attr.data-doc]="r.docType"><td><b>{{ r.label }}</b> <span class="muted" style="font-size:11px;">ن{{ r.version }}</span></td><td style="font-size:12px;">{{ r.source }}</td>
                    <td style="font-size:12px;"><ul style="margin:0;padding-inline-start:16px;">@for (x of r.spec; track $index) { <li>{{ x }}</li> }</ul></td>
                    <td style="font-size:12px;white-space:nowrap;">@for (a of r.accounts; track a.key) { <div>{{ a.code || '—' }} {{ a.name }}</div> }@if (r.missingKeys.length) { <div class="err" style="font-size:11px;">ناقص: {{ r.missingKeys.join('، ') }}</div> }</td>
                    <td>@if (r.approved) { <span class="badge badge-ok">معتمد</span><div class="muted" style="font-size:11px;">{{ r.approvedBy }}</div> } @else { <span class="badge badge-warn">مستني اعتماد</span> }</td>
                    <td>@if (!r.approved && canPost()) { <button type="button" class="btn btn-outline btn-sm btn-approve-tpl" [attr.data-doc]="r.docType" [disabled]="saving()" (click)="approveTemplate(r)">اعتماد</button> }</td></tr>
                }
              </tbody>
            </table></div>
            @if (can('add')) {
              <div class="section-title" style="margin-top:12px;">توليد دفعة ترحيل</div>
              <div class="filters-bar" id="glGenForm">
                <select class="input" id="glGenDoc" [(ngModel)]="gf.docType">@for (r of t.rows; track r.docType) { <option [value]="r.docType" [disabled]="!r.approved">{{ r.label }}{{ r.approved ? '' : ' (مش معتمد)' }}</option> }</select>
                <label style="font-size:13px;">من <input class="input" type="date" id="glGenFrom" [(ngModel)]="gf.dateFrom"></label>
                <label style="font-size:13px;">لحد <input class="input" type="date" id="glGenTo" [(ngModel)]="gf.dateTo"></label>
                <button type="button" class="btn btn-primary btn-sm" id="btnGenerate" [disabled]="saving()" (click)="generate()">توليد</button>
              </div>
              <p class="muted" style="font-size:12px;margin:0 0 8px;">بيتعمل قيد مسودة لكل مستند في الفترة مالوش قيد، والمستندات اللي مالهاش أثر بتظهر «متخطّاة» بسببها. الدفعة بتتعتمد وتترحّل كوحدة.</p>
            }
          }
          @if (pb(); as b) {
            <div class="section-title" style="margin-top:12px;">دفعات الترحيل</div>
            <div class="table-wrap"><table class="data-table" id="glBatchTable">
              <thead><tr><th>المستند</th><th>الفترة</th><th>القيود</th><th>متخطّى</th><th>الإجمالي</th><th>الحالة</th><th>ولّدها</th><th></th></tr></thead>
              <tbody>
                @for (r of b.rows; track r.id) {
                  <tr [attr.data-id]="r.id"><td>{{ r.label }}</td><td>{{ r.dateFrom }} ← {{ r.dateTo }}</td><td>{{ r.journalCount }}</td><td>{{ r.skippedCount }}</td><td style="text-align:left;">{{ money(r.total) }}</td>
                    <td><span class="badge {{ r.status === 'posted' ? 'badge-ok' : r.status === 'approved' ? 'badge-warn' : 'badge-muted' }}">{{ r.statusLabel }}</span></td><td>{{ r.createdBy }}</td>
                    <td><button type="button" class="icon-btn btn-view-batch" [attr.data-id]="r.id" title="التفاصيل" (click)="openBatch(r.id)">👁️</button></td></tr>
                } @empty { <tr><td colspan="8" style="text-align:center;color:var(--ink-soft);padding:20px;">لا دفعات</td></tr> }
              </tbody>
            </table></div>
          }
        @if (act(); as a) {
          <div class="section-title" style="margin-top:26px;border-top:1px solid var(--line);padding-top:14px;">بوابة التفعيل</div>
            <div class="section-title">الحالة: <span class="badge {{ a.mode === 'active' ? 'badge-ok' : 'badge-muted' }}" id="glActMode">{{ a.modeLabel }}</span>
              <span class="badge {{ a.ready ? 'badge-ok' : 'badge-err' }}" id="glActReady">{{ a.ready ? 'جاهز للتفعيل' : 'مش جاهز للتفعيل' }}</span>
              @if (a.changedBy) { <span style="font-weight:600;font-size:12px;color:var(--ink-soft);">(آخر تغيير: {{ a.changedBy }} — {{ fmtTime(a.changedAt) }})</span> }</div>
            <div style="font-size:13px;color:var(--ink-soft);margin-bottom:8px;">التفعيل بيخلّي القوائم والأرصدة رسمية. <b>مفيش ترحيل آلي حي</b> — الترحيل لسه بدفعات بتتعتمد. الفحوصات بتتحسب من البيانات وقت فتح الصفحة.</div>
            <div class="table-wrap"><table class="data-table" id="glActGates">
              <thead><tr><th></th><th>الفحص</th><th>التفصيل</th></tr></thead>
              <tbody>@for (g of a.gates; track g.code) { <tr [attr.data-code]="g.code" [attr.data-ok]="g.ok"><td>{{ g.ok ? '✅' : '❌' }}</td><td>{{ g.label }}</td><td>{{ g.detail }}</td></tr> }</tbody>
            </table></div>
            @if (session.can('gl.activation', 'edit')) {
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
export class GlPostingPage extends AccountingBase {}
