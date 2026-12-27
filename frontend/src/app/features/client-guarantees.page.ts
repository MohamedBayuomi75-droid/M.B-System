import { HttpClient, HttpParams } from '@angular/common/http';
import { Component, computed, inject, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { fmtDate } from '../core/legacy-format';
import { formatCost } from '../core/money';
import { errorMessage } from '../core/session.service';
import { loadTreasuryOptions, TreasuryOption } from '../core/treasury-options';
import { ASSET_FORM_STYLES, askReason, beforeOpeningText, dateText, idem, nameChoices, pickFile, todayIso, treasuryChoices, uploadFor } from './asset-forms.shared';
import { DocAttachComponent, ToolsSpec } from './client-tools';
import { LegacyToast } from './legacy-toast';
import { MbSelectComponent } from './mb-select.component';

/* eslint-disable @typescript-eslint/no-explicit-any */
type R = any;
const API = '/api/v1/client-guarantees';
/** الأنواع الثلاثة الأساسية بأسمائها، والقديمة بتفضل متاحة تحتها */
const MAIN_TYPES = [{ value: 'ضمان ابتدائي (مناقصة)', label: 'تأمين ابتدائي لمناقصة (1251)' }, { value: 'ضمان حسن تنفيذ', label: 'ضمان نهائي / حسن تنفيذ (1245)' }, { value: 'ضمان دفعة مقدمة', label: 'ضمان دفعة مقدمة (1245)' }];
const OTHER_TYPES = ['ضمان أعمال صيانة', 'ضمان نهائي', 'ضمان احتجاز', 'خطاب ضمان بنكي', 'أخرى'];

/**
 * خطابات الضمان والتأمين الابتدائي الصادرة منا (13م.6هـ + الدفعة 5) — تبويب في /accounting/assets، ونفسه /client-guarantees.
 * الغطاء النقدي والعمولة بيتسجّلوا حركة بانتظار اعتماد حد تاني، والاعتماد بيرحّل القيد. التحرير والمصادرة والإلغاء نهائية وبسبب، ومفيش حذف.
 */
@Component({
  selector: 'app-client-guarantees',
  imports: [FormsModule, DocAttachComponent, MbSelectComponent],
  styles: [ASSET_FORM_STYLES],
  template: `
    <div id="gaPage">
      @if (data(); as d) {
        <div class="stats-row" style="margin-bottom:12px;" data-cu="1">
          <div class="stat-card stat-key"><div class="num" id="gaLive">{{ money(d.totals.live) }}</div><div class="lbl">سارية ({{ d.totals.liveCount }})</div></div>
          <div class="stat-card"><div class="num" id="gaSoon">{{ d.totals.soon }}</div><div class="lbl">تنتهي خلال 30 يوم</div></div>
          <div class="stat-card debt"><div class="num" id="gaExpired">{{ money(d.totals.expired) }}</div><div class="lbl">منتهية ({{ d.totals.expiredCount }})</div></div>
          <div class="stat-card"><div class="num" id="gaHeld">{{ money(d.totals.coverHeld) }}</div><div class="lbl">غطاء نقدي محجوز</div></div>
          <div class="stat-card"><div class="num" id="gaPending">{{ d.totals.pending }}</div><div class="lbl">حركات بانتظار الاعتماد</div></div>
        </div>
      }
      <div class="filters-bar">
        <mb-select inputId="gaCust" [search]="true" ariaLabel="العميل" [options]="custFilter()" [(ngModel)]="customerId" (ngModelChange)="load()" />
        <select id="gaStatus" class="input" [(ngModel)]="status" (ngModelChange)="load()"><option value="">كل الحالات</option>@for (s of statuses; track s) { <option [value]="s">{{ s }}</option> }</select>
        <select id="gaType" class="input" [(ngModel)]="type" (ngModelChange)="load()"><option value="">كل الأنواع</option>@for (t of mainTypes; track t.value) { <option [value]="t.value">{{ t.label }}</option> }@for (t of otherTypes; track t) { <option [value]="t">{{ t }}</option> }</select>
      </div>
      @if (error()) { <div class="alert alert-danger" id="gaError">{{ error() }}</div> }
      @if (data(); as d) {
        <div class="table-wrap"><table class="data-table" id="gaTable">
          <thead><tr><th>الكود</th><th>النوع</th><th>العميل</th><th>رقم الخطاب / البنك</th><th>المبلغ</th><th>الغطاء النقدي</th><th>الانتهاء</th><th>الحالة</th><th>إجراءات</th></tr></thead>
          <tbody>
            @for (g of d.items; track g.id) {
              <tr [attr.data-ga]="g.id">
                <td>{{ g.code }}</td><td>{{ typeText(g.type) }}@if (g.tenderName) { <div style="font-size:.8em;color:var(--ink-soft);">{{ g.tenderName }}</div> }</td><td>{{ nameOf(g.customerId) }}</td>
                <td>{{ g.letterNo || '—' }}<div style="font-size:.8em;color:var(--ink-soft);">{{ g.issuer }}</div></td>
                <td><b>{{ money(g.amount) }}</b></td><td class="ga-cover">{{ money(g.coverHeld) }}</td><td>{{ g.expiryDate ? fmtDate(g.expiryDate) : '—' }}@if (g.daysLeft !== null && g.daysLeft >= 0 && g.daysLeft <= 30) { <small style="color:#d97706;"> (باقي {{ g.daysLeft }} يوم)</small> }</td>
                <td class="ga-eff">{{ g.effectiveStatus }}</td>
                <td>
                  <div class="fa-acts">
                    <button type="button" class="btn btn-outline btn-sm ga-open" (click)="show(g.id)">التفاصيل</button>
                    <app-doc-attach collection="client-guarantees" [recordId]="g.id" [canEdit]="!!o()?.can?.edit && g.status !== 'ملغي'" />
                    @if (g.status === 'بانتظار الاعتماد') { <button type="button" class="btn btn-outline btn-sm ga-edit" [disabled]="!o()?.can?.edit" (click)="openEdit(g)">تعديل</button> }
                    @if ((g.status === 'ساري' || g.status === 'قيد التجديد') && !g.pendingEvent) {
                      <button type="button" class="btn btn-outline btn-sm btn-ga-renew" [attr.data-id]="g.id" [disabled]="!o()?.can?.edit || busy()" (click)="openAction(g, 'renew')">تمديد</button>
                      <button type="button" class="btn btn-outline btn-sm btn-ga-release" [attr.data-id]="g.id" [disabled]="!o()?.can?.edit || busy()" title="تحرير الخطاب واسترداد الغطاء" (click)="openAction(g, 'release')">تحرير</button>
                      <button type="button" class="btn btn-outline btn-sm btn-ga-seize" [attr.data-id]="g.id" [disabled]="!o()?.can?.edit || busy()" (click)="openAction(g, 'seize')">مصادرة</button>
                    }
                    @if (['ساري', 'قيد التجديد', 'بانتظار الاعتماد'].includes(g.status) && (!g.pendingEvent || g.pendingEvent.kind === 'issue')) { <button type="button" class="btn btn-outline btn-sm btn-ga-cancel" [attr.data-id]="g.id" [disabled]="!o()?.can?.edit || busy()" (click)="cancel(g)">إلغاء</button> }
                  </div>
                  @if (g.pendingEvent; as e) { <div class="fa-wait"><span>{{ e.kindLabel }} بانتظار الاعتماد: {{ eventText(e) }}</span><div class="fa-acts">
                    @if (e.can.approve) { <button type="button" class="btn btn-primary btn-sm ge-approve" [disabled]="busy()" (click)="decide(e, 'approve')">اعتماد</button> }
                    @if (e.can.reject) { <button type="button" class="btn btn-outline btn-sm ge-reject" [disabled]="busy()" (click)="decide(e, 'reject')">رفض</button> }
                    @if (e.can.cancel) { <button type="button" class="btn btn-outline btn-sm ge-cancel" [disabled]="busy()" (click)="decide(e, 'cancel')">إلغاء الحركة</button> }
                  </div></div> }
                </td>
              </tr>
            } @empty { <tr><td colspan="9" style="text-align:center;color:var(--ink-soft);padding:24px;">لا ضمانات</td></tr> }
          </tbody>
        </table></div>
      } @else if (!error()) { <p>جاري التحميل…</p> }
    </div>

    @if (f(); as fm) {
      <div class="modal-overlay" id="gaModal" (click)="f.set(null)">
        <div class="modal" style="max-width:960px;" (click)="$event.stopPropagation()">
          <div class="modal-header"><h3>{{ fm.id ? 'تعديل ' + fm.code : 'خطاب ضمان جديد' }}</h3><button type="button" class="modal-close" (click)="f.set(null)">×</button></div>
          <div class="modal-body">
            <div class="form-grid gx-row">
              <label class="gx-f">النوع *<select class="input" id="gafType" [(ngModel)]="fm.type">@for (t of mainTypes; track t.value) { <option [value]="t.value">{{ t.label }}</option> }<optgroup label="أنواع أخرى">@for (t of otherTypes; track t) { <option [value]="t">{{ t }}</option> }</optgroup></select></label>
              <div class="gx-f"><span>العميل / الجهة *</span><mb-select inputId="gafCust" [search]="true" ariaLabel="العميل" placeholder="اختر العميل" [options]="customers()" [(ngModel)]="fm.customerId" (ngModelChange)="fm.contractId = ''" [disabled]="!!fm.id" /></div>
              <label class="gx-f">اسم المناقصة<input class="input" id="gafTender" [(ngModel)]="fm.tenderName" /></label>
            </div>
            <div class="form-grid gx-row">
              <div class="gx-f"><span>العقد</span><mb-select inputId="gafContract" [search]="true" ariaLabel="العقد" [options]="contractChoices(fm.customerId)" [(ngModel)]="fm.contractId" /></div>
              <div class="gx-f"><span>المشروع</span><mb-select inputId="gafProj" [search]="true" ariaLabel="المشروع" [options]="projects()" [(ngModel)]="fm.projectId" [disabled]="!!fm.contractId" /></div>
              <label class="gx-f">النسبة من العقد %<input class="input" id="gafPct" type="number" min="0" max="100" step="any" [(ngModel)]="fm.pct" /></label>
            </div>
            <div class="form-grid gx-row">
              <label class="gx-f">رقم الخطاب<input class="input" id="gafLetter" [(ngModel)]="fm.letterNo" /></label>
              <label class="gx-f">البنك المصدر<input class="input" id="gafIssuer" [(ngModel)]="fm.issuer" /></label>
              <label class="gx-f">مبلغ الخطاب *<input class="input" id="gafAmount" type="number" min="0" step="any" [(ngModel)]="fm.amount" /></label>
            </div>
            <div class="form-grid gx-row">
              <label class="gx-f">تاريخ الإصدار *<input class="input gx-date" id="gafIssue" type="date" [attr.data-text]="dateText(fm.issueDate)" [(ngModel)]="fm.issueDate" /></label>
              <label class="gx-f">تاريخ الانتهاء<input class="input gx-date" id="gafExpiry" type="date" [attr.data-text]="dateText(fm.expiryDate)" [(ngModel)]="fm.expiryDate" /></label>
              <label class="gx-f">مصدر الغطاء والعمولة<select class="input" id="gafFund" [(ngModel)]="fm.fund" [disabled]="!!fm.id"><option value="treasury">خزنة / بنك</option><option value="opening">ضمن الأرصدة الافتتاحية (من غير حركة)</option></select></label>
            </div>
            <div class="form-grid gx-row">
              <div class="gx-f"><span>الغطاء النقدي</span><div class="gx-amt"><select class="input" id="gafCoverMode" aria-label="طريقة حساب الغطاء" [(ngModel)]="fm.coverMode"><option value="pct">نسبة %</option><option value="amount">مبلغ</option></select><input class="input" id="gafCover" type="number" min="0" step="any" aria-label="الغطاء" [(ngModel)]="fm.cover" /></div></div>
              <label class="gx-f">عمولة ومصاريف البنك<input class="input" id="gafFee" type="number" min="0" step="any" [(ngModel)]="fm.commission" [disabled]="fm.fund === 'opening'" /></label>
              <div class="gx-f"><span>الخزنة / البنك (المتاح)</span><mb-select inputId="gafTr" [search]="true" ariaLabel="الخزنة أو البنك" placeholder="اختر الخزنة أو البنك" [options]="treasuries()" [(ngModel)]="fm.treasuryId" [disabled]="fm.fund === 'opening'" /></div>
            </div>
            <div class="form-grid gx-row">
              <label class="gx-f">ملاحظات<input class="input" id="gafNotes" [(ngModel)]="fm.notes" /></label>
              @if (!fm.id) { <div class="gx-f"><span>صورة الخطاب</span><div class="gx-amt"><label class="btn btn-outline btn-sm" style="margin:0;display:inline-flex;flex-direction:row;">📎 اختيار ملف<input type="file" id="gafFile" hidden accept=".pdf,.jpg,.jpeg,.png,.docx,.xlsx" (change)="pickFile(fm, $event)" /></label><small>{{ fm.file?.name || 'لم يتم اختيار ملف' }}</small></div></div> }
            </div>
            @if (early(fm); as t) { <div class="alert alert-danger gx-hint" role="alert" id="gafEarly">{{ t }}</div> }
            <p class="page-sub gx-hint">لو فيه غطاء أو عمولة: الخطاب بيستنى اعتماد مستخدم تاني، والقيد بيترحّل مع الاعتماد. من غيرهم بيتسجّل ساري على طول.</p>
          </div>
          <div class="modal-footer">
            <button type="button" class="btn btn-outline" (click)="f.set(null)">إلغاء</button>
            <button type="button" class="btn btn-primary" id="btnSaveGar" [disabled]="busy() || !!early(fm)" (click)="save()">حفظ</button>
          </div>
        </div>
      </div>
    }

    @if (act(); as a) {
      <div class="modal-overlay" id="gaActModal" (click)="act.set(null)">
        <div class="modal" style="max-width:720px;" (click)="$event.stopPropagation()">
          <div class="modal-header"><h3>{{ a.title }} — {{ a.g.code }}</h3><button type="button" class="modal-close" (click)="act.set(null)">×</button></div>
          <div class="modal-body">
            <div class="fa-info"><div><b>مبلغ الخطاب</b>{{ money(a.g.amount) }}</div><div><b>الغطاء المحجوز</b>{{ money(a.g.coverHeld) }}</div><div><b>الانتهاء الحالي</b>{{ a.g.expiryDate ? fmtDate(a.g.expiryDate) : '—' }}</div></div>
            <div class="form-grid gx-row">
              @if (a.kind === 'renew') {
                <label class="gx-f">تاريخ الانتهاء الجديد *<input class="input gx-date" id="gaaDate" type="date" [attr.data-text]="dateText(a.date)" [(ngModel)]="a.date" /></label>
                <label class="gx-f">رقم الخطاب الجديد<input class="input" id="gaaLetter" [(ngModel)]="a.letterNo" /></label>
                <label class="gx-f">عمولة التمديد<input class="input" id="gaaFee" type="number" min="0" step="any" [(ngModel)]="a.commission" /></label>
                <label class="gx-f">تاريخ خصم العمولة<input class="input gx-date" id="gaaFeeDate" type="date" [attr.data-text]="dateText(a.feeDate)" [(ngModel)]="a.feeDate" /></label>
              } @else { <label class="gx-f">التاريخ *<input class="input gx-date" id="gaaDate" type="date" [attr.data-text]="dateText(a.date)" [(ngModel)]="a.date" /></label> }
              @if (a.kind === 'seize') {
                <label class="gx-f">مبلغ إضافي مخصوم من البنك<input class="input" id="gaaExtra" type="number" min="0" step="any" [(ngModel)]="a.extra" /></label>
                <label class="gx-f">الحساب<select class="input" id="gaaAcc" [(ngModel)]="a.accountKey">@for (x of o()?.seizeAccounts ?? []; track x.key) { <option [value]="x.key">{{ x.label }}</option> }</select></label>
              }
              <div class="gx-f"><span>{{ a.kind === 'release' ? 'الغطاء يرجع إلى (المتاح)' : 'الخزنة / البنك (المتاح)' }}</span><mb-select inputId="gaaTr" [search]="true" ariaLabel="الخزنة أو البنك" placeholder="اختر الخزنة أو البنك" [options]="treasuries()" [(ngModel)]="a.treasuryId" /></div>
            </div>
            <label class="gx-f">{{ a.kind === 'seize' ? 'السبب *' : 'ملاحظات' }}<textarea class="input" id="gaaNote" rows="2" [(ngModel)]="a.note"></textarea></label>
          </div>
          <div class="modal-footer">
            <button type="button" class="btn btn-outline" (click)="act.set(null)">إلغاء</button>
            <button type="button" class="btn btn-primary" id="btnGaAct" [disabled]="busy()" (click)="runAction()">تأكيد</button>
          </div>
        </div>
      </div>
    }

    @if (x(); as x) {
      <div class="modal-overlay" id="gaView" (click)="close()">
        <div class="modal" style="max-width:920px;" (click)="$event.stopPropagation()">
          <div class="modal-header"><h3>{{ x.code }} — {{ typeText(x.type) }} ({{ x.effectiveStatus }})</h3><button type="button" class="modal-close" (click)="close()">×</button></div>
          <div class="modal-body">
            <div class="fa-info"><div><b>العميل</b>{{ nameOf(x.customerId) }}</div><div><b>رقم الخطاب</b>{{ x.letterNo || '—' }}</div><div><b>البنك المصدر</b>{{ x.issuer || '—' }}</div><div><b>مبلغ الخطاب</b>{{ money(x.amount) }}</div><div><b>الغطاء المحجوز</b>{{ money(x.coverHeld) }}</div><div><b>العمولة</b>{{ money(x.commission) }}</div>
              <div><b>الإصدار</b>{{ fmtDate(x.issueDate) }}</div><div><b>الانتهاء</b>{{ x.expiryDate ? fmtDate(x.expiryDate) : '—' }}</div><div><b>المناقصة</b>{{ x.tenderName || '—' }}</div><div><b>ملاحظات</b>{{ x.notes || '—' }}</div>@if (x.cancelReason) { <div><b>سبب الإلغاء</b>{{ x.cancelReason }}</div> }</div>
            <h4 class="section-title">الحركات المالية</h4>
            <div class="table-wrap"><table class="data-table" id="geTable"><thead><tr><th>الرقم</th><th>الحركة</th><th>التاريخ</th><th>الغطاء</th><th>العمولة</th><th>إضافي</th><th>الخزنة / البنك</th><th>الحالة</th><th>القيد</th><th>إجراءات</th></tr></thead><tbody>
              @for (e of x.events; track e.id) { <tr [attr.data-ge]="e.id"><td>{{ e.code }}</td><td>{{ e.kindLabel }}</td><td>{{ fmtDate(e.date) }}</td><td>{{ money(e.cover) }}</td><td>{{ money(e.commission) }}</td><td>{{ money(e.extra) }}</td><td>{{ e.treasuryName || '—' }}</td><td>{{ e.status }}</td><td>{{ e.journal || '—' }}</td>
                <td>@if (e.can.cancel) { <button type="button" class="btn btn-outline btn-sm ge-undo" [disabled]="busy()" (click)="decide(e, 'cancel')">إلغاء الحركة</button> }</td></tr> } @empty { <tr><td colspan="10" style="text-align:center;color:var(--ink-soft);">مفيش حركات مالية على الخطاب</td></tr> }</tbody></table></div>
            <h4 class="section-title">سجل التمديد</h4>
            <div class="table-wrap"><table class="data-table"><thead><tr><th>من</th><th>إلى</th><th>ملاحظات</th></tr></thead><tbody>@for (r of x.renewals; track $index) { <tr><td>{{ r.fromDate ? fmtDate(r.fromDate) : '—' }}</td><td>{{ fmtDate(r.toDate) }}</td><td>{{ r.note || '—' }}</td></tr> } @empty { <tr><td colspan="3" style="text-align:center;color:var(--ink-soft);">ماتمددش قبل كده</td></tr> }</tbody></table></div>
          </div>
        </div>
      </div>
    }`,
})
export class ClientGuaranteesComponent implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly route = inject(ActivatedRoute);
  private readonly toast = new LegacyToast();
  readonly data = signal<R>(null); readonly o = signal<R>(null); readonly error = signal(''); readonly busy = signal(false); readonly tr = signal<TreasuryOption[]>([]);
  readonly f = signal<R>(null); readonly act = signal<R>(null); readonly x = signal<R>(null);
  customerId = ''; status = ''; type = '';
  readonly statuses = ['بانتظار الاعتماد', 'ساري', 'قرب الانتهاء', 'قيد التجديد', 'منتهي', 'محرَّر', 'مصادَر', 'ملغي'];
  readonly mainTypes = MAIN_TYPES; readonly otherTypes = OTHER_TYPES;
  fmtDate = fmtDate; money = formatCost; dateText = dateText; pickFile = pickFile;
  readonly canAdd = computed(() => !!this.o()?.can?.add);
  /** الغطاء أو العمولة من الخزنة حركة مالية، فتاريخها مايبقاش قبل الأرصدة الافتتاحية */
  early = (f: R) => { const has = (v: unknown) => !/^0*(\.0*)?$/.test(String(v ?? '').trim()); return f.fund !== 'opening' && (has(f.cover) || has(f.commission)) ? beforeOpeningText(this.o()?.openingDate, f.issueDate, '، أو «ضمن الأرصدة الافتتاحية» لو الغطاء داخل فيها') : ''; };
  typeText = (t: string) => MAIN_TYPES.find((x) => x.value === t)?.label.replace(/ \(\d+\)$/, '') ?? t;
  nameOf = (id: string) => (this.o()?.customers ?? []).find((c: R) => c.id === id)?.name ?? id;
  readonly customers = computed(() => nameChoices(this.o()?.customers)); readonly custFilter = computed(() => nameChoices(this.o()?.customers, 'كل العملاء'));
  readonly projects = computed(() => nameChoices(this.o()?.projects, '— بدون —')); readonly treasuries = computed(() => treasuryChoices(this.tr()));
  contractChoices = (cid: string) => nameChoices((this.o()?.contracts ?? []).filter((c: R) => c.customerId === cid).map((c: R) => ({ id: c.id, name: `${c.code} — ${c.title}` })), '— بدون عقد —');
  eventText(e: R): string {
    const part = (l: string, v: string) => (/^0(\.0+)?$/.test(v) ? '' : `${l} ${formatCost(v)}`);
    return [part('غطاء', e.cover), part('عمولة', e.commission), part('إضافي', e.extra), e.newExpiry ? `حتى ${fmtDate(e.newExpiry)}` : '', e.treasuryName].filter(Boolean).join(' — ');
  }

  async ngOnInit() {
    try { this.o.set(await firstValueFrom(this.http.get<R>(`${API}/options`))); } catch (err) { this.error.set(errorMessage(err, 'تعذر تحميل الضمانات')); return; }
    await this.load();
    const open = this.route.snapshot.queryParamMap.get('open'); if (open) await this.show(open);
  }
  private seq = 0;
  async load() {
    const my = ++this.seq; // رد متأخر من فلتر سابق مايكتبش فوق الأحدث
    this.error.set('');
    void loadTreasuryOptions(this.http).then((r) => this.tr.set(r));
    let p = new HttpParams();
    if (this.customerId) p = p.set('customerId', this.customerId);
    if (this.status) p = p.set('status', this.status);
    if (this.type) p = p.set('type', this.type);
    try { const d = await firstValueFrom(this.http.get<R>(API, { params: p })); if (my === this.seq) this.data.set(d); }
    catch (err) { if (my === this.seq) this.error.set(errorMessage(err, 'تعذر تحميل الضمانات')); }
  }
  async show(id: string) { try { this.x.set(await firstValueFrom(this.http.get<R>(`${API}/${id}`))); } catch (err) { this.toast.show(errorMessage(err, 'تعذر فتح الخطاب')); } }
  close() { this.x.set(null); }
  private async run(job: () => Promise<unknown>, okText: string, fail: string): Promise<boolean> {
    this.busy.set(true);
    try { await job(); this.toast.show(okText); await this.load(); const x = this.x(); if (x) await this.show(x.id); return true; } catch (err) { this.toast.show(errorMessage(err, fail)); return false; } finally { this.busy.set(false); }
  }
  openNew() { this.f.set({ customerId: '', contractId: '', projectId: '', type: MAIN_TYPES[1].value, tenderName: '', letterNo: '', issuer: '', amount: '', pct: '', issueDate: todayIso(), expiryDate: '', fund: 'treasury', coverMode: 'pct', cover: '', commission: '', treasuryId: '', notes: '', file: null }); }
  openEdit(g: R) { this.f.set({ ...g, contractId: g.contractId ?? '', projectId: g.projectId ?? '', tenderName: g.tenderName ?? '', letterNo: g.letterNo ?? '', issuer: g.issuer ?? '', pct: g.pct ?? '', expiryDate: g.expiryDate ?? '', coverMode: 'amount', cover: g.coverAmount, treasuryId: g.treasuryId ?? '', notes: g.notes ?? '', file: null }); }
  async save() {
    const f = this.f(); if (!f) return;
    const str = (v: unknown) => String(v ?? '').trim();
    if (!f.customerId) { this.toast.show('اختر العميل'); return; }
    if (!str(f.amount)) { this.toast.show('أدخل المبلغ'); return; }
    const body: R = { type: f.type, amount: str(f.amount), issueDate: f.issueDate };
    if (!f.id) body.customerId = f.customerId;
    if (f.contractId) body.contractId = f.contractId; else if (f.projectId) body.projectId = f.projectId;
    for (const k of ['letterNo', 'issuer', 'pct', 'expiryDate', 'notes', 'tenderName']) if (str(f[k])) body[k] = str(f[k]);
    if (str(f.cover)) body[f.coverMode === 'pct' ? 'coverPct' : 'coverAmount'] = str(f.cover);
    if (f.fund === 'opening') body.fund = 'opening'; else { if (str(f.commission)) body.commission = str(f.commission); if (f.treasuryId) body.treasuryId = f.treasuryId; }
    const ok = await this.run(async () => {
      const r: R = await firstValueFrom(f.id ? this.http.patch(`${API}/${f.id}`, { ...body, rev: f.rev }) : this.http.post(API, body, idem()));
      if (f.file) await uploadFor(this.http, 'client-guarantees', r.id, f.file).catch((err) => this.toast.show('الخطاب اتحفظ، لكن ' + errorMessage(err, 'المرفق ماترفعش')));
    }, 'تم حفظ الضمان', 'تعذّر الحفظ');
    if (ok) this.f.set(null);
  }
  openAction(g: R, kind: 'renew' | 'release' | 'seize') {
    const titles = { renew: 'تمديد / تجديد', release: 'تحرير واسترداد الغطاء', seize: 'مصادرة' };
    this.act.set({ g, kind, title: titles[kind], date: kind === 'renew' ? '' : todayIso(), feeDate: todayIso(), letterNo: '', note: '', commission: '', extra: '', accountKey: 'expense.penalties', treasuryId: g.treasuryId ?? '' });
  }
  async runAction() {
    const a = this.act(); if (!a) return;
    const note = String(a.note ?? '').trim(), num = (v: unknown) => String(v ?? '').trim(), body: R = { rev: a.g.rev, ...(note ? { note } : {}), ...(a.treasuryId ? { treasuryId: a.treasuryId } : {}) };
    if (a.kind === 'renew') { if (!a.date) { this.toast.show('حدد تاريخ الانتهاء الجديد'); return; } body.newExpiry = a.date; if (num(a.letterNo)) body.letterNo = num(a.letterNo); if (num(a.commission)) { body.commission = num(a.commission); body.date = a.feeDate; } }
    else {
      if (a.kind === 'seize' && !note) { this.toast.show('اكتب سبب المصادرة'); return; }
      if (a.date) body.date = a.date;
      if (a.kind === 'seize') { body.accountKey = a.accountKey; if (num(a.extra)) body.extra = num(a.extra); }
    }
    if (await this.run(() => firstValueFrom(this.http.post(`${API}/${a.g.id}/${a.kind}`, body, idem())), 'تم', 'تعذّر التنفيذ')) this.act.set(null);
  }
  async decide(e: R, verb: 'approve' | 'reject' | 'cancel') {
    const body: R = { rev: e.rev };
    if (verb !== 'approve') { const why = askReason(verb === 'reject' ? 'سبب الرفض؟' : 'سبب إلغاء الحركة؟'); if (why === null) return; body.reason = why; }
    await this.run(() => firstValueFrom(this.http.post(`/api/v1/guarantee-events/${e.id}/${verb}`, body, idem())), { approve: 'تم الاعتماد', reject: 'تم الرفض', cancel: 'تم إلغاء الحركة' }[verb], 'العملية ماتمّتش');
  }
  async cancel(g: R) {
    const reason = askReason('سبب إلغاء الضمان؟'); if (reason === null) return;
    if (!reason) { this.toast.show('سبب الإلغاء إلزامي'); return; }
    await this.run(() => firstValueFrom(this.http.post(`${API}/${g.id}/cancel`, { rev: g.rev, reason }, idem())), 'تم الإلغاء', 'تعذّر الإلغاء');
  }
  toolsSpec = (): ToolsSpec => ({ title: 'خطابات الضمان', file: 'خطابات-الضمان.xlsx', head: ['الكود', 'النوع', 'العميل', 'رقم الخطاب', 'الجهة', 'المبلغ', 'الغطاء المحجوز', 'الانتهاء', 'الحالة'], numCols: [5, 6],
    rows: (this.data()?.items ?? []).map((g: R) => [g.code, this.typeText(g.type), this.nameOf(g.customerId), g.letterNo ?? '', g.issuer ?? '', g.amount, g.coverHeld, g.expiryDate ?? '', g.effectiveStatus]) });
}
