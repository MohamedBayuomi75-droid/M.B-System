import { ActivatedRoute } from '@angular/router';
import { pctText, TaxSliceComponent } from './tax-slice.component';
import { AskService } from '../core/ask.service';
import { HttpClient, HttpHeaders, HttpParams } from '@angular/common/http';
import { Component, inject, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { firstValueFrom } from 'rxjs';
import { fmtDate } from '../core/legacy-format';
import { errorMessage } from '../core/session.service';
import { journalLabel, JournalState, loadJournalStates } from '../core/journal-status';
import { RouterLink } from '@angular/router';
import { LegacyToast } from './legacy-toast';
import { money } from './supplier-extras.shared';

import { DocAttachComponent, PageToolsComponent, ToolsSpec } from './client-tools';

/* eslint-disable @typescript-eslint/no-explicit-any */
type R = any;
const key = () => ({ headers: new HttpHeaders({ 'Idempotency-Key': `ui-${Date.now()}-${Math.random().toString(36).slice(2, 10)}` }) });
const API = '/api/v1/client-certificates';

/**
 * مستخلصات العملاء (13م.6ج، DEC-0156 م-4) — بدل صفحة «المستخلصات» القديمة (pages-invoices.js).
 * الحساب التراكمي F-03 كله على السيرفر بـ Money (6 خانات): المحتجز والخصم تحت الحساب والصافي ومستحق الفترة وق.م والمطلوب.
 * الضرايب بتتدخل يدوي وبعلامة «غير معتمدة» لحد اعتماد المستشار الضريبي. مسودة ← إرسال للاعتماد (فصل المهام) ← معتمد (مابيتعدّلش).
 */
@Component({
  selector: 'app-client-certificates',
  imports: [TaxSliceComponent, FormsModule, RouterLink, DocAttachComponent, PageToolsComponent],
  template: `
    <div class="page" id="crPage">
      <div style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:10px;margin-bottom:14px;">
        <div><h2 class="page-title" style="margin:0;">🧾 مستخلصات العملاء</h2><p class="page-sub" style="margin:4px 0 0;">مستخلصات تراكمية على العقود</p></div>
        <div class="btn-row page-header-actions"><app-page-tools [spec]="toolsSpec()" /><button type="button" class="btn btn-primary" id="btnNewCert" [disabled]="!o()?.can?.add" (click)="openNew()">+ مستخلص جديد</button></div>
      </div>
      <div class="filters-bar">
        <select id="crContract" class="input" [(ngModel)]="contractId" (ngModelChange)="load()"><option value="">كل العقود</option>@for (c of o()?.contracts ?? []; track c.id) { <option [value]="c.id">{{ c.code }} — {{ c.title }}</option> }</select>
        <select id="crStatus" class="input" [(ngModel)]="status" (ngModelChange)="load()"><option value="">كل الحالات</option>@for (s of statuses; track s) { <option [value]="s">{{ s }}</option> }</select>
      </div>
      @if (error()) { <div class="alert alert-danger" id="crError">{{ error() }}</div> }
      @if (list(); as l) {
        <div class="stats-row" style="margin-bottom:12px;"><div class="stat-card"><div class="num" id="crCount">{{ l.length }}</div><div class="lbl">مستخلصات</div></div></div>
        <div class="table-wrap"><table class="data-table" id="crTable">
          <thead><tr><th>الرقم</th><th>العقد</th><th>م.</th><th>التاريخ</th><th>مستحق الفترة</th><th>المطلوب تحصيله</th><th>الحالة</th>@if (hasJournals()) { <th>القيد</th> }<th></th></tr></thead>
          <tbody>
            @for (c of l; track c.id) {
              <tr [attr.data-cr]="c.id">
                <td>{{ c.code }}</td><td>{{ contractCode(c.contractId) }}</td><td>{{ c.certNo }}</td><td>{{ fmtDate(c.certDate) }}</td>
                <td>{{ money(c.periodDue) }}</td><td><b>{{ money(c.payable) }}</b>@if (c.taxUnapproved) { <span class="badge" title="نسب ضريبية غير معتمدة"> ⚠ ضرائب غير معتمدة</span> }</td><td>{{ c.status }}</td>
                @if (hasJournals()) { <td><a routerLink="/accounting/journals" class="jr-link" [attr.data-jr]="c.id" style="font-size:12px;">{{ jlabel(c.id) }}</a></td> }
                <td style="white-space:nowrap;"><button type="button" class="btn btn-outline btn-sm btn-open-cr" [attr.data-id]="c.id" (click)="open(c.id)">فتح</button> <app-doc-attach collection="client-certificates" [recordId]="c.id" [canEdit]="!!o()?.can?.edit && c.status !== 'ملغي'" /></td>
              </tr>
            } @empty { <tr><td colspan="9" style="text-align:center;color:var(--ink-soft);padding:24px;">لا مستخلصات</td></tr> }
          </tbody>
        </table></div>
      } @else if (!error()) { <p>جاري التحميل…</p> }
    </div>

    @if (f(); as fm) {
      <div class="modal-overlay" id="crModal">
        <div class="modal" style="max-width:720px;" (click)="$event.stopPropagation()">
          <div class="modal-header"><h3>{{ fm.id ? 'تعديل المستخلص ' + fm.code : 'مستخلص جديد' }}</h3><button type="button" class="modal-close" (click)="f.set(null)">×</button></div>
          <div class="modal-body">
            <div class="form-grid form-grid-2 g2">
              <label>العقد *<select class="input" id="crfContract" [(ngModel)]="fm.contractId" [disabled]="!!fm.id" (ngModelChange)="onContract(fm)"><option value="">— اختر —</option>@for (c of o()?.contracts ?? []; track c.id) { <option [value]="c.id">{{ c.code }} — {{ c.title }}</option> }</select></label>
              <label>تاريخ المستخلص *<input class="input" id="crfDate" type="date" [(ngModel)]="fm.certDate" (ngModelChange)="fm.contractId && loadPrev(fm.contractId, $event)" /></label>
              @if (prev(); as p) { <div style="grid-column:1/-1;font-size:.9em;color:var(--ink-soft);" id="crfPrev">السابق (آخر مستخلص معتمد{{ p.prevCode ? ' ' + p.prevCode : '' }}): إجمالي تراكمي {{ money(p.prevCumulativeGross) }} — صافي تراكمي {{ money(p.prevCumulativeNet) }}</div> }
              <label>أعمال الفترة *<input class="input" id="crfWorks" inputmode="decimal" [(ngModel)]="fm.currentWorks" /></label>
              <label>إضافات<input class="input" id="crfExtras" inputmode="decimal" [(ngModel)]="fm.extras" /></label>
              <label>مستبعد<input class="input" id="crfExcluded" inputmode="decimal" [(ngModel)]="fm.excluded" /></label>
              <label>خصم مكتب العمل (تراكمي)<input class="input" id="crfLabor" inputmode="decimal" [(ngModel)]="fm.laborOfficeDeduction" /></label>
              <label>خصم التأمينات (تراكمي)<input class="input" id="crfInsurance" inputmode="decimal" [(ngModel)]="fm.insuranceDeduction" /></label>
              <label>استقطاعات أخرى (تراكمي)<input class="input" id="crfDeduct" inputmode="decimal" [(ngModel)]="fm.deductions" /></label>
              <label>استرداد المقدم (تراكمي)<input class="input" id="crfAdvance" inputmode="decimal" [(ngModel)]="fm.advanceDeduct" /></label>
              <label>نسبة الاحتجاز %<input class="input" id="crfRet" inputmode="decimal" [(ngModel)]="fm.retentionPct" placeholder="من العقد" /></label>
              <label>شريحة الخصم تحت الحساب<app-tax-slice inputId="crfWhtPick" label="شريحة الخصم تحت الحساب" [none]="fm.contractId ? undefined : 'اختار العقد الأول'" [options]="prev()?.whtOptions ?? []" [pct]="fm.withholdingPct + ''" (picked)="fm.withholdingPct = pctText($event.pct)" /></label>
              <label>الخصم تحت الحساب %<input class="input" id="crfWht" inputmode="decimal" [(ngModel)]="fm.withholdingPct" /><small class="fld-hint">التعديل اليدوي غير معتمد.</small></label>
              <label>شريحة ضريبة القيمة المضافة<app-tax-slice inputId="crfVatPick" label="شريحة ضريبة القيمة المضافة" [none]="fm.contractId ? undefined : 'اختار العقد الأول'" [options]="prev()?.vatOptions ?? []" [pct]="fm.vatPct + ''" (picked)="fm.vatPct = pctText($event.pct)" /></label>
              <label>ضريبة القيمة المضافة %<input class="input" id="crfVat" inputmode="decimal" [(ngModel)]="fm.vatPct" /><small class="fld-hint">بتتملا من النسبة المعتمدة، والتعديل اليدوي غير معتمد.</small></label>
              @if (prev()?.engineWhtPct != null) { <div style="grid-column:1/-1;"><button type="button" class="btn btn-outline btn-sm" id="crfWhtApply" (click)="applyWht(fm)">تطبيق الخصم المعتمد {{ whtLabel() }}%</button></div> }
              <label style="grid-column:1/-1;">ملاحظات<textarea class="input" id="crfNotes" rows="2" [(ngModel)]="fm.notes"></textarea></label>
            </div>
            <p style="font-size:.85em;color:var(--ink-soft);">اختار الشريحة بالاسم من النسب المعتمدة. النسبة اللي تتكتب يدوي ومش منهم بتتعلّم «غير معتمدة». الحساب بيتم عند الحفظ.</p>
          </div>
          <div class="modal-footer">
            <button type="button" class="btn btn-primary" id="btnSaveCert" [disabled]="busy()" (click)="save()">حفظ كمسودة</button>
          </div>
        </div>
      </div>
    }

    @if (det(); as c) {
      <div class="modal-overlay" id="crDetail" (click)="det.set(null)">
        <div class="modal" style="max-width:760px;" (click)="$event.stopPropagation()">
          <div class="modal-header"><h3>{{ c.code }} — مستخلص رقم {{ c.certNo }}</h3><button type="button" class="modal-close" (click)="det.set(null)">×</button></div>
          <div class="modal-body">
            <div class="stats-row" style="margin-bottom:12px;">
              <div class="stat-card"><div class="num" id="crdGross">{{ money(c.cumulativeGross) }}</div><div class="lbl">إجمالي تراكمي</div></div>
              <div class="stat-card"><div class="num" id="crdNet">{{ money(c.cumulativeNet) }}</div><div class="lbl">صافي تراكمي</div></div>
              <div class="stat-card"><div class="num" id="crdDue">{{ money(c.periodDue) }}</div><div class="lbl">مستحق الفترة</div></div>
              <div class="stat-card"><div class="num" id="crdPay">{{ money(c.payable) }}</div><div class="lbl">المطلوب تحصيله</div></div>
              <div class="stat-card"><div class="num" id="crdStatus">{{ c.status }}</div><div class="lbl">الحالة</div></div>
            </div>
            <table class="data-table" id="crdTable"><tbody>
              <tr><td>السابق (إجمالي / صافي)</td><td>{{ money(c.prevCumulativeGross) }} / {{ money(c.prevCumulativeNet) }}</td></tr>
              <tr><td>أعمال الفترة + إضافات − مستبعد</td><td>{{ money(c.currentWorks) }} + {{ money(c.extras) }} − {{ money(c.excluded) }}</td></tr>
              <tr><td>المحتجز ({{ c.retentionPct }}%)</td><td>{{ money(c.retentionAmount) }}</td></tr>
              <tr><td>الخصم تحت الحساب ({{ c.withholdingPct }}%)</td><td>{{ money(c.withholdingAmount) }}</td></tr>
              <tr><td>استرداد المقدم (تراكمي)</td><td>{{ money(c.advanceDeduct) }}</td></tr>
              <tr><td>خصم مكتب العمل (تراكمي)</td><td>{{ money(c.laborOfficeDeduction) }}</td></tr>
              <tr><td>خصم التأمينات (تراكمي)</td><td>{{ money(c.insuranceDeduction) }}</td></tr>
              <tr><td>استقطاعات أخرى (تراكمي)</td><td>{{ money(c.deductions) }}</td></tr>
              <tr><td>ضريبة القيمة المضافة ({{ c.vatPct }}%)</td><td>{{ money(c.vatAmount) }}</td></tr>
              <tr><td>المحصّل</td><td>{{ money(c.collected) }}</td></tr>
            </tbody></table>
            @if (c.taxUnapproved) { <p class="alert alert-warning" id="crdTaxFlag">⚠ النسب الضريبية دي مدخلة يدويًا وغير معتمدة من المستشار الضريبي.</p> }
            @if (c.cancelReason) { <p>سبب الإلغاء: {{ c.cancelReason }}</p> }
            <div class="btn-row" style="margin-top:10px;">
              @if (c.status === 'مسودة') {
                <button type="button" class="btn btn-outline btn-sm" id="btnEditCert" [disabled]="!o()?.can?.edit" (click)="openEdit(c)">تعديل</button>
                <button type="button" class="btn btn-primary btn-sm" id="btnSubmitCert" [disabled]="!o()?.can?.edit || busy()" (click)="submit(c)">إرسال للاعتماد</button>
              }
              @if (['مسودة','قيد الاعتماد','مرفوض','معتمد'].includes(c.status)) { <button type="button" class="btn btn-outline btn-sm" id="btnCancelCert" [disabled]="!o()?.can?.edit || busy()" (click)="cancel(c)">إلغاء</button> }
            </div>
          </div>
        </div>
      </div>
    }`,
})
export class ClientCertificatesPage implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly ask = inject(AskService);
  readonly jstate = signal<Record<string, JournalState>>({});
  hasJournals() { return Object.keys(this.jstate()).length > 0; }
  jlabel(id: string) { return journalLabel(this.jstate()[id]); }
  private jSeq = 0;
  private async loadJournals() { const my = ++this.jSeq; const j = await loadJournalStates(this.http, 'client-certificate', (this.list() ?? []).map((c) => c.id)); if (my === this.jSeq) this.jstate.set(j); }
  private readonly toast = new LegacyToast();
  readonly list = signal<R[] | null>(null); readonly o = signal<R>(null); readonly error = signal(''); readonly busy = signal(false);
  readonly f = signal<R>(null); readonly det = signal<R>(null); readonly prev = signal<R>(null);
  contractId = ''; status = '';
  readonly statuses = ['مسودة', 'قيد الاعتماد', 'معتمد', 'محصّل جزئياً', 'محصّل', 'مرفوض', 'ملغي'];
  fmtDate = fmtDate; money = money;
  contractCode = (id: string) => (this.o()?.contracts ?? []).find((c: R) => c.id === id)?.code ?? '';

  private readonly route = inject(ActivatedRoute);
  async ngOnInit() {
    try { this.o.set(await firstValueFrom(this.http.get<R>(`${API}/options`))); } catch (err) { this.error.set(errorMessage(err, 'تعذر تحميل المستخلصات')); return; }
    await this.load();
    const one = this.route.snapshot.queryParamMap.get('open'); // من اللوحة: يفتح المستخلص نفسه
    if (one) await this.open(one);
  }
  private seq = 0;
  async load() {
    const my = ++this.seq; // رد متأخر من فلتر سابق مايكتبش فوق الأحدث
    this.error.set('');
    let p = new HttpParams();
    if (this.contractId) p = p.set('contractId', this.contractId);
    if (this.status) p = p.set('status', this.status);
    try { const d = await firstValueFrom(this.http.get<R[]>(API, { params: p })); if (my !== this.seq) return; this.list.set(d); void this.loadJournals(); }
    catch (err) { if (my === this.seq) this.error.set(errorMessage(err, 'تعذر تحميل المستخلصات')); }
  }
  async open(id: string) {
    try { this.det.set(await firstValueFrom(this.http.get<R>(`${API}/${id}`))); }
    catch (err) { this.toast.show(errorMessage(err, 'تعذر التحميل')); }
  }
  openNew() { this.prev.set(null); this.f.set({ contractId: '', certDate: new Date().toISOString().slice(0, 10), currentWorks: '', extras: '', excluded: '', laborOfficeDeduction: '', insuranceDeduction: '', deductions: '', advanceDeduct: '', retentionPct: '', withholdingPct: '', vatPct: '', notes: '' }); }
  openEdit(c: R) {
    this.det.set(null);
    this.f.set({ ...c, extras: c.extras, notes: c.notes ?? '' });
    void this.loadPrev(c.contractId, c.certDate);
  }
  async onContract(fm: R) {
    if (!fm.contractId) { this.prev.set(null); return; }
    await this.loadPrev(fm.contractId, fm.certDate);
    const p = this.prev(); if (!p) return;
    if (!String(fm.retentionPct).trim()) fm.retentionPct = String(Number(p.retentionPct));
    if (!fm.id && !String(fm.withholdingPct).trim() && Number(p.prevWithholdingPct)) fm.withholdingPct = String(Number(p.prevWithholdingPct)); // النسب تراكمية: نبدأ بنسب المستخلص السابق
    if (!fm.id && !String(fm.vatPct).trim()) { if (p.engineVatPct != null) fm.vatPct = String(Number(p.engineVatPct)); else if (Number(p.prevVatPct)) fm.vatPct = String(Number(p.prevVatPct)); }
  }
  applyWht(fm: R) { const p = this.prev(); if (p?.engineWhtPct != null) fm.withholdingPct = String(Number(p.engineWhtPct)); }
  whtLabel() { const p = this.prev(); return p?.engineWhtPct != null ? Number(p.engineWhtPct) : ''; }
  pctText = pctText;
  async loadPrev(contractId: string, date?: string) {
    try { this.prev.set(await firstValueFrom(this.http.get<R>(`${API}/preview/${contractId}${date ? `?date=${date}` : ""}`))); } catch { this.prev.set(null); }
  }
  async save() {
    const f = this.f(); if (!f) return;
    if (!f.contractId) { this.toast.show('اختر العقد'); return; }
    if (!String(f.currentWorks).trim()) { this.toast.show('أدخل أعمال الفترة'); return; }
    const body: R = { certDate: f.certDate };
    for (const k of ['currentWorks', 'extras', 'excluded', 'laborOfficeDeduction', 'insuranceDeduction', 'deductions', 'advanceDeduct', 'retentionPct', 'withholdingPct', 'vatPct', 'notes']) if (String(f[k] ?? '').trim()) body[k] = String(f[k]).trim();
    this.busy.set(true);
    try {
      if (f.id) { await firstValueFrom(this.http.patch(`${API}/${f.id}`, { ...body, rev: f.rev })); this.f.set(null); await this.open(f.id); }
      else { await firstValueFrom(this.http.post(API, { ...body, contractId: f.contractId }, key())); this.f.set(null); }
      this.toast.show('تم الحفظ'); await this.load();
    } catch (err) { this.toast.show(errorMessage(err, 'تعذّر الحفظ')); }
    finally { this.busy.set(false); }
  }
  async submit(c: R) {
    this.busy.set(true);
    try { await firstValueFrom(this.http.post(`${API}/${c.id}/submit`, {}, key())); this.toast.show('اتبعت للاعتماد'); await this.open(c.id); await this.load(); }
    catch (err) { this.toast.show(errorMessage(err, 'تعذّر الإرسال')); }
    finally { this.busy.set(false); }
  }
  async cancel(c: R) {
    const reason = await this.ask.reason('إلغاء المستخلص'); if (!reason) return;
    this.busy.set(true);
    try { await firstValueFrom(this.http.post(`${API}/${c.id}/cancel`, { rev: c.rev, reason: reason.trim() }, key())); this.toast.show('تم الإلغاء'); await this.open(c.id); await this.load(); }
    catch (err) { this.toast.show(errorMessage(err, 'تعذّر الإلغاء')); }
    finally { this.busy.set(false); }
  }
  toolsSpec = (): ToolsSpec => ({ title: 'مستخلصات العملاء', file: 'مستخلصات-العملاء.xlsx', head: ['الرقم', 'العقد', 'م.', 'التاريخ', 'مستحق الفترة', 'المطلوب تحصيله', 'الحالة'], numCols: [2, 4, 5],
    rows: (this.list() ?? []).map((c: R) => [c.code, this.contractCode(c.contractId), c.certNo, c.certDate, c.periodDue, c.payable, c.status]) });
}
