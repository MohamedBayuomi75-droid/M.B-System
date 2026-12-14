import { backStep } from '../core/back-step';
import { HttpClient, HttpHeaders, HttpParams } from '@angular/common/http';
import { Component, computed, inject, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { errorMessage } from '../core/session.service';
import { PageToolsComponent } from './client-tools';
import { LegacyToast } from './legacy-toast';

/* eslint-disable @typescript-eslint/no-explicit-any */
type P = any;
type Tab = 'receipt' | 'issue' | 'valuation' | 'counts';
const COUNT_STATUS: Record<string, string> = { draft: 'مسودة', submitted: 'اتبعت للاعتماد', cancelled: 'ملغي' };
const ADJ_STATUS: Record<string, string> = { draft: 'مسودة', submitted: 'بانتظار الاعتماد', approved: 'معتمدة', posted: 'مرحّلة', rejected: 'مرفوضة', returned: 'مرتجعة', cancelled: 'ملغاة' };

/**
 * تكلفة المخزون والتقييم والجرد (13م.8أ). كل الحساب على السيرفر: الوارد أولاً يصرف أولاً (FIFO) بـ6 خانات HALF_UP، والصرف بتكلفة المتوسط وقت الحركة،
 * والرصيد السالب ممنوع (B-50)، والجرد بيطلّع فروقه تسويات B-51 معتمدة (الجرد نفسه ما بيغيّرش الرصيد). الشاشة بتعرض بس.
 */
@Component({
  selector: 'app-inventory',
  imports: [FormsModule, RouterLink, PageToolsComponent],
  template: `
    <div class="page">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;margin-bottom:14px;">
        <div><h2 class="page-title" style="margin:0;">استلام وصرف وتقييم وجرد</h2><p class="page-sub" style="margin:4px 0 0;">الصرف من الأقدم (الوارد أولاً يصرف أولاً) · رصيد سالب ممنوع · الجرد ← تسويات معتمدة · <a routerLink="/warehouses">رجوع للمخازن</a></p></div>
      </div>
      <div class="btn-row" style="margin-bottom:12px;gap:6px;flex-wrap:wrap;" id="invTabs">
        @for (t of tabs; track t[0]) { <button type="button" class="btn btn-sm" [class.btn-primary]="tab() === t[0]" [class.btn-outline]="tab() !== t[0]" [attr.data-tab]="t[0]" (click)="setTab(t[0])">{{ t[1] }}</button> }
      </div>
      @if (error()) { <div class="err" role="alert" id="invError">{{ error() }}</div> }
      @if (done()) { <div class="ok" role="status" id="invDone" style="background:#e8f5e9;border:1px solid #a5d6a7;padding:8px 12px;border-radius:8px;margin-bottom:10px;">{{ done() }}</div> }

      @switch (tab()) {
        @case ('receipt') {
          <div class="card" style="padding:14px;max-width:640px;">
            <h3 style="margin-top:0;">استلام بتكلفة</h3>
            <div class="form-grid" style="display:grid;gap:10px;">
              <label>الصنف <select id="rcItem" class="input" [(ngModel)]="rc.itemId"><option value="">— اختر —</option>@for (i of items(); track i.id) { <option [value]="i.id">{{ i.code }} {{ i.name }}</option> }</select></label>
              <label>المخزن <select id="rcLoc" class="input" [(ngModel)]="rc.locationId"><option value="">— اختر —</option>@for (l of locs(); track l.id) { <option [value]="l.id">{{ l.name }}</option> }</select></label>
              <label>الكمية <input id="rcQty" class="input" inputmode="decimal" [(ngModel)]="rc.qty"></label>
              <label>تكلفة الوحدة <input id="rcCost" class="input" inputmode="decimal" [(ngModel)]="rc.unitCost"></label>
              <label>المورد <input id="rcSup" class="input" [(ngModel)]="rc.supplierName"></label>
              <label>رقم فاتورة المورد <input id="rcInv" class="input" [(ngModel)]="rc.supplierInvoiceId"></label>
              <label>ملاحظات <input id="rcNotes" class="input" [(ngModel)]="rc.notes"></label>
            </div>
            @if (curCost(rc.itemId); as c) { <p style="font-size:12px;color:#666;">متوسط التكلفة الحالي: {{ c }}</p> }
            <button type="button" class="btn btn-primary" id="rcSave" [disabled]="saving() || !can().add" (click)="saveReceipt()">حفظ الاستلام</button>
          </div>
        }
        @case ('issue') {
          <div class="card" style="padding:14px;max-width:640px;">
            <h3 style="margin-top:0;">صرف (من أقدم وارد)</h3>
            <div class="form-grid" style="display:grid;gap:10px;">
              <label>الصنف <select id="isItem" class="input" [(ngModel)]="is.itemId"><option value="">— اختر —</option>@for (i of items(); track i.id) { <option [value]="i.id">{{ i.code }} {{ i.name }}</option> }</select></label>
              <label>المخزن <select id="isLoc" class="input" [(ngModel)]="is.locationId"><option value="">— اختر —</option>@for (l of locs(); track l.id) { <option [value]="l.id">{{ l.name }}</option> }</select></label>
              <label>الكمية <input id="isQty" class="input" inputmode="decimal" [(ngModel)]="is.qty"></label>
              <label>المشروع <select id="isProject" class="input" [(ngModel)]="is.projectId"><option value="">— بدون —</option>@for (p of projects(); track p.id) { <option [value]="p.id">{{ p.name }}</option> }</select></label>
              <label>بند الأعمال <input id="isWork" class="input" maxlength="200" placeholder="مثال: خرسانة الأساسات" [(ngModel)]="is.workItem"></label>
              <label>ملاحظات <input id="isNotes" class="input" [(ngModel)]="is.notes"></label>
            </div>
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
            <p id="vlTotal" style="font-weight:700;">إجمالي القيمة: {{ v.totals.value }} · أصناف: {{ v.totals.items }} @if (v.totals.withoutCost) { · بدون تكلفة: {{ v.totals.withoutCost }} }@if (v.totals.estimatedCost) { · تكلفة تقديرية: {{ v.totals.estimatedCost }} }</p>
            <p style="font-size:12px;color:#666;">{{ v.note }} (بتاريخ {{ v.asOf }})</p>
            <div class="table-wrap"><table class="data-table" id="invValTable"><thead><tr><th>الكود</th><th>الصنف</th><th>الوحدة</th><th>الكمية</th><th>متوسط التكلفة</th><th>القيمة</th></tr></thead>
              <tbody>@for (r of v.rows; track r.itemId) { <tr [class.row-warn]="r.noCost || r.costEstimated"><td>{{ r.code }}</td><td>{{ r.name }}</td><td>{{ r.unit }}</td><td>{{ r.qty }}</td><td>{{ r.avgCost }}</td><td>{{ r.value }}</td></tr> } @empty { <tr><td colspan="6">مفيش رصيد</td></tr> }</tbody></table></div>
          }
        }
        @case ('counts') {
          @if (!cur()) {
            <div style="display:flex;gap:8px;align-items:flex-end;margin-bottom:12px;flex-wrap:wrap;" class="no-print">
              <label style="font-size:13px;">مخزن الجرد <select id="scLoc" class="input" [(ngModel)]="scLoc"><option value="">— اختر —</option>@for (l of locs(); track l.id) { <option [value]="l.id">{{ l.name }}</option> }</select></label>
              <button type="button" class="btn btn-primary btn-sm" id="scNew" [disabled]="!scLoc || saving() || !can().add" (click)="step.push(() => newCount())">+ جرد جديد</button>
            </div>
            <div class="table-wrap"><table class="data-table" id="scList"><thead><tr><th>الرقم</th><th>المخزن</th><th>التاريخ</th><th>الحالة</th><th>أصناف</th><th></th></tr></thead>
              <tbody>@for (c of counts(); track c.id) { <tr><td>{{ c.code }}</td><td>{{ c.locationName }}</td><td>{{ c.date }}</td><td>{{ cs(c.status) }}</td><td>{{ c.counted }}/{{ c.lines }}</td><td><button type="button" class="btn btn-outline btn-sm sc-open" [attr.data-id]="c.id" (click)="step.push(() => openCount(c.id))">فتح</button></td></tr> } @empty { <tr><td colspan="6">مفيش جرد</td></tr> }</tbody></table></div>
          } @else {
            @if (cur(); as c) {
              <h3 id="scTitle">{{ c.code }} — {{ c.locationName }} ({{ cs(c.status) }})</h3>
              <p style="font-size:12px;color:#666;">الكمية الدفترية متثبتة وقت إنشاء الجرد · فروق: {{ c.totals.withVariance }} · قيمة الفروق: {{ c.totals.varianceValue }}</p>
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
  readonly tabs: [Tab, string][] = [['receipt', 'استلام'], ['issue', 'صرف'], ['valuation', 'التقييم'], ['counts', 'الجرد']];
  readonly tab = signal<Tab>('receipt');
  readonly error = signal('');
  readonly done = signal('');
  readonly saving = signal(false);
  readonly opts = signal<P>(null);
  readonly items = computed<P[]>(() => this.opts()?.items ?? []);
  readonly locs = computed<P[]>(() => this.opts()?.locations ?? []);
  readonly projects = computed<P[]>(() => this.opts()?.projects ?? []);
  readonly can = computed<{ add: boolean; edit: boolean }>(() => this.opts()?.can ?? { add: false, edit: false });
  readonly val = signal<P>(null);
  readonly counts = signal<P[]>([]);
  readonly cur = signal<P>(null);
  readonly step = backStep(() => ({ cur: this.cur()?.id ?? '' }), (s) => { if (s.cur) { this.tab.set('counts'); void this.openCount(s.cur); } else { this.cur.set(null); void this.loadCounts(); } });
  rc: P = { itemId: '', locationId: '', qty: '', unitCost: '', supplierName: '', supplierInvoiceId: '', notes: '' };
  is: P = { itemId: '', locationId: '', qty: '', projectId: '', workItem: '', notes: '' };
  vlLoc = ''; vlAsOf = ''; readonly today = new Date().toISOString().slice(0, 10); scLoc = ''; scAdd = ''; cancelReason = '';
  edit: Record<string, string> = {};

  private post<T>(url: string, body: P) { return firstValueFrom(this.http.post<T>(url, body, { headers: new HttpHeaders({ 'Idempotency-Key': `inv-${crypto.randomUUID()}` }) })); }
  cs = (s: string) => COUNT_STATUS[s] ?? s;
  adjLabel = (s: string) => ADJ_STATUS[s] ?? s;
  curCost(id: string) { const i = this.items().find((x) => x.id === id); return i ? (i.avgCost || i.lastCost || '') : ''; }

  async ngOnInit() { await this.loadOpts(); }
  async loadOpts() { try { this.opts.set(await firstValueFrom(this.http.get<P>('/api/v1/inventory/options'))); } catch (e) { this.error.set(errorMessage(e, 'تعذر التحميل')); } }
  setTab(t: Tab) { this.tab.set(t); this.error.set(''); this.done.set(''); if (t === 'valuation') void this.loadValuation(); if (t === 'counts') void this.loadCounts(); }
  async loadValuation() {
    this.error.set('');
    try { this.val.set(await firstValueFrom(this.http.get<P>('/api/v1/inventory/valuation', { params: new HttpParams({ fromObject: { ...(this.vlLoc ? { locationId: this.vlLoc } : {}), ...(this.vlAsOf ? { asOf: this.vlAsOf } : {}) } }) }))); } catch (e) { this.error.set(errorMessage(e, 'تعذر التحميل')); }
  }
  async loadCounts() { try { this.counts.set(await firstValueFrom(this.http.get<P[]>('/api/v1/inventory/counts'))); } catch (e) { this.error.set(errorMessage(e, 'تعذر التحميل')); } }

  private async run(fn: () => Promise<void>, fail: string) {
    this.error.set(''); this.done.set(''); this.saving.set(true);
    try { await fn(); } catch (e) { const m = errorMessage(e, fail); this.error.set(m); this.toast.show(m); } finally { this.saving.set(false); }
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
