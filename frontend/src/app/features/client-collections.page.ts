import { HttpClient, HttpHeaders, HttpParams } from '@angular/common/http';
import { AskService } from '../core/ask.service';
import { Component, effect, inject, OnInit, signal, viewChild } from '@angular/core';
import { treasuryText } from '../core/treasury-options';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { fmtDate } from '../core/legacy-format';
import { journalLabel, JournalState, loadJournalStates } from '../core/journal-status';
import { errorMessage } from '../core/session.service';
import { CollectionDifferenceComponent } from './collection-difference.component';
import { LegacyToast } from './legacy-toast';
import { RecordFilesComponent } from './record-files.component';
import { uploadAll } from '../core/document-files';
import { money } from './supplier-extras.shared';

import { DocAttachComponent, PageToolsComponent, ToolsSpec } from './client-tools';

/* eslint-disable @typescript-eslint/no-explicit-any */
type R = any;
const key = () => ({ headers: new HttpHeaders({ 'Idempotency-Key': `ui-${Date.now()}-${Math.random().toString(36).slice(2, 10)}` }) });
const API = '/api/v1/client-collections';

/**
 * تحصيلات العملاء (13م.6د، DEC-0156 م-4) — بدل صفحة «الإيرادات / التحصيلات» القديمة (pages-collections.js).
 * التحصيل مستند ثابت (CR-سنة-nnnnn): مفيش تعديل ولا مسح، والتصحيح بإلغاء بسبب. لو مربوط بمستخلص معتمد بيتخصم من متبقيه وبتتحدّث حالته على السيرفر.
 */
@Component({
  selector: 'app-client-collections',
  imports: [FormsModule, RouterLink, DocAttachComponent, PageToolsComponent, RecordFilesComponent, CollectionDifferenceComponent],
  template: `
    <div class="page" id="coPage">
      <div class="page-header" id="coHeader" style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;margin-bottom:14px;">
        <div><a class="page-back" id="coBack" routerLink="/revenue" style="font-size:12.5px;color:var(--ink-soft);text-decoration:none;">→ الإيرادات</a>
          <h2 class="page-title" style="margin:0;">💵 تحصيلات العملاء</h2><p class="page-sub" style="margin:4px 0 0;">تسجيل التحصيل وربطه بالمستخلص</p></div>
        <div class="btn-row page-header-actions" id="coHeaderActions"><app-page-tools [spec]="toolsSpec()" /> <button type="button" class="btn btn-primary" id="btnNewColl" [disabled]="!o()?.can?.add" (click)="openNew()">+ تحصيل</button></div>
      </div>
      <div class="filters-bar">
        <select id="coCust" class="input" [(ngModel)]="customerId" (ngModelChange)="load()"><option value="">كل العملاء</option>@for (c of o()?.customers ?? []; track c.id) { <option [value]="c.id">{{ c.name }}</option> }</select>
        <select id="coStatus" class="input" [(ngModel)]="status" (ngModelChange)="load()"><option value="">كل الحالات</option><option value="مسجّل">مسجّل</option><option value="ملغي">ملغي</option></select>
      </div>
      @if (error()) { <div class="alert alert-danger" id="coError">{{ error() }}</div> }
      @if (data(); as d) {
        <div class="stats-row" style="margin-bottom:12px;">
          <div class="stat-card"><div class="num" id="coCount">{{ d.items.length }}</div><div class="lbl">عمليات</div></div>
          <div class="stat-card"><div class="num" id="coTotal">{{ money(d.totalCollected) }}</div><div class="lbl">إجمالي المحصّل</div></div>
          @if (some(d.totalDifference)) { <div class="stat-card"><div class="num" id="coDiffTotal">{{ money(d.totalDifference) }}</div><div class="lbl">فروق اتقفلت مع التحصيل</div></div> }
        </div>
        <div class="table-wrap"><table class="data-table" id="coTable">
          <thead><tr><th>الكود</th><th>التاريخ</th><th>العميل</th><th>المبلغ</th><th>الطريقة</th><th>الخزنة / البنك</th><th>مستخلص</th><th>الحالة</th><th>القيد</th><th></th></tr></thead>
          <tbody>
            @for (c of d.items; track c.id) {
              <tr [attr.data-co]="c.id">
                <td>{{ c.code }}</td><td>{{ fmtDate(c.collectionDate) }}</td><td>{{ nameOf(c.customerId) }}</td><td><b>{{ money(c.amount) }}</b>@if (c.differenceKind) { <div class="co-diff" style="font-size:.8em;color:var(--ink-soft);">+ {{ money(c.difference) }} {{ c.differenceLabel }}</div> }</td><td>{{ c.method }}</td><td class="co-treasury">{{ treasuryName(c.treasuryId) }}</td>
                <td>{{ certCode(c.certificateId) }}</td><td>{{ c.status }}@if (c.cancelReason) { <div style="font-size:.8em;color:var(--ink-soft);">{{ c.cancelReason }}</div> }</td>
                <td class="co-journal" [attr.data-journal]="c.id">{{ jlabel(c.id) }}</td>
                <td style="white-space:nowrap;"><app-doc-attach collection="client-collections" [recordId]="c.id" [canEdit]="!!o()?.can?.edit && c.status !== 'ملغي'" /> @if (c.status === 'مسجّل') { <button type="button" class="btn btn-outline btn-sm btn-cancel-co" [attr.data-id]="c.id" [disabled]="!o()?.can?.edit || busy()" (click)="cancel(c)">إلغاء</button> }</td>
              </tr>
            } @empty { <tr><td colspan="10" style="text-align:center;color:var(--ink-soft);padding:24px;">لا تحصيلات</td></tr> }
          </tbody>
        </table></div>
      } @else if (!error()) { <p>جاري التحميل…</p> }
    </div>

    @if (f(); as fm) {
      <div class="modal-overlay" id="coModal">
        <div class="modal" style="max-width:960px;" (click)="$event.stopPropagation()">
          <div class="modal-header"><h3>تحصيل جديد</h3><button type="button" class="modal-close" (click)="f.set(null)">×</button></div>
          <div class="modal-body"><div class="form-grid form-grid-2">
            <label>العميل *<select class="input" id="cofCust" [(ngModel)]="fm.customerId" (ngModelChange)="fm.certificateId = ''"><option value="">— اختر —</option>@for (c of o()?.customers ?? []; track c.id) { <option [value]="c.id">{{ c.name }}</option> }</select></label>
            <label>المستخلص (اختياري)<select class="input" id="cofCert" [disabled]="fm.method === 'دفعة مقدمة'" [(ngModel)]="fm.certificateId" (ngModelChange)="onCert(fm)"><option value="">— بدون —</option>@for (c of certsOf(fm.customerId); track c.id) { <option [value]="c.id">{{ c.code }} — متبقي {{ money(c.remaining) }}</option> }</select></label>
            <label>التاريخ *<input class="input" id="cofDate" type="date" [(ngModel)]="fm.collectionDate" /></label>
            <label>المبلغ *<input class="input" id="cofAmount" inputmode="decimal" [(ngModel)]="fm.amount" /></label>
            <label>طريقة الدفع<select class="input" id="cofMethod" [(ngModel)]="fm.method" (ngModelChange)="onMethod(fm)">@for (m of methods; track m) { <option [value]="m">{{ m }}</option> }</select></label>
            <label>المشروع<select class="input" id="cofProj" [(ngModel)]="fm.projectId" [disabled]="!!fm.certificateId"><option value="">— بدون —</option>@for (p of o()?.projects ?? []; track p.id) { <option [value]="p.id">{{ p.name }}</option> }</select></label>
            @if (fm.method !== 'شيك' && o()?.treasuries?.length) {
              <label>الخزنة / البنك (المتاح) *<select class="input" id="cofTreasury" [(ngModel)]="fm.treasuryId"><option value="">— اختر —</option>@for (t of o()?.treasuries ?? []; track t.id) { <option [value]="t.id">{{ treasuryText(t) }}</option> }</select></label>
            }
            @if (fm.method === 'شيك') {
              <label>رقم الشيك *<input class="input" id="cofRef" [(ngModel)]="fm.refNo" /></label>
              <label>البنك المسحوب عليه<input class="input" id="cofBank" [(ngModel)]="fm.chequeBank" /></label>
              <label>تاريخ الاستحقاق<input class="input" id="cofDue" type="date" [(ngModel)]="fm.chequeDue" /></label>
            } @else {
              <label [style.grid-column]="o()?.treasuries?.length ? 'span 2' : '1/-1'">رقم المرجع / التحويل<input class="input" id="cofRef" [(ngModel)]="fm.refNo" /></label>
            }
          </div>
          <app-collection-difference [certificateId]="fm.certificateId" [amount]="fm.amount" />
          <label class="gx-f fx-notes">ملاحظات<textarea class="input" id="cofNotes" rows="4" placeholder="اختياري" [(ngModel)]="fm.notes"></textarea></label>
          <app-record-files collection="client-collections" [files]="fm.files" [canEdit]="!!o()?.can?.edit" inputId="cofFile" />
          @if (fm.method === 'دفعة مقدمة') { <p id="cofAdvance" style="font-size:.85em;color:var(--ink-soft);">الدفعة المقدمة بتتسجّل التزام للعميل («دفعات مقدمة من العملاء») لحد ما تتخصم من مستخلصاته، فمابتتربطش بمستخلص.</p> }
          <p style="font-size:.85em;color:var(--ink-soft);">التحصيل مستند ثابت — مفيش تعديل بعد الحفظ، والتصحيح بإلغاء بسبب.</p></div>
          <div class="modal-footer">
            <button type="button" class="btn btn-primary" id="btnSaveColl" [disabled]="busy()" (click)="save()">حفظ</button>
          </div>
        </div>
      </div>
    }`,
})
export class ClientCollectionsPage implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly ask = inject(AskService);
  private readonly toast = new LegacyToast();
  /** حالة القيد المحاسبي لكل تحصيل (العمود اختياري: فاضي لو مفيش صلاحية ترحيل) */
  readonly jstate = signal<Record<string, JournalState>>({});
  jlabel = (id: string) => journalLabel(this.jstate()[id]);
  private readonly jfx = effect(() => { const ids = ((this.data()?.items ?? []) as { id: string }[]).map((x) => x.id); if (ids.length) void loadJournalStates(this.http, 'client-collection', ids).then((r) => this.jstate.update((o) => ({ ...o, ...r }))); });
  readonly data = signal<R>(null); readonly o = signal<R>(null); readonly error = signal(''); readonly busy = signal(false); readonly f = signal<R>(null);
  private readonly diff = viewChild(CollectionDifferenceComponent);
  readonly some = (v: string | null | undefined) => !!v && !/^0*(\.0*)?$/.test(v);
  customerId = ''; status = '';
  readonly methods = ['تحويل بنكي', 'شيك', 'نقدي', 'دفعة مقدمة'];
  fmtDate = fmtDate; money = money; treasuryText = treasuryText;
  treasuryName = (id: string | null) => (id ? ((this.o()?.treasuries ?? []).find((t: R) => t.id === id)?.name ?? '✓') : '—');
  onMethod(fm: R) { if (fm.method === 'دفعة مقدمة') fm.certificateId = ''; }
  nameOf = (id: string) => (this.o()?.customers ?? []).find((c: R) => c.id === id)?.name ?? id;
  certCode = (id: string | null) => (id ? ((this.o()?.certificates ?? []).find((c: R) => c.id === id)?.code ?? '✓') : '—');
  certsOf = (cid: string) => (this.o()?.certificates ?? []).filter((c: R) => c.customerId === cid);

  private readonly qroute = inject(ActivatedRoute);
  async ngOnInit() {
    try { this.o.set(await firstValueFrom(this.http.get<R>(`${API}/options`))); } catch (err) { this.error.set(errorMessage(err, 'تعذر تحميل التحصيلات')); return; }
    await this.load();
    const q = this.qroute.snapshot.queryParamMap; // من صفحة الشيكات: فتح نافذة تحصيل بطريقة شيك
    if (q.get('add') && this.o()?.can?.add) { this.openNew(); if (q.get('method')) this.f.update((x: R) => ({ ...x, method: q.get('method') })); }
  }
  private seq = 0;
  async load() {
    const my = ++this.seq; // رد متأخر من فلتر سابق مايكتبش فوق الأحدث
    this.error.set('');
    let p = new HttpParams();
    if (this.customerId) p = p.set('customerId', this.customerId);
    if (this.status) p = p.set('status', this.status);
    try { const d = await firstValueFrom(this.http.get<R>(API, { params: p })); if (my === this.seq) this.data.set(d); }
    catch (err) { if (my === this.seq) this.error.set(errorMessage(err, 'تعذر تحميل التحصيلات')); }
  }
  openNew() { this.f.set({ files: [], customerId: '', certificateId: '', collectionDate: new Date().toISOString().slice(0, 10), amount: '', method: 'تحويل بنكي', projectId: '', refNo: '', chequeBank: '', chequeDue: '', notes: '', treasuryId: this.o()?.treasuries?.length === 1 ? this.o().treasuries[0].id : '' }); }
  onCert(fm: R) {
    const c = (this.o()?.certificates ?? []).find((x: R) => x.id === fm.certificateId);
    if (c) { if (!String(fm.amount).trim()) fm.amount = String(Number(c.remaining)); fm.projectId = c.projectId ?? ''; }
  }
  async save() {
    const f = this.f(); if (!f) return;
    if (!f.customerId) { this.toast.show('اختر العميل'); return; }
    if (!String(f.amount).trim()) { this.toast.show('أدخل المبلغ'); return; }
    const body: R = { customerId: f.customerId, collectionDate: f.collectionDate, amount: String(f.amount).trim(), method: f.method };
    if (f.certificateId) body.certificateId = f.certificateId; else if (f.projectId) body.projectId = f.projectId;
    if (f.method === 'شيك' && !String(f.refNo ?? '').trim()) { this.toast.show('اكتب رقم الشيك'); return; }
    if (f.method !== 'شيك') { if (f.treasuryId) body.treasuryId = f.treasuryId; else if (this.o()?.treasuryRequired) { this.toast.show('اختار الخزنة أو البنك'); return; } }
    for (const k of f.method === 'شيك' ? ['refNo', 'chequeBank', 'chequeDue', 'notes'] : ['refNo', 'notes']) if (String(f[k] ?? '').trim()) body[k] = String(f[k]).trim();
    const d = this.diff(), miss = d?.why(); if (miss) { this.toast.show(miss); return; }
    Object.assign(body, d?.value()); const closed = d?.text() ?? '';
    this.busy.set(true);
    try { const r: R = await firstValueFrom(this.http.post(API, body, key())); const warn = await uploadAll(this.http, 'client-collections', r.id, f.files); this.f.set(null); this.toast.show(warn || `تم حفظ التحصيل${closed}`, warn ? 9000 : undefined); this.o.set(await firstValueFrom(this.http.get<R>(`${API}/options`))); await this.load(); }
    catch (err) { this.toast.show(errorMessage(err, 'تعذّر الحفظ')); void d?.load(); }
    finally { this.busy.set(false); }
  }
  async cancel(c: R) {
    const reason = await this.ask.reason('إلغاء التحصيل'); if (!reason) return;
    this.busy.set(true);
    try { await firstValueFrom(this.http.post(`${API}/${c.id}/cancel`, { reason: reason.trim() }, key())); this.toast.show('تم الإلغاء'); this.o.set(await firstValueFrom(this.http.get<R>(`${API}/options`))); await this.load(); }
    catch (err) { this.toast.show(errorMessage(err, 'تعذّر الإلغاء')); }
    finally { this.busy.set(false); }
  }
  toolsSpec = (): ToolsSpec => ({ title: 'تحصيلات العملاء', file: 'تحصيلات-العملاء.xlsx', head: ['الكود', 'التاريخ', 'العميل', 'المبلغ', 'فرق اتقفل', 'على حساب', 'الطريقة', 'الخزنة / البنك', 'مستخلص', 'الحالة'], numCols: [3, 4],
    rows: (this.data()?.items ?? []).map((c: R) => [c.code, c.collectionDate, this.nameOf(c.customerId), c.amount, c.difference, c.differenceLabel, c.method, this.treasuryName(c.treasuryId), this.certCode(c.certificateId), c.status]) });
}
