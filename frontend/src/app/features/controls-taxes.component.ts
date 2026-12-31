import { HttpClient } from '@angular/common/http';
import { Component, inject, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { firstValueFrom } from 'rxjs';
import { AskService } from '../core/ask.service';
import { AmountPipe, dmy2 } from '../core/display.pipes';
import { formatMoney } from '../core/money';
import { errorMessage, SessionService } from '../core/session.service';
import { LegacyToast } from './legacy-toast';
import { MbOption, MbSelectComponent } from './mb-select.component';

interface TaxVersion { id: string; code: string; version: number; status: string; method: string; rate: string | null; fixed_amount: string | null; base: string; base_ratio: string; effective_from: string; effective_to: string | null; legal_ref: string | null; change_reason: string; created_by: string; decision_note: string | null; applies_to: string[] }
interface TaxCode { code: string; name: string; category: string; is_tax: boolean; status: string; versions: TaxVersion[] }
interface Line { code: string; version: number; amount: string; exemptReason: string | null }
const STATUS: Record<string, string> = { draft: 'مسودة', pending: 'بانتظار الاعتماد', approved: 'معتمد', suspended: 'موقوف', rejected: 'مرفوض' };
const BADGE: Record<string, string> = { approved: 'badge-ok', pending: 'badge-warn' };
/** المستندات اللي البرنامج بيطلب لها نسبة فعلًا */
const DOCS: MbOption[] = [{ value: 'supplier-invoice', label: 'فاتورة مورد' }, { value: 'client-certificate', label: 'مستخلص عميل' }, { value: 'subcontractor-certificate', label: 'مستخلص مقاول باطن' }];
const emptyVersion = (code: string) => ({ code, method: 'PERCENT', rate: '', templateRate: '', fixedAmount: '', brackets: [{ upTo: '', rate: '' }], base: 'NET_OF_DISCOUNT', baseRatio: '100', minBase: '', maxBase: '', floorBase: '', appliesTo: [] as string[],
  bearer: 'COUNTERPARTY', collector: 'COUNTERPARTY_CHARGES', effectiveFrom: '', effectiveTo: '', contractFrom: '', contractTo: '', legalRef: '', notesCfo: '', notesAdvisor: '', changeReason: '' });

/**
 * «الضرائب والاستقطاعات» (B-21): المدير بيعدّ (مسودة ← إرسال)، وصاحب «اعتماد» (شخص تاني) بيعتمد أو يرفض أو يوقف. الحساب بالمعتمد الساري بس.
 */
@Component({
  selector: 'app-controls-taxes',
  imports: [FormsModule, AmountPipe, MbSelectComponent],
  template: `
    @if (error() && !version() && !newCode()) { <div class="err" role="alert" id="taxError">{{ error() }}</div> }
    <div class="settings-card" id="taxCard">
      <div class="section-title" style="margin-top:0;">النسب المعتمدة وتواريخ سريانها</div>
      <p class="page-sub">مفيش نسبة بتتطبّق قبل ما يعتمدها شخص غير اللي أعدّها. الإصدار المعتمد مابيتعدّلش: التغيير بيبقى إصدار جديد بتاريخ سريان.</p>
      @if (canPrepare) {
        <div class="btn-row" style="margin-bottom:12px;">
          <button type="button" class="btn btn-primary" id="taxCodeNew" (click)="openCode()">+ كود جديد</button>
          @if (codes().length) { <button type="button" class="btn btn-outline" id="taxVersionNew" (click)="openVersion()">+ إصدار جديد</button> }
        </div>
      }
      <div class="table-wrap"><table class="data-table" id="taxTable">
        <thead><tr><th>الضريبة أو الاستقطاع</th><th>النوع</th><th>إصدار</th><th>النسبة أو القيمة</th><th>من تاريخ</th><th>إلى تاريخ</th><th>المرجع</th><th>الحالة</th><th>إجراء</th></tr></thead>
        <tbody>
          @for (c of codes(); track c.code) {
            @for (v of c.versions; track v.id) {
              <tr [attr.data-version]="v.id" [attr.data-status]="v.status">
                <td><b>{{ c.name }}</b><div class="set-dim"><bdi dir="ltr">{{ c.code }}</bdi></div></td><td>{{ catLabel(c.category) }}</td><td>{{ v.version }}</td>
                <td>{{ valueText(v) }}</td><td class="tax-from">{{ dmy2(v.effective_from) }}</td><td class="tax-to">{{ v.effective_to ? dmy2(v.effective_to) : 'مفتوح' }}</td><td>{{ v.legal_ref || '—' }}</td>
                <td><span class="badge" [class]="badge(v.status)">{{ statusLabel(v.status) }}</span>@if (v.decision_note) { <div class="set-dim">{{ v.decision_note }}</div> }</td>
                <td><div class="btn-row" style="gap:6px;">
                  @if (canPrepare && v.status === 'draft') { <button type="button" class="btn btn-primary btn-sm" [disabled]="busy()" (click)="act(v, 'submit')" data-act="submit">إرسال</button><button type="button" class="btn btn-outline btn-sm" [disabled]="busy()" (click)="del(c, v)" data-act="delete">حذف</button> }
                  @if (canApprove && v.status === 'pending' && v.created_by !== me()?.id) { <button type="button" class="btn btn-primary btn-sm" [disabled]="busy()" (click)="act(v, 'approve')" data-act="approve">اعتماد</button><button type="button" class="btn btn-outline btn-sm" [disabled]="busy()" (click)="decide(c, v, 'reject')" data-act="reject">رفض</button> }
                  @if (canApprove && v.status === 'approved') { <button type="button" class="btn btn-outline btn-sm" [disabled]="busy()" (click)="decide(c, v, 'suspend')" data-act="suspend">إيقاف</button> }
                </div></td>
              </tr>
            } @empty { <tr [attr.data-code]="c.code"><td><b>{{ c.name }}</b><div class="set-dim"><bdi dir="ltr">{{ c.code }}</bdi></div></td><td>{{ catLabel(c.category) }}</td><td colspan="7" class="set-dim">مفيش إصدارات</td></tr> }
          } @empty { <tr><td colspan="9" class="set-dim" id="taxEmpty">مفيش أكواد. النسب بتتضاف بعد المراجعة الضريبية واعتماد المدير المالي</td></tr> }
        </tbody>
      </table></div>
    </div>

    <form class="settings-card" id="taxPreview" (ngSubmit)="preview()">
      <div class="section-title" style="margin-top:0;">تجربة الحساب</div>
      <p class="page-sub">بالنسب المعتمدة السارية في التاريخ اللي تختاره بس، ومن غير أي تسجيل.</p>
      <div class="set-grid">
        <label>المستند *<select class="input" name="pdoc" [(ngModel)]="p.documentType">@for (d of docs; track d.value) { <option [value]="d.value">{{ d.label }}</option> }</select></label>
        <label>التاريخ *<input class="input gx-date" type="date" name="pdate" [attr.data-text]="dmy2(p.date)" [(ngModel)]="p.date" /></label>
        <div class="set-lb"><span>الضرائب والاستقطاعات *</span><mb-select name="pcodes" [multiple]="true" inputId="taxPreviewCodes" ariaLabel="الضرائب والاستقطاعات" placeholder="اختار" [options]="codeOptions()" [(ngModel)]="p.codes" /></div>
        <label>المبلغ (ج.م) *<input class="input" name="pbase" inputmode="decimal" dir="ltr" [(ngModel)]="p.amount" /></label>
        <label>تاريخ العقد<input class="input gx-date" type="date" name="pcontract" [attr.data-text]="dmy2(p.contractDate)" [(ngModel)]="p.contractDate" /></label>
      </div>
      <div class="btn-row" style="margin-top:14px;"><button class="btn btn-primary" type="submit" id="taxPreviewBtn">احسب</button></div>
      @if (lines().length) { <div class="sys-facts" id="taxPreviewOut" style="margin-top:14px;">@for (l of lines(); track l.code) { <div data-line><span>{{ codeName(l.code) }}، إصدار {{ l.version }}</span><b>{{ l.amount | amount }} ج.م</b>@if (l.exemptReason) { <small>{{ l.exemptReason === 'BELOW_MIN_BASE' ? 'أقل من الحد الأدنى' : l.exemptReason }}</small> }</div> }</div> }
    </form>

    @if (newCode(); as n) {
      <div class="modal-overlay arc-modal" id="taxCodeModal">
        <form class="modal" id="taxCodeForm" (ngSubmit)="createCode()">
          <div class="modal-header"><h3>كود ضريبة أو استقطاع جديد</h3><button type="button" class="modal-close" aria-label="إغلاق" (click)="newCode.set(null)">×</button></div>
          <div class="modal-body">
            <div class="form-grid cols3">
              <label>الاسم *<input class="input" name="name" [(ngModel)]="n.name" /></label>
              <label>الكود *<input class="input" name="code" dir="ltr" placeholder="VAT-STD" [(ngModel)]="n.code" /></label>
              <label>النوع *<select class="input" name="category" [(ngModel)]="n.category">@for (c of categories; track c[0]) { <option [value]="c[0]">{{ c[1] }}</option> }</select></label>
            </div>
            <p class="page-sub">الكود حروف إنجليزي كبيرة وأرقام وشرطة.</p>
            @if (error()) { <div class="err" role="alert" id="taxFormError">{{ error() }}</div> }
          </div>
          <div class="modal-footer"><button class="btn btn-primary" type="submit" id="taxCodeAdd" [disabled]="busy()">حفظ الكود</button></div>
        </form>
      </div>
    }

    @if (version(); as v) {
      <div class="modal-overlay arc-modal" id="taxVersionModal">
        <form class="modal modal-wide" id="taxVersionForm" (ngSubmit)="createVersion()">
          <div class="modal-header"><h3>إصدار جديد (مسودة)</h3><button type="button" class="modal-close" aria-label="إغلاق" (click)="version.set(null)">×</button></div>
          <div class="modal-body">
            <div class="form-grid cols3">
              <label>الضريبة أو الاستقطاع *<select class="input" name="vcode" [(ngModel)]="v.code">@for (c of codes(); track c.code) { <option [value]="c.code">{{ c.name }}</option> }</select></label>
              <label>طريقة الحساب *<select class="input" name="method" [(ngModel)]="v.method"><option value="PERCENT">نسبة</option><option value="FIXED">قيمة ثابتة</option><option value="BRACKETS">شرائح</option><option value="CONTRACT">من بند العقد (استقطاع تعاقدي)</option></select></label>
              @if (v.method === 'PERCENT') { <label>النسبة % *<input class="input" name="rate" inputmode="decimal" dir="ltr" [(ngModel)]="v.rate" /></label> }
              @if (v.method === 'FIXED') { <label>القيمة (ج.م) *<input class="input" name="fixed" inputmode="decimal" dir="ltr" [(ngModel)]="v.fixedAmount" /></label> }
              @if (v.method === 'CONTRACT') { <label>نسبة مقترحة % (مابتتطبّقش لوحدها)<input class="input" name="templateRate" inputmode="decimal" dir="ltr" [(ngModel)]="v.templateRate" /></label> }
              <label>بداية السريان *<input class="input gx-date" type="date" name="from" [attr.data-text]="dmy2(v.effectiveFrom)" [(ngModel)]="v.effectiveFrom" /></label>
              <label>نهاية السريان<input class="input gx-date" type="date" name="to" [attr.data-text]="dmy2(v.effectiveTo)" [(ngModel)]="v.effectiveTo" /></label>
              <div class="set-lb"><span>بتتطبّق على *</span><mb-select name="appliesTo" [multiple]="true" inputId="taxApplies" ariaLabel="بتتطبّق على" placeholder="اختار المستندات" [options]="docs" [(ngModel)]="v.appliesTo" /></div>
              <label>الأساس *<select class="input" name="base" [(ngModel)]="v.base">@for (b of bases; track b[0]) { <option [value]="b[0]">{{ b[1] }}</option> }</select></label>
              <label>الجزء الخاضع من الأساس %<input class="input" name="baseRatio" inputmode="decimal" dir="ltr" [(ngModel)]="v.baseRatio" /></label>
              <label>مابتتحسبش لحد أساس (ج.م)<input class="input" name="minBase" inputmode="decimal" dir="ltr" [(ngModel)]="v.minBase" /></label>
              <label>أقصى أساس يتحسب عليه (ج.م)<input class="input" name="maxBase" inputmode="decimal" dir="ltr" [(ngModel)]="v.maxBase" /></label>
              <label>أقل أساس يتحسب عليه (ج.م)<input class="input" name="floorBase" inputmode="decimal" dir="ltr" [(ngModel)]="v.floorBase" /></label>
              <label>مين بيتحمّلها *<select class="input" name="bearer" [(ngModel)]="v.bearer"><option value="COUNTERPARTY">الطرف الآخر</option><option value="COMPANY">الشركة</option><option value="EMPLOYEE">العامل أو الموظف</option><option value="EMPLOYER">صاحب العمل</option></select></label>
              <label>التحصيل والتوريد *<select class="input" name="collector" [(ngModel)]="v.collector"><option value="COUNTERPARTY_CHARGES">بيضيفها الطرف الآخر</option><option value="COMPANY_WITHHOLDS">بتخصمها الشركة وتورّدها</option><option value="COMPANY_CHARGES">بتضيفها الشركة</option><option value="PAID_DIRECTLY">بتتسدّد مباشرة</option></select></label>
              <label>المرجع القانوني<input class="input" name="legalRef" placeholder="رقم القانون أو القرار" [(ngModel)]="v.legalRef" /></label>
              <label>للعقود من تاريخ<input class="input gx-date" type="date" name="contractFrom" [attr.data-text]="dmy2(v.contractFrom)" [(ngModel)]="v.contractFrom" /></label>
              <label>للعقود لحد تاريخ<input class="input gx-date" type="date" name="contractTo" [attr.data-text]="dmy2(v.contractTo)" [(ngModel)]="v.contractTo" /></label>
            </div>
            @if (v.method === 'BRACKETS') {
              <div class="section-title">الشرائح</div>
              @for (b of v.brackets; track $index; let i = $index) {
                <div class="tax-bracket"><label>لحد (ج.م)<input class="input" [name]="'up' + i" inputmode="decimal" dir="ltr" placeholder="مفتوحة" [(ngModel)]="b.upTo" /></label><label>النسبة % *<input class="input" [name]="'br' + i" inputmode="decimal" dir="ltr" [(ngModel)]="b.rate" /></label>
                  @if (v.brackets.length > 1) { <button type="button" class="btn btn-outline btn-sm" (click)="v.brackets.splice(i, 1)">حذف الشريحة</button> }</div>
              }
              <button type="button" class="btn btn-outline btn-sm" id="taxBracketAdd" (click)="v.brackets.push({ upTo: '', rate: '' })">+ شريحة</button>
            }
            <div class="form-grid cols3" style="margin-top:14px;">
              <label style="grid-column:1/-1;">سبب الإصدار *<input class="input" name="reason" [(ngModel)]="v.changeReason" /></label>
              <label style="grid-column:1/-1;">ملاحظات المدير المالي<textarea class="input" name="notesCfo" rows="2" [(ngModel)]="v.notesCfo"></textarea></label>
              <label style="grid-column:1/-1;">ملاحظات المستشار الضريبي<textarea class="input" name="notesAdvisor" rows="2" [(ngModel)]="v.notesAdvisor"></textarea></label>
            </div>
            @if (error()) { <div class="err" role="alert" id="taxFormError">{{ error() }}</div> }
          </div>
          <div class="modal-footer"><button class="btn btn-primary" type="submit" id="taxVersionAdd" [disabled]="busy()">حفظ كمسودة</button></div>
        </form>
      </div>
    }`,
})
export class ControlsTaxesComponent implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly session = inject(SessionService);
  private readonly ask = inject(AskService);
  private readonly toast = new LegacyToast();
  readonly me = this.session.me;
  readonly canPrepare = !!this.me()?.permissions.manageUsers;
  readonly canApprove = !!this.me()?.docActions?.approve;
  readonly codes = signal<TaxCode[]>([]); readonly error = signal(''); readonly busy = signal(false);
  readonly lines = signal<Line[]>([]);
  readonly newCode = signal<{ code: string; name: string; category: string } | null>(null);
  readonly version = signal<ReturnType<typeof emptyVersion> | null>(null);
  readonly docs = DOCS; readonly dmy2 = dmy2;
  readonly categories: [string, string][] = [['VAT', 'قيمة مضافة'], ['SCHEDULE', 'ضريبة جدول'], ['WHT', 'خصم وتحصيل تحت حساب الضريبة'], ['STAMP', 'دمغة'], ['PAYROLL_TAX', 'ضريبة مرتبات'], ['SOCIAL_INSURANCE', 'تأمينات اجتماعية'], ['CONTRACTUAL', 'استقطاع تعاقدي (مش ضريبة)']];
  readonly bases: [string, string][] = [['NET_OF_DISCOUNT', 'الصافي بعد الخصم التجاري'], ['GROSS', 'الإجمالي'], ['NET_PLUS_VAT', 'الصافي والقيمة المضافة'], ['TAXABLE_WAGE', 'الأجر الخاضع'], ['CONTRACT_VALUE', 'قيمة العقد']];
  p = { documentType: 'supplier-invoice', date: '', codes: [] as string[], amount: '', contractDate: '' };

  catLabel = (c: string) => this.categories.find((x) => x[0] === c)?.[1] ?? c;
  statusLabel = (s: string) => STATUS[s] ?? s;
  badge = (s: string) => `badge ${BADGE[s] ?? 'badge-muted'}`;
  codeName = (c: string) => this.codes().find((x) => x.code === c)?.name ?? c;
  codeOptions(): MbOption[] { return this.codes().map((c) => ({ value: c.code, label: c.name, sub: c.code })); }
  private plain = (v: string) => (v.includes('.') ? v.replace(/0+$/, '').replace(/\.$/, '') : v);
  valueText(v: TaxVersion) {
    const main = v.method === 'PERCENT' ? `${this.plain(v.rate ?? '')}%` : v.method === 'FIXED' ? `${formatMoney(v.fixed_amount ?? '0')} ج.م` : v.method === 'CONTRACT' ? 'من بند العقد' : 'شرائح';
    return this.plain(v.base_ratio) === '100' ? main : `${main} من ${this.plain(v.base_ratio)}% من الأساس`;
  }

  ngOnInit() { void this.load(); }
  async load() { try { this.codes.set(await firstValueFrom(this.http.get<TaxCode[]>('/api/v1/finance/taxes'))); } catch (e) { this.error.set(errorMessage(e, 'تعذر تحميل الضرائب')); } }
  private async run(f: () => Promise<unknown>, done: string, fail: string) {
    this.error.set(''); this.busy.set(true);
    try { await f(); await this.load(); this.toast.show(done); return true; } catch (e) { this.error.set(errorMessage(e, fail)); return false; } finally { this.busy.set(false); }
  }
  openCode() { this.error.set(''); this.newCode.set({ code: '', name: '', category: 'VAT' }); }
  openVersion() { this.error.set(''); this.version.set(emptyVersion(this.codes()[0]?.code ?? '')); }
  async createCode() {
    const n = this.newCode()!, body = { ...n, code: n.code.trim().toUpperCase(), name: n.name.trim() };
    if (!body.name || !body.code) { this.error.set('اكتب الاسم والكود'); return; }
    if (await this.run(() => firstValueFrom(this.http.post('/api/v1/finance/taxes/codes', body)), 'الكود اتضاف', 'تعذر إضافة الكود')) this.newCode.set(null);
  }
  async createVersion() {
    const v = this.version()!, opt = (s: string) => s.replace(/[,٬]/g, '').trim() || undefined, text = (s: string) => s.trim() || undefined;
    if (!v.effectiveFrom || !v.appliesTo.length || v.changeReason.trim().length < 3) { this.error.set('بداية السريان والمستندات وسبب الإصدار مطلوبين'); return; }
    const terms = Object.entries({ contractDateFrom: v.contractFrom, contractDateTo: v.contractTo, maxBase: opt(v.maxBase), floorBase: opt(v.floorBase) }).filter(([, x]) => x);
    const conditions = terms.length ? Object.fromEntries(terms) : undefined;
    const body = { method: v.method, rate: v.method === 'PERCENT' ? opt(v.rate) : undefined, fixedAmount: v.method === 'FIXED' ? opt(v.fixedAmount) : undefined, templateRate: v.method === 'CONTRACT' ? opt(v.templateRate) : undefined,
      brackets: v.method === 'BRACKETS' ? v.brackets.map((b) => ({ upTo: opt(b.upTo) ?? null, rate: b.rate.trim() })) : undefined, conditions, base: v.base, baseRatio: opt(v.baseRatio), minBase: opt(v.minBase), appliesTo: v.appliesTo,
      bearer: v.bearer, collector: v.collector, effectiveFrom: v.effectiveFrom, effectiveTo: v.effectiveTo || undefined, legalRef: text(v.legalRef), notesCfo: text(v.notesCfo), notesAdvisor: text(v.notesAdvisor), changeReason: v.changeReason.trim() };
    if (await this.run(() => firstValueFrom(this.http.post(`/api/v1/finance/taxes/codes/${encodeURIComponent(v.code)}/versions`, body)), 'المسودة اتحفظت', 'تعذر حفظ المسودة')) this.version.set(null);
  }
  act(ver: TaxVersion, cmd: 'submit' | 'approve' | 'reject' | 'suspend', note?: string) {
    return this.run(() => firstValueFrom(this.http.post(`/api/v1/finance/taxes/versions/${ver.id}/${cmd}`, note ? { note } : {})), 'تم', 'تعذر تنفيذ العملية');
  }
  async decide(c: TaxCode, v: TaxVersion, cmd: 'reject' | 'suspend') {
    const note = await this.ask.prompt({ title: `${cmd === 'reject' ? 'رفض' : 'إيقاف'} «${c.name}» إصدار ${v.version}`, text: cmd === 'suspend' ? 'النسبة مش هتتطبّق على أي مستند جديد بعد الإيقاف.' : undefined, ok: cmd === 'reject' ? 'رفض' : 'إيقاف', danger: true, input: { label: 'السبب *' } });
    if (note === null) return;
    if (!note.trim()) { this.error.set('السبب مطلوب'); return; }
    await this.act(v, cmd, note.trim());
  }
  async del(c: TaxCode, v: TaxVersion) {
    if (!(await this.ask.confirm({ title: `حذف مسودة «${c.name}» إصدار ${v.version}؟`, text: 'المسودة لسه مااتبعتتش للاعتماد، ومفيش مستند استخدمها.', ok: 'حذف المسودة', danger: true }))) return;
    await this.run(() => firstValueFrom(this.http.delete(`/api/v1/finance/taxes/versions/${v.id}`)), 'المسودة اتحذفت', 'تعذر الحذف');
  }
  async preview() {
    this.error.set(''); this.lines.set([]);
    if (!this.p.date || !this.p.codes.length || !this.p.amount.trim()) { this.error.set('اختار التاريخ والضرائب واكتب المبلغ'); return; }
    const a = this.p.amount.replace(/[,٬]/g, '').trim();
    const body = { documentType: this.p.documentType, date: this.p.date, codes: this.p.codes, bases: Object.fromEntries(this.bases.map(([k]) => [k, a])), context: this.p.contractDate ? { contractDate: this.p.contractDate } : {} };
    try { this.lines.set(await firstValueFrom(this.http.post<Line[]>('/api/v1/finance/taxes/compute', body))); } catch (e) { this.error.set(errorMessage(e, 'تعذر الحساب')); }
  }
}
