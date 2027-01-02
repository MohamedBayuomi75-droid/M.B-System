import { Component } from '@angular/core';
import { AccountingBase, GL_HEAD_END, GL_HEAD_START, GL_IMPORTS, GL_MODALS } from './accounting.base';
import { DayPipe } from '../core/display.pipes';

/** قوالب الترحيل (بسجل تعديلها وعلامة «راجعه المحاسب») ومعالجة المستندات المتخطّاة: المستند العادي قيده بيترحّل لوحده مع اعتماده */
@Component({
  selector: 'app-gl-posting',
  imports: [...GL_IMPORTS, DayPipe],
  template: GL_HEAD_START + `` + GL_HEAD_END + `
      @switch (tab()) {
        @case ('posting') {
          @if (pb()?.pending; as w) {
            @if (w.startsOn) { <div class="alert alert-danger" id="glStartsOn">الرصيد الافتتاحي المرحَّل تاريخه <strong>{{ w.startsOn }}</strong> — أي مستند قبل التاريخ ده مغطّى بيه ومابيتعملوش قيد، والترحيل التلقائي بيبدأ من يومها.</div> }
            @if (w.count) {
              <div class="gl-note" role="alert" id="glSkippedDocs"><strong>{{ w.count }} مستند معتمد مالوش قيد مرحّل</strong> — أقدم من الترحيل التلقائي، أو ناقصه حساب أو بيان.
                <ul>@for (x of w.types; track x.docType) {
                  <li [attr.data-doc]="x.docType">{{ x.label }}: {{ x.count }}@if (x.from) { <span> ({{ x.from | day }}{{ x.to === x.from ? '' : ' ← ' }}{{ x.to === x.from ? '' : (x.to | day) }})</span> @if (can('add')) { <button type="button" class="btn btn-outline btn-sm btn-fill-gen" [attr.data-doc]="x.docType" (click)="fillGen(x)">جهّز دفعته</button> } } @else { <span> (قيودهم في دفعة لسه ماترحّلتش)</span> }
                    @for (b of x.blocked; track b.id) { <div class="gl-why" [attr.data-id]="b.id">{{ b.ref }}: {{ b.reason }}</div> }</li>
                }</ul></div>
            } @else if (!w.startsOn) { <p class="page-sub" id="glNoSkipped" style="margin:0 0 10px;">✅ كل المستندات المعتمدة مرحّلة — مفيش حاجة محتاجة تدخّل.</p> }
          }
          @if (pt(); as t) {
            <div class="section-title">قوالب الترحيل <span class="badge badge-muted">كلها شغّالة لوحدها مع اعتماد المستند — «راجعه المحاسب» للتوثيق بس</span></div>
            <div class="table-wrap"><table class="data-table" id="glTplTable">
              <thead><tr><th>المستند</th><th>المصدر</th><th>السطور</th><th>الحسابات</th><th>آخر تعديل</th><th>المراجعة</th></tr></thead>
              <tbody>
                @for (r of t.rows; track r.docType) {
                  <tr [attr.data-doc]="r.docType"><td><b>{{ r.label }}</b> <span class="muted" style="font-size:11px;">ن{{ r.version }}</span></td><td style="font-size:12px;">{{ r.source }}</td>
                    <td style="font-size:12px;"><ul style="margin:0;padding-inline-start:16px;">@for (x of r.spec; track $index) { <li>{{ x }}</li> }</ul></td>
                    <td style="font-size:12px;white-space:nowrap;">@for (a of r.accounts; track a.key) { <div>{{ a.code || '—' }} {{ a.name }}</div> }@for (m of r.missing; track m) { <div class="err" style="font-size:11px;white-space:normal;">{{ m }}</div> }</td>
                    <td class="gl-tpl-log">@for (c of r.changes; track c.version; let first = $first) { <div [class.muted]="!first"><b>{{ c.date | day }}</b> — {{ c.change }}</div> }</td>
                    <td style="white-space:nowrap;">@if (r.review; as v) { <span class="badge badge-ok">راجعه المحاسب</span><div class="muted" style="font-size:11px;">{{ v.by }} — {{ fmtTime(v.at) }}</div>@if (v.note) { <div class="muted" style="font-size:11px;white-space:normal;">{{ v.note }}</div> } @if (can('edit')) { <button type="button" class="btn btn-outline btn-sm btn-unreview-tpl" [attr.data-doc]="r.docType" [disabled]="saving()" (click)="reviewTemplate(r, false)">شيل العلامة</button> } }
                      @else if (can('edit')) { <button type="button" class="btn btn-outline btn-sm btn-review-tpl" [attr.data-doc]="r.docType" [disabled]="saving()" (click)="reviewTemplate(r, true)">راجعه المحاسب</button> } @else { <span class="badge badge-muted">لسه ماتراجعش</span> }</td></tr>
                }
              </tbody>
            </table></div>
            @if (can('add')) {
              <div class="section-title" style="margin-top:12px;">ترحيل المستندات المتخطّاة (دفعة)</div>
              <div class="filters-bar" id="glGenForm">
                <select class="input" id="glGenDoc" [(ngModel)]="gf.docType">@for (r of t.rows; track r.docType) { <option [value]="r.docType">{{ r.label }}</option> }</select>
                <label style="font-size:13px;">من <input class="input" type="date" id="glGenFrom" [(ngModel)]="gf.dateFrom"></label>
                <label style="font-size:13px;">لحد <input class="input" type="date" id="glGenTo" [(ngModel)]="gf.dateTo"></label>
                <button type="button" class="btn btn-primary btn-sm" id="btnGenerate" [disabled]="saving()" (click)="generate()">توليد</button>
              </div>
              <p class="muted" style="font-size:12px;margin:0 0 8px;">للحالات الاستثنائية بس: بيتعمل قيد مسودة لكل مستند في الفترة لسه مالوش قيد، واللي مايتعملوش قيد بيظهر «متخطّى» بسببه. الدفعة بتتعتمد وتترحّل كوحدة.</p>
            }
          }
          @if (pb(); as b) {
            <div class="section-title" style="margin-top:12px;">دفعات الترحيل</div>
            <div class="table-wrap"><table class="data-table" id="glBatchTable">
              <thead><tr><th>المستند</th><th>الفترة</th><th>القيود</th><th>متخطّى</th><th>الإجمالي</th><th>الحالة</th><th>ولّدها</th><th></th></tr></thead>
              <tbody>
                @for (r of b.rows; track r.id) {
                  <tr [attr.data-id]="r.id"><td>{{ r.label }}</td><td>{{ r.dateFrom | day }} ← {{ r.dateTo | day }}</td><td>{{ r.journalCount }}</td><td>{{ r.skippedCount }}</td><td>{{ money(r.total) }}</td>
                    <td><span class="badge {{ r.status === 'posted' ? 'badge-ok' : r.status === 'approved' ? 'badge-warn' : 'badge-muted' }}">{{ r.statusLabel }}</span></td><td>{{ r.createdBy }}</td>
                    <td><button type="button" class="icon-btn btn-view-batch" [attr.data-id]="r.id" title="التفاصيل" (click)="openBatch(r.id)">👁️</button></td></tr>
                } @empty { <tr><td colspan="8" style="text-align:center;color:var(--ink-soft);padding:20px;">لا دفعات</td></tr> }
              </tbody>
            </table></div>
          }
        }
      }
    </div>` + GL_MODALS,
})
export class GlPostingPage extends AccountingBase {}
