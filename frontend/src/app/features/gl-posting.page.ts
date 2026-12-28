import { Component } from '@angular/core';
import { AccountingBase, GL_HEAD_END, GL_HEAD_START, GL_IMPORTS, GL_MODALS } from './accounting.base';
import { DayPipe } from '../core/display.pipes';

/** قوالب الترحيل ومعالجة المستندات المتخطّاة (الإعدادات المتقدمة): المستند العادي قيده بيترحّل لوحده مع اعتماده */
@Component({
  selector: 'app-gl-posting',
  imports: [...GL_IMPORTS, DayPipe],
  template: GL_HEAD_START + `` + GL_HEAD_END + `
      @switch (tab()) {
        @case ('posting') {
          @if (pb()?.pending; as w) {
            @if (w.startsOn) { <div class="alert alert-danger" id="glStartsOn">الرصيد الافتتاحي المرحَّل تاريخه <strong>{{ w.startsOn }}</strong> — أي مستند قبل التاريخ ده مغطّى بيه ومابيتعملوش قيد، والترحيل التلقائي بيبدأ من يومها.</div> }
            @if (w.count) {
              <div class="alert alert-danger" id="glSkippedDocs"><strong>{{ w.count }} مستند معتمد مالوش قيد مرحّل</strong> — قالبه مش معتمد، أو ناقصه بيان، أو أقدم من الترحيل التلقائي.
                <ul style="margin:6px 0 0;padding-inline-start:18px;">@for (x of w.types; track x.docType) { <li [attr.data-doc]="x.docType">{{ x.label }}: {{ x.count }}</li> }</ul></div>
            } @else if (!w.startsOn) { <p class="page-sub" id="glNoSkipped" style="margin:0 0 10px;">✅ كل المستندات المعتمدة مرحّلة — مفيش حاجة محتاجة تدخّل.</p> }
          }
          @if (pt(); as t) {
            <div class="section-title">قوالب الترحيل <span class="badge badge-muted">القالب المعتمد بس هو اللي مستنداته بتترحّل لوحدها</span></div>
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
              <div class="section-title" style="margin-top:12px;">ترحيل المستندات المتخطّاة (دفعة)</div>
              <div class="filters-bar" id="glGenForm">
                <select class="input" id="glGenDoc" [(ngModel)]="gf.docType">@for (r of t.rows; track r.docType) { <option [value]="r.docType" [disabled]="!r.approved">{{ r.label }}{{ r.approved ? '' : ' (مش معتمد)' }}</option> }</select>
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
                  <tr [attr.data-id]="r.id"><td>{{ r.label }}</td><td>{{ r.dateFrom | day }} ← {{ r.dateTo | day }}</td><td>{{ r.journalCount }}</td><td>{{ r.skippedCount }}</td><td style="text-align:left;">{{ money(r.total) }}</td>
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
