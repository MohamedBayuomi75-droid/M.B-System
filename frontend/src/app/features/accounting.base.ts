import { HttpClient, HttpHeaders } from '@angular/common/http';
import { computed, Directive, inject, OnInit, signal } from '@angular/core';
import { treasuryText } from '../core/treasury-options';
import { fmtDate } from '../core/legacy-format';
import { ActivatedRoute } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { errorMessage, SessionService } from '../core/session.service';
import { LegacyToast } from './legacy-toast';

/* eslint-disable @typescript-eslint/no-explicit-any */
type P = any;
export type Tab = 'accounts' | 'costCenters' | 'periods' | 'journals' | 'reports' | 'statements' | 'activation' | 'treasury' | 'posting' | 'recon' | 'opening';
const PAGE: Record<Tab, string> = { accounts: 'gl.accounts', costCenters: 'gl.costCenters', periods: 'gl.periods', journals: 'gl.journals', reports: 'gl.reports', statements: 'gl.statements', activation: 'gl.activation', treasury: 'gl.treasury', posting: 'gl.posting', recon: 'gl.reconciliation', opening: 'gl.opening' };
/** أعمدة ملف الأرصدة الافتتاحية بالترتيب (الصف الأول عناوين) */
const OPENING_COLS = ['accountCode', 'costCenterCode', 'partyType', 'partyRef', 'partyName', 'debit', 'credit', 'description', 'evidence'];
const OPENING_HEAD = ['كود الحساب', 'كود مركز التكلفة', 'نوع الطرف', 'الطرف (معرّف / كود / اسم)', 'اسم الطرف', 'مدين', 'دائن', 'البيان', 'المستند المؤيد'];
const money = (v: unknown) => { const n = Number(v || 0); return n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); };
const fmtTime = (v: unknown) => { const d = new Date(String(v || '')); return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('ar-EG', { dateStyle: 'short', timeStyle: 'short' }); };

/** رأس الصفحة وشريط التنقل بين صفحات المحاسبة العامة (مشترك) */
export const GL_HEAD_START = `
    <div class="page">
      <div class="page-header" id="glHeader" style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;margin-bottom:10px;">
        <div><a class="page-back" id="glBack" [routerLink]="back().path" style="font-size:12.5px;color:var(--ink-soft);text-decoration:none;">→ {{ back().label }}</a>
          <h2 class="page-title" style="margin:0;" id="glTitle">{{ pageTitle() }}</h2><p class="page-sub" style="margin:4px 0 0;" id="glModeSub">@if (glMode() === 'active') { مفعّلة — القوائم والأرصدة رسمية (والترحيل لسه بدفعات معتمدة، مفيش ترحيل آلي) } @else { وضع ظل — القيود والأرصدة مش رسمية لحد التفعيل بتوقيع المدير المالي }</p></div>
        <div class="page-header-actions btn-row" id="glHeaderActions" style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">`;
/** نهاية الهيدر الموحّد: أزرار الصفحة بتتحط بين GL_HEAD_START و GL_HEAD_END في مكان واحد ثابت */
export const GL_HEAD_END = `
        </div>
      </div>
      @if (error() && !modal()) { <div class="err" role="alert" id="glError">{{ error() }}</div> }

`;
const GL_TITLES: Record<Tab, string> = { accounts: 'دليل الحسابات', costCenters: 'مراكز التكلفة', periods: 'السنة المالية والفترات', journals: 'القيود اليومية', reports: 'ميزان المراجعة وكشف الحساب', statements: 'القوائم المالية', activation: 'بوابة التفعيل', treasury: 'الخزاين والبنوك', posting: 'الترحيل من المستندات', recon: 'مطابقة الحسابات الفرعية', opening: 'الأرصدة الافتتاحية' };

/** النوافذ المشتركة (دليل الحسابات، مركز تكلفة، قيد، تفاصيل القيد، خزنة، دفعة ترحيل، قفل/فتح فترة) */
export const GL_MODALS = `
    @if (modal() === 'account') {
      <div class="modal-overlay" id="appModal" (click)="backdrop($event, 'modal')">
        <div class="modal" role="dialog" aria-modal="true">
          <div class="modal-header"><h3>{{ e.id ? 'تعديل الحساب ' + e.code : (e.parentId ? 'حساب فرعي تحت ' + e.parentLabel : 'حساب رئيسي') }}</h3><button type="button" class="modal-close" (click)="modal.set(null)">×</button></div>
          <div class="modal-body"><div class="form-grid form-grid-2">
            <label>الكود *<input class="input" id="glFCode" [(ngModel)]="e.code" [disabled]="!!e.id && e.childCount > 0" [placeholder]="e.parentCode ? e.parentCode + '…' : 'رقم واحد'"></label>
            <label>الاسم *<input class="input" id="glFName" [(ngModel)]="e.name"></label>
            @if (!e.id && !e.parentId) { <label>النوع *<select class="input" id="glFType" [(ngModel)]="e.type"><option value="">— اختر —</option>@for (t of acc()?.types || []; track t.code) { <option [value]="t.code">{{ t.label }}</option> }</select></label> }
            <label style="align-self:end;"><input type="checkbox" id="glFCc" [(ngModel)]="e.requiresCostCenter"> مركز التكلفة إلزامي</label>
            @if (e.id) { <label style="align-self:end;"><input type="checkbox" id="glFActive" [(ngModel)]="e.active"> شغّال</label> }
            <label style="grid-column:1/-1;">ملاحظات<input class="input" id="glFDesc" [(ngModel)]="e.description"></label>
          </div>
          @if (error()) { <div class="err" role="alert" id="glModalError">{{ error() }}</div> }</div>
          <div class="modal-footer"><button type="button" class="btn btn-outline" (click)="modal.set(null)">إلغاء</button><button type="button" class="btn btn-primary" id="btnSaveAcc" [disabled]="saving()" (click)="saveAccount()">حفظ</button></div>
        </div>
      </div>
    }
    @if (modal() === 'cc') {
      <div class="modal-overlay" id="appModal" (click)="backdrop($event, 'modal')">
        <div class="modal" role="dialog" aria-modal="true">
          <div class="modal-header"><h3>{{ e.id ? 'تعديل مركز التكلفة ' + e.code : 'مركز تكلفة جديد' }}</h3><button type="button" class="modal-close" (click)="modal.set(null)">×</button></div>
          <div class="modal-body"><div class="form-grid form-grid-2">
            <label>الكود *<input class="input" id="glCcCode" [(ngModel)]="e.code" [disabled]="!!e.id"></label>
            <label>الاسم *<input class="input" id="glCcName" [(ngModel)]="e.name"></label>
            @if (!e.id) {
              <label>النوع *<select class="input" id="glCcKind" [(ngModel)]="e.kind">@for (k of cc()?.kinds || []; track k.code) { <option [value]="k.code">{{ k.label }}</option> }</select></label>
              @if (e.kind === 'project') { <label>المشروع *<select class="input" id="glCcProject" [(ngModel)]="e.projectId"><option value="">— اختر —</option>@for (p of cc()?.projectsWithout || []; track p.id) { <option [value]="p.id">{{ (p.code ? p.code + ' — ' : '') + p.name }}</option> }</select></label> }
            } @else { <label style="align-self:end;"><input type="checkbox" id="glCcActive" [(ngModel)]="e.active"> شغّال</label> }
          </div>
          @if (error()) { <div class="err" role="alert" id="glModalError">{{ error() }}</div> }</div>
          <div class="modal-footer"><button type="button" class="btn btn-outline" (click)="modal.set(null)">إلغاء</button><button type="button" class="btn btn-primary" id="btnSaveCc" [disabled]="saving()" (click)="saveCc()">حفظ</button></div>
        </div>
      </div>
    }
    @if (modal() === 'journal' && jopts(); as o) {
      <div class="modal-overlay" id="appModal" (click)="backdrop($event, 'modal')">
        <div class="modal" role="dialog" aria-modal="true" style="max-width:980px;">
          <div class="modal-header"><h3>{{ e.id ? 'تعديل قيد (مسودة)' : 'قيد جديد' }}</h3><button type="button" class="modal-close" (click)="modal.set(null)">×</button></div>
          <div class="modal-body">
            <div class="form-grid form-grid-2">
              <label>التاريخ *<input class="input" type="date" id="glJDate" [(ngModel)]="e.date"></label>
              <label>البيان<input class="input" id="glJDesc" [(ngModel)]="e.description"></label>
            </div>
            <div class="table-wrap" style="margin-top:10px;"><table class="data-table" id="glJLines">
              <thead><tr><th>#</th><th style="min-width:220px;">الحساب</th><th style="min-width:150px;">مركز التكلفة</th><th>مدين</th><th>دائن</th><th>بيان السطر</th><th></th></tr></thead>
              <tbody>
                @for (l of e.lines; track $index) {
                  <tr class="gl-line"><td>{{ $index + 1 }}</td>
                    <td><select class="input gl-line-acc" [(ngModel)]="l.accountId"><option value="">— اختر —</option>@for (a of o.accounts; track a.id) { <option [value]="a.id">{{ a.code }} — {{ a.name }}</option> }</select></td>
                    <td><select class="input gl-line-cc" [(ngModel)]="l.costCenterId"><option value="">{{ needsCc(l.accountId) ? '— إلزامي —' : '—' }}</option>@for (c of o.costCenters; track c.id) { <option [value]="c.id">{{ c.code }} — {{ c.name }}</option> }</select></td>
                    <td><input class="input gl-line-dr" inputmode="decimal" style="width:110px;" [(ngModel)]="l.debit"></td>
                    <td><input class="input gl-line-cr" inputmode="decimal" style="width:110px;" [(ngModel)]="l.credit"></td>
                    <td><input class="input gl-line-desc" [(ngModel)]="l.description"></td>
                    <td>@if (e.lines.length > 2) { <button type="button" class="icon-btn icon-del" title="حذف السطر" (click)="e.lines.splice($index, 1)">🗑️</button> }</td></tr>
                }
              </tbody>
              <tfoot><tr style="font-weight:700;" id="glJTotals"><td colspan="3"><button type="button" class="btn btn-outline btn-sm" id="glAddLine" (click)="e.lines.push(blankLine())">+ سطر</button></td>
                <td>{{ money(sumOf('debit')) }}</td><td>{{ money(sumOf('credit')) }}</td>
                <td colspan="2"><span class="badge {{ diff() === 0 ? 'badge-ok' : 'badge-err' }}" id="glJDiff">{{ diff() === 0 ? 'متوازن' : 'الفرق ' + money(diff()) }}</span></td></tr></tfoot>
            </table></div>
            <p class="muted" style="font-size:12px;margin:6px 0 0;">المسودة بتتحفظ حتى لو مش متوازنة، بس الإرسال للاعتماد محتاج القيد متوازن وتاريخه في فترة مفتوحة.</p>
            @if (error()) { <div class="err" role="alert" id="glModalError">{{ error() }}</div> }
          </div>
          <div class="modal-footer"><button type="button" class="btn btn-outline" (click)="modal.set(null)">إلغاء</button><button type="button" class="btn btn-primary" id="btnSaveJournal" [disabled]="saving()" (click)="saveJournal()">حفظ</button></div>
        </div>
      </div>
    }
    @if (modal() === 'jdetail' && jd(); as x) {
      <div class="modal-overlay" id="appModal" (click)="backdrop($event, 'modal')">
        <div class="modal" role="dialog" aria-modal="true" style="max-width:900px;">
          <div class="modal-header"><h3>{{ x.voucherNo ? x.voucherNo + ' · ' : '' }}{{ x.number || 'قيد بدون رقم' }} — {{ x.statusLabel }}</h3><button type="button" class="modal-close" (click)="modal.set(null)">×</button></div>
          <div class="modal-body">
            <div class="form-grid form-grid-2" id="glJInfo" style="font-size:13.5px;">
              <div><b>التاريخ:</b> {{ fmtDate(x.date) }}</div><div><b>الحالة:</b>{{ ' ' }}<span id="glJStatusNow">{{ x.statusLabel }}</span>@if (x.approvalStatus) { <span class="muted" style="font-size:12px;"> (الاعتماد: {{ apprLabel(x.approvalStatus) }})</span> }</div>
              <div><b>عمله:</b> {{ x.createdBy }}</div>@if (x.postedBy) { <div><b>رحّله:</b> {{ x.postedBy }} — {{ fmtTime(x.postedAt) }}</div> }
              <div style="grid-column:1/-1;"><b>البيان:</b> {{ x.description || '—' }}</div>
              @if (x.reversalOfNumber) { <div style="grid-column:1/-1;"><b>عكس القيد:</b>{{ ' ' }}<a href="#" (click)="$event.preventDefault(); openJournalDetail(x.reversalOf)">{{ x.reversalOfNumber }}</a></div> }
              @if (x.reversedByNumber) { <div style="grid-column:1/-1;" id="glJReversedBy"><b>اتعكس بالقيد:</b>{{ ' ' }}<a href="#" (click)="$event.preventDefault(); openJournalDetail(x.reversedBy)">{{ x.reversedByNumber }}</a></div> }
              @if (x.cancelReason) { <div style="grid-column:1/-1;"><b>سبب الإلغاء:</b> {{ x.cancelReason }}</div> }
            </div>
            <div class="table-wrap" style="margin-top:10px;"><table class="data-table" id="glJDetailLines">
              <thead><tr><th>#</th><th>الحساب</th><th>مركز التكلفة</th><th>مدين</th><th>دائن</th><th>البيان</th></tr></thead>
              <tbody>@for (l of x.lines; track l.lineNo) { <tr><td>{{ l.lineNo }}</td><td>{{ l.accountCode }} — {{ l.accountName }}</td><td>{{ l.costCenterCode || '—' }}</td><td>{{ money(l.debit) }}</td><td>{{ money(l.credit) }}</td><td>{{ l.description }}</td></tr> }</tbody>
              <tfoot><tr style="font-weight:700;"><td colspan="3">الإجمالي</td><td>{{ money(x.totals.debit) }}</td><td>{{ money(x.totals.credit) }}</td><td><span class="badge {{ x.totals.balanced ? 'badge-ok' : 'badge-err' }}">{{ x.totals.balanced ? 'متوازن' : 'الفرق ' + money(x.totals.difference) }}</span></td></tr></tfoot>
            </table></div>
            @if (x.status === 'draft' && can('edit')) {
              <label style="display:block;margin-top:10px;">سبب الإلغاء (لو هتلغي)<input class="input" id="glJCancelReason" [(ngModel)]="jAction.reason"></label>
            }
            @if (x.status === 'posted' && !x.reversedBy && !x.reversalOf && can('add')) {
              <div class="form-grid form-grid-2" id="glJReverse" style="margin-top:10px;">
                <label>تاريخ القيد العكسي<input class="input" type="date" id="glJRevDate" [(ngModel)]="jAction.date"></label>
                <label>سبب العكس *<input class="input" id="glJRevReason" [(ngModel)]="jAction.reason"></label>
              </div>
            }
            @if (error()) { <div class="err" role="alert" id="glModalError">{{ error() }}</div> }
          </div>
          <div class="modal-footer" id="glJActions">
            <button type="button" class="btn btn-outline" (click)="modal.set(null)">إغلاق النافذة</button>
            @if (x.status === 'draft' && can('edit')) {
              <button type="button" class="btn btn-outline" id="btnJEdit" (click)="openJournal(x)">تعديل</button>
              <button type="button" class="btn btn-outline" id="btnJCancel" [disabled]="saving()" (click)="journalAction(x, 'cancel')">إلغاء القيد</button>
              <button type="button" class="btn btn-primary" id="btnJSubmit" [disabled]="saving()" (click)="journalAction(x, 'submit')">إرسال للاعتماد</button>
            }
            @if (x.status === 'approved' && canPost()) { <button type="button" class="btn btn-primary" id="btnJPost" [disabled]="saving()" (click)="journalAction(x, 'post')">ترحيل</button> }
            @if (x.status === 'posted' && !x.reversedBy && !x.reversalOf && can('add')) { <button type="button" class="btn btn-outline" id="btnJReverse" [disabled]="saving()" (click)="journalAction(x, 'reverse')">قيد عكسي</button> }
          </div>
        </div>
      </div>
    }
    @if (modal() === 'voucher' && jopts(); as o) {
      <div class="modal-overlay" id="appModal" (click)="backdrop($event, 'modal')">
        <div class="modal" role="dialog" aria-modal="true">
          <div class="modal-header"><h3>{{ e.type === 'RV' ? 'سند قبض' : e.type === 'PV' ? 'سند صرف' : 'سند تحويل' }} — {{ e.treasuryName }}</h3><button type="button" class="modal-close" (click)="modal.set(null)">×</button></div>
          <div class="modal-body"><div class="form-grid form-grid-2">
            <label>التاريخ *<input class="input" type="date" id="vDate" [(ngModel)]="e.date"></label>
            <label>المبلغ *<input class="input" id="vAmt" inputmode="decimal" [(ngModel)]="e.amount"></label>
            @if (e.type === 'TV') {
              <label>إلى خزنة / بنك / عُهدة *<select class="input" id="vTo" [(ngModel)]="e.toTreasuryId"><option value="">— اختر —</option>@for (t of trs()?.rows ?? []; track t.id) { @if (t.id !== e.treasuryId && t.active) { <option [value]="t.id">{{ treasuryText(t) }}</option> } }</select></label>
            } @else {
              <label>{{ e.type === 'RV' ? 'جاي من حساب' : 'رايح لحساب' }} *<select class="input" id="vAccount" [(ngModel)]="e.accountId"><option value="">— اختر —</option>@for (a of o.accounts; track a.id) { <option [value]="a.id">{{ a.code }} — {{ a.name }}</option> }</select></label>
              <label>مركز التكلفة<select class="input" id="vCc" [(ngModel)]="e.costCenterId"><option value="">{{ needsCc(e.accountId) ? '— إلزامي —' : '—' }}</option>@for (c of o.costCenters; track c.id) { <option [value]="c.id">{{ c.code }} — {{ c.name }}</option> }</select></label>
            }
            <label style="grid-column:1/-1;">البيان<input class="input" id="vDesc" [(ngModel)]="e.description"></label>
          </div>
          @if (e.type !== 'RV') { <p class="muted" style="font-size:12px;margin:6px 0 0;">السند مايتعدّاش الرصيد المتاح (المرحَّل ناقص المعتمد اللي لسه ماترحّلش).</p> }
          @if (error()) { <div class="err" role="alert" id="glModalError">{{ error() }}</div> }</div>
          <div class="modal-footer"><button type="button" class="btn btn-outline" (click)="modal.set(null)">إلغاء</button><button type="button" class="btn btn-primary" id="btnSaveVoucher" [disabled]="saving()" (click)="saveVoucher()">حفظ</button></div>
        </div>
      </div>
    }
    @if (modal() === 'treasury' && trs(); as d) {
      <div class="modal-overlay" id="appModal" (click)="backdrop($event, 'modal')">
        <div class="modal" role="dialog" aria-modal="true">
          <div class="modal-header"><h3>{{ e.id ? 'تعديل ' + e.name : 'خزنة / حساب بنك جديد' }}</h3><button type="button" class="modal-close" (click)="modal.set(null)">×</button></div>
          <div class="modal-body"><div class="form-grid form-grid-2">
            <label>الكود *<input class="input" id="glTrCode" [(ngModel)]="e.code" [disabled]="!!e.id"></label>
            <label>الاسم *<input class="input" id="glTrName" [(ngModel)]="e.name"></label>
            @if (!e.id) {
              <label>النوع *<select class="input" id="glTrKind" [(ngModel)]="e.kind">@for (k of d.kinds; track k.code) { <option [value]="k.code">{{ k.label }}</option> }</select></label>
              <label>الحساب في الدليل *<select class="input" id="glTrAccount" [(ngModel)]="e.accountId"><option value="">— اختر —</option>@for (a of d.accounts; track a.id) { @if (e.kind !== 'custody' || a.code.startsWith('1212')) { <option [value]="a.id">{{ a.code }} — {{ a.name }}</option> } }</select></label>
            }
            @if (e.kind === 'custody') { <label>المسؤول عن العُهدة *<input class="input" id="glTrCustodian" [(ngModel)]="e.custodian"></label> }
            <label>البنك<input class="input" id="glTrBank" [(ngModel)]="e.bankName"></label>
            <label>رقم الحساب<input class="input" id="glTrNo" [(ngModel)]="e.accountNo"></label>
            @if (e.id) { <label style="align-self:end;"><input type="checkbox" id="glTrActive" [(ngModel)]="e.active"> شغّالة</label> }
          </div>
          <p class="muted" style="font-size:12px;margin:6px 0 0;">كل خزنة مربوطة بحساب تحليلي واحد من الأصول. لو محتاج حساب جديد، ضيفه في الدليل الأول (مثلًا تحت 121).</p>
          @if (error()) { <div class="err" role="alert" id="glModalError">{{ error() }}</div> }</div>
          <div class="modal-footer"><button type="button" class="btn btn-outline" (click)="modal.set(null)">إلغاء</button><button type="button" class="btn btn-primary" id="btnSaveTreasury" [disabled]="saving()" (click)="saveTreasury()">حفظ</button></div>
        </div>
      </div>
    }
    @if (modal() === 'batch' && bd(); as x) {
      <div class="modal-overlay" id="appModal" (click)="backdrop($event, 'modal')">
        <div class="modal" role="dialog" aria-modal="true" style="max-width:900px;">
          <div class="modal-header"><h3>دفعة ترحيل — {{ x.label }} ({{ x.dateFrom }} ← {{ x.dateTo }})</h3><button type="button" class="modal-close" (click)="modal.set(null)">×</button></div>
          <div class="modal-body">
            <div class="form-grid form-grid-2" id="glBInfo" style="font-size:13.5px;">
              <div><b>الحالة:</b>{{ ' ' }}<span id="glBStatus">{{ x.statusLabel }}</span></div><div><b>الإجمالي:</b> {{ money(x.total) }}</div>
              <div><b>ولّدها:</b> {{ x.createdBy }}</div>@if (x.postedBy) { <div><b>رحّلها:</b> {{ x.postedBy }} — {{ fmtTime(x.postedAt) }}</div> }
              @if (x.cancelReason) { <div style="grid-column:1/-1;"><b>سبب الإلغاء:</b> {{ x.cancelReason }}</div> }
            </div>
            <div class="table-wrap" style="margin-top:10px;"><table class="data-table" id="glBJournals">
              <thead><tr><th>الرقم</th><th>التاريخ</th><th>البيان</th><th>الإجمالي</th><th>الحالة</th></tr></thead>
              <tbody>@for (j of x.journals; track j.id) { <tr><td style="font-family:monospace;">@if (j.number) { <a href="#" (click)="$event.preventDefault(); openJournalDetail(j.id)">{{ j.number }}</a> } @else { <a href="#" (click)="$event.preventDefault(); openJournalDetail(j.id)">مسودة</a> }</td><td>{{ fmtDate(j.date) }}</td><td>{{ j.description }}</td><td>{{ money(j.total) }}</td><td>{{ statusLabel(j.status) }}</td></tr> }</tbody>
            </table></div>
            @if (x.skipped.length) {
              <details style="margin-top:8px;" id="glBSkipped"><summary style="cursor:pointer;font-size:13px;">مستندات متخطّاة ({{ x.skipped.length }})</summary>
                <ul style="margin:6px 0 0;padding-inline-start:18px;font-size:12.5px;">@for (s of x.skipped; track s.id) { <li>{{ s.id }} — {{ s.reason }}</li> }</ul></details>
            }
            @if (x.status === 'draft' && can('edit')) { <label style="display:block;margin-top:10px;">سبب الإلغاء (لو هتلغي)<input class="input" id="glBCancelReason" [(ngModel)]="jAction.reason"></label> }
            @if (error()) { <div class="err" role="alert" id="glModalError">{{ error() }}</div> }
          </div>
          <div class="modal-footer" id="glBActions">
            <button type="button" class="btn btn-outline" (click)="modal.set(null)">إغلاق النافذة</button>
            @if (x.status === 'draft' && can('edit')) {
              <button type="button" class="btn btn-outline" id="btnBCancel" [disabled]="saving()" (click)="batchAction(x, 'cancel')">إلغاء الدفعة</button>
              <button type="button" class="btn btn-primary" id="btnBSubmit" [disabled]="saving()" (click)="batchAction(x, 'submit')">إرسال للاعتماد</button>
            }
            @if (x.status === 'approved' && canPost()) { <button type="button" class="btn btn-primary" id="btnBPost" [disabled]="saving()" (click)="batchAction(x, 'post')">ترحيل الدفعة</button> }
          </div>
        </div>
      </div>
    }
    @if (modal() === 'closeAccept') {
      <div class="modal-overlay" id="appModal" (click)="backdrop($event, 'modal')">
        <div class="modal" role="dialog" aria-modal="true">
          <div class="modal-header"><h3>قفل {{ e.label }} بقبول فروق المطابقة</h3><button type="button" class="modal-close" (click)="modal.set(null)">×</button></div>
          <div class="modal-body"><div class="err" role="alert" id="glCloseRecon">{{ e.recon }}</div>
            <div style="font-size:13px;margin:8px 0;"><a href="/app/accounting/reconciliation" target="_blank">افتح المطابقة</a> وراجع الفروق. لو هتقفل برضه، اكتب السبب (بيتسجل في سجل القفل).</div>
            <label style="display:block;">سبب قبول الفروق *<textarea class="input" id="glCloseReason" rows="3" [(ngModel)]="e.reason"></textarea></label>
          @if (error() && error() !== e.recon) { <div class="err" role="alert" id="glModalError">{{ error() }}</div> }</div>
          <div class="modal-footer"><button type="button" class="btn btn-outline" (click)="modal.set(null)">إلغاء</button><button type="button" class="btn btn-primary" id="btnCloseAccept" [disabled]="saving() || !(e.reason || '').trim()" (click)="confirmCloseAccept()">اقفل بقبول الفروق</button></div>
        </div>
      </div>
    }
    @if (modal() === 'reopen') {
      <div class="modal-overlay" id="appModal" (click)="backdrop($event, 'modal')">
        <div class="modal" role="dialog" aria-modal="true">
          <div class="modal-header"><h3>فتح {{ e.label }} تاني</h3><button type="button" class="modal-close" (click)="modal.set(null)">×</button></div>
          <div class="modal-body"><label style="display:block;">السبب *<textarea class="input" id="glReopenReason" rows="3" [(ngModel)]="e.reason"></textarea></label>
          @if (error()) { <div class="err" role="alert" id="glModalError">{{ error() }}</div> }</div>
          <div class="modal-footer"><button type="button" class="btn btn-outline" (click)="modal.set(null)">إلغاء</button><button type="button" class="btn btn-primary" id="btnReopen" [disabled]="saving()" (click)="confirmReopen()">فتح تاني</button></div>
        </div>
      </div>
    }
`;

/**
 * أساس صفحات المحاسبة العامة (المحاسبة 1): كل تبويب بقى صفحة مستقلة (gl-*.page.ts) بمسارها وصلاحيتها،
 * والحالة والدوال المشتركة هنا. الصفحة بتحدد `tab` من بيانات المسار وبتحمّل بيانات تبويبها بس.
 */
@Directive()
export abstract class AccountingBase implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly route = inject(ActivatedRoute);
  readonly session = inject(SessionService);
  readonly fmtDate = fmtDate; readonly treasuryText = treasuryText;
  private readonly toast = new LegacyToast();
  readonly tab = signal<Tab>('accounts');
  readonly acc = signal<P | null>(null);
  readonly cc = signal<P | null>(null);
  readonly fy = signal<P | null>(null);
  readonly error = signal('');
  readonly saving = signal(false);
  /** حالة طلب الاعتماد بالعربي (القيمة من المحرك بالإنجليزي) */
  apprLabel(s: string): string { return ({ Submitted: 'اتبعت', 'Under Review': 'تحت المراجعة', Approved: 'معتمد', Rejected: 'مرفوض', Returned: 'مرتجع للتعديل', Withdrawn: 'مسحوب', Cancelled: 'ملغي' } as Record<string, string>)[s] || s; }
  readonly modal = signal<'account' | 'cc' | 'reopen' | 'closeAccept' | 'journal' | 'jdetail' | 'voucher' | 'treasury' | 'batch' | null>(null);
  readonly trs = signal<P | null>(null);
  readonly rc = signal<P | null>(null);
  readonly ops = signal<P | null>(null);
  readonly op = signal<P | null>(null);
  opAct: P = { acceptDifferences: false, reason: '' };
  hasActiveSet() { return (this.ops()?.rows || []).some((x: P) => x.status !== 'cancelled'); }
  rcf: P = { asOf: '', onlyUnexplained: '' };
  kindLabel = (k: string) => ({ worker: 'عامل', driver: 'سواق', supervisor: 'مشرف', employee: 'موظف', equipment: 'معدة' } as Record<string, string>)[k] || k;
  readonly pt = signal<P | null>(null);
  readonly pb = signal<P | null>(null);
  readonly bd = signal<P | null>(null);
  gf: P = { docType: 'supplier-invoice', dateFrom: '', dateTo: '' };
  statusLabel = (st: string) => (this.jopts()?.statuses || []).find((x: P) => x.code === st)?.label || st;
  readonly jr = signal<P | null>(null);
  readonly jd = signal<P | null>(null);
  readonly jopts = signal<P | null>(null);
  readonly tb = signal<P | null>(null);
  readonly st = signal<P | null>(null);
  jf: P = { status: '', from: '', to: '', q: '' };
  rf: P = { from: '', to: '', costCenterId: '' };
  sf: P = { from: '', to: '', costCenterId: '' };
  readonly act = signal<P | null>(null);
  readonly glMode = signal<'shadow' | 'active'>('shadow');
  actForm: P = { kind: 'rehearsal', reference: '', notes: '', reason: '' };
  readonly fs = signal<P | null>(null);
  jAction: P = { reason: '', date: '' };
  money = money;
  canPost() { return this.session.can('gl.periods', 'edit'); }
  blankLine() { return { accountId: '', costCenterId: '', debit: '', credit: '', description: '' }; }
  needsCc(accountId: string) { return !!(this.jopts()?.accounts || []).find((a: P) => a.id === accountId)?.requiresCostCenter; }
  sumOf(k: 'debit' | 'credit') { return Math.round(((this.e.lines || []) as P[]).reduce((s, l) => s + (Number(l[k]) || 0), 0) * 100) / 100; }
  diff() { return Math.round((this.sumOf('debit') - this.sumOf('credit')) * 100) / 100; }
  private qs(o: P) { const p = new URLSearchParams(); for (const [k, v] of Object.entries(o)) if (v) p.set(k, String(v)); const s = p.toString(); return s ? `?${s}` : ''; }
  q = ''; typeF = ''; postableOnly = false;
  newYear = 2027;
  e: P = {};
  fmtTime = fmtTime;
  readonly accRows = computed<P[]>(() => this.acc()?.rows || []);
  /** رابط الرجوع: الصفحة الرئيسية اللي الصفحة جواها (الدفتر العام) أو قسم التقارير */
  back() { return this.tab() === 'reports' || this.tab() === 'statements' ? { path: '/section/reports', label: 'التقارير' } : this.tab() === 'activation' ? { path: '/section/settings', label: 'الإعدادات' } : this.tab() === 'treasury' ? { path: '/hub/banks', label: 'الخزاين والبنوك' } : this.tab() === 'journals' ? { path: '/section/accounts', label: 'المحاسبة والحسابات' } : { path: '/hub/ledger', label: 'الدفتر العام' }; }
  pageTitle() { return GL_TITLES[this.tab()]; }
  can(action: 'add' | 'edit' | 'delete') { return this.session.can(PAGE[this.tab()], action); }

  /** إغلاق بالضغط على الخلفية بس. مابيرجّعش قيمة: Angular بيلغي الحدث (preventDefault) لو المعالج رجّع false — وده كان بيمنع الـ checkbox */
  backdrop(ev: Event, _which: 'modal') { if (ev.target === ev.currentTarget) this.modal.set(null); }
  ngOnInit() {
    const q = this.route.snapshot.queryParamMap; // 11.2: القوائم من لوحة الإدارة بنفس الفترة
    if (q.get('from')) this.sf.from = q.get('from'); if (q.get('to')) this.sf.to = q.get('to');
    this.route.data.subscribe((d) => { this.tab.set((d['tab'] as Tab) || 'accounts'); this.modal.set(null); void this.load(); });
    void firstValueFrom(this.http.get<P>('/api/v1/gl/activation/mode')).then((m) => this.glMode.set(m.mode)).catch(() => undefined);
  }
  private headers() { return { headers: new HttpHeaders({ 'Idempotency-Key': `gl-${crypto.randomUUID()}` }) }; }
  async load() {
    this.error.set('');
    try {
      if (this.tab() === 'accounts') this.acc.set(await firstValueFrom(this.http.get<P>('/api/v1/gl/accounts')));
      else if (this.tab() === 'costCenters') this.cc.set(await firstValueFrom(this.http.get<P>('/api/v1/gl/cost-centers')));
      else if (this.tab() === 'periods') this.fy.set(await firstValueFrom(this.http.get<P>('/api/v1/gl/fiscal-years')));
      else if (this.tab() === 'opening') {
        this.ops.set(await firstValueFrom(this.http.get<P>('/api/v1/gl/opening')));
        if (!this.jopts()) this.jopts.set(await firstValueFrom(this.http.get<P>('/api/v1/gl/journals/form-options')));
        const cur = this.op()?.id || (this.ops()?.rows || []).find((x: P) => x.status !== 'cancelled')?.id;
        if (cur) this.op.set(await firstValueFrom(this.http.get<P>(`/api/v1/gl/opening/${cur}`)));
      }
      else if (this.tab() === 'recon') this.rc.set(await firstValueFrom(this.http.get<P>(`/api/v1/gl/posting/reconciliation${this.qs(this.rcf)}`)));
      else if (this.tab() === 'posting') {
        if (this.session.can('gl.activation', 'view')) { const a = await firstValueFrom(this.http.get<P>('/api/v1/gl/activation')); this.act.set(a); this.glMode.set(a.mode); }
        const [t, b] = await Promise.all([firstValueFrom(this.http.get<P>('/api/v1/gl/posting/templates')), firstValueFrom(this.http.get<P>('/api/v1/gl/posting/batches'))]);
        this.pt.set(t); this.pb.set(b);
        if (!this.jopts()) this.jopts.set(await firstValueFrom(this.http.get<P>('/api/v1/gl/journals/form-options')));
        if (!this.gf.dateFrom) { const d = this.jopts()?.today || ''; this.gf.dateFrom = d.slice(0, 8) + '01'; this.gf.dateTo = d; }
      }
      else if (this.tab() === 'statements') {
        if (!this.jopts()) this.jopts.set(await firstValueFrom(this.http.get<P>('/api/v1/gl/journals/form-options')).catch(() => ({ costCenters: [] })));
        this.fs.set(await firstValueFrom(this.http.get<P>(`/api/v1/gl/reports/statements${this.qs(this.sf)}`)));
      }
      else if (this.tab() === 'activation') { const a = await firstValueFrom(this.http.get<P>('/api/v1/gl/activation')); this.act.set(a); this.glMode.set(a.mode); }
      else if (this.tab() === 'treasury') this.trs.set(await firstValueFrom(this.http.get<P>('/api/v1/gl/treasuries')));
      else if (this.tab() === 'journals') { this.jr.set(await firstValueFrom(this.http.get<P>(`/api/v1/gl/journals${this.qs(this.jf)}`))); if (!this.jopts()) this.jopts.set(await firstValueFrom(this.http.get<P>('/api/v1/gl/journals/form-options'))); }
      else {
        if (!this.jopts()) this.jopts.set(await firstValueFrom(this.http.get<P>('/api/v1/gl/journals/form-options')).catch(() => ({ costCenters: [] })));
        this.tb.set(await firstValueFrom(this.http.get<P>(`/api/v1/gl/reports/trial-balance${this.qs(this.rf)}`)));
        const qa = this.route.snapshot.queryParamMap.get('account');
        const cur = this.st(); if (qa && (!cur || cur.account.id !== qa)) await this.openStatement(qa); else if (cur) await this.openStatement(cur.account.id);
      }
    } catch (err) { this.error.set(errorMessage(err, 'تعذر التحميل')); }
  }
  private async run(fn: () => Promise<unknown>, ok: string) {
    this.saving.set(true); this.error.set('');
    try { await fn(); this.modal.set(null); this.toast.show(ok); await this.load(); } catch (err) { const m = errorMessage(err, 'تعذّر الحفظ'); this.toast.show(m); this.error.set(m); } finally { this.saving.set(false); }
  }

  // ---------- الدليل
  /** التكاليف (مجموعة 5) نوعها «مصروف» محاسبياً، وبتتعرض كنوع لوحدها */
  private kindOf(r: P): string { return r.type === 'expense' && String(r.code).startsWith('5') ? 'cost' : r.type; }
  filtered(rows: P[]) {
    const q = this.q.trim();
    return rows.filter((r) => (!this.typeF || this.kindOf(r) === this.typeF) && (!this.postableOnly || r.postable) && (!q || r.code.startsWith(q) || r.name.includes(q)));
  }
  loadTemplate() { return this.run(() => firstValueFrom(this.http.post('/api/v1/gl/accounts/load-template', {}, this.headers())), 'اتحمّل الدليل المقترح'); }
  openAccount(r: P | null, parent: P | null) {
    this.error.set('');
    this.e = r ? { id: r.id, code: r.code, name: r.name, rev: r.rev, childCount: r.childCount, requiresCostCenter: r.requiresCostCenter, active: r.active, description: r.description }
      : { id: '', code: parent ? parent.code : '', name: '', parentId: parent?.id || '', parentCode: parent?.code || '', parentLabel: parent ? `${parent.code} ${parent.name}` : '', type: '',
        requiresCostCenter: parent ? parent.type === 'revenue' || parent.type === 'expense' : false, description: '' };
    this.modal.set('account');
  }
  saveAccount() {
    const e = this.e;
    if (!String(e.code || '').trim() || !String(e.name || '').trim()) { this.toast.show('اكتب الكود والاسم'); return; }
    return this.run(() => e.id
      ? firstValueFrom(this.http.patch(`/api/v1/gl/accounts/${encodeURIComponent(e.id)}`, { rev: e.rev, code: e.code, name: e.name, requiresCostCenter: e.requiresCostCenter, active: e.active, description: e.description }))
      : firstValueFrom(this.http.post('/api/v1/gl/accounts', { code: e.code, name: e.name, parentId: e.parentId || undefined, type: e.parentId ? undefined : e.type || undefined, requiresCostCenter: e.requiresCostCenter, description: e.description }, this.headers())),
    e.id ? 'تم التعديل' : 'اتضاف الحساب');
  }
  deleteAccount(r: P) {
    if (!confirm(`مسح الحساب ${r.code} — ${r.name}؟`)) return;
    return this.run(() => firstValueFrom(this.http.delete(`/api/v1/gl/accounts/${encodeURIComponent(r.id)}`)), 'اتمسح الحساب');
  }

  // ---------- مراكز التكلفة
  syncProjects() { return this.run(async () => { const r: P = await firstValueFrom(this.http.post('/api/v1/gl/cost-centers/sync-projects', {}, this.headers())); this.toast.show(`اتعمل ${r.created} مركز`); }, 'تمت المزامنة'); }
  openCc(r: P | null) { this.error.set(''); this.e = r ? { id: r.id, code: r.code, name: r.name, active: r.active, rev: r.rev } : { id: '', code: '', name: '', kind: 'other', projectId: '' }; this.modal.set('cc'); }
  saveCc() {
    const e = this.e;
    return this.run(() => e.id ? firstValueFrom(this.http.patch(`/api/v1/gl/cost-centers/${encodeURIComponent(e.id)}`, { rev: e.rev, name: e.name, active: e.active }))
      : firstValueFrom(this.http.post('/api/v1/gl/cost-centers', { code: e.code, name: e.name, kind: e.kind, projectId: e.kind === 'project' ? e.projectId : undefined }, this.headers())), e.id ? 'تم التعديل' : 'اتضاف المركز');
  }

  // ---------- الترحيل من المستندات
  approveTemplate(r: P) { return this.run(() => firstValueFrom(this.http.post(`/api/v1/gl/posting/templates/${encodeURIComponent(r.docType)}/approve`, {})), `اتعتمد قالب «${r.label}»`); }
  async generate() {
    this.saving.set(true); this.error.set('');
    try {
      const r: P = await firstValueFrom(this.http.post('/api/v1/gl/posting/batches', this.gf, this.headers()));
      this.toast.show(`اتولّدت دفعة: ${r.journalCount} قيد${r.skippedCount ? ` و${r.skippedCount} متخطّى` : ''}`);
      await this.load(); this.bd.set(r); this.jAction = { reason: '', date: '' }; this.modal.set('batch');
    } catch (err) { const m = errorMessage(err, 'تعذّر التوليد'); this.toast.show(m); this.error.set(m); } finally { this.saving.set(false); }
  }
  async openBatch(id: string) {
    this.error.set(''); this.jAction = { reason: '', date: '' };
    try { this.bd.set(await firstValueFrom(this.http.get<P>(`/api/v1/gl/posting/batches/${encodeURIComponent(id)}`))); this.modal.set('batch'); } catch (err) { this.error.set(errorMessage(err, 'تعذر الفتح')); }
  }
  async batchAction(x: P, action: 'submit' | 'cancel' | 'post') {
    this.saving.set(true); this.error.set('');
    try {
      const r: P = await firstValueFrom(this.http.post(`/api/v1/gl/posting/batches/${encodeURIComponent(x.id)}/${action}`, { rev: x.rev, reason: this.jAction.reason }));
      this.bd.set(r); this.jAction = { reason: '', date: '' };
      this.toast.show({ submit: 'الدفعة اتبعتت للاعتماد', cancel: 'الدفعة اتلغت', post: `اترحّلت الدفعة (${r.journalCount} قيد)` }[action]);
      await this.load();
    } catch (err) { const m = errorMessage(err, 'تعذّر التنفيذ'); this.toast.show(m); this.error.set(m); } finally { this.saving.set(false); }
  }

  // ---------- الأرصدة الافتتاحية (Excel بالـ SheetJS اللي مع البرنامج)
  private xlsx(): Promise<P> {
    const w = window as P;
    if (w.XLSX) return Promise.resolve(w.XLSX);
    return new Promise((resolve, reject) => { const sc = document.createElement('script'); sc.src = '/app/vendor/xlsx.full.min.js'; sc.onload = () => resolve(w.XLSX); sc.onerror = () => reject(new Error('تعذّر تحميل مكتبة Excel')); document.head.appendChild(sc); });
  }
  async newOpening() { await this.run(async () => { this.op.set(await firstValueFrom(this.http.post<P>('/api/v1/gl/opening', {}, this.headers()))); }, 'اتعملت مجموعة الأرصدة الافتتاحية'); }
  async openSet(id: string) { this.error.set(''); try { this.op.set(await firstValueFrom(this.http.get<P>(`/api/v1/gl/opening/${id}`))); } catch (err) { this.error.set(errorMessage(err, 'تعذر الفتح')); } }
  async downloadTemplate(s: P) {
    try {
      const [X, t] = await Promise.all([this.xlsx(), firstValueFrom(this.http.get<P>(`/api/v1/gl/opening/${s.id}/template`))]);
      const aoa = [OPENING_HEAD, ...t.rows.map((r: P) => OPENING_COLS.map((k) => r[k] ?? ''))];
      const wb = X.utils.book_new(); X.utils.book_append_sheet(wb, X.utils.aoa_to_sheet(aoa), 'الأرصدة الافتتاحية');
      X.writeFile(wb, `opening-${s.asOf}.xlsx`);
    } catch (err) { const m = errorMessage(err, 'تعذّر تحميل النموذج'); this.toast.show(m); this.error.set(m); }
  }
  async uploadOpening(s: P, ev: Event) {
    const input = ev.target as HTMLInputElement; const f = input.files?.[0]; input.value = '';
    if (!f) return;
    this.saving.set(true); this.error.set('');
    try {
      const X = await this.xlsx();
      const wb = X.read(await f.arrayBuffer(), { type: 'array' });
      const aoa: unknown[][] = X.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, raw: false, defval: '' });
      const num = (v: unknown) => String(v ?? '').replace(/[,\s]/g, '').replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));
      const lines = aoa.slice(1).filter((r) => r.some((c) => String(c ?? '').trim())).map((r) => {
        const o: P = {}; OPENING_COLS.forEach((k, i) => { o[k] = String(r[i] ?? '').trim(); });
        o.debit = num(o.debit); o.credit = num(o.credit); delete o.partyName;
        if (!o.partyType) { delete o.partyType; delete o.partyRef; }
        return o;
      });
      this.op.set(await firstValueFrom(this.http.put<P>(`/api/v1/gl/opening/${s.id}/lines`, { rev: s.rev, lines })));
      this.toast.show(`اترفعت ${this.op()!.lines.length} سطر`);
    } catch (err) { const m = errorMessage(err, 'تعذّر رفع الملف'); this.toast.show(m); this.error.set(m); } finally { this.saving.set(false); }
  }
  async openingAction(s: P, action: 'submit' | 'cancel' | 'post') {
    this.saving.set(true); this.error.set('');
    try {
      const body: P = { rev: s.rev, reason: this.opAct.reason || undefined, acceptDifferences: action === 'submit' ? !!this.opAct.acceptDifferences : undefined };
      this.op.set(await firstValueFrom(this.http.post<P>(`/api/v1/gl/opening/${s.id}/${action}`, body)));
      this.opAct = { acceptDifferences: false, reason: '' };
      this.toast.show({ submit: 'الأرصدة اتبعتت للاعتماد', cancel: 'المجموعة اتلغت', post: 'اترحّل القيد الافتتاحي' }[action]);
      this.ops.set(await firstValueFrom(this.http.get<P>('/api/v1/gl/opening')));
    } catch (err) { const m = errorMessage(err, 'تعذّر التنفيذ'); this.toast.show(m); this.error.set(m); } finally { this.saving.set(false); }
  }

  // ---------- الخزاين
  openTreasury(r: P | null) {
    this.error.set('');
    this.e = r ? { id: r.id, rev: r.rev, code: r.code, name: r.name, bankName: r.bankName, accountNo: r.accountNo, active: r.active, kind: r.kind, custodian: r.custodian } : { id: '', code: '', name: '', kind: 'cash', accountId: '', bankName: '', accountNo: '', custodian: '' };
    this.modal.set('treasury');
  }
  saveTreasury() {
    const e = this.e;
    return this.run(() => e.id ? firstValueFrom(this.http.patch(`/api/v1/gl/treasuries/${encodeURIComponent(e.id)}`, { rev: e.rev, name: e.name, bankName: e.bankName, accountNo: e.accountNo, active: e.active, custodian: e.kind === 'custody' ? e.custodian : undefined }))
      : firstValueFrom(this.http.post('/api/v1/gl/treasuries', { code: e.code, name: e.name, kind: e.kind, accountId: e.accountId, bankName: e.bankName, accountNo: e.accountNo, custodian: e.kind === 'custody' ? e.custodian : undefined }, this.headers())), e.id ? 'تم التعديل' : 'اتضافت الخزنة');
  }

  // ---------- القيود
  async openJournal(x: P | null) {
    this.error.set('');
    if (!this.jopts()) this.jopts.set(await firstValueFrom(this.http.get<P>('/api/v1/gl/journals/form-options')));
    this.e = x ? { id: x.id, rev: x.rev, date: x.date, description: x.description, lines: x.lines.map((l: P) => ({ accountId: l.accountId, costCenterId: l.costCenterId || '', debit: Number(l.debit) ? l.debit : '', credit: Number(l.credit) ? l.credit : '', description: l.description })) }
      : { id: '', date: this.jopts()?.today || '', description: '', lines: [this.blankLine(), this.blankLine()] };
    this.modal.set('journal');
  }
  /** سند قبض RV / صرف CPV / تحويل TV: السيرفر بيعمل القيد ورقم السند، وبعدها نفس مسار الإرسال والاعتماد والترحيل */
  async openVoucher(type: 'RV' | 'PV' | 'TV', t: P) {
    this.error.set('');
    if (!this.jopts()) this.jopts.set(await firstValueFrom(this.http.get<P>('/api/v1/gl/journals/form-options')));
    const label = { RV: 'سند قبض — ', PV: 'سند صرف — ', TV: 'تحويل من ' }[type];
    this.e = { type, date: this.jopts()?.today || '', treasuryId: t.id, treasuryName: t.name, toTreasuryId: '', accountId: '', costCenterId: '', amount: '', description: label + t.name };
    this.modal.set('voucher');
  }
  async saveVoucher() {
    const e = this.e;
    this.jd.set(null);
    await this.run(async () => {
      const r: P = await firstValueFrom(this.http.post('/api/v1/gl/vouchers', { type: e.type, date: e.date, treasuryId: e.treasuryId, toTreasuryId: e.type === 'TV' ? e.toTreasuryId || undefined : undefined,
        accountId: e.type === 'TV' ? undefined : e.accountId || undefined, costCenterId: e.type !== 'TV' && e.costCenterId ? e.costCenterId : undefined, amount: String(e.amount || '').trim(), description: e.description }, this.headers()));
      this.jd.set(r);
    }, 'اتحفظ السند (مسودة)');
    if (this.jd() && !this.error()) { this.jAction = { reason: '', date: this.jopts()?.today || '' }; this.modal.set('jdetail'); }
  }
  async saveJournal() {
    const e = this.e;
    this.jd.set(null);
    const lines = (e.lines as P[]).filter((l) => l.accountId || Number(l.debit) || Number(l.credit)).map((l) => ({ accountId: l.accountId, costCenterId: l.costCenterId || undefined, debit: String(l.debit || '0').trim() || '0', credit: String(l.credit || '0').trim() || '0', description: l.description || '' }));
    await this.run(async () => {
      const r: P = e.id ? await firstValueFrom(this.http.patch(`/api/v1/gl/journals/${encodeURIComponent(e.id)}`, { rev: e.rev, date: e.date, description: e.description, lines }))
        : await firstValueFrom(this.http.post('/api/v1/gl/journals', { date: e.date, description: e.description, lines }, this.headers()));
      this.jd.set(r);
    }, e.id ? 'تم التعديل' : 'اتحفظ القيد (مسودة)');
    if (this.jd() && !this.error()) { this.jAction = { reason: '', date: this.jopts()?.today || '' }; this.modal.set('jdetail'); } // بعد الحفظ: التفاصيل (للإرسال)
  }
  async openJournalDetail(id: string) {
    this.error.set(''); this.jAction = { reason: '', date: this.jopts()?.today || '' };
    try {
      const x: P = await firstValueFrom(this.http.get<P>(`/api/v1/gl/journals/${encodeURIComponent(id)}`));
      const today = this.jopts()?.today || ''; this.jAction.date = today && today >= x.date ? today : x.date; // العكسي مايبقاش قبل الأصل
      this.jd.set(x); this.modal.set('jdetail');
    } catch (err) { this.error.set(errorMessage(err, 'تعذر الفتح')); }
  }
  async journalAction(x: P, action: 'submit' | 'cancel' | 'post' | 'reverse') {
    this.saving.set(true); this.error.set('');
    try {
      const url = `/api/v1/gl/journals/${encodeURIComponent(x.id)}/${action}`;
      const body = action === 'reverse' ? { date: this.jAction.date, reason: this.jAction.reason } : { rev: x.rev, reason: this.jAction.reason };
      const r: P = await firstValueFrom(this.http.post(url, body, action === 'reverse' ? this.headers() : {}));
      const today = this.jopts()?.today || '';
      this.jd.set(r); this.jAction = { reason: '', date: today && today >= r.date ? today : r.date };
      this.toast.show({ submit: 'اتبعت للاعتماد', cancel: 'اتلغى القيد', post: `اترحّل ${r.number || ''}`, reverse: 'اتعمل القيد العكسي (مسودة)' }[action]);
      await this.load();
    } catch (err) { const m = errorMessage(err, 'تعذّر التنفيذ'); this.toast.show(m); this.error.set(m); } finally { this.saving.set(false); }
  }
  async openStatement(accountId: string) {
    try { this.st.set(await firstValueFrom(this.http.get<P>(`/api/v1/gl/reports/statement/${encodeURIComponent(accountId)}${this.qs(this.rf)}`))); } catch (err) { this.error.set(errorMessage(err, 'تعذر تحميل الكشف')); }
  }

  // ---------- الفترات
  createYear() { return this.run(() => firstValueFrom(this.http.post('/api/v1/gl/fiscal-years', { year: Number(this.newYear) }, this.headers())), `اتعملت سنة ${this.newYear}`); }
  /** قفل الفترة (10.7): لو المطابقة فيها فروق مش مفسّرة، بيفتح نافذة القفل بقبول الفروق بسبب مكتوب */
  async closePeriod(p: P) {
    this.saving.set(true); this.error.set('');
    try { await firstValueFrom(this.http.post(`/api/v1/gl/periods/${p.id}/close`, { rev: p.rev })); this.toast.show(`اتقفلت ${p.label}`); await this.load(); }
    catch (err) {
      const m = errorMessage(err, 'تعذّر القفل');
      if ((err as { error?: { code?: string } })?.error?.code === 'RECON') { this.e = { ...p, reason: '', recon: m }; this.error.set(''); this.modal.set('closeAccept'); }
      else { this.toast.show(m); this.error.set(m); }
    } finally { this.saving.set(false); }
  }
  confirmCloseAccept() { const e = this.e; return this.run(() => firstValueFrom(this.http.post(`/api/v1/gl/periods/${e.id}/close`, { rev: e.rev, acceptDifferences: true, reason: e.reason })), `اتقفلت ${e.label} بقبول الفروق`); }
  // ---------- بوابة التفعيل (10.8)
  actRecord() { const f = this.actForm; return this.run(async () => { await firstValueFrom(this.http.post('/api/v1/gl/activation/records', { kind: f.kind, reference: f.reference, notes: f.notes })); this.actForm = { ...f, reference: '', notes: '' }; }, 'اتسجّل في سجل البوابة'); }
  actSwitch(action: 'activate' | 'deactivate') {
    const a = this.act(); if (!a) return Promise.resolve();
    return this.run(async () => { await firstValueFrom(this.http.post(`/api/v1/gl/activation/${action}`, { rev: a.rev, reason: this.actForm.reason })); this.actForm.reason = ''; }, action === 'activate' ? 'اتفعّلت المحاسبة' : 'رجعت لوضع الظل');
  }
  /** قيد إقفال السنة: بيتعمل مسودة وبيفتح تفاصيله (للإرسال للاعتماد ثم الترحيل) */
  async yearClosing(year: number) {
    this.saving.set(true); this.error.set('');
    try { const r: P = await firstValueFrom(this.http.post(`/api/v1/gl/fiscal-years/${year}/closing-entry`, {}, this.headers())); this.toast.show(`اتعمل قيد إقفال ${year} (مسودة)`); await this.openJournalDetail(r.id); }
    catch (err) { const m = errorMessage(err, 'تعذّر عمل قيد الإقفال'); this.toast.show(m); this.error.set(m); } finally { this.saving.set(false); }
  }
  reopenPeriod(p: P) { this.error.set(''); this.e = { ...p, reason: '' }; this.modal.set('reopen'); }
  confirmReopen() { const e = this.e; return this.run(() => firstValueFrom(this.http.post(`/api/v1/gl/periods/${e.id}/reopen`, { rev: e.rev, reason: e.reason })), `اتفتحت ${e.label} تاني`); }
}

