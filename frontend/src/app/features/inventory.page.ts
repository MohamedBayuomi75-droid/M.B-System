import { backStep } from '../core/back-step';
import { HttpClient, HttpHeaders, HttpParams } from '@angular/common/http';
import { ChangeDetectorRef, Component, computed, inject, OnInit, signal, input, output } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { errorMessage } from '../core/session.service';
import { PageToolsComponent } from './client-tools';
import { LegacyToast } from './legacy-toast';
import { AmountPipe, DayPipe } from '../core/display.pipes';

/* eslint-disable @typescript-eslint/no-explicit-any */
type P = any;
type Tab = 'receipt' | 'return' | 'invoice' | 'convert' | 'transfer' | 'issue' | 'valuation' | 'counts' | 'awaiting';
/** قايمة كل زرار في شاشة المخازن: الاستلام والصرف ليهم أكتر من نوع */
export type InvPanel = 'receive' | 'issue' | 'convert' | 'transfer' | 'count';
type IssueKind = 'all' | 'project' | 'sub' | 'supply';
const PANELS: Record<InvPanel, [string, string][]> = {
  receive: [['awaiting', 'في انتظار الاستلام'], ['invoice', 'من فاتورة مورد'], ['receipt', 'يدوي']],
  issue: [['project', 'لمشروع'], ['sub', 'لمقاول باطن'], ['supply', 'توريد لعميل'], ['return', 'مرتجع لمورد']],
  convert: [], transfer: [], count: [],
};
const COUNT_STATUS: Record<string, string> = { draft: 'مسودة', submitted: 'اتبعت للاعتماد', cancelled: 'ملغي' };
const ADJ_STATUS: Record<string, string> = { draft: 'مسودة', submitted: 'بانتظار الاعتماد', approved: 'معتمدة', posted: 'مرحّلة', rejected: 'مرفوضة', returned: 'مرتجعة', cancelled: 'ملغاة' };

/**
 * تكلفة المخزون والتقييم والجرد (13م.8أ). كل الحساب على السيرفر: الوارد أولاً يصرف أولاً (FIFO) بـ6 خانات HALF_UP، والصرف بتكلفة المتوسط وقت الحركة،
 * والرصيد السالب ممنوع (B-50)، والجرد بيطلّع فروقه تسويات B-51 معتمدة (الجرد نفسه ما بيغيّرش الرصيد). الشاشة بتعرض بس.
 */
@Component({
  selector: 'app-inventory',
  imports: [FormsModule, RouterLink, PageToolsComponent, AmountPipe, DayPipe],
  template: `
    <div [class.page]="!panel()">
      @if (!panel()) {
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;margin-bottom:14px;">
        <div><h2 class="page-title" style="margin:0;">استلام وصرف وتقييم وجرد</h2><p class="page-sub" style="margin:4px 0 0;">الصرف من الأقدم (الوارد أولاً يصرف أولاً) · رصيد سالب ممنوع · الجرد ← تسويات معتمدة · <a routerLink="/warehouses">رجوع للمخازن</a></p></div>
      </div>
      <div class="btn-row" style="margin-bottom:12px;gap:6px;flex-wrap:wrap;" id="invTabs">
        @for (t of tabs; track t[0]) { <button type="button" class="btn btn-sm" [class.btn-primary]="tab() === t[0]" [class.btn-outline]="tab() !== t[0]" [attr.data-tab]="t[0]" (click)="setTab(t[0])">{{ t[1] }}</button> }
      </div>
      } @else if (chips().length) {
        <div class="btn-row" style="margin-bottom:12px;gap:6px;flex-wrap:wrap;" id="invKinds">
          @for (c of chips(); track c[0]) { <button type="button" class="btn btn-sm" [class.btn-primary]="chip() === c[0]" [class.btn-outline]="chip() !== c[0]" [attr.data-kind]="c[0]" (click)="pick(c[0])">{{ c[1] }}</button> }
          @if (issueKind() === 'supply') { <a class="btn btn-outline btn-sm" id="invSupplyLink" routerLink="/warehouses/supply">🚚 أسعار ومستخلصات التوريد</a> }
        </div>
      }
      @if (error()) { <div class="err" role="alert" id="invError">{{ error() }}</div> }
      @if (done()) { <div class="ok" role="status" id="invDone" style="background:#e8f5e9;border:1px solid #a5d6a7;padding:8px 12px;border-radius:8px;margin-bottom:10px;">{{ done() }}</div> }

      @switch (tab()) {
        @case ('awaiting') {
          @if (!waiting().length) { <p class="muted" id="awEmpty">مفيش فواتير مستنية استلام. تقدر تستلم من فاتورة مورد أو يدوي.</p> } @else {
            <div class="table-wrap"><table class="table" id="awTable"><thead><tr><th>الفاتورة</th><th>المورد</th><th>التاريخ</th><th>بنود باقية</th><th>الأصناف</th><th></th></tr></thead>
              <tbody>@for (v of waiting(); track v.id) { <tr [attr.data-id]="v.id"><td>{{ v.invoiceNo }}</td><td>{{ v.supplier }}</td><td>{{ v.date | day }}</td><td>{{ v.lines }}</td><td>{{ v.items }}</td><td><button type="button" class="btn btn-primary btn-sm aw-open" (click)="openAwaiting(v.id)">استلم</button></td></tr> }</tbody></table></div>
          }
        }
        @case ('receipt') {
          <div class="card" style="padding:14px;max-width:640px;">
            <h3 style="margin-top:0;">استلام بتكلفة</h3>
            <div class="form-grid" style="display:grid;gap:10px;">
              <label>المخزن <select id="rcLoc" class="input" [(ngModel)]="rc.locationId"><option value="">— اختر —</option>@for (l of locs(); track l.id) { <option [value]="l.id">{{ l.name }}</option> }</select></label>
              <label>الصنف <select id="rcItem" class="input" [(ngModel)]="rc.itemId"><option value="">— اختر —</option>@for (i of items(); track i.id) { <option [value]="i.id">{{ i.code }} {{ i.name }}</option> }</select></label>
              <label>الكمية <input id="rcQty" class="input" inputmode="decimal" [(ngModel)]="rc.qty"></label>
              <label>تكلفة الوحدة <input id="rcCost" class="input" inputmode="decimal" [(ngModel)]="rc.unitCost"></label>
              <label>المورد <input id="rcSup" class="input" [(ngModel)]="rc.supplierName"></label>
              <label>فاتورة المورد (اختياري) <select id="rcInv" class="input" [(ngModel)]="rc.supplierInvoiceId"><option value="">— من غير فاتورة —</option>@for (v of invChoices(); track v.id) { <option [value]="v.id">{{ v.invoiceNo }} — {{ v.supplier }} {{ v.date | day }}</option> }</select></label>
              <label>ملاحظات <input id="rcNotes" class="input" [(ngModel)]="rc.notes"></label>
            </div>
            @if (curCost(rc.itemId); as c) { <p style="font-size:12px;color:#666;">متوسط التكلفة الحالي: {{ c }}</p> }
            @if (can().add) {
              <button type="button" class="btn btn-outline btn-sm" id="rcNewItem" (click)="addingItem = !addingItem">+ صنف جديد</button>
              @if (addingItem) {
                <div class="form-grid" style="display:grid;gap:10px;margin-top:8px;" id="rcNewForm">
                  <label>اسم الصنف <input id="niName" class="input" [(ngModel)]="ni.name"></label>
                  <label>الوحدة <input id="niUnit" class="input" [(ngModel)]="ni.unit"></label>
                  <button type="button" class="btn btn-outline btn-sm" id="niSave" [disabled]="saving()" (click)="saveNewItem()">إضافة الصنف واختياره</button>
                </div>
              }
            }
            <button type="button" class="btn btn-primary" id="rcSave" [disabled]="saving() || !can().add" (click)="saveReceipt()">حفظ الاستلام</button>
          </div>
        }
        @case ('return') {
          <div class="card" style="padding:14px;max-width:900px;">
            <h3 style="margin-top:0;">خروج مرتجع للمورد من المخزن</h3>
            <p style="font-size:12px;color:#666;margin-top:0;">سجّل مستند المرتجع في «المرتجعات» مربوط بالفاتورة، وبعدها خرّج البضاعة من هنا. مينفعش أكتر من المستلم.</p>
            <div class="form-grid" style="display:grid;gap:10px;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));">
              <label>المرتجع <select id="rtSel" class="input" [(ngModel)]="rt.returnId"><option value="">— اختر —</option>@for (v of retChoices(); track v.id) { <option [value]="v.id">{{ v.invoiceNo }} — {{ v.supplier }} {{ v.date | day }}</option> }</select></label>
              <label>الصنف <select id="rtItem" class="input" [(ngModel)]="rt.itemId"><option value="">— اختر —</option>@for (i of items(); track i.id) { <option [value]="i.id">{{ i.code }} {{ i.name }}</option> }</select></label>
              <label>المخزن <select id="rtLoc" class="input" [(ngModel)]="rt.locationId"><option value="">— اختر —</option>@for (l of locs(); track l.id) { <option [value]="l.id">{{ l.name }}</option> }</select></label>
              <label>الكمية <input id="rtQty" class="input" inputmode="decimal" [(ngModel)]="rt.qty"></label>
              <label>ملاحظات <input id="rtNotes" class="input" [(ngModel)]="rt.notes"></label>
            </div>
            <button type="button" class="btn btn-primary" id="rtSave" [disabled]="saving() || !can().add" (click)="saveReturnOut()">خروج من المخزن</button>
          </div>
        }
        @case ('invoice') {
          <div class="card" style="padding:14px;max-width:900px;">
            <h3 style="margin-top:0;">استلام بنود فاتورة مورد في المخزن</h3>
            <p style="font-size:12px;color:#666;margin-top:0;">الكمية والتكلفة بتتاخد من الفاتورة، وكل بند بيتربط بصنف من المخزن (بالكود الداخلي لو متطابق). مينفعش استلام أكتر من كمية البند.</p>
            <div class="form-grid" style="display:grid;gap:10px;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));">
              <label>الفاتورة <select id="ivSel" class="input" [ngModel]="ivId" (ngModelChange)="pickInvoice($event)"><option value="">— اختر —</option>@for (v of invChoices(); track v.id) { <option [value]="v.id">{{ v.invoiceNo }} — {{ v.supplier }} {{ v.date | day }}</option> }</select></label>
              <label>المخزن <select id="ivLoc" class="input" [(ngModel)]="ivLoc"><option value="">— اختر —</option>@for (l of locs(); track l.id) { <option [value]="l.id">{{ l.name }}</option> }</select></label>
              <label>التاريخ <input id="ivDate" class="input" type="date" [(ngModel)]="ivDate" [max]="today"></label>
            </div>
            @if (ivInfo(); as inf) {
              <div class="table-wrap" style="margin-top:10px;"><table class="table" id="ivTable"><thead><tr><th></th><th>البند</th><th>كود داخلي</th><th>كمية الفاتورة</th><th>مستلم</th><th>الباقي</th><th>سعر الوحدة</th><th>الصنف في المخزن</th><th>الكمية المستلمة الآن</th></tr></thead>
                <tbody>@for (l of inf.lines; track l.index) {
                  <tr [attr.data-line]="l.index"><td><input type="checkbox" class="iv-on" [disabled]="!l.qty || !l.unitPrice || l.remaining === '0.00000'" [(ngModel)]="ivRows[l.index].on"></td><td>{{ l.desc }}</td><td>{{ l.internalCode }}</td><td>{{ l.qty }}</td><td>{{ l.received }}</td><td>{{ l.remaining }}</td><td>{{ l.unitPrice | amount }}</td>
                    <td><select class="input iv-item" [(ngModel)]="ivRows[l.index].itemId"><option value="">— اختر —</option>@for (i of items(); track i.id) { <option [value]="i.id">{{ i.code }} {{ i.name }}</option> }</select>@if (!ivRows[l.index].itemId && l.desc && can().add) { <button type="button" class="btn btn-outline btn-sm iv-new" [disabled]="saving()" (click)="itemFromLine(l)">+ صنف من البند</button> }</td>
                    <td><input class="input iv-qty" inputmode="decimal" [(ngModel)]="ivRows[l.index].qty" style="max-width:110px;"></td></tr> }</tbody></table></div>
              <p class="muted" style="font-size:12px;margin:8px 0 4px;">لو فيه نقص أو تالف: قلّل «الكمية المستلمة الآن» للسليم واكتب المشكلة. الباقي يفضل في انتظار الاستلام.</p>
              <label style="display:block;">ملاحظات أو مشاكل <input id="ivNotes" class="input" [(ngModel)]="ivNotes" style="width:100%;"></label>
              <button type="button" class="btn btn-primary" id="ivSave" style="margin-top:10px;" [disabled]="saving() || !can().add || !ivLoc" (click)="saveFromInvoice()">✅ تم الاستلام</button>
            }
          </div>
        }
        @case ('transfer') {
          <div class="card" style="padding:14px;max-width:900px;">
            <h3 style="margin-top:0;">تحويل بين مخزنين بأكتر من صنف</h3>
            <p style="font-size:12px;color:#666;margin-top:0;">مستند واحد بأكتر من صنف: بيتنفّذ كله أو بيترفض كله (الرصيد السالب ممنوع على المخزن المحوَّل منه). التكلفة مابتتغيّرش — الطبقات بتنتقل لمخزن الاستلام بتكلفتها وتاريخها.</p>
            <div class="form-grid" style="display:grid;gap:10px;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));">
              <label>من مخزن <select id="trFrom" class="input" [(ngModel)]="tr.fromLocationId"><option value="">— اختر —</option>@for (l of locs(); track l.id) { <option [value]="l.id">{{ l.name }}</option> }</select></label>
              <label>إلى مخزن <select id="trTo" class="input" [(ngModel)]="tr.toLocationId"><option value="">— اختر —</option>@for (l of locs(); track l.id) { <option [value]="l.id">{{ l.name }}</option> }</select></label>
              <label>التاريخ <input id="trDate" class="input" type="date" [(ngModel)]="tr.date" [max]="today"></label>
              <label>ملاحظات <input id="trNotes" class="input" [(ngModel)]="tr.notes"></label>
            </div>
            <table class="table" id="trLines" style="margin-top:10px;"><thead><tr><th>الصنف</th><th>الكمية</th><th></th></tr></thead><tbody>
              @for (r of trLines; track r; let k = $index) {
                <tr><td><select class="input tr-item" [(ngModel)]="r.itemId"><option value="">— اختر —</option>@for (i of items(); track i.id) { <option [value]="i.id">{{ i.code }} {{ i.name }}</option> }</select></td>
                  <td><input class="input tr-qty" inputmode="decimal" [(ngModel)]="r.qty" style="max-width:120px;"></td>
                  <td><button type="button" class="btn btn-outline btn-sm" (click)="trLines.length > 1 && trLines.splice(k, 1)">✕</button></td></tr> }
            </tbody></table>
            <div class="btn-row" style="gap:6px;margin-top:8px;"><button type="button" class="btn btn-outline btn-sm" id="trAdd" (click)="trLines.push({ itemId: '', qty: '' })">+ صنف</button>
              <button type="button" class="btn btn-primary" id="trSave" [disabled]="saving() || !can().add" (click)="saveTransfer()">تنفيذ التحويل</button></div>
          </div>
        }
        @case ('convert') {
          <div class="card" style="padding:14px;max-width:900px;">
            <h3 style="margin-top:0;">تحويل خامات لصنف</h3>
            <p style="font-size:12px;color:#666;margin-top:0;">الخامات بتتصرف من المخزن بتكلفة أقدم وارد، والصنف الناتج بيدخل بإجمالي تكلفتها (تكلفة الوحدة = الإجمالي ÷ كمية الناتج). العملية كلها بتتم أو بتترفض مرة واحدة، ومفيش قيد محاسبي (مخزون لمخزون).</p>
            <div class="form-grid" style="display:grid;gap:10px;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));">
              <label>مخزن الخامات <select id="cvLoc" class="input" [(ngModel)]="cv.locationId"><option value="">— اختر —</option>@for (l of locs(); track l.id) { <option [value]="l.id">{{ l.name }}</option> }</select></label>
              <label>مخزن الصنف الناتج <select id="cvTo" class="input" [(ngModel)]="cv.toLocationId"><option value="">نفس مخزن الخامات</option>@for (l of locs(); track l.id) { <option [value]="l.id">{{ l.name }}</option> }</select></label>
              <label>الصنف الناتج <select id="cvOut" class="input" [(ngModel)]="cv.outputItemId"><option value="">— اختر —</option>@for (i of items(); track i.id) { <option [value]="i.id">{{ i.code }} {{ i.name }}</option> }</select></label>
              <label>كمية الناتج <input id="cvOutQty" class="input" inputmode="decimal" [(ngModel)]="cv.outputQty"></label>
              <label>التاريخ <input id="cvDate" class="input" type="date" [(ngModel)]="cv.date" [max]="today"></label>
              <label>ملاحظات <input id="cvNotes" class="input" [(ngModel)]="cv.notes"></label>
            </div>
            <h4 style="margin:14px 0 6px;">الخامات المصروفة</h4>
            <table class="table" id="cvInputs"><thead><tr><th>الخامة</th><th>الكمية</th><th></th></tr></thead><tbody>
              @for (r of cvInputs; track r; let k = $index) {
                <tr><td><select class="input cv-item" [(ngModel)]="r.itemId"><option value="">— اختر —</option>@for (i of items(); track i.id) { <option [value]="i.id">{{ i.code }} {{ i.name }}</option> }</select></td>
                  <td><input class="input cv-qty" inputmode="decimal" [(ngModel)]="r.qty" style="max-width:120px;"></td>
                  <td><button type="button" class="btn btn-outline btn-sm" (click)="cvInputs.length > 1 && cvInputs.splice(k, 1)">✕</button></td></tr> }
            </tbody></table>
            <div class="btn-row" style="gap:6px;margin-top:8px;"><button type="button" class="btn btn-outline btn-sm" id="cvAdd" (click)="cvInputs.push({ itemId: '', qty: '' })">+ خامة</button>
              <button type="button" class="btn btn-primary" id="cvSave" [disabled]="saving() || !can().add" (click)="saveConversion()">تنفيذ التحويل</button></div>
          </div>
          <div class="card" style="padding:14px;margin-top:12px;">
            <h3 style="margin-top:0;">دفتر التحويلات</h3>
            @if (!convs().length) { <p class="muted">مفيش تحويلات لسه.</p> } @else {
              <div class="table-wrap"><table class="table" id="cvList"><thead><tr><th>رقم</th><th>التاريخ</th><th>الصنف الناتج</th><th>الكمية</th><th>تكلفة الوحدة</th><th>الخامات</th></tr></thead><tbody>
                @for (c of convs(); track c.id) { <tr><td>{{ c.id }}</td><td>{{ c.date | day }}</td><td>{{ c.outputName }}</td><td>{{ c.qty }}</td><td>{{ c.unitCost | amount }}</td><td>@for (i of c.inputs; track i.itemId) { <div>{{ i.name }} × {{ i.qty }} @ {{ i.unitCost | amount }}</div> }</td></tr> }
              </tbody></table></div> }
          </div>
        }
        @case ('issue') {
          <div class="card" style="padding:14px;max-width:640px;">
            <h3 style="margin-top:0;">صرف (من أقدم وارد)</h3>
            <div class="form-grid" style="display:grid;gap:10px;">
              <label>المخزن <select id="isLoc" class="input" [(ngModel)]="is.locationId"><option value="">— اختر —</option>@for (l of locs(); track l.id) { <option [value]="l.id">{{ l.name }}</option> }</select></label>
              <label>الصنف <select id="isItem" class="input" [(ngModel)]="is.itemId"><option value="">— اختر —</option>@for (i of items(); track i.id) { <option [value]="i.id">{{ i.code }} {{ i.name }}</option> }</select></label>
              <label>الكمية <input id="isQty" class="input" inputmode="decimal" [(ngModel)]="is.qty"></label>
              @if (show('sub')) { <label>مقاول باطن (اختياري — بيتخصم من مستحقه) <select id="isSub" class="input" [(ngModel)]="is.subcontractorId"><option value="">— بدون —</option>@for (s of subs(); track s.id) { <option [value]="s.id">{{ s.name }}</option> }</select></label> }
              <label>المشروع <select id="isProject" class="input" [(ngModel)]="is.projectId"><option value="">— بدون —</option>@for (p of projects(); track p.id) { <option [value]="p.id">{{ p.name }}</option> }</select></label>
              <label>بند الأعمال <input id="isWork" class="input" maxlength="200" placeholder="مثال: خرسانة الأساسات" [(ngModel)]="is.workItem"></label>
              @if (show('supply')) { <label>توريد لعميل (اختياري — بيتحسب في مستخلص توريد) <select id="isSupplyCust" class="input" [(ngModel)]="is.supplyCustomerId"><option value="">— مش توريد —</option>@for (c of customers(); track c.id) { <option [value]="c.id">{{ c.name }}</option> }</select></label> }
              @if (is.supplyCustomerId) {
                <label>رقم السيارة <input id="isVehicle" class="input" maxlength="60" [(ngModel)]="is.vehicleNo"></label>
                <label>مقاول النقل <input id="isHaulier" class="input" maxlength="200" [(ngModel)]="is.haulier"></label>
                <label>التكعيب <input id="isCubic" class="input" inputmode="decimal" [(ngModel)]="is.cubic"></label>
                <label>عدد النقلات <input id="isTrips" class="input" inputmode="decimal" [(ngModel)]="is.trips"></label>
                <label>سعر العميل (فاضي = من أسعار التوريد) <input id="isClientPrice" class="input" inputmode="decimal" [(ngModel)]="is.clientPrice"></label>
                <label>أجرة النقل (اختياري) <input id="isHaulFee" class="input" inputmode="decimal" [(ngModel)]="is.haulFee"></label>
              }
              <label>ملاحظات <input id="isNotes" class="input" [(ngModel)]="is.notes"></label>
            </div>
            @if (available(); as a) { <p style="font-size:13px;font-weight:700;" id="isAvail">المتاح في المخزن: {{ a }}</p> }
            @if (curCost(is.itemId); as c) { <p style="font-size:12px;color:#666;">تكلفة الوحدة وقت الصرف: {{ c }}</p> }
            <button type="button" class="btn btn-primary" id="isSave" [disabled]="saving() || !can().add" (click)="saveIssue()">حفظ الصرف</button>
          </div>
        }
        @case ('valuation') {
          <div class="filters no-print" style="display:flex;gap:10px;flex-wrap:wrap;align-items:flex-end;margin-bottom:12px;">
            <label style="font-size:13px;">المخزن <select id="vlLoc" class="input" [(ngModel)]="vlLoc"><option value="">كل المخازن</option>@for (l of locs(); track l.id) { <option [value]="l.id">{{ l.name }}</option> }</select></label>
            <label style="font-size:13px;">لحد تاريخ <input id="vlAsOf" class="input" type="date" [(ngModel)]="vlAsOf" [max]="today" /></label>
            <button type="button" class="btn btn-primary btn-sm" id="vlApply" (click)="loadValuation()">تطبيق</button>
            <app-page-tools table="#invValTable" title="تقييم المخزون" file="تقييم-المخزون.xlsx" />
          </div>
          @if (val(); as v) {
            <p id="vlTotal" style="font-weight:700;">إجمالي القيمة: {{ v.totals.value | amount }} · أصناف: {{ v.totals.items }} @if (v.totals.withoutCost) { · بدون تكلفة: {{ v.totals.withoutCost }} }@if (v.totals.estimatedCost) { · تكلفة تقديرية: {{ v.totals.estimatedCost }} }</p>
            <p style="font-size:12px;color:#666;">{{ v.note }} (بتاريخ {{ v.asOf }})</p>
            <div class="table-wrap"><table class="data-table" id="invValTable"><thead><tr><th>الكود</th><th>الصنف</th><th>الوحدة</th><th>الكمية</th><th>متوسط التكلفة</th><th>القيمة</th><th class="no-print"></th></tr></thead>
              <tbody>@for (r of v.rows; track r.itemId) { <tr [class.row-warn]="r.noCost || r.costEstimated"><td>{{ r.code }}</td><td>{{ r.name }}</td><td>{{ r.unit }}</td><td>{{ r.qty }}</td><td>{{ r.avgCost | amount }}</td><td>{{ r.value | amount }}</td><td class="no-print"><button type="button" class="btn btn-outline btn-sm vl-layers" (click)="loadLayers(r.itemId)">طبقات التكلفة</button></td></tr> } @empty { <tr><td colspan="7">مفيش رصيد</td></tr> }</tbody></table></div>
            @if (lay(); as ly) {
              <div class="card" id="vlLayers" style="padding:12px;margin-top:12px;">
                <h4 style="margin:0 0 6px;">طبقات التكلفة — {{ ly.code }} {{ ly.name }} (لحد {{ ly.asOf }})</h4>
                <p id="vlLayersTotal" style="font-weight:700;margin:4px 0;">الكمية: {{ ly.totals.qty }} · القيمة: {{ ly.totals.value | amount }} · متوسط التكلفة: {{ ly.totals.avgCost | amount }} · طبقات: {{ ly.totals.layers }}</p>
                <p style="font-size:12px;color:#666;margin:4px 0;">{{ ly.note }}</p>
                <div class="table-wrap"><table class="data-table" id="vlLayersTable"><thead><tr><th>تاريخ الوارد</th><th>المخزن</th><th>الكمية</th><th>تكلفة الوحدة</th><th>القيمة</th></tr></thead>
                  <tbody>@for (l of ly.rows; track $index) { <tr [class.row-warn]="l.estimated"><td>{{ l.date | day }}</td><td>{{ l.locationName }}</td><td>{{ l.qty }}</td><td>{{ l.unitCost | amount }}@if (l.estimated) { (تقديرية) }</td><td>{{ l.value | amount }}</td></tr> } @empty { <tr><td colspan="5">مفيش طبقات</td></tr> }</tbody></table></div>
                <button type="button" class="btn btn-outline btn-sm" id="vlLayersClose" (click)="lay.set(null)">إخفاء</button>
              </div>
            }
          }
        }
        @case ('counts') {
          @if (!cur()) {
            <div style="display:flex;gap:8px;align-items:flex-end;margin-bottom:12px;flex-wrap:wrap;" class="no-print">
              <label style="font-size:13px;">مخزن الجرد <select id="scLoc" class="input" [(ngModel)]="scLoc"><option value="">— اختر —</option>@for (l of locs(); track l.id) { <option [value]="l.id">{{ l.name }}</option> }</select></label>
              <button type="button" class="btn btn-primary btn-sm" id="scNew" [disabled]="!scLoc || saving() || !can().add" (click)="step.push(() => newCount())">+ جرد جديد</button>
            </div>
            <div class="table-wrap"><table class="data-table" id="scList"><thead><tr><th>الرقم</th><th>المخزن</th><th>التاريخ</th><th>الحالة</th><th>أصناف</th><th></th></tr></thead>
              <tbody>@for (c of counts(); track c.id) { <tr><td>{{ c.code }}</td><td>{{ c.locationName }}</td><td>{{ c.date | day }}</td><td>{{ cs(c.status) }}</td><td>{{ c.counted }}/{{ c.lines }}</td><td><button type="button" class="btn btn-outline btn-sm sc-open" [attr.data-id]="c.id" (click)="step.push(() => openCount(c.id))">فتح</button></td></tr> } @empty { <tr><td colspan="6">مفيش جرد</td></tr> }</tbody></table></div>
          } @else {
            @if (cur(); as c) {
              <h3 id="scTitle">{{ c.code }} — {{ c.locationName }} ({{ cs(c.status) }})</h3>
              <p style="font-size:12px;color:#666;">الكمية الدفترية متثبتة وقت إنشاء الجرد · فروق: {{ c.totals.withVariance }} · قيمة الفروق: {{ c.totals.varianceValue | amount }}</p>
              <div class="table-wrap"><table class="data-table" id="scLines"><thead><tr><th>الكود</th><th>الصنف</th><th>الدفتري</th><th>الفعلي</th><th>الفرق</th><th>قيمة الفرق</th><th>التسوية</th></tr></thead>
                <tbody>@for (l of c.lines; track l.id) { <tr><td>{{ l.code }}</td><td>{{ l.name }}</td><td>{{ l.systemQty }}</td>
                  <td>@if (c.status === 'draft' && can().edit) { <input class="input sc-counted" [attr.data-item]="l.itemId" style="width:90px;" inputmode="decimal" [ngModel]="edit[l.itemId] ?? l.countedQty ?? ''" (ngModelChange)="edit[l.itemId] = $event"> } @else { {{ l.countedQty ?? '—' }} }</td>
                  <td>{{ l.variance ?? '—' }}</td><td>{{ l.varianceValue ?? '—' }}</td><td>{{ l.adjustmentStatus ? adjLabel(l.adjustmentStatus) : '' }}</td></tr> }</tbody></table></div>
              @if (c.status === 'draft' && can().edit) {
                <div style="display:flex;gap:8px;margin-top:10px;flex-wrap:wrap;" class="no-print">
                  <select id="scAddItem" class="input" [(ngModel)]="scAdd"><option value="">+ صنف رصيده صفر</option>@for (i of items(); track i.id) { <option [value]="i.id">{{ i.code }} {{ i.name }}</option> }</select>
                  <button type="button" class="btn btn-outline btn-sm" id="scAddBtn" [disabled]="!scAdd" (click)="addLine()">إضافة</button>
                  <button type="button" class="btn btn-outline btn-sm" id="scSave" [disabled]="saving()" (click)="saveLines()">حفظ الكميات</button>
                  <button type="button" class="btn btn-primary btn-sm" id="scSubmit" [disabled]="saving()" (click)="submitCount()">إرسال الفروق للاعتماد</button>
                  <input id="scReason" class="input" placeholder="سبب الإلغاء" [(ngModel)]="cancelReason" style="width:160px;">
                  <button type="button" class="btn btn-outline btn-sm" id="scCancel" [disabled]="saving() || cancelReason.trim().length < 3" (click)="cancelCount()">إلغاء الجرد</button>
                </div>
              }
              @if (c.status === 'submitted') { <p style="margin-top:10px;"><a routerLink="/warehouses">التسويات الناتجة في تبويب «التسويات» بالمخازن</a></p> }
            }
          }
        }
      }
    </div>`,
})
export class InventoryPage implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly toast = new LegacyToast();
  readonly tabs: [Tab, string][] = [['receipt', 'استلام'], ['invoice', 'استلام من فاتورة'], ['return', 'مرتجع لمورد'], ['convert', 'تحويل خامات'], ['transfer', 'تحويل بين المخازن'], ['issue', 'صرف'], ['valuation', 'التقييم'], ['counts', 'الجرد']];
  readonly tab = signal<Tab>('receipt');
  /** فاضي = الصفحة الكاملة؛ غير كده = قايمة زرار واحد جوه شاشة المخازن */
  readonly panel = input<InvPanel | ''>('');
  readonly warehouse = input('');
  readonly saved = output<void>();
  readonly fillAll = input(false);
  readonly issueKind = signal<IssueKind>('all');
  readonly chips = computed(() => { const p = this.panel(); return p ? PANELS[p] : []; });
  readonly chip = computed(() => (this.tab() === 'issue' ? this.issueKind() : this.tab()));
  show(k: IssueKind) { return this.issueKind() === 'all' || this.issueKind() === k; }
  pick(kind: string) {
    if (kind === 'awaiting' || kind === 'receipt' || kind === 'invoice' || kind === 'return') { this.issueKind.set('all'); this.setTab(kind); return; }
    this.is = { ...this.is, subcontractorId: '', supplyCustomerId: '', vehicleNo: '', haulier: '', cubic: '', trips: '', clientPrice: '', haulFee: '' };
    this.issueKind.set(kind as IssueKind); this.setTab('issue');
  }
  private openPanel(p: InvPanel) {
    const w = this.warehouse();
    this.rc.locationId = w; this.ivLoc = w; this.is.locationId = w; this.tr.fromLocationId = w; this.cv.locationId = w; this.scLoc = w; this.rt.locationId = w;
    if (p === 'receive') this.setTab('awaiting'); else if (p === 'issue') this.pick('project'); else this.setTab(p === 'count' ? 'counts' : p);
  }
  readonly error = signal('');
  readonly done = signal('');
  readonly saving = signal(false);
  readonly opts = signal<P>(null);
  readonly items = computed<P[]>(() => this.opts()?.items ?? []);
  readonly locs = computed<P[]>(() => this.opts()?.locations ?? []);
  readonly projects = computed<P[]>(() => this.opts()?.projects ?? []);
  readonly customers = computed<P[]>(() => this.opts()?.customers ?? []);
  readonly subs = computed<P[]>(() => this.opts()?.subcontractors ?? []);
  readonly can = computed<{ add: boolean; edit: boolean }>(() => this.opts()?.can ?? { add: false, edit: false });
  readonly val = signal<P>(null);
  readonly counts = signal<P[]>([]);
  readonly cur = signal<P>(null);
  readonly step = backStep(() => ({ cur: this.cur()?.id ?? '' }), (s) => { if (s.cur) { this.tab.set('counts'); void this.openCount(s.cur); } else { this.cur.set(null); void this.loadCounts(); } });
  readonly convs = signal<P[]>([]);
  tr: P = { fromLocationId: '', toLocationId: '', date: '', notes: '' };
  trLines: { itemId: string; qty: string }[] = [{ itemId: '', qty: '' }];
  saveTransfer() {
    return this.run(async () => {
      const lines = this.trLines.filter((r) => r.itemId || r.qty.trim()).map((r) => ({ itemId: r.itemId, qty: r.qty.trim() }));
      if (!this.tr.fromLocationId || !this.tr.toLocationId) throw new Error('اختار المخزن المحوَّل منه وإليه');
      if (!lines.length || lines.some((r) => !r.itemId || !r.qty)) throw new Error('كمّل الصنف والكمية في كل سطر');
      const r = await this.post<P>('/api/v1/inventory/transfers', this.clean({ ...this.tr, lines }));
      this.done.set(`اتنفّذ التحويل ${r.id} — ${r.count} صنف`);
      this.trLines = [{ itemId: '', qty: '' }]; this.tr = { ...this.tr, notes: '' };
      await this.loadOpts();
    }, 'تعذّر إنشاء التحويل');
  }
  readonly lay = signal<P>(null);
  private laySeq = 0;
  async loadLayers(itemId: string) {
    const my = ++this.laySeq; // رد متأخر من فلتر سابق مايكتبش فوق الأحدث
    this.error.set('');
    try { const d = await firstValueFrom(this.http.get<P>('/api/v1/inventory/layers', { params: new HttpParams({ fromObject: { itemId, ...(this.vlLoc ? { locationId: this.vlLoc } : {}), ...(this.vlAsOf ? { asOf: this.vlAsOf } : {}) } }) })); if (my === this.laySeq) this.lay.set(d); } catch (e) { if (my === this.laySeq) this.error.set(errorMessage(e, 'تعذر تحميل الطبقات')); }
  }
  cv: P = { locationId: '', toLocationId: '', outputItemId: '', outputQty: '', date: '', notes: '' };
  cvInputs: { itemId: string; qty: string }[] = [{ itemId: '', qty: '' }];
  async loadConvs() { try { this.convs.set((await firstValueFrom(this.http.get<P>('/api/v1/inventory/conversions'))).rows ?? []); } catch (e) { this.error.set(errorMessage(e, 'تعذر تحميل التحويلات')); } }
  saveConversion() {
    return this.run(async () => {
      const inputs = this.cvInputs.filter((r) => r.itemId || r.qty.trim()).map((r) => ({ itemId: r.itemId, qty: r.qty.trim() }));
      if (!inputs.length || inputs.some((r) => !r.itemId || !r.qty)) throw new Error('كمّل الخامة والكمية في كل سطر');
      const r = await this.post<P>('/api/v1/inventory/conversions', this.clean({ ...this.cv, inputs }));
      this.done.set(`اتنفّذ التحويل ${r.id} — إجمالي التكلفة ${r.totalCost} · تكلفة وحدة الناتج ${r.unitCost}`);
      this.cv = { ...this.cv, outputQty: '', notes: '' }; this.cvInputs = [{ itemId: '', qty: '' }];
      await this.loadOpts(); await this.loadConvs();
    }, 'تعذّر تنفيذ التحويل');
  }
  readonly invChoices = signal<P[]>([]);
  readonly ivInfo = signal<P>(null);
  readonly retChoices = signal<P[]>([]);
  rt: P = { returnId: '', itemId: '', locationId: '', qty: '', notes: '' };
  ivId = ''; ivLoc = ''; ivDate = ''; ivRows: Record<number, { on: boolean; itemId: string; qty: string }> = {};
  rc: P = { itemId: '', locationId: '', qty: '', unitCost: '', supplierName: '', supplierInvoiceId: '', notes: '' };
  is: P = { itemId: '', locationId: '', qty: '', subcontractorId: '', projectId: '', workItem: '', notes: '', supplyCustomerId: '', vehicleNo: '', haulier: '', cubic: '', trips: '', clientPrice: '', haulFee: '' };
  vlLoc = ''; vlAsOf = ''; readonly today = new Date().toISOString().slice(0, 10); scLoc = ''; scAdd = ''; cancelReason = '';
  edit: Record<string, string> = {};

  private post<T>(url: string, body: P) { return firstValueFrom(this.http.post<T>(url, body, { headers: new HttpHeaders({ 'Idempotency-Key': `inv-${crypto.randomUUID()}` }) })); }
  cs = (s: string) => COUNT_STATUS[s] ?? s;
  adjLabel = (s: string) => ADJ_STATUS[s] ?? s;
  curCost(id: string) { const i = this.items().find((x) => x.id === id); return i ? (i.avgCost || i.lastCost || '') : ''; }

  private readonly route = inject(ActivatedRoute);
  async ngOnInit() {
    // القايمة بتتفتح على نوعها من أول لحظة، عشان اختيار المستخدم مايتمسحش لما البيانات توصل
    const panel = this.panel();
    if (panel) this.openPanel(panel);
    if (panel === 'receive') void this.loadAwaiting();
    await this.loadOpts();
    void this.loadBalances();
    try { const c = await firstValueFrom(this.http.get<P>('/api/v1/inventory/invoices')); this.invChoices.set(c.rows ?? []); this.retChoices.set(c.returns ?? []); } catch { /* القايمة اختيارية */ }
    if (panel) return;
    const inv = this.route.snapshot.queryParamMap.get('invoice');
    if (inv) { this.tab.set('invoice'); await this.pickInvoice(inv); }
    if (this.route.snapshot.queryParamMap.get('tab') === 'convert') this.setTab('convert');
    if (this.route.snapshot.queryParamMap.get('tab') === 'transfer') this.setTab('transfer');
    if (this.route.snapshot.queryParamMap.get('tab') === 'issue') { if (this.route.snapshot.queryParamMap.get('kind') === 'supply') this.issueKind.set('supply'); this.setTab('issue'); }
    if (this.route.snapshot.queryParamMap.get('tab') === 'valuation') this.setTab('valuation');
  }
  ivNotes = '';
  readonly waiting = signal<{ id: string; invoiceNo: string; date: string; supplier: string; lines: number; items: string }[]>([]);
  private async loadAwaiting() { try { this.waiting.set((await firstValueFrom(this.http.get<P>('/api/v1/inventory/awaiting'))).rows ?? []); } catch { /* القايمة بس */ } }
  async openAwaiting(id: string) { this.setTab('invoice'); await this.pickInvoice(id); }
  async pickInvoice(id: string) {
    this.ivId = id; this.ivInfo.set(null); this.ivRows = {}; this.error.set('');
    if (!id) return;
    try {
      const inf = await firstValueFrom(this.http.get<P>(`/api/v1/inventory/invoice-lines/${encodeURIComponent(id)}`));
      for (const l of inf.lines) this.ivRows[l.index] = { on: !!l.qty && !!l.unitPrice && l.remaining !== '0.00000' && !!l.suggestedItemId, itemId: l.suggestedItemId, qty: l.remaining ? l.remaining.replace(/\.?0+$/, '') : '' };
      this.ivInfo.set(inf);
    } catch (e) { this.error.set(errorMessage(e, 'تعذّر تحميل بنود الفاتورة')); }
  }
  saveReturnOut() {
    return this.run(async () => {
      const r = await this.post<P>('/api/v1/inventory/supplier-returns', this.clean(this.rt));
      this.done.set(`خرج المرتجع من المخزن بالحركة ${r.id}`);
      this.rt = { ...this.rt, qty: '', notes: '' };
      await this.loadOpts();
    }, 'تعذّر خروج المرتجع');
  }
  saveFromInvoice() {
    return this.run(async () => {
      const lines = Object.entries(this.ivRows).filter(([, r]) => r.on).map(([i, r]) => ({ index: Number(i), itemId: r.itemId, ...(r.qty.trim() ? { qty: r.qty.trim() } : {}) }));
      if (!lines.length) throw new Error('حدّد بند واحد على الأقل');
      if (lines.some((l) => !l.itemId)) throw new Error('اختار الصنف لكل بند محدد');
      const r = await this.post<P>('/api/v1/inventory/receipts/from-invoice', { invoiceId: this.ivId, locationId: this.ivLoc, ...(this.ivDate ? { date: this.ivDate } : {}), lines, ...(this.ivNotes.trim() ? { notes: this.ivNotes.trim() } : {}) });
      this.ivNotes = '';
      void this.loadAwaiting();
      this.done.set(`اتسجل استلام ${r.movements.length} بند من الفاتورة`);
      await this.pickInvoice(this.ivId);
      await this.loadOpts();
    }, 'تعذّر الاستلام من الفاتورة');
  }
  /** «انقل الأرصدة»: كل أرصدة المخزن المصدر بنود جاهزة */
  private fillTransfer() {
    const rows = this.balances().flatMap((i) => i.balances.filter((b) => b.locationId === this.tr.fromLocationId && Number(b.balance) > 0).map((b) => ({ itemId: i.id, qty: String(b.balance) })));
    if (rows.length) { this.trLines = rows; this.cdr.markForCheck(); } // الصفحة zoneless: البنود حقل عادي
  }
  private readonly cdr = inject(ChangeDetectorRef);
  addingItem = false;
  ni = { name: '', unit: 'قطعة' };
  private readonly balances = signal<{ id: string; balances: { locationId: string; balance: string | number }[] }[]>([]);
  private async loadBalances() { try { this.balances.set((await firstValueFrom(this.http.get<P>('/api/v1/warehouses'))).items ?? []); if (this.fillAll()) this.fillTransfer(); } catch { /* للعرض بس */ } }
  /** رصيد الصنف المختار في المخزن المختار، زي ما السيرفر بيرجّعه */
  available(): string { const b = this.balances().find((x) => x.id === this.is.itemId)?.balances.find((x) => x.locationId === this.is.locationId); return b ? String(b.balance) : ''; }
  private async createItem(name: string, unit: string, code?: string): Promise<string> {
    const r = await firstValueFrom(this.http.post<P>('/api/v1/warehouses/items', this.clean({ name, unit, code: code ?? '' })));
    await this.loadOpts();
    return r.id;
  }
  saveNewItem() {
    return this.run(async () => {
      if (!this.ni.name.trim()) throw new Error('اسم الصنف مطلوب');
      this.rc = { ...this.rc, itemId: await this.createItem(this.ni.name, this.ni.unit) };
      this.ni = { name: '', unit: 'قطعة' }; this.addingItem = false;
      this.done.set('اتضاف الصنف واتحدد');
    }, 'تعذّر إضافة الصنف');
  }
  itemFromLine(l: P) {
    return this.run(async () => {
      this.ivRows[l.index].itemId = await this.createItem(l.desc, 'قطعة', l.internalCode);
      this.ivRows[l.index].on = !!l.qty && !!l.unitPrice && l.remaining !== '0.00000';
      this.done.set('اتضاف الصنف من بند الفاتورة');
    }, 'تعذّر إضافة الصنف');
  }
  async loadOpts() { try { this.opts.set(await firstValueFrom(this.http.get<P>('/api/v1/inventory/options'))); } catch (e) { this.error.set(errorMessage(e, 'تعذر التحميل')); } }
  setTab(t: Tab) { this.tab.set(t); this.error.set(''); this.done.set(''); if (t === 'valuation') void this.loadValuation(); if (t === 'convert') void this.loadConvs(); if (t === 'counts') void this.loadCounts(); }
  private valSeq = 0;
  async loadValuation() {
    const my = ++this.valSeq; // رد متأخر من فلتر سابق مايكتبش فوق الأحدث
    this.lay.set(null); this.laySeq++; // وطبقات الفلتر السابق ماتظهرش بعد قفلها
    this.error.set('');
    try { const d = await firstValueFrom(this.http.get<P>('/api/v1/inventory/valuation', { params: new HttpParams({ fromObject: { ...(this.vlLoc ? { locationId: this.vlLoc } : {}), ...(this.vlAsOf ? { asOf: this.vlAsOf } : {}) } }) })); if (my === this.valSeq) this.val.set(d); } catch (e) { if (my === this.valSeq) this.error.set(errorMessage(e, 'تعذر التحميل')); }
  }
  async loadCounts() { try { this.counts.set(await firstValueFrom(this.http.get<P[]>('/api/v1/inventory/counts'))); } catch (e) { this.error.set(errorMessage(e, 'تعذر التحميل')); } }

  private async run(fn: () => Promise<void>, fail: string) {
    this.error.set(''); this.done.set(''); this.saving.set(true);
    try { await fn(); this.saved.emit(); void this.loadBalances(); } catch (e) { const m = errorMessage(e, fail); this.error.set(m); this.toast.show(m); } finally { this.saving.set(false); }
  }
  private clean(o: P) { const r: P = {}; for (const k of Object.keys(o)) { const v = typeof o[k] === 'string' ? o[k].trim() : o[k]; if (v !== '') r[k] = v; } return r; }
  saveReceipt() {
    return this.run(async () => {
      const r = await this.post<P>('/api/v1/inventory/receipts', this.clean(this.rc));
      this.done.set(`اتسجل الاستلام ${r.id} — متوسط التكلفة الجديد ${r.avgCost}`);
      this.rc = { ...this.rc, qty: '', unitCost: '', supplierInvoiceId: '', notes: '' };
      await this.loadOpts();
    }, 'تعذّر حفظ الاستلام');
  }
  saveIssue() {
    return this.run(async () => {
      const r = await this.post<P>('/api/v1/inventory/issues', this.clean(this.is));
      this.done.set(`اتسجل الصرف ${r.id} — تكلفة الوحدة ${r.unitCost} · القيمة ${r.value}`);
      this.is = { ...this.is, qty: '', notes: '' };
      await this.loadOpts();
    }, 'تعذّر حفظ الصرف');
  }
  newCount() { return this.run(async () => { const c = await this.post<P>('/api/v1/inventory/counts', { locationId: this.scLoc }); this.edit = {}; this.cur.set(c); }, 'تعذّر إنشاء الجرد'); }
  async openCount(id: string) { this.edit = {}; this.error.set(''); try { this.cur.set(await firstValueFrom(this.http.get<P>(`/api/v1/inventory/counts/${id}`))); } catch (e) { this.error.set(errorMessage(e, 'تعذر الفتح')); } }
  private async reload() { this.edit = {}; this.cur.set(await firstValueFrom(this.http.get<P>(`/api/v1/inventory/counts/${this.cur().id}`))); }
  saveLines() {
    return this.run(async () => {
      const lines = Object.entries(this.edit).filter(([, v]) => String(v).trim() !== '').map(([itemId, v]) => ({ itemId, countedQty: String(v).trim() }));
      if (lines.length) await this.post(`/api/v1/inventory/counts/${this.cur().id}/lines`, { rev: this.cur().rev, lines });
      await this.reload(); this.done.set('اتحفظت الكميات');
    }, 'تعذّر حفظ الكميات');
  }
  addLine() { return this.run(async () => { await this.post(`/api/v1/inventory/counts/${this.cur().id}/add-line`, { rev: this.cur().rev, itemId: this.scAdd }); this.scAdd = ''; await this.reload(); }, 'تعذّرت الإضافة'); }
  submitCount() {
    return this.run(async () => {
      const lines = Object.entries(this.edit).filter(([, v]) => String(v).trim() !== '').map(([itemId, v]) => ({ itemId, countedQty: String(v).trim() }));
      if (lines.length) { await this.post(`/api/v1/inventory/counts/${this.cur().id}/lines`, { rev: this.cur().rev, lines }); await this.reload(); }
      await this.post(`/api/v1/inventory/counts/${this.cur().id}/submit`, { rev: this.cur().rev });
      await this.reload(); this.done.set('اتبعتت فروق الجرد كتسويات للاعتماد');
    }, 'تعذّر الإرسال');
  }
  cancelCount() {
    return this.run(async () => { await this.post(`/api/v1/inventory/counts/${this.cur().id}/cancel`, { rev: this.cur().rev, reason: this.cancelReason.trim() }); this.cancelReason = ''; await this.reload(); }, 'تعذّر الإلغاء');
  }
}
