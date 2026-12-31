import { HttpClient, HttpHeaders } from '@angular/common/http';
import { pctText, TaxSliceComponent } from './tax-slice.component';
import { Component, computed, inject, OnInit, signal } from '@angular/core';
import { fmtDate } from '../core/legacy-format';
import { journalLabel, JournalState, loadJournalStates } from '../core/journal-status';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { backStep } from '../core/back-step';
import { errorMessage } from '../core/session.service';
import { AttachmentsPanelComponent } from './attachments-panel.component';
import { PageToolsComponent } from './client-tools';
import { LegacyToast } from './legacy-toast';
import { money2, qtyText } from './subcontractors.page';

/* eslint-disable @typescript-eslint/no-explicit-any */
type P = any;
const API = '/api/v1/subcontractors';

/**
 * مستخلصات مقاولي الباطن (قسم «الفواتير»): بالكميات المنفّذة على عقد ساري.
 * كل الحساب على السيرفر؛ الشاشة بتعرض بس. الاعتماد من شاشة الاعتمادات (فصل المهام إلزامي).
 */
@Component({
  selector: 'app-subcontractor-certificates',
  imports: [TaxSliceComponent, FormsModule, RouterLink, PageToolsComponent, AttachmentsPanelComponent],
  template: `
    <div class="page">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;margin-bottom:14px;">
        <div><h2 class="page-title" style="margin:0;">مستخلصات مقاولي الباطن</h2><p class="page-sub" style="margin:4px 0 0;">عقد ببنود · مستخلص بالكميات · الضرايب يدوية وغير معتمدة لحد المستشار الضريبي</p></div>
        <app-page-tools />
      </div>
      @if (error()) { <div class="err" role="alert" id="subError">{{ error() }}</div> }
      @if (done()) { <div class="ok" role="status" id="subDone" style="background:#e8f5e9;border:1px solid #a5d6a7;padding:8px 12px;border-radius:8px;margin-bottom:10px;">{{ done() }}</div> }

          @if (cert(); as c) {
            <div class="card" style="padding:14px;">
              <button type="button" class="btn btn-outline btn-sm" (click)="cert.set(null)">رجوع للمستخلصات</button>
              <h3>مستخلص {{ c.code }} — {{ partyName(c.subcontractorId) }} — {{ projectName(c.projectId) }}</h3>
              <p>{{ fmtDate(c.certDate) }} · {{ c.status }}@if (c.cancelReason) { · سبب الإلغاء: {{ c.cancelReason }} }</p>
              <div class="table-wrap"><table class="data-table" id="ccLines">
                <thead><tr><th>البند</th><th>الوحدة</th><th>العقد</th><th>سابق</th><th>حالي</th><th>متبقي</th><th>السعر</th><th>القيمة</th></tr></thead>
                <tbody>@for (l of c.lines; track l.itemId) { <tr><td>{{ l.description }}</td><td>{{ l.unit }}</td><td>{{ q(l.contractQty) }}</td><td>{{ q(l.previous) }}</td><td>{{ q(l.qty) }}</td><td>{{ q(l.remaining) }}</td><td>{{ m(l.price) }}</td><td>{{ m(l.value) }}</td></tr> }</tbody></table></div>
              <p id="ccTotals" style="font-weight:700;">الأعمال {{ m(c.works) }} | محتجز {{ q(c.retentionPct) }}% = {{ m(c.retentionAmount) }} | خصم {{ q(c.withholdingPct) }}% = {{ m(c.withholdingAmount) }} | ق.م {{ m(c.vatAmount) }} | المستحق {{ m(c.payable) }}</p>
              @if (c.taxUnapproved) { <p style="color:#b45309;">نسب الضرايب مدخلة يدوي وغير معتمدة.</p> }
              @if (can().edit) {
                <div class="btn-row" style="gap:6px;flex-wrap:wrap;">
                  @if (c.status === 'مسودة') { <button type="button" class="btn btn-primary btn-sm" id="ccSubmit" [disabled]="saving()" (click)="submit(c)">إرسال للاعتماد</button> }
                  @if (c.status !== 'ملغي' && c.status !== 'مرفوض') {
                    <input id="ccReason" class="input" placeholder="سبب الإلغاء" [(ngModel)]="reason">
                    <button type="button" class="btn btn-outline btn-sm" id="ccCancel" [disabled]="saving() || reason.trim().length < 3" (click)="cancel(c)">إلغاء المستخلص</button>
                  }
                </div>
              }
              <div id="ccDocs" class="rec-docs"><app-attachments collection="subcontractor-certificates" [recordId]="c.id" [canEdit]="can().edit && c.status !== 'ملغي'" /></div>
            </div>
          } @else {
            @if (can().add) {
              <div class="card" style="padding:14px;margin-bottom:12px;">
                <h3 style="margin-top:0;">مستخلص جديد</h3>
                <div style="display:flex;gap:8px;flex-wrap:wrap;">
                  <select id="ccContract" class="input" [ngModel]="cc.contractId" (ngModelChange)="pickContract($event)"><option value="">— العقد الساري —</option>@for (c of liveContracts(); track c.id) { <option [value]="c.id">{{ c.code }} — {{ partyName(c.subcontractorId) }} — {{ projectName(c.projectId) }}</option> }</select>
                  <input id="ccDate" class="input" type="date" [(ngModel)]="cc.certDate" (ngModelChange)="loadSug()">
                  <app-tax-slice inputId="ccWhtPick" label="شريحة الخصم تحت الحساب" empty="خصم تحت الحساب: يدوي" [none]="cc.contractId && cc.certDate ? undefined : 'الخصم: اختار العقد والتاريخ'" [options]="slices()?.whtOptions ?? []" [pct]="cc.withholdingPct + ''" (picked)="cc.withholdingPct = pctText($event.pct)" />
                  <input id="ccWht" class="input" inputmode="decimal" placeholder="خصم تحت الحساب %" [(ngModel)]="cc.withholdingPct" style="width:150px;">
                  <app-tax-slice inputId="ccVatPick" label="شريحة ضريبة القيمة المضافة" empty="ق.م: يدوي" [none]="cc.contractId && cc.certDate ? undefined : 'ق.م: اختار العقد والتاريخ'" [options]="slices()?.vatOptions ?? []" [pct]="cc.vatPct + ''" (picked)="cc.vatPct = pctText($event.pct)" />
                  <input id="ccVat" class="input" inputmode="decimal" placeholder="ق.م %" [(ngModel)]="cc.vatPct" style="width:100px;">
                  @if (sug()) { <span id="ccTaxHint" class="muted" style="align-self:center;">المعتمد: ق.م {{ sugVat() }}% | خصم {{ sugWht() }}% <button type="button" class="btn btn-outline btn-sm" id="ccTaxApply" (click)="applySug()">تطبيق</button></span> }
                </div>
                @if (items().length) {
                  <table class="data-table" style="margin-top:8px;"><thead><tr><th>البند</th><th>الوحدة</th><th>العقد</th><th>المنفّذ</th><th>المتبقي</th><th>السعر</th><th>الحالي</th></tr></thead>
                    <tbody>@for (i of items(); track i.id) { <tr><td>{{ i.description }}</td><td>{{ i.unit }}</td><td>{{ q(i.qty) }}</td><td>{{ q(i.executed) }}</td><td>{{ q(i.remaining) }}</td><td>{{ m(i.price) }}</td>
                      <td><input class="input cc-qty" inputmode="decimal" [(ngModel)]="now[i.id]" style="width:100px;"></td></tr> }</tbody></table>
                  <button type="button" class="btn btn-primary btn-sm" id="ccSave" style="margin-top:8px;" [disabled]="saving() || !cc.certDate" (click)="saveCert()">حفظ المستخلص</button>
                }
              </div>
            }
            <div class="table-wrap"><table class="data-table" id="ccList">
              <thead><tr><th>الرقم</th><th>المقاول</th><th>المشروع</th><th>التاريخ</th><th>الأعمال</th><th>المستحق</th><th>الحالة</th>@if (hasJournals()) { <th>القيد</th> }<th></th></tr></thead>
              <tbody>@for (c of certs(); track c.id) {
                <tr><td>{{ c.code }}</td><td>{{ partyName(c.subcontractorId) }}</td><td>{{ projectName(c.projectId) }}</td><td>{{ fmtDate(c.certDate) }}</td><td>{{ m(c.works) }}</td><td>{{ m(c.payable) }}</td><td>{{ c.status }}</td>
                  @if (hasJournals()) { <td><a routerLink="/accounting/journals" class="jr-link" [attr.data-jr]="c.id" style="font-size:12px;">{{ jlabel(c.id) }}</a></td> }
                  <td><button type="button" class="btn btn-outline btn-sm cc-open" (click)="openCert(c.id)">فتح</button></td></tr>
              } @empty { <tr><td colspan="9">مفيش مستخلصات لسه</td></tr> }</tbody></table></div>
          }
    </div>`,
})
export class SubcontractorCertificatesPage implements OnInit {
  private readonly http = inject(HttpClient);
  readonly jstate = signal<Record<string, JournalState>>({});
  hasJournals() { return Object.keys(this.jstate()).length > 0; }
  jlabel(id: string) { return journalLabel(this.jstate()[id]); }
  private async loadJournals() { this.jstate.set(await loadJournalStates(this.http, 'subcontractor-certificate', this.certs().map((c: { id: string }) => c.id))); }
  private readonly toast = new LegacyToast();
  private readonly route = inject(ActivatedRoute);
  readonly error = signal('');
  readonly done = signal('');
  readonly saving = signal(false);
  readonly opts = signal<P>(null);
  readonly parties = signal<P[]>([]);
  readonly contracts = signal<P[]>([]);
  readonly certs = signal<P[]>([]);
  readonly cert = signal<P>(null);
  readonly items = signal<P[]>([]);
  readonly projects = computed<P[]>(() => this.opts()?.projects ?? []);
  readonly can = computed<{ add: boolean; edit: boolean }>(() => this.opts()?.can ?? { add: false, edit: false });
  readonly liveContracts = computed(() => this.contracts().filter((c) => c.status === 'ساري'));
  readonly step = backStep(() => ({ cc: this.cert()?.id ?? '' }), (s) => { if (s.cc) void this.openCert(s.cc); else this.cert.set(null); });
  cc: P = { contractId: '', certDate: '', withholdingPct: '', vatPct: '' };
  now: Record<string, string> = {};
  reason = '';

  m = money2; fmtDate = fmtDate;
  q = qtyText;
  partyName = (id: string) => this.parties().find((p) => p.id === id)?.name ?? '—';
  projectName = (id: string) => this.projects().find((p) => p.id === id)?.name ?? '—';
  async ngOnInit() {
    await this.load();
    const open = this.route.snapshot.queryParamMap.get('open');
    if (open) await this.openCert(open);
  }
  private get<T>(url: string) { return firstValueFrom(this.http.get<T>(`${API}${url}`)); }
  private post<T>(url: string, body: P) { return firstValueFrom(this.http.post<T>(`${API}${url}`, body, { headers: new HttpHeaders({ 'Idempotency-Key': `sub-${crypto.randomUUID()}` }) })); }
  async load() {
    try {
      const [o, p, c, x] = await Promise.all([this.get<P>('/options'), this.get<P[]>('/parties'), this.get<P[]>('/contracts'), this.get<P[]>('/certificates')]);
      this.opts.set(o); this.parties.set(p); this.contracts.set(c); this.certs.set(x); void this.loadJournals();
    } catch (e) { this.error.set(errorMessage(e, 'تعذر التحميل')); }
  }
  private async run(fn: () => Promise<void>, fail: string) {
    this.error.set(''); this.done.set(''); this.saving.set(true);
    try { await fn(); } catch (e) { const msg = errorMessage(e, fail); this.error.set(msg); this.toast.show(msg); } finally { this.saving.set(false); }
  }
  /** الحقول الفاضية ماتتبعتش */
  private clean(o: P): P { return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== '' && v !== undefined && v !== null)); }
  readonly sug = signal<P>(null);
  readonly slices = signal<P>(null);
  pctText = pctText;
  sugVat() { const v = this.sug()?.vatPct; return v == null ? '—' : Number(v); }
  sugWht() { const v = this.sug()?.whtPct; return v == null ? '—' : Number(v); }
  /** النسب المعتمدة بتتملا بزرار، واللي بيتكتب يدوي يفضل غير معتمد */
  applySug() { const g = this.sug(); if (!g) return; if (g.vatPct != null) this.cc.vatPct = String(Number(g.vatPct)); if (g.whtPct != null) this.cc.withholdingPct = String(Number(g.whtPct)); }
  async loadSug() {
    this.sug.set(null); this.slices.set(null);
    if (!this.cc.contractId || !this.cc.certDate) return;
    try { const g = await this.get<P>(`/contracts/${this.cc.contractId}/tax-suggestion?date=${this.cc.certDate}`); this.slices.set(g); this.sug.set(g.vatPct != null || g.whtPct != null ? g : null); } catch { this.sug.set(null); }
  }
  async pickContract(id: string) {
    this.cc.contractId = id; this.now = {}; this.items.set([]);
    if (!id) { this.sug.set(null); this.slices.set(null); return; }
    void this.loadSug();
    try { this.items.set((await this.get<P>(`/contracts/${id}`)).items); } catch (e) { this.error.set(errorMessage(e, 'تعذر التحميل')); }
  }
  saveCert() {
    return this.run(async () => {
      const lines = Object.entries(this.now).filter(([, v]) => String(v).trim() !== '').map(([itemId, v]) => ({ itemId, qty: String(v).trim() }));
      const c = await this.post<P>('/certificates', { ...this.clean(this.cc), lines });
      this.cc = { contractId: '', certDate: '', withholdingPct: '', vatPct: '' }; this.now = {}; this.items.set([]);
      await this.load(); this.cert.set(c); this.done.set(`اتحفظ المستخلص ${c.code} (مسودة)`);
    }, 'تعذّر حفظ المستخلص');
  }
  async openCert(id: string) { this.error.set(''); this.reason = ''; try { this.cert.set(await this.get<P>(`/certificates/${id}`)); } catch (e) { this.error.set(errorMessage(e, 'تعذر التحميل')); } }
  submit(c: P) {
    return this.run(async () => { this.cert.set(await this.post<P>(`/certificates/${c.id}/submit`, {})); await this.load(); this.done.set('اتبعت للاعتماد'); }, 'تعذّر الإرسال');
  }
  cancel(c: P) {
    return this.run(async () => { this.cert.set(await this.post<P>(`/certificates/${c.id}/cancel`, { rev: c.rev, reason: this.reason.trim() })); this.reason = ''; await this.load(); }, 'تعذّر الإلغاء');
  }
}
