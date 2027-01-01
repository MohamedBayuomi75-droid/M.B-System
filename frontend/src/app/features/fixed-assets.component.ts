import { HttpClient, HttpParams } from '@angular/common/http';
import { AskService } from '../core/ask.service';
import { Component, computed, inject, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { fmtDate } from '../core/legacy-format';
import { formatCost } from '../core/money';
import { payExtra } from '../core/pay-check';
import { errorMessage } from '../core/session.service';
import { loadTreasuryOptions, TreasuryOption } from '../core/treasury-options';
import { ASSET_FORM_STYLES, askReason, assetsText, beforeOpeningText, dateText, idem, nameChoices, todayIso, treasuryChoices } from './asset-forms.shared';
import { AttachmentsPanelComponent } from './attachments-panel.component';
import { ToolsSpec } from './client-tools';
import { LegacyToast } from './legacy-toast';
import { RecordFilesComponent } from './record-files.component';
import { uploadAll } from '../core/document-files';
import { MbOption, MbSelectComponent } from './mb-select.component';

/* eslint-disable @typescript-eslint/no-explicit-any */
type R = any;
const API = '/api/v1/fixed-assets';
const MONTHS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];

/** سجل الأصول الثابتة، وتشغيل إهلاك الشهر، والبيع والاستبعاد. كل الحسابات من السيرفر (/api/v1/fixed-assets) */
@Component({
  selector: 'app-fixed-assets',
  imports: [FormsModule, MbSelectComponent, AttachmentsPanelComponent, RecordFilesComponent],
  styles: [ASSET_FORM_STYLES],
  template: `
    @if (error()) { <div class="alert alert-danger" id="faError">{{ error() }}</div> }
    @if (d(); as d) {
      <div class="stats-row" id="faStats" data-cu="1">
        <div class="stat-card"><div class="num" id="faCount">{{ d.cards.count }}</div><div class="lbl">أصول نشطة</div></div>
        <div class="stat-card stat-key"><div class="num" id="faCost">{{ money(d.cards.cost) }}</div><div class="lbl">إجمالي التكلفة</div></div>
        <div class="stat-card"><div class="num" id="faAcc">{{ money(d.cards.accumulated) }}</div><div class="lbl">مجمع الإهلاك</div></div>
        <div class="stat-card"><div class="num" id="faNbv">{{ money(d.cards.nbv) }}</div><div class="lbl">صافي القيمة الدفترية (NBV)</div></div>
        <div class="stat-card"><div class="num" id="faPending">{{ d.cards.pending }}</div><div class="lbl">بانتظار الاعتماد</div>@if (pendingText(); as t) { <small class="stat-note" id="faPendingBy">{{ t }}</small> }</div>
      </div>
      <div class="filters-bar" style="margin-bottom:10px;">
        <input type="search" class="input" id="faQ" placeholder="بحث بالكود أو الاسم أو المعدة…" [(ngModel)]="q" (keydown.enter)="load()" />
        <select class="input" id="faCat" [(ngModel)]="category" (ngModelChange)="load()"><option value="">كل الفئات</option>@for (c of o()?.categories ?? []; track c.code) { <option [value]="c.code">{{ c.label }}</option> }</select>
        <select class="input" id="faStatus" [(ngModel)]="status" (ngModelChange)="load()"><option value="">كل الحالات</option>@for (s of statuses; track s) { <option [value]="s">{{ s }}</option> }</select>
      </div>
      <div class="table-wrap"><table class="data-table" id="faTable">
        <thead><tr><th>الكود</th><th>الأصل</th><th>الفئة</th><th>تاريخ الشراء</th><th>مركز التكلفة</th><th>التكلفة</th><th>مجمع الإهلاك</th><th>صافي القيمة (NBV)</th><th>القسط الشهري</th><th>الحالة</th><th>إجراءات</th></tr></thead>
        <tbody>
          @for (a of d.rows; track a.id) {
            <tr [attr.data-fa]="a.id">
              <td>{{ a.code }}</td><td><b>{{ a.name }}</b>@if (a.equipmentName) { <div style="font-size:.8em;color:var(--ink-soft);">🚜 {{ a.equipmentName }}</div> }</td><td>{{ a.categoryLabel }}<div style="font-size:.8em;color:var(--ink-soft);">{{ a.account }}</div></td>
              <td>{{ fmtDate(a.acquireDate) }}</td><td>{{ a.costCenterName }}</td><td>{{ money(a.cost) }}</td><td class="fa-acc">{{ money(a.accumulated) }}</td><td class="fa-nbv"><b>{{ money(a.nbv) }}</b></td><td>{{ money(a.monthly) }}</td>
              <td class="fa-st">{{ a.displayStatus }}@if (a.disposal?.status === 'بانتظار الاعتماد') { <div style="font-size:.8em;color:#8f5b00;">{{ a.disposal.kind }} بانتظار الاعتماد</div> }</td>
              <td><div class="fa-acts">
                <button type="button" class="btn btn-outline btn-sm fa-open" (click)="show(a.id)">التفاصيل</button>
                @if (a.can.approve) { <button type="button" class="btn btn-primary btn-sm fa-approve" [disabled]="busy()" (click)="decide(API + '/' + a.id, a, 'approve')">اعتماد</button> }
                @if (a.can.reject) { <button type="button" class="btn btn-outline btn-sm fa-reject" [disabled]="busy()" (click)="decide(API + '/' + a.id, a, 'reject')">رفض</button> }
                @if (a.can.pay) { <button type="button" class="btn btn-outline btn-sm fa-pay" (click)="openPay(payOf(a))">سداد المورد</button> }
                @if (a.can.edit && a.status !== 'نشط') { <button type="button" class="btn btn-outline btn-sm fa-edit" (click)="openEdit(a)">تعديل</button> }
                @if (a.can.dispose) { <button type="button" class="btn btn-outline btn-sm fa-dispose" (click)="openDispose(a)">بيع / استبعاد</button> }
                @if (a.can.cancel) { <button type="button" class="btn btn-outline btn-sm fa-cancel" [disabled]="busy()" (click)="decide(API + '/' + a.id, a, 'cancel')">إلغاء</button> }
              </div></td>
            </tr>
          } @empty { <tr><td colspan="11" style="text-align:center;color:var(--ink-soft);padding:24px;">لا توجد أصول مسجّلة</td></tr> }
        </tbody>
      </table></div>

      <div class="card" id="payBox" style="margin-top:18px;padding:14px;">
        <h3 class="section-title" style="margin-top:0;">المستحق لموردي الأصول (2216)</h3>
        <div class="table-wrap"><table class="data-table" id="dueTable">
          <thead><tr><th>المورد</th><th>الأصل</th><th>تاريخ الشراء</th><th>الإجمالي</th><th>المتبقي</th><th>منه بانتظار الاعتماد</th><th>إجراءات</th></tr></thead>
          <tbody>@for (r of due(); track r.supplierId + r.assetId) { <tr><td>{{ r.supplierName }}</td><td>{{ r.assetId ? r.assetCode + ' ' : '' }}{{ r.assetName }}</td><td>{{ r.assetId ? fmtDate(r.date) : '—' }}</td><td>{{ money(r.total) }}</td><td class="due-left"><b>{{ money(r.remaining) }}</b></td><td>{{ zero(r.pending) ? '—' : money(r.pending) }}</td>
            <td>@if (canPay() && !zero(r.available)) { <button type="button" class="btn btn-primary btn-sm due-pay" (click)="openPay(r)">سداد</button> }</td></tr> } @empty { <tr><td colspan="7" style="text-align:center;color:var(--ink-soft);padding:18px;">مفيش مستحق لموردين عن شراء أصول</td></tr> }</tbody>
        </table></div>
        <h3 class="section-title">السدادات</h3>
        <div class="table-wrap"><table class="data-table" id="payTable">
          <thead><tr><th>الرقم</th><th>المورد</th><th>الأصل</th><th>التاريخ</th><th>المبلغ</th><th>الخزنة / البنك</th><th>الحالة</th><th>القيد</th><th>سجّله / اعتمده</th><th>إجراءات</th></tr></thead>
          <tbody>@for (r of pays(); track r.id) { <tr [attr.data-ap]="r.id"><td>{{ r.code }}</td><td>{{ r.supplierName }}</td><td>{{ r.assetCode ? r.assetCode + ' ' : '' }}{{ r.assetName }}</td><td>{{ fmtDate(r.date) }}</td><td><b>{{ money(r.amount) }}</b></td><td>{{ r.treasuryName }}{{ r.method === 'شيك' ? ' — شيك' : '' }}{{ r.reference ? ' — ' + r.reference : '' }}</td><td class="ap-st">{{ r.status }}@if (payExtra(r); as t) { <div class="ap-extra" style="font-size:.8em;">{{ t }}</div> }@if (r.rejectReason || r.cancelReason) { <div style="font-size:.8em;">{{ r.rejectReason || r.cancelReason }}</div> }</td><td>{{ r.journal || '—' }}</td><td>{{ r.createdBy }}{{ r.approvedBy ? ' / ' + r.approvedBy : '' }}</td>
            <td><div class="fa-acts">
              @if (r.can.approve) { <button type="button" class="btn btn-primary btn-sm ap-approve" [disabled]="busy()" (click)="decide(API + '/payments/' + r.id, r, 'approve')">اعتماد</button> }
              @if (r.can.reject) { <button type="button" class="btn btn-outline btn-sm ap-reject" [disabled]="busy()" (click)="decide(API + '/payments/' + r.id, r, 'reject')">رفض</button> }
              @if (r.can.cancel && !r.bouncedOn) { <button type="button" class="btn btn-outline btn-sm ap-cancel" [disabled]="busy()" (click)="decide(API + '/payments/' + r.id, r, 'cancel')">إلغاء</button> }
            </div></td></tr> } @empty { <tr><td colspan="10" style="text-align:center;color:var(--ink-soft);padding:18px;">لسه مفيش سدادات</td></tr> }</tbody>
        </table></div>
      </div>

      <div class="card" id="depBox" style="margin-top:18px;padding:14px;">
        <h3 class="section-title" style="margin-top:0;">تشغيل إهلاك الشهر</h3>
        <div class="filters-bar dep-bar" style="margin-bottom:10px;">
          <select class="input" id="depMonth" aria-label="الشهر" [(ngModel)]="month" (ngModelChange)="preview()">@for (m of months; track m; let i = $index) { <option [ngValue]="i + 1">{{ m }}</option> }</select>
          <select class="input" id="depYear" aria-label="السنة" [(ngModel)]="year" (ngModelChange)="preview()">@for (y of years; track y) { <option [ngValue]="y">{{ y }}</option> }</select>
          <button type="button" class="btn btn-primary" id="btnRunDep" [disabled]="busy() || !p()?.can?.run || !p()?.rows?.length" (click)="runDep()">تسجيل الإهلاك وإرساله للاعتماد</button>
        </div>
        @if (pErr()) { <div class="alert alert-danger" id="depErr">{{ pErr() }}</div> }
        @if (p(); as p) {
          @if (p.rows.length && !p.ended) { <div class="alert gx-hint" id="depFuture">الشهر لسه ماخلصش — القيد هيبقى بتاريخ {{ fmtDate(p.date) }}.</div> }
          @if (p.late) { <div class="alert gx-hint" id="depLate">فيه شهور ماتشغّلتش قبل كده لـ {{ assetsText(p.late) }}، وهتتلحق في نفس القيد.</div> }
          <div class="table-wrap"><table class="data-table" id="depTable">
            <thead><tr><th>الكود</th><th>الأصل</th><th>مركز التكلفة</th><th>الحساب</th><th>الشهور</th><th>الإهلاك</th><th>المجمع بعده</th><th>صافي القيمة بعده</th></tr></thead>
            <tbody>@for (r of p.rows; track r.assetId) { <tr><td>{{ r.code }}</td><td>{{ r.name }}@if (r.final) { <small> (آخر قسط)</small> }</td><td>{{ r.costCenter }}</td><td>{{ r.account }}</td><td>{{ monthsText(r.months) }}</td><td><b>{{ money(r.amount) }}</b></td><td>{{ money(r.accumulatedAfter) }}</td><td>{{ money(r.nbvAfter) }}</td></tr> }
              @empty { <tr><td colspan="8" style="text-align:center;color:var(--ink-soft);padding:18px;">{{ p.alreadyRun ? 'إهلاك الشهر ده متسجّل قبل كده لـ ' + assetsText(p.alreadyRun) : 'مفيش أصول ليها قسط في الشهر ده' }}</td></tr> }</tbody>
            @if (p.rows.length) { <tfoot><tr><td colspan="5"><b>المجموع</b></td><td id="depTotal"><b>{{ money(p.total) }}</b></td><td colspan="2"></td></tr></tfoot> }
          </table></div>
        }
        <h3 class="section-title">تشغيلات الإهلاك السابقة</h3>
        <div class="table-wrap"><table class="data-table" id="runsTable">
          <thead><tr><th>الرقم</th><th>الشهر</th><th>عدد الأصول</th><th>المجموع</th><th>الحالة</th><th>القيد</th><th>سجّله / اعتمده</th><th>إجراءات</th></tr></thead>
          <tbody>@for (r of runs(); track r.id) { <tr [attr.data-run]="r.id"><td>{{ r.code }}</td><td>{{ monthsText([r.month]) }}</td><td>{{ r.assets }}</td><td>{{ money(r.total) }}</td><td class="run-st">{{ r.status }}@if (r.rejectReason || r.cancelReason) { <div style="font-size:.8em;">{{ r.rejectReason || r.cancelReason }}</div> }</td><td>{{ r.journal || '—' }}</td><td>{{ r.createdBy }}{{ r.approvedBy ? ' / ' + r.approvedBy : '' }}</td>
            <td><div class="fa-acts">
              @if (r.can.approve) { <button type="button" class="btn btn-primary btn-sm run-approve" [disabled]="busy()" (click)="decide(API + '/depreciation/runs/' + r.id, r, 'approve')">اعتماد</button> }
              @if (r.can.reject) { <button type="button" class="btn btn-outline btn-sm run-reject" [disabled]="busy()" (click)="decide(API + '/depreciation/runs/' + r.id, r, 'reject')">رفض</button> }
              @if (r.can.cancel) { <button type="button" class="btn btn-outline btn-sm run-cancel" [disabled]="busy()" (click)="decide(API + '/depreciation/runs/' + r.id, r, 'cancel')">إلغاء</button> }
            </div></td></tr> } @empty { <tr><td colspan="8" style="text-align:center;color:var(--ink-soft);padding:18px;">لسه مفيش تشغيلات</td></tr> }</tbody>
        </table></div>
      </div>
    } @else if (!error()) { <p>جاري التحميل…</p> }

    @if (f(); as fm) {
      <div class="modal-overlay" id="faModal">
        <div class="modal" style="max-width:960px;" (click)="$event.stopPropagation()">
          <div class="modal-header"><h3>{{ fm.id ? 'تعديل الأصل ' + fm.code : 'أصل ثابت جديد' }}</h3><button type="button" class="modal-close" (click)="f.set(null)">×</button></div>
          <div class="modal-body">
            @if (fm.locked) { <div class="alert gx-hint">الأصل معتمد: التكلفة والفئة والتاريخ والسداد مقفولين. تغيير العمر أو المركز بيأثر على الشهور الجاية بس.</div> }
            <div class="form-grid gx-row">
              <label class="gx-f">اسم الأصل *<input class="input" id="fafName" [(ngModel)]="fm.name" /></label>
              <label class="gx-f">الفئة *<select class="input" id="fafCat" [(ngModel)]="fm.category" [disabled]="fm.locked">@for (c of o()?.categories ?? []; track c.code) { <option [value]="c.code">{{ c.label }}</option> }</select><small id="fafAcc">{{ catText(fm.category) }}</small></label>
              <label class="gx-f">تاريخ الشراء / التشغيل *<input class="input gx-date" type="date" id="fafDate" [attr.data-text]="dateText(fm.acquireDate)" [(ngModel)]="fm.acquireDate" [disabled]="fm.locked" /></label>
            </div>
            <div class="form-grid gx-row">
              <label class="gx-f">تكلفة الاقتناء *<input class="input" type="number" min="0" step="any" id="fafCost" [(ngModel)]="fm.cost" [disabled]="fm.locked" /></label>
              <label class="gx-f">القيمة التخريدية<input class="input" type="number" min="0" step="any" id="fafSalvage" [(ngModel)]="fm.salvage" /></label>
              <div class="gx-f"><span>الإهلاك *</span><div class="gx-amt"><select class="input" id="fafMethod" aria-label="طريقة الإهلاك" [(ngModel)]="fm.method"><option value="life">العمر بالشهور</option><option value="rate">نسبة سنوية %</option><option value="none">لا يُهلك (أراضي)</option></select>
                <input class="input" type="number" min="0" step="any" id="fafMethodV" aria-label="العمر أو النسبة" [placeholder]="methodHint[fm.method]" [(ngModel)]="fm.methodValue" [disabled]="fm.method === 'none'" /></div></div>
            </div>
            <div class="form-grid gx-row">
              <div class="gx-f"><span>مركز التكلفة *</span><mb-select inputId="fafCc" [search]="true" ariaLabel="مركز التكلفة" placeholder="اختر المركز" [options]="centers()" [(ngModel)]="fm.costCenterId" /></div>
              <div class="gx-f"><span>المعدة (اختياري)</span><mb-select inputId="fafEq" [search]="true" ariaLabel="المعدة" placeholder="— من غير ربط —" [options]="equipment()" [(ngModel)]="fm.equipmentId" /></div>
              <label class="gx-f">رقم الفاتورة / المستند<input class="input" id="fafRef" [(ngModel)]="fm.reference" /></label>
            </div>
            <div class="form-grid gx-row">
              <label class="gx-f">طريقة السداد *<select class="input" id="fafFund" [(ngModel)]="fm.fund" [disabled]="fm.locked">@for (x of o()?.funds ?? []; track x.code) { <option [value]="x.code">{{ x.label }}</option> }</select></label>
              @if (fm.fund === 'treasury') { <div class="gx-f"><span>الخزنة / البنك (المتاح) *</span><mb-select inputId="fafTr" [search]="true" ariaLabel="الخزنة أو البنك" placeholder="اختر الخزنة أو البنك" [options]="treasuries()" [(ngModel)]="fm.treasuryId" [disabled]="fm.locked" /></div> }
              @if (fm.fund === 'credit') { <div class="gx-f"><span>المورد *</span><mb-select inputId="fafSup" [search]="true" ariaLabel="المورد" placeholder="اختر المورد" [options]="suppliers()" [(ngModel)]="fm.supplierId" [disabled]="fm.locked" /></div> }
              @if (fm.fund === 'opening') { <label class="gx-f">مجمع الإهلاك السابق<input class="input" type="number" min="0" step="any" id="fafOpen" [(ngModel)]="fm.openingAccumulated" [disabled]="fm.locked" /></label> }
            </div>
            @if (assetEarly(fm); as t) { <div class="alert alert-danger gx-hint" role="alert" id="fafEarly">{{ t }}</div> }
            <label class="gx-f fx-notes">ملاحظات<textarea class="input" id="fafNotes" rows="4" placeholder="اختياري" [(ngModel)]="fm.notes"></textarea></label>
            <app-record-files collection="fixed-assets" [recordId]="fm.id" [files]="fm.files" [canEdit]="!!d()?.can?.edit" inputId="fafFile" />
          </div>
          <div class="modal-footer"><button type="button" class="btn btn-primary" id="btnSaveAsset" [disabled]="busy() || !!assetEarly(fm)" (click)="save()">{{ fm.locked ? 'حفظ' : 'حفظ وإرسال للاعتماد' }}</button></div>
        </div>
      </div>
    }

    @if (s(); as sm) {
      <div class="modal-overlay" id="dsModal">
        <div class="modal" style="max-width:760px;" (click)="$event.stopPropagation()">
          <div class="modal-header"><h3>بيع / استبعاد — {{ sm.a.code }} {{ sm.a.name }}</h3><button type="button" class="modal-close" (click)="s.set(null)">×</button></div>
          <div class="modal-body">
            <div class="form-grid gx-row">
              <label class="gx-f">نوع الحركة *<select class="input" id="dsKind" [(ngModel)]="sm.kind" (ngModelChange)="disposeCalc()"><option value="بيع">بيع</option><option value="استبعاد">استبعاد من غير بيع</option></select></label>
              <label class="gx-f">التاريخ *<input class="input gx-date" type="date" id="dsDate" [attr.data-text]="dateText(sm.date)" [(ngModel)]="sm.date" (ngModelChange)="disposeCalc()" /></label>
              <label class="gx-f">المتحصل{{ sm.kind === 'بيع' ? ' *' : '' }}<input class="input" type="number" min="0" step="any" id="dsAmount" [(ngModel)]="sm.proceeds" (ngModelChange)="disposeCalc()" /></label>
            </div>
            <div class="form-grid gx-row">
              <div class="gx-f"><span>الخزنة / البنك المستلم (المتاح)</span><mb-select inputId="dsTr" [search]="true" ariaLabel="الخزنة أو البنك" placeholder="اختر الخزنة أو البنك" [options]="treasuries()" [(ngModel)]="sm.treasuryId" /></div>
              <label class="gx-f">المشتري<input class="input" id="dsBuyer" [(ngModel)]="sm.buyer" /></label>
              <label class="gx-f">السبب{{ sm.kind === 'استبعاد' ? ' *' : '' }}<input class="input" id="dsReason" [(ngModel)]="sm.reason" /></label>
            </div>
            @if (early(sm.date); as t) { <div class="alert alert-danger gx-hint" role="alert" id="dsEarly">{{ t }}</div> }
            @if (sale().error; as t) { <div class="alert alert-danger" id="dsErr">{{ t }}</div> }
            @if (sale().calc; as c) { <div class="fa-info" id="dsCalc"><div><b>التكلفة</b>{{ money(c.cost) }}</div><div><b>مجمع الإهلاك</b>{{ money(c.accumulated) }}</div><div><b>صافي القيمة الدفترية</b>{{ money(c.nbv) }}</div>
              <div id="dsResult"><b>{{ zero(c.loss) ? 'ربح (4211)' : 'خسارة (6511)' }}</b>{{ money(zero(c.loss) ? c.gain : c.loss) }}</div></div> }
          </div>
          <div class="modal-footer"><button type="button" class="btn btn-primary" id="btnSaveDs" [disabled]="busy() || !sale().calc || !!early(sm.date)" (click)="saveDispose()">حفظ وإرسال للاعتماد</button></div>
        </div>
      </div>
    }

    @if (x(); as x) {
      <div class="modal-overlay" id="faView">
        <div class="modal" style="max-width:920px;" (click)="$event.stopPropagation()">
          <div class="modal-header"><h3>{{ x.code }} — {{ x.name }} ({{ x.displayStatus }})</h3><button type="button" class="modal-close" (click)="x$(null)">×</button></div>
          <div class="modal-body">
            <div class="fa-info">
              <div><b>الفئة والحسابات</b>{{ x.categoryLabel }} ({{ x.account }} / {{ x.accumulatedAccount }})</div><div><b>تاريخ الشراء</b>{{ fmtDate(x.acquireDate) }}</div><div><b>مركز التكلفة</b>{{ x.costCenterName }} — إهلاكه على {{ x.expenseAccount }}</div>
              <div><b>التكلفة</b>{{ money(x.cost) }}</div><div><b>القيمة التخريدية</b>{{ money(x.salvage) }}</div><div><b>طريقة الإهلاك</b>{{ x.lifeMonths ? x.lifeMonths + ' شهر' : x.annualRate ? pct(x.annualRate) + '% سنوياً' : 'لا يُهلك' }}</div>
              <div><b>القسط الشهري</b>{{ money(x.monthly) }}</div><div><b>مجمع الإهلاك</b>{{ money(x.accumulated) }}</div><div><b>صافي القيمة الدفترية</b>{{ money(x.nbv) }}</div>
              <div><b>طريقة السداد</b>{{ x.fundLabel }}{{ x.treasuryName ? ' — ' + x.treasuryName : '' }}{{ x.supplierName ? ' — ' + x.supplierName : '' }}</div><div><b>المعدة</b>{{ x.equipmentName || '—' }}</div><div><b>القيد</b>{{ x.journal || '—' }}</div>
              <div><b>سجّله</b>{{ x.createdBy }}</div><div><b>اعتمده</b>{{ x.approvedBy || '—' }}</div><div><b>ملاحظات</b>{{ x.notes || '—' }}</div>
              @if (x.rejectReason || x.cancelReason) { <div><b>السبب</b>{{ x.rejectReason || x.cancelReason }}</div> }
            </div>
            @if (x.payable; as due) {
              <h4 class="section-title">سداد المورد — المتبقي <span id="faDue">{{ money(due.remaining) }}</span></h4>
              @if (x.can.pay) { <button type="button" class="btn btn-primary btn-sm" id="btnPayAsset" style="margin-bottom:8px;" (click)="openPay(payOf(x))">سداد</button> }
              <div class="table-wrap"><table class="data-table" id="faPays">
          <thead><tr><th>الرقم</th><th>المورد</th><th>الأصل</th><th>التاريخ</th><th>المبلغ</th><th>الخزنة / البنك</th><th>الحالة</th><th>القيد</th><th>سجّله / اعتمده</th><th>إجراءات</th></tr></thead>
          <tbody>@for (r of x.payments; track r.id) { <tr [attr.data-ap]="r.id"><td>{{ r.code }}</td><td>{{ r.supplierName }}</td><td>{{ r.assetCode ? r.assetCode + ' ' : '' }}{{ r.assetName }}</td><td>{{ fmtDate(r.date) }}</td><td><b>{{ money(r.amount) }}</b></td><td>{{ r.treasuryName }}{{ r.method === 'شيك' ? ' — شيك' : '' }}{{ r.reference ? ' — ' + r.reference : '' }}</td><td class="ap-st">{{ r.status }}@if (payExtra(r); as t) { <div class="ap-extra" style="font-size:.8em;">{{ t }}</div> }@if (r.rejectReason || r.cancelReason) { <div style="font-size:.8em;">{{ r.rejectReason || r.cancelReason }}</div> }</td><td>{{ r.journal || '—' }}</td><td>{{ r.createdBy }}{{ r.approvedBy ? ' / ' + r.approvedBy : '' }}</td>
            <td><div class="fa-acts">
              @if (r.can.approve) { <button type="button" class="btn btn-primary btn-sm ap-approve" [disabled]="busy()" (click)="decide(API + '/payments/' + r.id, r, 'approve')">اعتماد</button> }
              @if (r.can.reject) { <button type="button" class="btn btn-outline btn-sm ap-reject" [disabled]="busy()" (click)="decide(API + '/payments/' + r.id, r, 'reject')">رفض</button> }
              @if (r.can.cancel && !r.bouncedOn) { <button type="button" class="btn btn-outline btn-sm ap-cancel" [disabled]="busy()" (click)="decide(API + '/payments/' + r.id, r, 'cancel')">إلغاء</button> }
            </div></td></tr> } @empty { <tr><td colspan="10" style="text-align:center;color:var(--ink-soft);padding:18px;">لسه مفيش سدادات</td></tr> }</tbody>
        </table></div>
            }
            @if (x.disposals.length) {
              <h4 class="section-title">البيع والاستبعاد</h4>
              <div class="table-wrap"><table class="data-table" id="dsTable"><thead><tr><th>الرقم</th><th>النوع</th><th>التاريخ</th><th>صافي القيمة</th><th>المتحصل</th><th>ربح / خسارة</th><th>الحالة</th><th>القيد</th><th>إجراءات</th></tr></thead><tbody>
                @for (d of x.disposals; track d.id) { <tr [attr.data-ds]="d.id"><td>{{ d.code }}</td><td>{{ d.kind }}</td><td>{{ fmtDate(d.date) }}</td><td>{{ money(d.nbv) }}</td><td>{{ money(d.proceeds) }}</td><td>{{ zero(d.loss) ? 'ربح ' + money(d.gain) : 'خسارة ' + money(d.loss) }}</td><td>{{ d.status }}</td><td>{{ d.journal || '—' }}</td>
                  <td><div class="fa-acts">
                    @if (d.can.approve) { <button type="button" class="btn btn-primary btn-sm ds-approve" [disabled]="busy()" (click)="decide(API + '/disposals/' + d.id, d, 'approve')">اعتماد</button> }
                    @if (d.can.reject) { <button type="button" class="btn btn-outline btn-sm ds-reject" [disabled]="busy()" (click)="decide(API + '/disposals/' + d.id, d, 'reject')">رفض</button> }
                    @if (d.can.cancel) { <button type="button" class="btn btn-outline btn-sm ds-cancel" [disabled]="busy()" (click)="decide(API + '/disposals/' + d.id, d, 'cancel')">إلغاء</button> }
                  </div></td></tr> }</tbody></table></div>
            }
            <h4 class="section-title">أقساط الإهلاك</h4>
            <div class="table-wrap"><table class="data-table"><thead><tr><th>الشهر</th><th>القسط</th><th>التشغيل</th><th>الحالة</th><th>القيد</th></tr></thead><tbody>
              @for (l of x.lines; track l.month) { <tr><td>{{ monthsText([l.month]) }}</td><td>{{ money(l.amount) }}</td><td>{{ l.run }}</td><td>{{ l.status }}</td><td>{{ l.journal || '—' }}</td></tr> } @empty { <tr><td colspan="5" style="text-align:center;color:var(--ink-soft);">لسه مفيش أقساط</td></tr> }</tbody></table></div>
            <app-attachments collection="fixed-assets" [recordId]="x.id" [canEdit]="!!d()?.can?.edit" />
          </div>
        </div>
      </div>
    }

    @if (pf(); as pm) {
      <div class="modal-overlay" id="apModal">
        <div class="modal" style="max-width:760px;" (click)="$event.stopPropagation()">
          <div class="modal-header"><h3>سداد {{ pm.r.supplierName }} — {{ pm.r.assetId ? pm.r.assetCode + ' ' : '' }}{{ pm.r.assetName }}</h3><button type="button" class="modal-close" (click)="pf.set(null)">×</button></div>
          <div class="modal-body">
            <div class="alert gx-hint">المتاح للسداد {{ money(pm.r.available) }}. القيد: مدين 2216 باسم المورد، دائن الخزنة أو البنك — بيترحّل بعد اعتماد مستخدم تاني.</div>
            <div class="form-grid gx-row">
              <label class="gx-f">المبلغ *<input class="input" type="number" min="0" step="any" id="apAmount" [(ngModel)]="pm.amount" /></label>
              <label class="gx-f">التاريخ *<input class="input gx-date" type="date" id="apDate" [attr.data-text]="dateText(pm.date)" [(ngModel)]="pm.date" /></label>
              <div class="gx-f"><span>الخزنة / البنك (المتاح) *</span><mb-select inputId="apTr" [search]="true" ariaLabel="الخزنة أو البنك" placeholder="اختر الخزنة أو البنك" [options]="treasuries()" [(ngModel)]="pm.treasuryId" /></div>
            </div>
            <div class="form-grid gx-row">
              <label class="gx-f">رقم التحويل / الإيصال<input class="input" id="apRef" [(ngModel)]="pm.reference" /></label>
            </div>
            <label class="gx-f fx-notes">ملاحظات<textarea class="input" id="apNotes" rows="4" placeholder="اختياري" [(ngModel)]="pm.notes"></textarea></label>
            @if (pm.r.assetId) { <app-record-files collection="fixed-assets" [files]="pm.files" [canEdit]="!!d()?.can?.edit" inputId="apFile" /> }
            @if (early(pm.date); as t) { <div class="alert alert-danger gx-hint" role="alert" id="apEarly">{{ t }}</div> }
          </div>
          <div class="modal-footer"><button type="button" class="btn btn-primary" id="btnSaveAp" [disabled]="busy() || !!early(pm.date)" (click)="savePay()">حفظ وإرسال للاعتماد</button></div>
        </div>
      </div>
    }`,
})
export class FixedAssetsComponent implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly ask = inject(AskService);
  private readonly route = inject(ActivatedRoute);
  private readonly toast = new LegacyToast();
  readonly API = API;
  readonly d = signal<R>(null); readonly o = signal<R>(null); readonly p = signal<R>(null); readonly runs = signal<R[]>([]); readonly tr = signal<TreasuryOption[]>([]);
  readonly due = signal<R[]>([]); readonly pays = signal<R[]>([]); readonly canPay = signal(false); readonly pf = signal<R>(null);
  readonly f = signal<R>(null); readonly s = signal<R>(null); readonly x = signal<R>(null);
  /** حساب البيع لوحده: لو اتكتب في `s` كان كل رد بيبدّل الخانات بنسخة، واللي بيتكتب في نفس اللحظة بيضيع */
  readonly sale = signal<{ calc: R; error: string }>({ calc: null, error: '' });
  readonly error = signal(''); readonly pErr = signal(''); readonly busy = signal(false);
  q = ''; category = ''; status = '';
  readonly statuses = ['بانتظار الاعتماد', 'نشط', 'مهلك بالكامل', 'مباع', 'مستبعد', 'مرفوض', 'ملغي'];
  readonly months = MONTHS; readonly years = Array.from({ length: 7 }, (_, i) => new Date().getFullYear() - 2 + i);
  month = new Date().getMonth() + 1; year = new Date().getFullYear();
  money = formatCost; fmtDate = fmtDate; payExtra = payExtra; dateText = dateText;
  assetsText = assetsText; readonly methodHint: Record<string, string> = { life: 'مثال: 60 شهر', rate: 'مثال: 20', none: 'من غير إهلاك' };
  readonly canAdd = computed(() => !!this.d()?.can.add);
  /** تفصيل العدّاد: اللي ليه عدد بس */
  readonly pendingText = computed(() => { const b = this.d()?.cards.pendingBy; return b ? [['أصول', b.assets], ['إهلاك', b.depreciation], ['بيع / استبعاد', b.disposals], ['سداد مورد', b.payments]].filter((x) => x[1]).map((x) => `${x[0]}: ${x[1]}`).join(' · ') : ''; });
  early = (date: string) => beforeOpeningText(this.o()?.openingDate, date);
  assetEarly = (m: R) => (m.locked || m.fund === 'opening' ? '' : beforeOpeningText(this.o()?.openingDate, m.acquireDate, '، أو طريقة السداد «رصيد افتتاحي» لو الأصل متشتري قبلها'));
  zero = (v: string) => /^0(\.0+)?$/.test(v);
  pct = (v: string) => String(v).replace(/\.?0+$/, '');
  monthsText = (ms: string[]) => { const t = (m: string) => `${MONTHS[+m.slice(5, 7) - 1]} ${m.slice(0, 4)}`; return ms.length > 2 ? `${t(ms[0])} ← ${t(ms[ms.length - 1])} (${ms.length} شهور)` : ms.map(t).join('، '); };
  catText = (code: string) => { const c = (this.o()?.categories ?? []).find((x: R) => x.code === code); return c ? `حساب الأصل ${c.account} — مجمع الإهلاك ${c.accumulated}` : ''; };
  readonly centers = computed<MbOption[]>(() => (this.o()?.centers ?? []).map((c: R) => ({ value: c.id, label: `${c.name} (${c.code})`, sub: `الإهلاك على ${c.account}` })));
  readonly equipment = computed<MbOption[]>(() => { const mine = this.f()?.linked; return [{ value: '', label: '— من غير ربط —' }, ...(this.o()?.equipment ?? []).filter((e: R) => !e.linked || e.id === mine).map((e: R) => ({ value: e.id, label: e.name }))]; });
  readonly suppliers = computed(() => nameChoices(this.o()?.suppliers));
  readonly treasuries = computed(() => treasuryChoices(this.tr()));

  async ngOnInit() {
    try { this.o.set(await this.get(`${API}/options`)); } catch (err) { this.error.set(errorMessage(err, 'تعذر تحميل الأصول')); return; }
    const od: string | null = this.o().openingDate; // الشهر المقترح مايبقاش قبل الأرصدة الافتتاحية
    if (od && `${this.year}-${String(this.month).padStart(2, '0')}` < od.slice(0, 7)) { this.year = +od.slice(0, 4); this.month = +od.slice(5, 7); }
    await this.reload();
    const open = this.route.snapshot.queryParamMap.get('open'); if (open) await this.show(open);
  }
  private get(url: string, params?: HttpParams) { return firstValueFrom(this.http.get<R>(url, { params })); }
  private seq = 0; private pSeq = 0; private cSeq = 0;
  async load() {
    const my = ++this.seq; let p = new HttpParams(); // رد متأخر من فلتر سابق مايكتبش فوق الأحدث
    for (const [k, v] of [['q', this.q.trim()], ['category', this.category], ['status', this.status]]) if (v) p = p.set(k, v);
    try { const d = await this.get(API, p); if (my === this.seq) { this.d.set(d); this.error.set(''); } } catch (err) { if (my === this.seq) this.error.set(errorMessage(err, 'تعذر تحميل الأصول')); }
  }
  async preview() {
    const my = ++this.pSeq; this.pErr.set('');
    try { const p = await this.get(`${API}/depreciation/preview`, new HttpParams().set('month', `${this.year}-${String(this.month).padStart(2, '0')}`)); if (my === this.pSeq) this.p.set(p); }
    catch (err) { if (my === this.pSeq) { this.p.set(null); this.pErr.set(errorMessage(err, 'تعذر حساب الإهلاك')); } }
  }
  private async reload() {
    await Promise.all([this.load(), this.preview(), this.get(`${API}/depreciation/runs`).then((r) => this.runs.set(r.rows)).catch(() => this.runs.set([])), loadTreasuryOptions(this.http).then((r) => this.tr.set(r)),
      this.get(`${API}/payments`).then((r) => { this.due.set(r.open); this.pays.set(r.rows); this.canPay.set(r.can.add); }).catch(() => undefined)]);
    const x = this.x(); if (x) await this.show(x.id);
  }
  /** تنفيذ حركة وتحديث الشاشة؛ true = نجحت */
  private async act(job: () => Promise<unknown>, okText: string, fail: string): Promise<boolean> {
    this.busy.set(true);
    try { const warn = await job(); await this.reload(); this.toast.show(typeof warn === 'string' && warn ? warn : okText, warn && typeof warn === 'string' ? 9000 : undefined); return true; } catch (err) { this.toast.show(errorMessage(err, fail)); return false; } finally { this.busy.set(false); }
  }
  x$(v: R) { this.x.set(v); }
  async show(id: string) { try { this.x.set(await this.get(`${API}/${id}`)); } catch (err) { this.toast.show(errorMessage(err, 'تعذر فتح الأصل')); } }
  async decide(url: string, r: R, verb: 'approve' | 'reject' | 'cancel') {
    const body: R = { rev: r.rev };
    if (verb !== 'approve') { const why = await askReason(this.ask, verb === 'reject' ? 'رفض المستند' : 'إلغاء المستند'); if (why === null) return; body.reason = why; }
    await this.act(() => firstValueFrom(this.http.post(`${url}/${verb}`, body, idem())), { approve: 'تم الاعتماد', reject: 'تم الرفض', cancel: 'تم الإلغاء' }[verb], 'العملية ماتمّتش');
  }

  openNew() {
    const eqp = (this.o()?.centers ?? []).find((c: R) => c.kind === 'equipment');
    this.f.set({ name: '', category: 'equipment', acquireDate: todayIso(), cost: '', salvage: '', method: 'life', methodValue: '', costCenterId: eqp?.id ?? '', equipmentId: '', reference: '', fund: 'treasury', treasuryId: '', supplierId: '', openingAccumulated: '', notes: '', files: [] });
  }
  openEdit(a: R) {
    this.f.set({ ...a, locked: a.status === 'نشط', linked: a.equipmentId, equipmentId: a.equipmentId ?? '', treasuryId: a.treasuryId ?? '', supplierId: a.supplierId ?? '', reference: a.reference ?? '', notes: a.notes ?? '',
      method: a.lifeMonths ? 'life' : a.annualRate ? 'rate' : 'none', methodValue: a.lifeMonths ?? (a.annualRate ? this.pct(a.annualRate) : ''), files: [] });
  }
  async save() {
    const m = this.f(), str = (v: unknown) => String(v ?? '').trim();
    if (!str(m.name)) { this.toast.show('اكتب اسم الأصل'); return; }
    if (!str(m.cost)) { this.toast.show('اكتب تكلفة الاقتناء'); return; }
    if (!m.costCenterId) { this.toast.show('اختر مركز التكلفة'); return; }
    if (m.method !== 'none' && !str(m.methodValue)) { this.toast.show(m.method === 'life' ? 'اكتب العمر الإنتاجي بالشهور' : 'اكتب نسبة الإهلاك السنوية'); return; }
    const open: R = { name: str(m.name), salvage: str(m.salvage) || '0', lifeMonths: m.method === 'life' ? +m.methodValue : null, annualRate: m.method === 'rate' ? str(m.methodValue) : null, costCenterId: m.costCenterId, equipmentId: m.equipmentId || null, reference: str(m.reference), notes: str(m.notes) };
    const body: R = m.locked ? open : { ...open, category: m.category, acquireDate: m.acquireDate, cost: str(m.cost), fund: m.fund, treasuryId: m.fund === 'treasury' ? m.treasuryId || null : null, supplierId: m.fund === 'credit' ? m.supplierId || null : null, openingAccumulated: m.fund === 'opening' ? str(m.openingAccumulated) || '0' : '0' };
    const ok = await this.act(async () => {
      const r: R = await firstValueFrom(m.id ? this.http.patch(`${API}/${m.id}`, { ...body, rev: m.rev }) : this.http.post(API, body, idem()));
      return uploadAll(this.http, 'fixed-assets', r.id, m.files);
    }, m.locked ? 'تم الحفظ' : 'اتحفظ وبانتظار الاعتماد', 'تعذر الحفظ');
    if (ok) { this.f.set(null); this.get(`${API}/options`).then((o) => this.o.set(o)).catch(() => undefined); }
  }
  async runDep() {
    const p = this.p(); if (!p) return;
    await this.act(() => firstValueFrom(this.http.post(`${API}/depreciation/runs`, { month: p.month, expectedTotal: p.total }, idem())), 'اتسجّل الإهلاك وبانتظار الاعتماد', 'تعذر تسجيل الإهلاك');
  }
  openDispose(a: R) { this.sale.set({ calc: null, error: '' }); this.s.set({ a, kind: 'بيع', date: todayIso(), proceeds: '', treasuryId: '', buyer: '', reason: '' }); void this.disposeCalc(); }
  async disposeCalc() {
    const m = this.s(), my = ++this.cSeq; if (!m) return;
    if (this.early(m.date)) { this.sale.set({ calc: null, error: '' }); return; }
    try { const calc = await this.get(`${API}/${m.a.id}/disposal-preview`, new HttpParams().set('date', m.date).set('proceeds', String(m.proceeds || '0'))); if (my === this.cSeq) this.sale.set({ calc, error: '' }); }
    catch (err) { if (my === this.cSeq) this.sale.set({ calc: null, error: errorMessage(err, 'تعذر الحساب') }); }
  }
  async saveDispose() {
    const m = this.s();
    if (await this.act(() => firstValueFrom(this.http.post(`${API}/${m.a.id}/disposals`, { rev: m.a.rev, kind: m.kind, date: m.date, proceeds: String(m.proceeds || '0'), treasuryId: m.treasuryId || undefined, buyer: m.buyer || undefined, reason: m.reason || undefined }, idem())), 'اتسجّلت الحركة وبانتظار الاعتماد', 'تعذر الحفظ')) this.s.set(null);
  }
  payOf = (a: R): R => ({ assetId: a.id, assetCode: a.code, assetName: a.name, supplierId: a.supplierId, supplierName: a.supplierName, available: a.payable.available });
  openPay(r: R) { this.pf.set({ files: [], r, amount: String(r.available).replace(/\.?0+$/, ''), date: todayIso(), treasuryId: this.tr().length === 1 ? this.tr()[0].id : '', reference: '', notes: '' }); }
  async savePay() {
    const m = this.pf(), str = (v: unknown) => String(v ?? '').trim();
    if (!str(m.amount)) { this.toast.show('اكتب المبلغ'); return; }
    if (!m.treasuryId) { this.toast.show('اختر الخزنة أو البنك'); return; }
    const body = { ...(m.r.assetId ? { assetId: m.r.assetId } : { supplierId: m.r.supplierId }), date: m.date, amount: str(m.amount), treasuryId: m.treasuryId, reference: str(m.reference), notes: str(m.notes) };
    const job = async () => { await firstValueFrom(this.http.post(`${API}/payments`, body, idem())); return m.r.assetId ? uploadAll(this.http, 'fixed-assets', m.r.assetId, m.files) : ''; };
    if (await this.act(job, 'اتسجّل السداد وبانتظار الاعتماد', 'تعذر حفظ السداد')) this.pf.set(null);
  }
  toolsSpec = (): ToolsSpec => ({ title: 'سجل الأصول الثابتة', file: 'الأصول-الثابتة.xlsx', head: ['الكود', 'الأصل', 'الفئة', 'تاريخ الشراء', 'مركز التكلفة', 'التكلفة', 'مجمع الإهلاك', 'صافي القيمة', 'القسط الشهري', 'الحالة'], numCols: [5, 6, 7, 8],
    rows: (this.d()?.rows ?? []).map((a: R) => [a.code, a.name, a.categoryLabel, a.acquireDate, a.costCenterName, a.cost, a.accumulated, a.nbv, a.monthly, a.displayStatus]) });
}
