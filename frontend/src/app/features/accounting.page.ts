import { HttpClient, HttpHeaders } from '@angular/common/http';
import { Component, computed, inject, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { errorMessage, SessionService } from '../core/session.service';
import { LegacyToast } from './legacy-toast';

/* eslint-disable @typescript-eslint/no-explicit-any */
type P = any;
type Tab = 'accounts' | 'costCenters' | 'periods' | 'journals' | 'reports' | 'statements' | 'activation' | 'treasury' | 'posting' | 'recon' | 'opening';
const PAGE: Record<Tab, string> = { accounts: 'gl.accounts', costCenters: 'gl.costCenters', periods: 'gl.periods', journals: 'gl.journals', reports: 'gl.reports', statements: 'gl.reports', activation: 'gl.periods', treasury: 'gl.treasury', posting: 'gl.journals', recon: 'gl.reports', opening: 'gl.journals' };
/** أعمدة ملف الأرصدة الافتتاحية بالترتيب (الصف الأول عناوين) */
const OPENING_COLS = ['accountCode', 'costCenterCode', 'partyType', 'partyRef', 'partyName', 'debit', 'credit', 'description', 'evidence'];
const OPENING_HEAD = ['كود الحساب', 'كود مركز التكلفة', 'نوع الطرف', 'الطرف (معرّف / كود / اسم)', 'اسم الطرف', 'مدين', 'دائن', 'البيان', 'المستند المؤيد'];
const money = (v: unknown) => { const n = Number(v || 0); return n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); };
const fmtTime = (v: unknown) => { const d = new Date(String(v || '')); return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('ar-EG', { dateStyle: 'short', timeStyle: 'short' }); };

/**
 * المحاسبة العامة — الأساس (10.1، DEC-0148): دليل الحسابات (والدليل المقترح)، ومراكز التكلفة، والسنة المالية وفتراتها.
 * شاشة جديدة (مالهاش أصل قديم) بشكل البرنامج القديم: تبويبات، وكروت، وجداول، ونوافذ. القيود والترحيل في 10.2+ (وضع ظل).
 */
@Component({
  selector: 'app-accounting',
  imports: [FormsModule, RouterLink],
  template: `
    <div class="page">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;margin-bottom:10px;">
        <div><h2 class="page-title" style="margin:0;">المحاسبة العامة</h2><p class="page-sub" style="margin:4px 0 0;" id="glModeSub">@if (glMode() === 'active') { مفعّلة — القوائم والأرصدة رسمية (والترحيل لسه بدفعات معتمدة، مفيش ترحيل آلي) } @else { وضع ظل — القيود والأرصدة مش رسمية لحد التفعيل بتوقيع المدير المالي }</p></div>
      </div>
      <div class="btn-row" id="glTabs" style="margin-bottom:12px;">
        <a class="btn btn-sm {{ tab() === 'accounts' ? 'btn-primary' : 'btn-outline' }}" routerLink="/accounting/accounts" data-tab="accounts">دليل الحسابات</a>
        <a class="btn btn-sm {{ tab() === 'costCenters' ? 'btn-primary' : 'btn-outline' }}" routerLink="/accounting/cost-centers" data-tab="costCenters">مراكز التكلفة</a>
        <a class="btn btn-sm {{ tab() === 'periods' ? 'btn-primary' : 'btn-outline' }}" routerLink="/accounting/periods" data-tab="periods">السنة المالية والفترات</a>
        <a class="btn btn-sm {{ tab() === 'journals' ? 'btn-primary' : 'btn-outline' }}" routerLink="/accounting/journals" data-tab="journals">القيود اليومية</a>
        <a class="btn btn-sm {{ tab() === 'posting' ? 'btn-primary' : 'btn-outline' }}" routerLink="/accounting/posting" data-tab="posting">الترحيل من المستندات</a>
        <a class="btn btn-sm {{ tab() === 'treasury' ? 'btn-primary' : 'btn-outline' }}" routerLink="/accounting/treasury" data-tab="treasury">الخزاين والبنوك</a>
        <a class="btn btn-sm {{ tab() === 'opening' ? 'btn-primary' : 'btn-outline' }}" routerLink="/accounting/opening" data-tab="opening">الأرصدة الافتتاحية</a>
        <a class="btn btn-sm {{ tab() === 'reports' ? 'btn-primary' : 'btn-outline' }}" routerLink="/accounting/reports" data-tab="reports">ميزان المراجعة وكشف الحساب</a>
        <a class="btn btn-sm {{ tab() === 'statements' ? 'btn-primary' : 'btn-outline' }}" routerLink="/accounting/statements" data-tab="statements">القوائم المالية</a>
        <a class="btn btn-sm {{ tab() === 'activation' ? 'btn-primary' : 'btn-outline' }}" routerLink="/accounting/activation" data-tab="activation">بوابة التفعيل</a>
        <a class="btn btn-sm {{ tab() === 'recon' ? 'btn-primary' : 'btn-outline' }}" routerLink="/accounting/reconciliation" data-tab="recon">مطابقة الحسابات الفرعية</a>
      </div>
      @if (error() && !modal()) { <div class="err" role="alert" id="glError">{{ error() }}</div> }

      @switch (tab()) {
        @case ('accounts') {
          @if (acc(); as a) {
            @if (a.empty) {
              <div class="card" id="glEmpty" style="padding:22px;text-align:center;">
                <p style="margin:0 0 10px;">الدليل فاضي. تقدر تحمّل <b>الدليل المقترح لشركة مقاولات</b> (5 مجموعات، 4 مستويات) وبعدين المحاسب يراجعه ويعدّله، أو تبدأ بحساب رئيسي.</p>
                <div class="btn-row" style="justify-content:center;">@if (can('add')) { <button type="button" class="btn btn-primary" id="btnLoadTemplate" [disabled]="saving()" (click)="loadTemplate()">تحميل الدليل المقترح</button><button type="button" class="btn btn-outline" (click)="openAccount(null, null)">+ حساب رئيسي</button> }</div>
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
                <select id="glAccType" class="input" [(ngModel)]="typeF"><option value="">كل الأنواع</option>@for (t of a.types; track t.code) { <option [value]="t.code">{{ t.label }}</option> }</select>
                <label style="font-size:13px;"><input type="checkbox" id="glPostableOnly" [(ngModel)]="postableOnly"> التحليلي بس</label>
                @if (can('add')) { <button type="button" class="btn btn-outline btn-sm" (click)="openAccount(null, null)">+ حساب رئيسي</button> }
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
        @case ('costCenters') {
          @if (cc(); as c) {
            <div class="filters-bar">
              @if (can('add')) {
                <button type="button" class="btn btn-primary btn-sm" id="btnSyncProjects" [disabled]="saving()" (click)="syncProjects()">مزامنة المشاريع{{ c.projectsWithout.length ? ' (' + c.projectsWithout.length + ' من غير مركز)' : '' }}</button>
                <button type="button" class="btn btn-outline btn-sm" id="btnAddCc" (click)="openCc(null)">+ مركز تكلفة</button>
              }
            </div>
            <div class="table-wrap"><table class="data-table" id="glCcTable">
              <thead><tr><th>الكود</th><th>الاسم</th><th>النوع</th><th>الحالة</th><th></th></tr></thead>
              <tbody>
                @for (r of c.rows; track r.id) {
                  <tr [attr.data-code]="r.code"><td style="font-family:monospace;">{{ r.code }}</td><td>{{ r.name }}</td><td>{{ r.kindLabel }}</td>
                    <td><span class="badge {{ r.active ? 'badge-ok' : 'badge-muted' }}">{{ r.active ? 'شغّال' : 'موقوف' }}</span></td>
                    <td>@if (can('edit')) { <button type="button" class="icon-btn btn-edit-cc" [attr.data-code]="r.code" title="تعديل" (click)="openCc(r)">✏️</button> }</td></tr>
                } @empty { <tr><td colspan="5" style="text-align:center;color:var(--ink-soft);padding:24px;">لا مراكز — اضغط «مزامنة المشاريع»</td></tr> }
              </tbody>
            </table></div>
          }
        }
        @case ('periods') {
          @if (fy(); as f) {
            <div class="filters-bar">
              @if (can('add')) { <label style="font-size:13px;">سنة جديدة <input class="input" id="glNewYear" type="number" min="2000" max="2100" style="width:100px;" [(ngModel)]="newYear"></label><button type="button" class="btn btn-primary btn-sm" id="btnAddYear" [disabled]="saving()" (click)="createYear()">إنشاء السنة (12 فترة)</button> }
            </div>
            @for (y of f.years; track y.year) {
              <div class="section-title" style="margin-top:12px;">السنة المالية {{ y.year }} <span style="font-weight:600;font-size:12px;color:var(--ink-soft);">({{ y.startDate }} ← {{ y.endDate }})</span>
                @if (session.can('gl.journals', 'add')) { {{ ' ' }}<button type="button" class="btn btn-outline btn-sm btn-year-closing" [attr.data-year]="y.year" [disabled]="saving()" (click)="yearClosing(y.year)">قيد إقفال السنة</button> }</div>
              <div class="table-wrap"><table class="data-table glPeriods" [attr.data-year]="y.year">
                <thead><tr><th>الفترة</th><th>من</th><th>لحد</th><th>الحالة</th><th>قفلها</th><th></th></tr></thead>
                <tbody>
                  @for (p of y.periods; track p.id) {
                    <tr [attr.data-id]="p.id"><td>{{ p.label }}</td><td>{{ p.startDate }}</td><td>{{ p.endDate }}</td>
                      <td><span class="badge {{ p.status === 'closed' ? 'badge-muted' : 'badge-ok' }}">{{ p.statusLabel }}</span></td>
                      <td>{{ p.closedBy ? p.closedBy + ' — ' + fmtTime(p.closedAt) : '—' }}</td>
                      <td>@if (can('edit')) { @if (p.status === 'open') { <button type="button" class="btn btn-outline btn-sm btn-close-period" [attr.data-id]="p.id" [disabled]="saving()" (click)="closePeriod(p)">قفل</button> } @else { <button type="button" class="btn btn-outline btn-sm btn-reopen-period" [attr.data-id]="p.id" [disabled]="saving()" (click)="reopenPeriod(p)">فتح تاني</button> } }</td></tr>
                  }
                </tbody>
              </table></div>
              @if (y.history.length) {
                <details style="margin-top:6px;"><summary style="cursor:pointer;font-size:13px;">سجل القفل والفتح ({{ y.history.length }})</summary>
                  <table class="data-table glHistory"><thead><tr><th>الوقت</th><th>بواسطة</th><th>الفترة</th><th>الحدث</th><th>السبب</th></tr></thead><tbody>
                    @for (h of y.history; track $index) { <tr><td>{{ fmtTime(h.at) }}</td><td>{{ h.by }}</td><td>{{ h.period }}</td><td>{{ h.action === 'closed' ? 'اتقفلت' : 'اتفتحت تاني' }}</td><td>{{ h.reason || '' }}</td></tr> }
                  </tbody></table></details>
              }
            } @empty { <p class="muted" id="glNoYears" style="padding:18px;text-align:center;">لا سنين مالية — أنشئ سنة {{ newYear }} (تاريخ الأرصدة الافتتاحية 1/1/2027)</p> }
          }
        }
        @case ('journals') {
          @if (jr(); as d) {
            <div class="stats-row" id="glJCards" style="margin-bottom:12px;display:grid;grid-template-columns:repeat(auto-fill,minmax(140px,1fr));gap:10px;">
              <div class="stat-card"><div class="num">{{ d.cards.draft }}</div><div class="lbl">مسودة</div></div>
              <div class="stat-card"><div class="num">{{ d.cards.submitted }}</div><div class="lbl">في الاعتماد</div></div>
              <div class="stat-card"><div class="num">{{ d.cards.approved }}</div><div class="lbl">معتمد (مستني ترحيل)</div></div>
              <div class="stat-card"><div class="num">{{ d.cards.posted }}</div><div class="lbl">مرحّل</div></div>
            </div>
            <div class="filters-bar">
              <input type="search" id="glJSearch" class="input" placeholder="بحث: رقم القيد أو البيان..." style="min-width:200px;" [(ngModel)]="jf.q" (ngModelChange)="load()">
              <select id="glJStatus" class="input" [(ngModel)]="jf.status" (ngModelChange)="load()"><option value="">كل الحالات</option>@for (st of d.statuses; track st.code) { <option [value]="st.code">{{ st.label }}</option> }</select>
              <label style="font-size:13px;">من <input type="date" class="input" [(ngModel)]="jf.from" (ngModelChange)="load()"></label>
              <label style="font-size:13px;">لحد <input type="date" class="input" [(ngModel)]="jf.to" (ngModelChange)="load()"></label>
              @if (can('add')) { <button type="button" class="btn btn-primary btn-sm" id="btnAddJournal" (click)="openJournal(null)">+ قيد جديد</button> }
            </div>
            <div class="table-wrap"><table class="data-table" id="glJTable">
              <thead><tr><th>الرقم</th><th>التاريخ</th><th>البيان</th><th>الإجمالي</th><th>الحالة</th><th>عمله</th><th></th></tr></thead>
              <tbody>
                @for (r of d.rows; track r.id) {
                  <tr [attr.data-id]="r.id"><td style="font-family:monospace;white-space:nowrap;">{{ r.number || '—' }}</td><td>{{ r.date }}</td><td>{{ r.description }}</td><td style="text-align:left;">{{ money(r.total) }}</td>
                    <td><span class="badge {{ r.status === 'posted' ? 'badge-ok' : r.status === 'cancelled' ? 'badge-muted' : r.status === 'approved' ? 'badge-warn' : 'badge-muted' }}">{{ r.statusLabel }}</span></td><td>{{ r.createdBy }}</td>
                    <td><button type="button" class="icon-btn btn-view-j" [attr.data-id]="r.id" title="التفاصيل" (click)="openJournalDetail(r.id)">👁️</button></td></tr>
                } @empty { <tr><td colspan="7" style="text-align:center;color:var(--ink-soft);padding:24px;">لا قيود — اضغط «+ قيد جديد»</td></tr> }
              </tbody>
            </table></div>
          }
        }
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
        }
        @case ('recon') {
          <div class="filters-bar" id="glRecFilters">
            <label style="font-size:13px;">لحد تاريخ <input type="date" class="input" id="glRecAsOf" [(ngModel)]="rcf.asOf" (ngModelChange)="load()"></label>
            <label style="font-size:13px;"><input type="checkbox" id="glRecOnly" [ngModel]="rcf.onlyUnexplained === '1'" (ngModelChange)="rcf.onlyUnexplained = $event ? '1' : ''; load()"> اللي فيها فرق مش مفسّر بس</label>
          </div>
          @if (rc(); as rc) {
            <div class="stats-row" id="glRecCards" style="margin-bottom:12px;display:grid;grid-template-columns:repeat(auto-fill,minmax(160px,1fr));gap:10px;">
              <div class="stat-card" [class.debt]="!rc.reconciled"><div class="num" id="glRecStatus">{{ rc.reconciled ? 'متطابق' : 'فيه فروق' }}</div><div class="lbl">الحالة (لحد {{ rc.asOf }})</div></div>
              <div class="stat-card"><div class="num">{{ rc.suppliers.summary.unexplainedCount }}</div><div class="lbl">مورد بفرق مش مفسّر</div></div>
              <div class="stat-card"><div class="num">{{ rc.people.summary.unexplainedCount }}</div><div class="lbl">شخص / معدة بفرق مش مفسّر</div></div>
              <div class="stat-card"><div class="num">{{ money(rc.suppliers.summary.ledgerWithoutParty) }} / {{ money(rc.people.summary.ledgerWithoutParty) }}</div><div class="lbl">سطور على حسابات المراقبة من غير طرف</div></div>
            </div>
            <p class="muted" style="font-size:12px;margin:0 0 8px;">الفرق المفسّر: الرصيد الافتتاحي (مكانه 10.6)، والمستندات اللي لسه ماترحّلتش (بنفس القوالب)، والشهر اللي لسه ماخلصش. «مش مفسّر» = مستند اتعدّل بعد ترحيله، أو قيد يدوي على الطرف — لازم يبقى صفر قبل التفعيل.</p>
            <div class="section-title">الموردين</div>
            <div class="table-wrap"><table class="data-table" id="glRecSup">
              <thead><tr><th>المورد</th><th>الرصيد في الموردين (F-05)</th><th>الرصيد في الأستاذ</th><th>افتتاحي (10.6)</th><th>مش مترحّل</th><th>فرق مش مفسّر</th></tr></thead>
              <tbody>
                @for (r of rc.suppliers.rows; track r.partyType + r.partyId) {
                  <tr [attr.data-id]="r.partyId" [style.background]="r.ok ? null : 'rgba(220,38,38,.07)'"><td>{{ r.name }}</td><td>{{ money(r.subledger) }}</td><td>{{ money(r.ledger) }}</td><td>{{ money(r.opening) }}</td><td>{{ money(r.unposted) }}</td>
                    <td><span class="badge {{ r.ok ? 'badge-ok' : 'badge-err' }}">{{ r.ok ? '0.00' : money(r.unexplained) }}</span></td></tr>
                } @empty { <tr><td colspan="6" style="text-align:center;color:var(--ink-soft);padding:18px;">لا أطراف</td></tr> }
              </tbody>
              <tfoot><tr style="font-weight:700;"><td>الإجمالي ({{ rc.suppliers.summary.count }})</td><td>{{ money(rc.suppliers.summary.subledger) }}</td><td>{{ money(rc.suppliers.summary.ledger) }}</td><td>{{ money(rc.suppliers.summary.opening) }}</td><td>{{ money(rc.suppliers.summary.unposted) }}</td><td>{{ money(rc.suppliers.summary.unexplained) }}</td></tr></tfoot>
            </table></div>
            <div class="section-title" style="margin-top:12px;">العمالة والموظفين والمعدات</div>
            <div class="table-wrap"><table class="data-table" id="glRecPeople">
              <thead><tr><th>الشخص / المعدة</th><th>الرصيد في المستحقات</th><th>الرصيد في الأستاذ</th><th>افتتاحي (10.6)</th><th>مش مترحّل</th><th>فرق مش مفسّر</th></tr></thead>
              <tbody>
                @for (r of rc.people.rows; track r.partyType + r.partyId) {
                  <tr [attr.data-id]="r.partyId" [style.background]="r.ok ? null : 'rgba(220,38,38,.07)'"><td>{{ r.name }} <span class="muted" style="font-size:11px;">({{ kindLabel(r.partyType) }})</span></td><td>{{ money(r.subledger) }}</td><td>{{ money(r.ledger) }}</td><td>{{ money(r.opening) }}</td><td>{{ money(r.unposted) }}</td>
                    <td><span class="badge {{ r.ok ? 'badge-ok' : 'badge-err' }}">{{ r.ok ? '0.00' : money(r.unexplained) }}</span></td></tr>
                } @empty { <tr><td colspan="6" style="text-align:center;color:var(--ink-soft);padding:18px;">لا أطراف</td></tr> }
              </tbody>
              <tfoot><tr style="font-weight:700;"><td>الإجمالي ({{ rc.people.summary.count }})</td><td>{{ money(rc.people.summary.subledger) }}</td><td>{{ money(rc.people.summary.ledger) }}</td><td>{{ money(rc.people.summary.opening) }}</td><td>{{ money(rc.people.summary.unposted) }}</td><td>{{ money(rc.people.summary.unexplained) }}</td></tr></tfoot>
            </table></div>
          }
        }
        @case ('opening') {
          @if (ops(); as o) {
            <div class="filters-bar">
              @for (x of o.rows; track x.id) { <button type="button" class="btn btn-sm {{ op()?.id === x.id ? 'btn-primary' : 'btn-outline' }} btn-open-set" [attr.data-id]="x.id" (click)="openSet(x.id)">{{ x.asOf }} — {{ x.statusLabel }}</button> }
              @if (can('add') && !hasActiveSet()) { <button type="button" class="btn btn-primary btn-sm" id="btnNewOpening" [disabled]="saving()" (click)="newOpening()">+ أرصدة افتتاحية {{ o.defaultDate }}</button> }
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
                <span class="muted" style="font-size:12px;">الملف: كود الحساب، ومركز التكلفة، ونوع الطرف والطرف (على حسابات المراقبة)، ومدين أو دائن، والبيان، والمستند المؤيد.</span>
              </div>
            }
            @if (s.lines.length) {
              <div class="table-wrap"><table class="data-table" id="glOpLines">
                <thead><tr><th>#</th><th>الحساب</th><th>مركز التكلفة</th><th>الطرف</th><th>مدين</th><th>دائن</th><th>البيان</th><th>المستند</th></tr></thead>
                <tbody>@for (l of s.lines; track l.lineNo) { <tr><td>{{ l.lineNo }}</td><td>{{ l.accountCode }} — {{ l.accountName }}</td><td>{{ l.costCenterCode || '—' }}</td><td>{{ l.partyType ? kindLabel(l.partyType) + ': ' + l.partyId : '—' }}</td><td>{{ money(l.debit) }}</td><td>{{ money(l.credit) }}</td><td>{{ l.description }}</td><td>{{ l.evidence }}</td></tr> }</tbody>
              </table></div>
            }
            @if (s.check; as c) {
              <div class="section-title" style="margin-top:12px;">المطابقة بأرصدة البرنامج في {{ c.prevDate }}</div>
              <div class="table-wrap"><table class="data-table" id="glOpCheck">
                <thead><tr><th>الطرف</th><th>رصيده في البرنامج</th><th>الافتتاحي</th><th>الفرق</th></tr></thead>
                <tbody>@for (r of c.rows; track r.partyType + r.partyId) { <tr [attr.data-id]="r.partyId" [style.background]="r.ok ? null : 'rgba(220,38,38,.07)'"><td>{{ r.name }} <span class="muted" style="font-size:11px;">({{ r.partyLabel }})</span></td><td>{{ money(r.system) }}</td><td>{{ money(r.opening) }}</td><td><span class="badge {{ r.ok ? 'badge-ok' : 'badge-err' }}">{{ money(r.difference) }}</span></td></tr> }</tbody>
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
        @case ('treasury') {
          @if (trs(); as d) {
            <div class="filters-bar">@if (can('add')) { <button type="button" class="btn btn-primary btn-sm" id="btnAddTreasury" (click)="openTreasury(null)">+ خزنة / حساب بنك</button> }<span class="badge badge-muted">الرصيد من القيود المرحّلة — وضع ظل</span></div>
            <div class="table-wrap"><table class="data-table" id="glTrTable">
              <thead><tr><th>الكود</th><th>الاسم</th><th>النوع</th><th>الحساب في الدليل</th><th>البنك / رقم الحساب</th><th>الرصيد</th><th>الحالة</th><th></th></tr></thead>
              <tbody>
                @for (r of d.rows; track r.id) {
                  <tr [attr.data-code]="r.code"><td style="font-family:monospace;">{{ r.code }}</td><td>{{ r.name }}</td><td>{{ r.kindLabel }}</td><td>{{ r.accountCode }} — {{ r.accountName }}</td>
                    <td>{{ r.bankName || '—' }}{{ r.accountNo ? ' / ' + r.accountNo : '' }}</td><td style="text-align:left;">{{ money(r.balance) }}</td>
                    <td><span class="badge {{ r.active ? 'badge-ok' : 'badge-muted' }}">{{ r.active ? 'شغّالة' : 'موقوفة' }}</span></td>
                    <td style="white-space:nowrap;">@if (can('edit')) { <button type="button" class="icon-btn btn-edit-tr" [attr.data-code]="r.code" title="تعديل" (click)="openTreasury(r)">✏️</button> }{{ ' ' }}<a class="btn btn-outline btn-sm" [routerLink]="['/accounting/reports']" [queryParams]="{ account: r.accountId }">🧾 كشف</a></td></tr>
                } @empty { <tr><td colspan="8" style="text-align:center;color:var(--ink-soft);padding:24px;">لا خزاين — اضغط «+ خزنة / حساب بنك». من أول خزنة، الدفعات الجديدة لازم تختار الخزنة.</td></tr> }
              </tbody>
            </table></div>
          }
        }
        @case ('reports') {
          <div class="filters-bar" id="glRepFilters">
            <label style="font-size:13px;">من <input type="date" class="input" id="glRepFrom" [(ngModel)]="rf.from" (ngModelChange)="load()"></label>
            <label style="font-size:13px;">لحد <input type="date" class="input" id="glRepTo" [(ngModel)]="rf.to" (ngModelChange)="load()"></label>
            <select id="glRepCc" class="input" [(ngModel)]="rf.costCenterId" (ngModelChange)="load()"><option value="">كل مراكز التكلفة</option>@for (c of jopts()?.costCenters || []; track c.id) { <option [value]="c.id">{{ c.code }} — {{ c.name }}</option> }</select>
          </div>
          @if (tb(); as b) {
            <div class="section-title">ميزان المراجعة <span class="badge {{ b.balanced ? 'badge-ok' : 'badge-err' }}" id="glTbBalanced">{{ b.balanced ? 'متوازن' : 'مش متوازن' }}</span> <span class="badge badge-muted">وضع ظل — مش رسمي</span></div>
            <div class="table-wrap"><table class="data-table" id="glTbTable">
              <thead><tr><th rowspan="2">الكود</th><th rowspan="2">الحساب</th><th colspan="2">الافتتاحي</th><th colspan="2">الحركة</th><th colspan="2">الختامي</th></tr><tr><th>مدين</th><th>دائن</th><th>مدين</th><th>دائن</th><th>مدين</th><th>دائن</th></tr></thead>
              <tbody>
                @for (r of b.rows; track r.accountId) {
                  <tr [attr.data-code]="r.code"><td style="font-family:monospace;"><a href="#" class="tb-acc" [attr.data-code]="r.code" (click)="$event.preventDefault(); openStatement(r.accountId)">{{ r.code }}</a></td><td>{{ r.name }}</td>
                    <td>{{ money(r.openDebit) }}</td><td>{{ money(r.openCredit) }}</td><td>{{ money(r.debit) }}</td><td>{{ money(r.credit) }}</td><td>{{ money(r.closeDebit) }}</td><td>{{ money(r.closeCredit) }}</td></tr>
                } @empty { <tr><td colspan="8" style="text-align:center;color:var(--ink-soft);padding:24px;">لا قيود مرحّلة في الفترة دي</td></tr> }
              </tbody>
              <tfoot><tr style="font-weight:700;" id="glTbTotals"><td colspan="2">الإجمالي</td><td>{{ money(b.totals.openDebit) }}</td><td>{{ money(b.totals.openCredit) }}</td><td>{{ money(b.totals.debit) }}</td><td>{{ money(b.totals.credit) }}</td><td>{{ money(b.totals.closeDebit) }}</td><td>{{ money(b.totals.closeCredit) }}</td></tr></tfoot>
            </table></div>
          }
          @if (st(); as s) {
            <div class="section-title" style="margin-top:14px;" id="glStTitle">كشف حساب {{ s.account.code }} — {{ s.account.name }} <span style="font-weight:600;font-size:12px;color:var(--ink-soft);">({{ s.account.typeLabel }}{{ s.account.includesChildren ? '، شامل الفروع' : '' }})</span></div>
            <div class="table-wrap"><table class="data-table" id="glStTable">
              <thead><tr><th>التاريخ</th><th>القيد</th><th>البيان</th><th>الحساب</th><th>مركز التكلفة</th><th>مدين</th><th>دائن</th><th>الرصيد</th></tr></thead>
              <tbody>
                <tr style="font-weight:700;"><td colspan="7">الرصيد الافتتاحي</td><td id="glStOpening">{{ money(s.opening) }}</td></tr>
                @for (r of s.rows; track $index) { <tr><td>{{ r.date }}</td><td style="font-family:monospace;">{{ r.number }}</td><td>{{ r.description }}</td><td>{{ r.accountCode }}</td><td>{{ r.costCenter }}</td><td>{{ money(r.debit) }}</td><td>{{ money(r.credit) }}</td><td>{{ money(r.balance) }}</td></tr> }
                <tr style="font-weight:700;"><td colspan="5">الإجمالي والرصيد الختامي</td><td>{{ money(s.totals.debit) }}</td><td>{{ money(s.totals.credit) }}</td><td id="glStClosing">{{ money(s.closing) }}</td></tr>
              </tbody>
            </table></div>
          }
        }
        @case ('statements') {
          <div class="filters-bar" id="glFsFilters">
            <label style="font-size:13px;">من <input type="date" class="input" id="glFsFrom" [(ngModel)]="sf.from" (ngModelChange)="load()"></label>
            <label style="font-size:13px;">لحد <input type="date" class="input" id="glFsTo" [(ngModel)]="sf.to" (ngModelChange)="load()"></label>
            <select id="glFsCc" class="input" [(ngModel)]="sf.costCenterId" (ngModelChange)="load()"><option value="">الشركة كلها</option>@for (c of jopts()?.costCenters || []; track c.id) { <option [value]="c.id">{{ c.code }} — {{ c.name }}</option> }</select>
          </div>
          @if (fs(); as f) {
            <div class="section-title">قايمة الدخل <span style="font-weight:600;font-size:12px;color:var(--ink-soft);">({{ f.from }} ← {{ f.to }})</span> <span class="badge badge-muted">وضع ظل — مش رسمي</span></div>
            <div class="table-wrap"><table class="data-table" id="glIsTable">
              <thead><tr><th>البند</th><th>المبلغ</th></tr></thead>
              <tbody>
                <tr style="font-weight:700;"><td colspan="2">الإيرادات</td></tr>
                @for (g of f.income.revenue.groups; track g.code) { <tr [attr.data-code]="g.code"><td>{{ g.code }} — {{ g.name }}</td><td>{{ money(g.total) }}</td></tr> }
                <tr style="font-weight:700;"><td>إجمالي الإيرادات</td><td id="glIsRevenue">{{ money(f.income.revenue.total) }}</td></tr>
                <tr style="font-weight:700;"><td colspan="2">المصروفات</td></tr>
                @for (g of f.income.expenses.groups; track g.code) { <tr [attr.data-code]="g.code"><td>{{ g.code }} — {{ g.name }}</td><td>{{ money(g.total) }}</td></tr> }
                <tr style="font-weight:700;"><td>إجمالي المصروفات</td><td id="glIsExpenses">{{ money(f.income.expenses.total) }}</td></tr>
              </tbody>
              <tfoot><tr style="font-weight:700;"><td>{{ +f.income.netProfit < 0 ? 'صافي الخسارة' : 'صافي الربح' }}</td><td id="glIsNet">{{ money(f.income.netProfit) }}</td></tr></tfoot>
            </table></div>
            @if (f.balanceSheet; as b) {
              <div class="section-title" style="margin-top:14px;">الميزانية في {{ b.asOf }} <span class="badge {{ b.balanced ? 'badge-ok' : 'badge-err' }}" id="glBsBalanced">{{ b.balanced ? 'متوازنة' : 'مش متوازنة' }}</span></div>
              <div class="table-wrap"><table class="data-table" id="glBsTable">
                <thead><tr><th>البند</th><th>المبلغ</th></tr></thead>
                <tbody>
                  <tr style="font-weight:700;"><td colspan="2">الأصول</td></tr>
                  @for (g of b.assets.groups; track g.code) { <tr [attr.data-code]="g.code"><td>{{ g.code }} — {{ g.name }}</td><td>{{ money(g.total) }}</td></tr> }
                  <tr style="font-weight:700;"><td>إجمالي الأصول</td><td id="glBsAssets">{{ money(b.assets.total) }}</td></tr>
                  <tr style="font-weight:700;"><td colspan="2">الالتزامات</td></tr>
                  @for (g of b.liabilities.groups; track g.code) { <tr [attr.data-code]="g.code"><td>{{ g.code }} — {{ g.name }}</td><td>{{ money(g.total) }}</td></tr> }
                  <tr style="font-weight:700;"><td colspan="2">حقوق الملكية</td></tr>
                  @for (g of b.equity.groups; track g.code) { <tr [attr.data-code]="g.code"><td>{{ g.code }} — {{ g.name }}</td><td>{{ money(g.total) }}</td></tr> }
                  <tr><td>ربح / خسارة لسه ماتقفلتش</td><td id="glBsUnclosed">{{ money(b.unclosedProfit) }}</td></tr>
                </tbody>
                <tfoot><tr style="font-weight:700;"><td>إجمالي الالتزامات وحقوق الملكية</td><td id="glBsRight">{{ money(b.totalLiabilitiesAndEquity) }}</td></tr></tfoot>
              </table></div>
            } @else { <div style="color:var(--ink-soft);font-size:13px;margin-top:10px;">الميزانية بتطلع للشركة كلها بس (من غير اختيار مركز تكلفة).</div> }
            <div class="section-title" style="margin-top:14px;">الربحية حسب مركز التكلفة (المشروع)</div>
            <div class="table-wrap"><table class="data-table" id="glCcProfit">
              <thead><tr><th>المركز</th><th>الإيرادات</th><th>المصروفات</th><th>الربح</th></tr></thead>
              <tbody>
                @for (r of f.byCostCenter; track r.code) { <tr [attr.data-code]="r.code"><td>{{ r.code }} — {{ r.name }}</td><td>{{ money(r.revenue) }}</td><td>{{ money(r.expenses) }}</td><td>{{ money(r.profit) }}</td></tr> }
                @empty { <tr><td colspan="4" style="text-align:center;color:var(--ink-soft);padding:24px;">لا إيرادات أو مصروفات مرحّلة في الفترة دي</td></tr> }
              </tbody>
            </table></div>
          }
        }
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
    </div>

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
          <div class="modal-header"><h3>{{ x.number || 'قيد (مسودة)' }} — {{ x.statusLabel }}</h3><button type="button" class="modal-close" (click)="modal.set(null)">×</button></div>
          <div class="modal-body">
            <div class="form-grid form-grid-2" id="glJInfo" style="font-size:13.5px;">
              <div><b>التاريخ:</b> {{ x.date }}</div><div><b>الحالة:</b>{{ ' ' }}<span id="glJStatusNow">{{ x.statusLabel }}</span>@if (x.approvalStatus) { <span class="muted" style="font-size:12px;"> (الاعتماد: {{ x.approvalStatus }})</span> }</div>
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
    @if (modal() === 'treasury' && trs(); as d) {
      <div class="modal-overlay" id="appModal" (click)="backdrop($event, 'modal')">
        <div class="modal" role="dialog" aria-modal="true">
          <div class="modal-header"><h3>{{ e.id ? 'تعديل ' + e.name : 'خزنة / حساب بنك جديد' }}</h3><button type="button" class="modal-close" (click)="modal.set(null)">×</button></div>
          <div class="modal-body"><div class="form-grid form-grid-2">
            <label>الكود *<input class="input" id="glTrCode" [(ngModel)]="e.code" [disabled]="!!e.id"></label>
            <label>الاسم *<input class="input" id="glTrName" [(ngModel)]="e.name"></label>
            @if (!e.id) {
              <label>النوع *<select class="input" id="glTrKind" [(ngModel)]="e.kind">@for (k of d.kinds; track k.code) { <option [value]="k.code">{{ k.label }}</option> }</select></label>
              <label>الحساب في الدليل *<select class="input" id="glTrAccount" [(ngModel)]="e.accountId"><option value="">— اختر —</option>@for (a of d.accounts; track a.id) { <option [value]="a.id">{{ a.code }} — {{ a.name }}</option> }</select></label>
            }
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
              <tbody>@for (j of x.journals; track j.id) { <tr><td style="font-family:monospace;">@if (j.number) { <a href="#" (click)="$event.preventDefault(); openJournalDetail(j.id)">{{ j.number }}</a> } @else { <a href="#" (click)="$event.preventDefault(); openJournalDetail(j.id)">مسودة</a> }</td><td>{{ j.date }}</td><td>{{ j.description }}</td><td>{{ money(j.total) }}</td><td>{{ statusLabel(j.status) }}</td></tr> }</tbody>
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
    }`,
})
export class AccountingPage implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly route = inject(ActivatedRoute);
  readonly session = inject(SessionService);
  private readonly toast = new LegacyToast();
  readonly tab = signal<Tab>('accounts');
  readonly acc = signal<P | null>(null);
  readonly cc = signal<P | null>(null);
  readonly fy = signal<P | null>(null);
  readonly error = signal('');
  readonly saving = signal(false);
  readonly modal = signal<'account' | 'cc' | 'reopen' | 'closeAccept' | 'journal' | 'jdetail' | 'treasury' | 'batch' | null>(null);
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
  filtered(rows: P[]) {
    const q = this.q.trim();
    return rows.filter((r) => (!this.typeF || r.type === this.typeF) && (!this.postableOnly || r.postable) && (!q || r.code.startsWith(q) || r.name.includes(q)));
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
    return new Promise((resolve, reject) => { const sc = document.createElement('script'); sc.src = '/legacy/vendor/xlsx.full.min.js'; sc.onload = () => resolve(w.XLSX); sc.onerror = () => reject(new Error('تعذّر تحميل مكتبة Excel')); document.head.appendChild(sc); });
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
    this.e = r ? { id: r.id, rev: r.rev, code: r.code, name: r.name, bankName: r.bankName, accountNo: r.accountNo, active: r.active } : { id: '', code: '', name: '', kind: 'cash', accountId: '', bankName: '', accountNo: '' };
    this.modal.set('treasury');
  }
  saveTreasury() {
    const e = this.e;
    return this.run(() => e.id ? firstValueFrom(this.http.patch(`/api/v1/gl/treasuries/${encodeURIComponent(e.id)}`, { rev: e.rev, name: e.name, bankName: e.bankName, accountNo: e.accountNo, active: e.active }))
      : firstValueFrom(this.http.post('/api/v1/gl/treasuries', { code: e.code, name: e.name, kind: e.kind, accountId: e.accountId, bankName: e.bankName, accountNo: e.accountNo }, this.headers())), e.id ? 'تم التعديل' : 'اتضافت الخزنة');
  }

  // ---------- القيود
  async openJournal(x: P | null) {
    this.error.set('');
    if (!this.jopts()) this.jopts.set(await firstValueFrom(this.http.get<P>('/api/v1/gl/journals/form-options')));
    this.e = x ? { id: x.id, rev: x.rev, date: x.date, description: x.description, lines: x.lines.map((l: P) => ({ accountId: l.accountId, costCenterId: l.costCenterId || '', debit: Number(l.debit) ? l.debit : '', credit: Number(l.credit) ? l.credit : '', description: l.description })) }
      : { id: '', date: this.jopts()?.today || '', description: '', lines: [this.blankLine(), this.blankLine()] };
    this.modal.set('journal');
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
