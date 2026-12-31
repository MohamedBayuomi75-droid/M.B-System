import { HttpClient, HttpHeaders } from '@angular/common/http';
import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { firstValueFrom } from 'rxjs';
import { DuesMonth, DuesMonthMove, DuesMonthRow, loadDuesMonth, monthName, peopleCount, PERSON_KINDS, personKey, personKind, shiftMonth } from '../core/dues-month';
import { fmtDate } from '../core/legacy-format';
import { formatMoney, formatQty } from '../core/money';
import { amountOf, cash, exact, rounded, typed } from '../core/pay-check';
import { searchKey } from '../core/search-key';
import { errorMessage, SessionService } from '../core/session.service';
import { AttachmentsPanelComponent } from './attachments-panel.component';
import type { ToolsSpec } from './client-tools';
import { DuesAddComponent } from './dues-add.component';
import { PayPeopleComponent } from './pay-people.component';
import { PAY_CARDS, PAY_STYLES } from './pay-styles';

type State = 'left' | 'done' | 'all';

/**
 * «مستحقات الشهر»: كل اللي ليهم فلوس عن شهر واحد (موظفين وعمال ومشرفين وسواقين ومعدات مؤجرة) في جدول واحد، والدفع لأكتر من شخص مرة واحدة.
 * الباقي = باقي سابق + المستحق + البدلات − السلف − الخصم − المدفوع، والحساب كله من السيرفر.
 * السلفة بتفضل مفتوحة لحد ما تتخصم وقت الدفع بالمبلغ المكتوب، فاللي سلفته مغطّية مستحقه بيفضل ظاهر عشان يتسوّى (من غير فلوس).
 */
@Component({
  selector: 'app-dues-month',
  imports: [FormsModule, PayPeopleComponent, DuesAddComponent, AttachmentsPanelComponent],
  styles: [PAY_STYLES, PAY_CARDS, `
    :host { display: block; }
    .dm-top { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 12px; margin-bottom: 12px; }
    .dm-month { display: inline-flex; align-items: center; border: 1px solid #d8cdaf; border-radius: 14px; background: #fff; overflow: hidden; }
    .dm-month b { min-width: 150px; text-align: center; font-size: 17px; }
    .dm-month button { width: 44px; height: 44px; border: 0; background: none; font-size: 22px; line-height: 1; color: #7a5a12; cursor: pointer; }
    .dm-month button:hover:not(:disabled) { background: #faf5e6; }
    .dm-month button:disabled { color: #cfc6ae; cursor: default; }
    .dm-seg { display: inline-flex; gap: 4px; padding: 4px; border: 1px solid #d8cdaf; border-radius: 14px; background: #f3ecd8; }
    .dm-seg button { min-height: 36px; padding: 0 18px; border: 0; border-radius: 10px; background: none; font: inherit; font-size: 14px; font-weight: 700; color: #57513f; cursor: pointer; }
    .dm-seg button[aria-selected='true'] { background: #a34c2c; color: #fff; }
    .dm-seg span { opacity: .75; font-weight: 600; }
    .dm-done { margin: 0 0 12px; padding: 10px 14px; border-radius: 10px; background: #eaf5ec; color: #1d6b34; font-weight: 700; }
    .dm-lock { margin: 0 0 12px; padding: 10px 14px; border-radius: 10px; background: #fdf3dc; color: #6a4a00; }
    .dm-kinds { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 12px; } .dm-kinds .btn-primary { background: #2b2620 !important; border-color: #2b2620 !important; color: #fff !important; }
    .dm-n { opacity: .7; font-weight: 600; margin-inline-start: 2px; }
    .dm-flt { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; margin-bottom: 14px; }
    .dm-flt label { display: grid; gap: 5px; align-content: start; font-size: 12.5px; font-weight: 700; color: #57513f; }
    .dm-flt .input { width: 100%; box-sizing: border-box; }
    @media screen and (max-width: 820px) { .dm-cur { display: none; } } /* المليونات تفضل جوه الكارت على التابلت والموبايل */
    .dm-num { font-variant-numeric: tabular-nums; white-space: nowrap; }
    .dm-ck { width: 40px; text-align: center; }
    .dm-ck input { width: 19px; height: 19px; accent-color: #8a6a1c; cursor: pointer; }
    .dm-link { appearance: none; border: 0; background: none; padding: 0; font: inherit; color: inherit; cursor: pointer; text-align: start; }
    .dm-link:hover strong { text-decoration: underline; text-underline-offset: 3px; }
    .dm-name small, .dm-pay small { display: block; margin-top: 2px; font-size: 11.5px; color: #6b6555; font-weight: 500; white-space: nowrap; }
    .dm-pay .input { width: 112px; height: 38px; min-height: 0; box-sizing: border-box; font-weight: 700; font-variant-numeric: tabular-nums; }
    .dm-act .btn { white-space: nowrap; font-size: 12px; }
    .dm-minus { color: #8e2626 !important; }
    .dm-off strong { text-decoration: line-through; } .dm-off td { color: #8a836f; } .dm-why { font-size: 12.5px; color: #8e2626; }
    .dm-line { margin: 0 0 12px; font-size: 14px; } .dm-h { margin: 16px 0 8px; font-size: 14.5px; }
    .dm-empty { padding: 44px 20px; border: 1px dashed #cdbf98; border-radius: 16px; text-align: center; color: #57513f; background: #fffdf8; }
    .dm-bar { position: fixed; bottom: 18px; left: 50%; transform: translateX(-50%); z-index: 40; display: flex; align-items: center; gap: 12px; max-width: calc(100vw - 24px); box-sizing: border-box; padding: 10px 14px 10px 10px; border-radius: 18px; background: #2b2620; color: #fff; font-size: 15px; box-shadow: 0 14px 34px rgba(43, 38, 32, .35); }
    .dm-bar b { font-variant-numeric: tabular-nums; color: #f3dda0; } .dm-bar span { padding-inline: 8px; white-space: nowrap; }
    .dm-bar .btn { min-height: 42px; padding: 0 20px; border-radius: 12px; font-weight: 700; white-space: nowrap; }
    .dm-bar .btn-outline { border: 1px solid #6b6048 !important; background: none !important; color: #fff !important; }
    .dm-bar .btn-gold { border: 0; background: #e0b84c; color: #2b2620; } .dm-bar .btn-gold:hover { background: #ecc862; }
    .dm-room { height: 84px; }
    #dmTable tr.dm-on td { background: #f5ebc8 !important; }
    #dmLog td small, #dmMoves td small, #dmTable .dm-left small { font-size: 11.5px; color: #6b6555; font-weight: 500; } .dm-more { display: block; } #dmTable .dm-left small { display: block; white-space: normal; }
    @media screen and (max-width: 1000px) {
      #dmTable tr.dm-on { background: #f5ebc8; border-color: #b08a2e; }
      #dmTable tr:not(.dm-on) td.dm-pay { display: none; } #dmTable td.dm-left { flex-wrap: wrap; } #dmTable td.dm-left small { width: 100%; } #dmTable td.dm-pay { flex-wrap: wrap; } #dmTable td.dm-pay .input { width: 150px; height: 44px; } #dmTable td.dm-pay small { width: 100%; }
    }
    @media (max-width: 900px) { .dm-flt { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
    @media (max-width: 640px) {
      .dm-month { width: 100%; justify-content: space-between; } .dm-seg { width: 100%; box-sizing: border-box; } .dm-seg button { flex: 1; padding: 0 8px; }
      .dm-bar { left: 12px; right: 12px; transform: none; flex-wrap: wrap; justify-content: center; } .dm-bar .btn { flex: 1; } .dm-bar span { width: 100%; text-align: center; } .dm-room { height: 140px; }
    }
  `],
  template: `
    <div class="dm-top no-print">
      <div class="dm-month" role="group" aria-label="الشهر">
        <button type="button" id="dmPrev" aria-label="الشهر السابق" (click)="go(-1)">›</button>
        <b id="dmMonth" aria-live="polite">{{ month() ? monthName(month()) : '…' }}</b>
        <button type="button" id="dmNext" aria-label="الشهر التالي" [disabled]="!data() || month() >= data()!.last" (click)="go(1)">‹</button>
      </div>
      <div class="dm-seg" role="tablist" aria-label="عرض الشهر">
        <button type="button" role="tab" id="dmTabSheet" [attr.aria-selected]="view() === 'sheet'" (click)="view.set('sheet')">كشف الشهر</button>
        <button type="button" role="tab" id="dmTabLog" [attr.aria-selected]="view() === 'log'" (click)="view.set('log')">سجل الصرف <span>{{ log().length }}</span></button>
      </div>
    </div>
    @if (error()) { <div class="pay-bad" role="alert" id="dmError">{{ error() }}</div> }
    @if (done()) { <p class="dm-done" role="status" id="dmDone">{{ done() }}</p> }
    @if (data(); as d) {
      @if (!d.editable) { <p class="dm-lock" id="dmLock">شهر {{ d.label }} قبل تاريخ الأرصدة الافتتاحية ({{ fmtDate(d.openingDate) }})، فهو للعرض بس. الباقي منه محسوب في «باقي سابق» في {{ monthName(d.openingDate.slice(0, 7)) }}، ومن هناك بيتدفع.</p> }
      @if (view() === 'sheet') {
        <div class="dm-kinds no-print" role="group" aria-label="الفئة">
          @for (k of kinds(); track k.id) { <button type="button" class="btn btn-sm" [attr.data-kind]="k.id" [class.btn-primary]="kind() === k.id" [class.btn-outline]="kind() !== k.id" [attr.aria-pressed]="kind() === k.id" (click)="kind.set(k.id)">{{ k.label }} <span class="dm-n">{{ k.count }}</span></button> }
        </div>
        <div class="dm-flt no-print">
          <label>بحث <input class="input" type="search" id="dmQ" placeholder="الاسم أو الكود" [ngModel]="q()" (ngModelChange)="q.set($event)"></label>
          <label>القسم <select class="input" id="dmDept" [ngModel]="dept()" (ngModelChange)="dept.set($event)"><option value="">كل الأقسام</option>@for (x of depts(); track x) { <option [value]="x">{{ x }}</option> }</select></label>
          <label>المشرف <select class="input" id="dmSup" [ngModel]="sup()" (ngModelChange)="sup.set($event)"><option value="">كل المشرفين</option>@for (x of sups(); track x) { <option [value]="x">{{ x }}</option> }</select></label>
          <label>الحالة <select class="input" id="dmState" [ngModel]="state()" (ngModelChange)="state.set($event)"><option value="left">ليهم باقي</option><option value="done">اتدفع بالكامل</option><option value="all">الكل</option></select></label>
        </div>
        <div class="stats-row" id="dmCards">
          <div class="stat-card"><div class="num">{{ cards().due }}<span class="dm-cur"> ج.م</span></div><div class="lbl">المستحق والبدلات</div>@if (cards().prev; as p) { <small>{{ p }}</small> }</div>
          <div class="stat-card"><div class="num">{{ cards().advances }}<span class="dm-cur"> ج.م</span></div><div class="lbl">السلف</div></div>
          <div class="stat-card"><div class="num">{{ cards().penalty }}<span class="dm-cur"> ج.م</span></div><div class="lbl">الخصومات</div></div>
          <div class="stat-card"><div class="num">{{ cards().paid }}<span class="dm-cur"> ج.م</span></div><div class="lbl">المدفوع</div></div>
          <div class="stat-card debt"><div class="num" id="dmLeft">{{ cards().left }}<span class="dm-cur"> ج.م</span></div><div class="lbl">الباقي عليك</div>@if (cards().ahead; as a) { <small>غير {{ a }} سلف مقدّمة</small> }@if (cards().settled; as x) { <small>غير {{ x }} اتسوّت بعد الشهر ده</small> }</div>
        </div>
        @if (rows().length) {
          @if (canPay() && payables().length) { <label class="pay-all no-print"><input type="checkbox" id="dmAllCards" [checked]="allOn()" (change)="pickAll($any($event.target).checked); $event.stopPropagation()"> علّم على الكل ({{ payables().length }})</label> }
          <div class="table-wrap"><table class="data-table pay-cards" id="dmTable">
            <thead><tr>
              @if (canPay()) { <th class="dm-ck no-print"><input type="checkbox" id="dmAll" aria-label="علّم على الكل" [checked]="allOn()" [disabled]="!payables().length" (change)="pickAll($any($event.target).checked); $event.stopPropagation()"></th> }
              <th>الاسم</th><th>الحضور</th><th>باقي سابق</th><th>المستحق</th><th>بدلات</th><th>سلف</th><th>خصم</th><th>المدفوع</th><th>الباقي</th>
              @if (canPay()) { <th class="no-print">هيتدفع دلوقتي</th><th class="no-print"></th> }
            </tr></thead>
            <tbody>
              @for (r of rows(); track key(r)) {
                <tr [attr.data-id]="key(r)" [class.dm-on]="picked().has(key(r))">
                  @if (canPay()) { <td class="dm-ck pay-pick no-print">@if (some(r.gross) && !r.stopped) { <input type="checkbox" [attr.data-ck]="key(r)" [attr.aria-label]="'علّم على ' + r.name" [checked]="picked().has(key(r))" (change)="pick(r, $any($event.target).checked); $event.stopPropagation()"> }</td> }
                  <td class="dm-name pay-top"><button type="button" class="dm-link" title="إزاي اتحسب الباقي" (click)="who.set(key(r))"><strong>{{ r.name }}</strong></button><small>{{ sub(r) }}</small></td>
                  <td class="dm-num">{{ work(r) }}</td>
                  <td class="dm-num">{{ dash(r.prev) }}</td><td class="dm-num">{{ dash(r.due) }}</td><td class="dm-num">{{ dash(r.extras) }}</td><td class="dm-num" [class.dm-minus]="some(r.advances)">{{ dash(r.advances) }}</td><td class="dm-num" [class.dm-minus]="some(r.penalty)">{{ dash(r.penalty) }}</td><td class="dm-num">{{ dash(r.paid) }}</td>
                  <td class="dm-num dm-left">@if (sign(r.left); as s) { <strong [class.dm-minus]="s < 0">{{ money(r.left) }}</strong>@if (settled(r) || cover(r); as x) { <small>{{ x }}</small> } } @else if (cover(r); as x) { <small class="dm-cover">{{ x }}</small> } @else if (some(r.paid) || some(r.due)) { <span class="dues-paid-badge">✓ اتدفع</span> } @else { — }</td>
                  @if (canPay()) {
                    <td class="dm-pay pay-full no-print">@if (picked().get(key(r)); as t) { <input class="input" inputmode="decimal" autocomplete="off" [attr.data-amt]="key(r)" [attr.aria-label]="'المبلغ لـ ' + r.name" [value]="t" (input)="type(r, $any($event.target).value)" (change)="tidy(r); $event.stopPropagation()">@if (hint(r, t); as h) { <small [class.dm-minus]="h.over">{{ h.text }}</small> } } @else { — }</td>
                    <td class="dm-act pay-full no-print">@if (!r.stopped) { <button type="button" class="btn btn-outline btn-sm dm-add" (click)="adding.set(key(r))">＋ بدل / خصم / سلفة</button> }</td>
                  }
                </tr>
              }
            </tbody>
          </table></div>
        } @else { <div class="dm-empty" id="dmEmpty">{{ d.rows.length ? 'مفيش حد بالفلاتر دي.' : 'لسه مفيش موظفين ولا عمال ولا معدات متسجّلين.' }}</div> }
      } @else {
        @if (log().length) {
          <p class="dm-line">اتصرف عن {{ d.label }}: <b id="dmLogTotal">{{ money(d.log.total) }}</b></p>
          <div class="table-wrap"><table class="data-table pay-cards" id="dmLog">
            <thead><tr><th>تاريخ الدفع</th><th>الاسم</th><th>النوع</th><th>المبلغ</th><th>الخزنة / البنك</th><th>رقم التحويل / الشيك</th><th class="no-print">المرفقات</th><th></th></tr></thead>
            <tbody>
              @for (x of log(); track x.id) {
                <tr [attr.data-id]="x.id" [class.dm-off]="x.cancelled || !!x.bounced">
                  <td>{{ fmtDate(x.date) }}</td><td><span><strong>{{ x.name || '—' }}</strong>&ngsp;<small>{{ personKind(x.kind) }}</small></span></td><td class="pay-full"><span>{{ what(x) }}@if (more(x); as t) { <small class="dm-more">{{ t }}</small> }</span></td><td class="dm-num"><strong>{{ money(x.amount) }}</strong></td><td>{{ x.treasury || '—' }}</td><td>{{ x.reference || '—' }}</td>
                  <td class="no-print">@if (!x.cancelled && (x.filesCount || canEdit)) { <button type="button" class="btn btn-outline btn-sm dm-files" [attr.aria-label]="'مرفقات صرف ' + x.name" (click)="files.set(x)">📎 {{ x.filesCount || 'إضافة' }}</button> } @else { {{ x.filesCount || '—' }} }</td>
                  <td class="pay-full">@if (x.cancelled) { <span class="dm-why">ملغي: {{ x.reason }}</span> } @else if (x.bounced) { <span class="dm-why">الشيك ارتدّ {{ fmtDate(x.bounced) }}</span> } @else if (canCancel) { <button type="button" class="btn btn-outline btn-sm dm-cancel no-print" (click)="openCancel(x)">إلغاء</button> }</td>
                </tr>
              }
            </tbody>
          </table></div>
        } @else { <div class="dm-empty">مفيش صرف متسجّل عن {{ d.label }}.</div> }
      }

      @if (view() === 'sheet' && picked().size && !paying() && !adding() && !who()) {
        <div class="dm-room no-print"></div>
        <div class="dm-bar no-print" id="dmBar" role="status">
          <span>اتعلّم على <b>{{ picked().size }}</b> — الإجمالي <b id="dmPicked">{{ pickedTotal() }}</b></span>
          <button type="button" class="btn btn-outline" id="dmClear" (click)="clear()">مسح التحديد</button><button type="button" class="btn btn-gold" id="dmPay" (click)="done.set(''); paying.set(true)">💵 دفع المحدد</button>
        </div>
      }
      @if (paying()) { <app-pay-people [sheet]="d" [start]="picked()" (closed)="paying.set(false)" (saved)="paying.set(false); clear(); finished($event)" /> }
      @if (row(adding()); as r) { <app-dues-add [sheet]="d" [person]="r" (closed)="adding.set('')" (saved)="adding.set(''); finished($event)" /> }

      @if (row(who()); as r) {
        <div class="modal-overlay" id="dmWho">
          <div class="modal wide" role="dialog" aria-modal="true" aria-labelledby="dmWhoTitle">
            <div class="modal-header"><h3 id="dmWhoTitle">{{ r.name }} — {{ d.label }}</h3><button type="button" class="modal-close" aria-label="إغلاق" (click)="who.set('')">×</button></div>
            <div class="modal-body">
              <div class="table-wrap"><table class="data-table" id="dmWhy">
                <thead><tr><th class="no-sort">إزاي اتحسب الباقي</th><th class="no-sort">المبلغ</th></tr></thead>
                <tbody>
                  <tr><td>باقي من شهور قبل كده</td><td class="dm-num">{{ money(r.prev) }}</td></tr>
                  <tr><td>مستحق الشهر@if (work(r) !== '—') { ({{ work(r) }}) }</td><td class="dm-num">+ {{ money(r.due) }}</td></tr>
                  <tr><td>بدلات ومكافآت</td><td class="dm-num">+ {{ money(r.extras) }}</td></tr>
                  <tr><td>سلف أخدها</td><td class="dm-num dm-minus">− {{ money(r.advances) }}</td></tr>
                  <tr><td>خصم وجزاءات</td><td class="dm-num dm-minus">− {{ money(r.penalty) }}</td></tr>
                  <tr><td>اتدفع له</td><td class="dm-num dm-minus">− {{ money(r.paid) }}</td></tr>
                </tbody>
                <tfoot><tr><td><strong>{{ sign(r.left) < 0 ? 'سلفة عليه من مستحقاته الجاية' : 'الباقي له' }}</strong></td><td class="dm-num"><strong>{{ money(sign(r.left) < 0 ? r.left.slice(1) : r.left) }}</strong></td></tr></tfoot>
              </table></div>
              @if (settled(r); as x) { <p class="pay-hint" id="dmSettled">{{ x }} (دفع أو سلف أو خصومات اتسجّلت على شهور بعده)، {{ some(r.payable) ? 'فاللي يتدفع عنه دلوقتي ' + money(r.payable) : 'فمفيش حاجة تتدفع عنه دلوقتي' }}.</p> }
              @if (some(r.advance)) { <p class="pay-hint" id="dmOpen">السلفة المفتوحة عليه دلوقتي {{ money(r.advance) }}، والمستحق قبلها {{ money(r.gross) }}. وقت الدفع بتختار تخصم منها كام، والباقي بيفضل مفتوح.</p> }
              @if (moves(r).length) {
                <h4 class="dm-h">الحركات المسجّلة</h4>
                <div class="table-wrap"><table class="data-table pay-cards" id="dmMoves">
                  <thead><tr><th class="no-sort">التاريخ</th><th class="no-sort">النوع</th><th class="no-sort">البيان</th><th class="no-sort">المبلغ</th><th class="no-sort">الخزنة / البنك</th><th></th></tr></thead>
                  <tbody>@for (x of moves(r); track x.src + x.id) { <tr [attr.data-id]="x.id"><td>{{ fmtDate(x.date) }}</td><td class="pay-full"><span>{{ typeName(x) }}@if (more(x); as t) { <small class="dm-more">{{ t }}</small> }</span></td><td>{{ note(x) || '—' }}</td><td class="dm-num">{{ money(x.amount) }}</td><td>{{ x.treasury || '—' }}</td><td class="pay-full">@if (canCancel && !x.bounced && (x.src === 'pay' || x.src === 'empPen')) { <button type="button" class="btn btn-outline btn-sm dm-cancel" (click)="openCancel(x)">إلغاء</button> }</td></tr> }</tbody>
                </table></div>
              }
            </div>
            <div class="modal-footer"><button type="button" class="btn btn-outline" (click)="who.set('')">إغلاق</button></div>
          </div>
        </div>
      }
      @if (files(); as x) {
        <div class="modal-overlay" id="dmFiles">
          <div class="modal" role="dialog" aria-modal="true" aria-labelledby="dmFilesTitle">
            <div class="modal-header"><h3 id="dmFilesTitle">مرفقات صرف {{ fmtDate(x.date) }}{{ together(x) > 1 ? '' : ' — ' + x.name }}</h3><button type="button" class="modal-close" aria-label="إغلاق" (click)="closeFiles()">×</button></div>
            <div class="modal-body">@if (together(x) > 1) { <p class="pay-hint">المرفقات دي لعملية واحدة اتدفع فيها لـ {{ peopleCount(together(x)) }}.</p> }<app-attachments collection="workerPayments" [recordId]="x.files" [canEdit]="canEdit" /></div>
            <div class="modal-footer"><button type="button" class="btn btn-outline" (click)="closeFiles()">إغلاق</button></div>
          </div>
        </div>
      }
      @if (cancelling(); as x) {
        <div class="modal-overlay" id="dmCancel">
          <form class="modal" role="dialog" aria-modal="true" aria-labelledby="dmCancelTitle" (ngSubmit)="cancel()">
            <div class="modal-header"><h3 id="dmCancelTitle">إلغاء {{ typeName(x) }} {{ x.name }}</h3><button type="button" class="modal-close" aria-label="إغلاق" [disabled]="busy()" (click)="cancelling.set(null)">×</button></div>
            <div class="modal-body">
              <p style="margin:0;">{{ cancelText(x) }}</p>
              <label class="gx-f fx-notes">سبب الإلغاء *<textarea class="input" id="dmReason" name="reason" rows="3" maxlength="500" [ngModel]="reason()" (ngModelChange)="reason.set($event); cancelError.set('')"></textarea></label>
              @if (cancelError()) { <div class="pay-bad" role="alert" id="dmCancelError">{{ cancelError() }}</div> }
            </div>
            <div class="modal-footer"><button type="button" class="btn btn-outline" [disabled]="busy()" (click)="cancelling.set(null)">رجوع</button><button type="submit" class="btn btn-primary" id="dmCancelSave" [disabled]="busy()">{{ busy() ? 'جاري الإلغاء…' : 'إلغاء ' + typeName(x) }}</button></div>
          </form>
        </div>
      }
    }`,
})
export class DuesMonthComponent {
  private readonly http = inject(HttpClient);
  private readonly session = inject(SessionService);
  readonly canEdit = this.session.can('workerDues', 'edit');
  readonly canCancel = this.session.can('workerDues', 'delete');
  private readonly canAdd = this.session.can('workerDues', 'add');
  readonly fmtDate = fmtDate; readonly money = formatMoney; readonly monthName = monthName; readonly personKind = personKind; readonly peopleCount = peopleCount; readonly key = personKey;

  readonly data = signal<DuesMonth | null>(null);
  readonly month = signal('');
  readonly error = signal('');
  readonly done = signal('');
  readonly view = signal<'sheet' | 'log'>('sheet');
  readonly kind = signal('all'); readonly q = signal(''); readonly dept = signal(''); readonly sup = signal(''); readonly state = signal<State>('left');
  /** المتعلّم عليهم والمبلغ المكتوب لكل واحد */
  readonly picked = signal<ReadonlyMap<string, string>>(new Map());
  readonly paying = signal(false); readonly adding = signal(''); readonly who = signal('');
  readonly files = signal<DuesMonthMove | null>(null);
  readonly cancelling = signal<DuesMonthMove | null>(null); readonly reason = signal(''); readonly cancelError = signal(''); readonly busy = signal(false);

  constructor() { void this.load(); }

  private seq = 0;
  async load(month = this.month()): Promise<void> {
    const my = ++this.seq;
    try {
      const d = await loadDuesMonth(this.http, month);
      if (my !== this.seq) return;
      this.data.set(d); this.month.set(d.month); this.error.set('');
    } catch (err) { if (my === this.seq) { this.data.set(null); this.error.set(errorMessage(err, 'تعذّر تحميل مستحقات الشهر')); } }
  }
  /** الاسم بيتغيّر على طول والأرقام بتيجي وراه، فمايتعرضش شهر بأرقام شهر تاني */
  async go(by: number): Promise<void> {
    const to = shiftMonth(this.month(), by); this.clear(); this.done.set(''); this.month.set(to); this.data.update((d) => (d ? { ...d, month: to, label: monthName(to), rows: [], log: { rows: [], total: '0' } } : d));
    await this.load(to);
    const d = this.data(); if (d) this.state.set(d.editable ? 'left' : 'all');
  }
  async finished(text: string): Promise<void> { await this.load(); this.done.set(text); }

  // ---------------- الجدول
  sign(v: string): -1 | 0 | 1 { const n = rounded(v); return n < 0n ? -1 : n > 0n ? 1 : 0; }
  some(v: string): boolean { return this.sign(v) > 0; }
  dash(v: string): string { return this.sign(v) ? formatMoney(v) : '—'; }
  sub(r: DuesMonthRow): string { return [r.code, personKind(r.kind), r.departmentName || r.supervisorName].filter(Boolean).join(' · ') + (r.stopped ? ' · موقوف' : ''); }
  work(r: DuesMonthRow): string {
    if (r.kind === 'equipment' && r.hours) return `${formatQty(r.hours)} ${r.hours >= 3 && r.hours <= 10 ? 'ساعات' : 'ساعة'}`;
    const days = (n: number) => `${formatQty(n)} ${n >= 3 && n <= 10 ? 'أيام' : 'يوم'}`;
    return [r.days ? days(r.days) : '', r.absent ? `غياب ${days(r.absent)}` : ''].filter(Boolean).join(' · ') || '—';
  }
  /** اللي لسه عليك من باقي الشهر: باقي شهر قديم ممكن يكون اتسوّى في شهر بعده، فمابيتدفعش مرتين */
  private owed(r: DuesMonthRow): bigint { const left = rounded(r.left); return left <= 0n ? 0n : this.data()?.editable ? amountOf(r.payable) : left; }
  /** لسه فيه حاجة تتدفع أو تتسوّى من السلفة في الشهر ده */
  private open(r: DuesMonthRow): boolean { return this.data()?.editable ? amountOf(r.gross) > 0n : rounded(r.left) > 0n; }
  /** سلفته مغطّية مستحقه كله: مفيش فلوس تتدفع، بس لسه محتاج يتخصم منها */
  cover(r: DuesMonthRow): string { return this.data()?.editable && amountOf(r.gross) > 0n && amountOf(r.payable) === 0n ? `مستحقه ${formatMoney(r.gross)} يتخصم من سلفته` : ''; }
  private later(r: DuesMonthRow): bigint { const left = rounded(r.left); return left > 0n ? left - this.owed(r) : 0n; }
  settled(r: DuesMonthRow): string { const x = this.later(r); return x <= 0n ? '' : this.owed(r) ? `اتسوّى منه ${cash(x)} بعد الشهر ده` : 'اتسوّى بعد الشهر ده'; }
  private match(r: DuesMonthRow, kind = this.kind(), state = this.state()): boolean {
    const q = searchKey(this.q()), open = this.open(r);
    return (kind === 'all' || r.kind === kind) && (!q || searchKey(`${r.name} ${r.code}`).includes(q)) && (!this.dept() || r.departmentName === this.dept()) && (!this.sup() || r.supervisorName === this.sup())
      && (state === 'all' || (state === 'left' ? open : !open && (this.some(r.paid) || this.some(r.due) || this.later(r) > 0n)));
  }
  private readonly all = computed(() => this.data()?.rows ?? []);
  readonly rows = computed(() => this.all().filter((r) => this.match(r)));
  readonly kinds = computed(() => [{ id: 'all', label: 'الكل' }, ...PERSON_KINDS.map((k) => ({ id: k.id as string, label: k.many }))].map((k) => ({ ...k, count: this.all().filter((r) => this.match(r, k.id)).length })));
  readonly depts = computed(() => [...new Set(this.all().map((r) => r.departmentName).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'ar')));
  readonly sups = computed(() => [...new Set(this.all().map((r) => r.supervisorName).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'ar')));
  readonly cards = computed(() => {
    const xs = this.all().filter((r) => this.match(r, undefined, 'all')), sum = (f: (r: DuesMonthRow) => bigint) => xs.reduce((a, r) => a + f(r), 0n);
    const prev = sum((r) => amountOf(r.prev)), ahead = sum((r) => { const n = amountOf(r.left); return n < 0n ? -n : 0n; }), settled = sum((r) => this.later(r));
    return { due: cash(prev + sum((r) => amountOf(r.due) + amountOf(r.extras))), prev: prev > 0n ? `منهم ${cash(prev)} باقي سابق` : prev < 0n ? `بعد خصم ${cash(-prev)} سلف سابقة` : '', advances: cash(sum((r) => amountOf(r.advances))), penalty: cash(sum((r) => amountOf(r.penalty))), paid: cash(sum((r) => amountOf(r.paid))),
      left: cash(sum((r) => this.owed(r))), ahead: ahead ? cash(ahead) : '', settled: settled ? cash(settled) : '' };
  });
  row(key: string): DuesMonthRow | null { return key ? this.all().find((r) => personKey(r) === key) ?? null : null; }

  // ---------------- التحديد
  readonly canPay = computed(() => this.canAdd && !!this.data()?.editable);
  readonly payables = computed(() => this.rows().filter((r) => !r.stopped && this.some(r.gross)));
  readonly allOn = computed(() => this.payables().length > 0 && this.payables().every((r) => this.picked().has(personKey(r))));
  readonly pickedTotal = computed(() => cash([...this.picked().values()].reduce((a, t) => a + (typed(t) ?? 0n), 0n)));
  private change(f: (m: Map<string, string>) => void) { this.picked.update((m) => { const x = new Map(m); f(x); return x; }); }
  pick(r: DuesMonthRow, on: boolean) { this.done.set(''); this.change((m) => { if (on) m.set(personKey(r), exact(amountOf(r.payable))); else m.delete(personKey(r)); }); }
  pickAll(on: boolean) { this.done.set(''); this.change((m) => this.payables().forEach((r) => { const k = personKey(r); if (!on) m.delete(k); else if (!m.has(k)) m.set(k, exact(amountOf(r.payable))); })); }
  type(r: DuesMonthRow, text: string) { this.change((m) => m.set(personKey(r), text || ' ')); }
  /** بعد الكتابة: المبلغ بخانتين، والفاضي أو الصفر بيشيل العلامة (إلا اللي هيتخصم من سلفته: الصفر معناه من غير فلوس) */
  tidy(r: DuesMonthRow) { this.change((m) => { const k = personKey(r), n = typed(m.get(k)); if (n || (n === 0n && this.some(r.deduct))) m.set(k, exact(n)); else if (n === 0n || !(m.get(k) ?? '').trim()) m.delete(k); }); }
  clear() { this.picked.set(new Map()); }
  hint(r: DuesMonthRow, text: string): { text: string; over: boolean } | null {
    const n = typed(text), can = amountOf(r.payable); if (n === null) return { text: 'المبلغ مكتوب غلط', over: true };
    const cut = this.some(r.deduct) ? `بعد خصم ${formatMoney(r.deduct)} من السلفة` : '', with_ = (t: string) => [cut, t].filter(Boolean).join('، ');
    if (n > can) return { text: with_(`منهم ${cash(n - can)} سلفة`), over: true };
    if (n < can) return { text: with_(`هيفضل ${cash(can - n)}`), over: false };
    return cut ? { text: cut, over: false } : null;
  }

  // ---------------- السجل وكشف الشخص
  /** سجل الصرف: الفلوس اللي طلعت بس (والملغي منها)؛ البدلات والخصومات في كشف الشخص */
  readonly log = computed(() => (this.data()?.log.rows ?? []).filter((x) => x.src === 'pay' && (x.type === 'pay' || x.type === 'advance')));
  what(x: DuesMonthMove): string { return x.type === 'advance' ? 'سلفة' : x.item.startsWith('مستحقات ') ? 'مستحقات' : x.item; }
  /** تفاصيل الصرف: شيك، والمخصوم من السلفة، والعمولة */
  more(x: DuesMonthMove): string { return [x.method === 'شيك' ? (x.bounced ? 'شيك مرتد' : 'شيك') : '', this.some(x.deducted) ? `واتخصم ${formatMoney(x.deducted)} من السلفة` : '', this.some(x.fee) ? `وعمولة ${formatMoney(x.fee)}` : ''].filter(Boolean).join(' · '); }
  typeName(x: DuesMonthMove): string { return { pay: 'صرف', advance: x.src === 'expense' ? 'مصروف' : 'سلفة', bonus: 'بدل', penalty: 'خصم' }[x.type]; }
  note(x: DuesMonthMove): string { return [x.item === this.typeName(x) ? '' : x.item, x.notes].filter(Boolean).join(' — '); }
  moves(r: DuesMonthRow): DuesMonthMove[] { return (this.data()?.log.rows ?? []).filter((x) => !x.cancelled && x.kind === r.kind && x.personId === r.id); }
  together(x: DuesMonthMove): number { return x.batchId ? new Set(this.log().filter((y) => y.batchId === x.batchId && !y.cancelled).map((y) => y.personId)).size : 1; }
  closeFiles() { this.files.set(null); void this.load(); }
  openCancel(x: DuesMonthMove) { this.done.set(''); this.reason.set(''); this.cancelError.set(''); this.cancelling.set(x); }
  cancelText(x: DuesMonthMove): string {
    const v = formatMoney(x.amount);
    if (x.type === 'bonus') return `البدل ${v} هيتشال من حساب ${x.name}، والباقي له هيقل بنفس المبلغ.`;
    if (x.type === 'penalty') return `الخصم ${v} هيتشال من حساب ${x.name}، والباقي له هيزيد بنفس المبلغ.`;
    const back = this.some(x.deducted) ? ` والـ ${formatMoney(x.deducted)} اللي اتخصمت من سلفته هترجع سلفة مفتوحة عليه.` : '', fee = this.some(x.fee) ? ` وعمولة البنك ${formatMoney(x.fee)} المتسجّلة معاه هترجع كمان.` : '', kept = ' السجل هيفضل ظاهر ومكتوب عليه ملغي.';
    if (!this.some(x.amount)) return `الخصم من سلفة ${x.name} هيتلغي: مستحقه هيزيد بـ ${formatMoney(x.deducted)}، والسلفة هتزيد زيّه.${kept}`;
    const gone = x.method === 'شيك' ? `الشيك ${v} هيخرج من الشيكات الصادرة` : `المبلغ ${v} ${x.treasury ? `هيرجع لـ ${x.treasury}` : 'هيتلغي'}`;
    return `${gone}، ${x.type === 'advance' ? `والسلفة اللي على ${x.name} هتقل` : `والباقي لـ ${x.name} هيزيد`} بنفس المبلغ.${back}${fee}${kept}`;
  }
  async cancel(): Promise<void> {
    const x = this.cancelling(), reason = this.reason().trim(); if (!x || this.busy()) return;
    if (reason.length < 3) { this.cancelError.set('اكتب سبب الإلغاء.'); return; }
    this.busy.set(true);
    try {
      await firstValueFrom(this.http.post(`/api/v1/dues/${x.src}/${encodeURIComponent(x.id)}/cancel`, { rev: x.rev, reason }, { headers: new HttpHeaders({ 'Idempotency-Key': `dues-cancel-${crypto.randomUUID()}` }) }));
      this.cancelling.set(null); this.clear();
      await this.finished(x.type === 'pay' || x.type === 'advance' ? `اتلغى صرف ${x.name}${x.treasury && x.method !== 'شيك' && this.some(x.amount) ? `، و${formatMoney(x.amount)} ج.م رجعوا لـ ${x.treasury}` : ''}` : `اتلغى ${this.typeName(x)} ${x.name}`);
    } catch (err) { this.cancelError.set(errorMessage(err, 'تعذّر الإلغاء')); }
    finally { this.busy.set(false); }
  }

  toolsSpec(): ToolsSpec {
    const label = this.data()?.label ?? '';
    if (this.view() === 'log') return { title: `سجل الصرف — ${label}`, file: `سجل-الصرف-${label.replace(/\s+/g, '-')}.xlsx`, numCols: [4], head: ['تاريخ الدفع', 'الاسم', 'الفئة', 'النوع', 'المبلغ', 'الخزنة / البنك', 'رقم التحويل', 'الحالة'],
      rows: this.log().map((x) => [x.date, x.name, personKind(x.kind), this.what(x), x.amount, x.treasury, x.reference, x.cancelled ? `ملغي: ${x.reason}` : '']) };
    return { title: `كشف مستحقات ${label}`, file: `كشف-مستحقات-${label.replace(/\s+/g, '-')}.xlsx`, numCols: [5, 6, 7, 8, 9, 10, 11], head: ['الكود', 'الاسم', 'الفئة', 'القسم', 'الحضور', 'باقي سابق', 'المستحق', 'بدلات', 'سلف', 'خصم', 'المدفوع', 'الباقي'],
      rows: this.rows().map((r) => [r.code, r.name, personKind(r.kind), r.departmentName, this.work(r), r.prev, r.due, r.extras, r.advances, r.penalty, r.paid, r.left]) };
  }
}
