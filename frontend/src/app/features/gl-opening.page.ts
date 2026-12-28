import { Component } from '@angular/core';
import { AccountingBase, GL_HEAD_END, GL_HEAD_START, GL_IMPORTS, GL_MODALS } from './accounting.base';
import { DayPipe } from '../core/display.pipes';

/** المحاسبة العامة — الأرصدة الافتتاحية (صفحة مستقلة؛ كانت تبويب جوه accounting.page.ts) */
@Component({
  selector: 'app-gl-opening',
  imports: [...GL_IMPORTS, DayPipe],
  template: GL_HEAD_START + `@if (ops(); as o) { @if (can('add') && !hasActiveSet()) { <button type="button" class="btn btn-primary btn-sm" id="btnNewOpening" [disabled]="saving()" (click)="newOpening()">+ أرصدة افتتاحية {{ o.defaultDate | day }}</button> } }` + GL_HEAD_END + `
      @switch (tab()) {
        @case ('opening') {
          @if (ops(); as o) {
            <div class="filters-bar">
              @for (x of o.rows; track x.id) { <button type="button" class="btn btn-sm {{ op()?.id === x.id ? 'btn-primary' : 'btn-outline' }} btn-open-set" [attr.data-id]="x.id" (click)="openSet(x.id)">{{ x.asOf }} — {{ x.statusLabel }}</button> }
            </div>
          }
          @if (op(); as s) {
            <div class="stats-row" id="glOpCards" style="margin:10px 0;display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:10px;">
              <div class="stat-card"><div class="num" id="glOpStatus">{{ s.statusLabel }}</div><div class="lbl">الحالة ({{ s.asOf }})</div></div>
              <div class="stat-card"><div class="num">{{ money(s.totals.debit) }}</div><div class="lbl">مدين</div></div>
              <div class="stat-card"><div class="num">{{ money(s.totals.credit) }}</div><div class="lbl">دائن</div></div>
              <div class="stat-card" [class.debt]="!s.totals.balanced"><div class="num" id="glOpBalanced">{{ s.totals.balanced ? 'متوازن' : money(s.totals.difference) }}</div><div class="lbl">التوازن</div></div>
              <div class="stat-card" [class.debt]="s.check?.differences"><div class="num" id="glOpDiffs">{{ s.check ? s.check.differences : '—' }}</div><div class="lbl">طرف مختلف عن البرنامج</div></div>
            </div>
            @if (s.status === 'draft' && can('edit')) {
              <div class="filters-bar" id="glOpFile">
                <button type="button" class="btn btn-outline btn-sm" id="btnOpTemplate" [disabled]="saving()" (click)="downloadTemplate(s)">⬇️ تحميل النموذج (Excel) بأرصدة البرنامج</button>
                <label class="btn btn-primary btn-sm" style="cursor:pointer;">⬆️ رفع الملف<input type="file" hidden id="glOpUpload" accept=".xlsx,.xls,.csv" (change)="uploadOpening(s, $event)"></label>
                <span class="muted" style="font-size:12px;">الملف: كود الحساب، ومركز التكلفة، ونوع الطرف والطرف (على حسابات المراقبة: عميل، مورد، مقاول باطن، عامل…)، ومدين أو دائن، والبيان، والمستند المؤيد.</span>
              </div>
            }
            @if (s.lines.length) {
              <div class="table-wrap"><table class="data-table" id="glOpLines">
                <thead><tr><th>#</th><th>الحساب</th><th>مركز التكلفة</th><th>الطرف</th><th>مدين</th><th>دائن</th><th>البيان</th><th>المستند</th></tr></thead>
                <tbody>@for (l of s.lines; track l.lineNo) { <tr><td>{{ l.lineNo }}</td><td>{{ l.accountCode }} — {{ l.accountName }}</td><td>{{ l.costCenterCode || '—' }}</td><td>{{ l.partyType ? l.partyLabel + ': ' + l.partyName : '—' }}</td><td>{{ money(l.debit) }}</td><td>{{ money(l.credit) }}</td><td>{{ l.description }}</td><td>{{ l.evidence }}</td></tr> }</tbody>
              </table></div>
            }
            @if (s.check; as c) {
              <div class="section-title" style="margin-top:12px;">المطابقة بأرصدة البرنامج في {{ fmtDate(c.prevDate) }}</div>
              <div class="table-wrap"><table class="data-table" id="glOpCheck">
                <thead><tr><th>الطرف</th><th>رصيده في البرنامج</th><th>الافتتاحي</th><th>الفرق</th></tr></thead>
                <tbody>@for (r of c.rows; track r.partyType + r.partyId + r.name) { <tr [attr.data-id]="r.partyId" [style.background]="r.ok ? null : 'rgba(220,38,38,.07)'"><td>{{ r.name }} <span class="muted" style="font-size:11px;">({{ r.partyLabel }})</span></td><td>{{ money(r.system) }}</td><td>{{ money(r.opening) }}</td><td><span class="badge {{ r.ok ? 'badge-ok' : 'badge-err' }}">{{ money(r.difference) }}</span></td></tr> }</tbody>
              </table></div>
            }
            @if (s.status === 'draft' && can('edit')) {
              @if (s.check?.differences) {
                <div class="form-grid form-grid-2" id="glOpAccept" style="margin-top:10px;">
                  <label style="align-self:end;"><input type="checkbox" id="glOpAcceptChk" [(ngModel)]="opAct.acceptDifferences"> قبول الفروق عن البرنامج</label>
                  <label>السبب *<input class="input" id="glOpAcceptReason" [(ngModel)]="opAct.reason" placeholder="مثلًا: دفعات قديمة مش مربوطة (B-72) — مستند الجرد رقم …"></label>
                </div>
              }
              <div class="btn-row" style="margin-top:10px;" id="glOpActions">
                <button type="button" class="btn btn-primary" id="btnOpSubmit" [disabled]="saving() || !s.lines.length" (click)="openingAction(s, 'submit')">إرسال للاعتماد</button>
                <button type="button" class="btn btn-outline" id="btnOpCancel" [disabled]="saving()" (click)="openingAction(s, 'cancel')">إلغاء المجموعة</button>
              </div>
            }
            @if (s.status === 'approved' && canPost()) { <div class="btn-row" style="margin-top:10px;"><button type="button" class="btn btn-primary" id="btnOpPost" [disabled]="saving()" (click)="openingAction(s, 'post')">ترحيل القيد الافتتاحي</button></div> }
            @if (s.journalId) { <p style="margin-top:10px;" id="glOpJournal">القيد الافتتاحي: <a href="#" (click)="$event.preventDefault(); openJournalDetail(s.journalId)">فتح القيد</a></p> }
            @if (error()) { <div class="err" role="alert" id="glOpError">{{ error() }}</div> }
          }
        }
      }
    </div>` + GL_MODALS,
})
export class GlOpeningPage extends AccountingBase {}
