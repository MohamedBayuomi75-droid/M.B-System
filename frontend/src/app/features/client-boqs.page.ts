import { RouterLink } from '@angular/router';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Component, computed, inject, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MbOption, MbSelectComponent } from './mb-select.component';
import { firstValueFrom } from 'rxjs';
import { errorMessage } from '../core/session.service';
import { emptyItem, idemKey, itemBody } from './client-quantities.shared';
import { LegacyToast } from './legacy-toast';
import { money } from './supplier-extras.shared';

import { DocAttachComponent, PageToolsComponent, ToolsSpec } from './client-tools';

/* eslint-disable @typescript-eslint/no-explicit-any */
type R = any;

/**
 * المقايسات (13م.6ب، DEC-0156 م-4) — بدل pages-boqs.js: بنود (كمية × سعر) والإجمالي = مجموع البنود، والحساب في السيرفر بـ Money.
 * الإلغاء بسبب بدل الحذف. البيانات من `/api/v1/client-boqs`.
 */
@Component({
  selector: 'app-client-boqs',
  imports: [RouterLink, FormsModule, DocAttachComponent, PageToolsComponent, MbSelectComponent],
  template: `
    <div class="page" id="bqPage">
      <div style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:10px;margin-bottom:14px;">
        <div><h2 class="page-title" style="margin:0;">📐 المقايسات</h2><p class="page-sub" style="margin:4px 0 0;">مقايسات الأعمال · مرتبطة بالحصر والعقود</p></div>
        <div class="btn-row page-header-actions" id="bqActions">
          <a class="btn btn-outline" id="btnCatalog" routerLink="/boq-catalog">📚 الكتالوج</a>
          <app-page-tools [spec]="toolsSpec()" />
          <button type="button" class="btn btn-outline" id="btnAutoLink" [disabled]="!o()?.can?.edit || busy()" (click)="autoLink()" title="بيربط المقايسات اللي من غير عقد بالعقد الساري الوحيد لنفس العميل والمشروع">🔗 ربط تلقائي بالعقود</button>
          <button type="button" class="btn btn-primary" id="btnNewBoq" [disabled]="!o()?.can?.add" (click)="openNew()">+ مقايسة</button>
        </div>
      </div>
      <div class="filters-bar">
        <select id="bqFCust" class="input" [(ngModel)]="customerId" (ngModelChange)="load()"><option value="">كل العملاء</option>@for (c of o()?.customers ?? []; track c.id) { <option [value]="c.id">{{ c.name }}</option> }</select>
        <input type="search" id="bqQ" class="input" placeholder="بحث بالكود أو العنوان..." [(ngModel)]="q" />
      </div>
      @if (error()) { <div class="alert alert-danger" id="bqError">{{ error() }}</div> }
      @if (list(); as l) {
        <div class="table-wrap"><table class="data-table" id="bqTable">
          <thead><tr><th>الكود</th><th>العنوان</th><th>العميل</th><th>الإجمالي</th><th>الحالة</th><th></th></tr></thead>
          <tbody>
            @for (b of filtered(); track b.id) {
              <tr [attr.data-bq]="b.id"><td>{{ b.code }}</td><td><b>{{ b.title }}</b></td><td>{{ nameOf(b.customerId) }}</td><td><b>{{ money(b.total) }}</b></td><td>{{ b.status }}</td>
                <td style="white-space:nowrap;"><button type="button" class="btn btn-outline btn-sm btn-open-bq" [attr.data-id]="b.id" (click)="open(b.id)">فتح</button> <app-doc-attach collection="client-boqs" [recordId]="b.id" [canEdit]="!!o()?.can?.edit && b.status !== 'ملغي'" /></td></tr>
            } @empty { <tr><td colspan="6" style="text-align:center;color:var(--ink-soft);padding:24px;">لا مقايسات</td></tr> }
          </tbody>
        </table></div>
      } @else if (!error()) { <p>جاري التحميل…</p> }
    </div>

    @if (f(); as fm) {
      <div class="modal-overlay" id="bqModal" (click)="f.set(null)">
        <div class="modal" style="max-width:900px;" (click)="$event.stopPropagation()">
          <div class="modal-header"><h3>{{ fm.id ? 'تعديل المقايسة ' + fm.code : 'مقايسة جديدة' }}</h3><button type="button" class="modal-close" (click)="f.set(null)">×</button></div>
          <div class="modal-body">
            <div class="form-grid form-grid-2 g2">
              <label>العميل *<select class="input" id="bqfCust" [(ngModel)]="fm.customerId" [disabled]="!!fm.id" (ngModelChange)="loadSurveys()"><option value="">— اختر —</option>@for (c of o()?.customers ?? []; track c.id) { <option [value]="c.id">{{ c.name }}</option> }</select></label>
              <label>المشروع<select class="input" id="bqfProj" [(ngModel)]="fm.projectId"><option value="">— بدون —</option>@for (p of o()?.projects ?? []; track p.id) { <option [value]="p.id">{{ p.name }}</option> }</select></label>
              <label style="grid-column:1/-1;">العقد<select class="input" id="bqfContract" [(ngModel)]="fm.contractId"><option value="">— تلقائي —</option>@if (fm.id) { <option value="__unlink__">— فك الربط —</option> }@for (c of contracts(); track c.id) { <option [value]="c.id">{{ c.code }} — {{ c.title }}</option> }</select><small class="fld-hint">لو سبته فاضي بيتربط تلقائياً بالعقد الساري الوحيد للعميل والمشروع.</small></label>
              <label style="grid-column:1/-1;">العنوان *<input class="input" id="bqfTitle" [(ngModel)]="fm.title" /></label>
              <div class="gx-f" style="grid-column:1/-1;"><span>أعمال حصر مرتبطة</span><mb-select inputId="bqfSurveys" ariaLabel="أعمال حصر مرتبطة" [multiple]="true" [search]="true" [placeholder]="surveys().length ? 'اختار حصر أو أكتر' : 'مفيش أعمال حصر للعميل ده'" [options]="surveyOpts()" [(ngModel)]="fm.surveyIds" /></div>
              <label style="grid-column:1/-1;">ملاحظات<textarea class="input" id="bqfNotes" rows="2" [(ngModel)]="fm.notes"></textarea></label>
            </div>
            <div style="display:flex;justify-content:space-between;margin:12px 0 6px;"><strong>بنود المقايسة</strong><span style="display:flex;gap:6px;">@if (catalog().length) { <select class="input" id="bqCatalogPick" style="max-width:240px;" (change)="fromCatalog(fm, $any($event.target))"><option value="">+ من الكتالوج…</option>@for (c of catalog(); track c.id) { <option [value]="c.id">{{ c.code }} — {{ c.name }}</option> }</select> }<button type="button" class="btn btn-outline btn-sm" id="bqAddItem" (click)="fm.items.push(blank())">+ بند</button></span></div>
            <div class="table-wrap"><table class="data-table"><thead><tr><th>كود</th><th>البند</th><th>وحدة</th><th>كمية</th><th>سعر</th><th></th></tr></thead>
              <tbody id="bqItemsBody">
                @for (it of fm.items; track $index) {
                  <tr [attr.data-ii]="$index">
                    <td><input class="input it-code" [(ngModel)]="it.code" style="min-width:70px;" /></td>
                    <td><input class="input it-name" [(ngModel)]="it.name" style="min-width:140px;" /></td>
                    <td><input class="input it-unit" [(ngModel)]="it.unit" style="width:70px;" /></td>
                    <td><input class="input it-qty" inputmode="decimal" [(ngModel)]="it.qty" style="width:90px;" /></td>
                    <td><input class="input it-price" inputmode="decimal" [(ngModel)]="it.price" style="width:100px;" /></td>
                    <td><button type="button" class="btn btn-outline btn-sm it-del" (click)="fm.items.splice($index, 1)">🗑️</button></td>
                  </tr>
                }
              </tbody></table></div>
            <p style="color:var(--ink-soft);font-size:.85em;">الإجماليات بتتحسب في السيرفر عند الحفظ (كمية × سعر بـ 6 خانات).</p>
          </div>
          <div class="modal-footer"><button type="button" class="btn btn-outline" (click)="f.set(null)">إلغاء</button><button type="button" class="btn btn-primary" id="btnSaveBoq" [disabled]="busy()" (click)="save()">حفظ</button></div>
        </div>
      </div>
    }

    @if (det(); as b) {
      <div class="modal-overlay" id="bqDetail" (click)="det.set(null)">
        <div class="modal" style="max-width:900px;" (click)="$event.stopPropagation()">
          <div class="modal-header"><h3>{{ b.code }} — {{ b.title }}</h3><button type="button" class="modal-close" (click)="det.set(null)">×</button></div>
          <div class="modal-body">
            <div class="stats-row" style="margin-bottom:12px;">
              <div class="stat-card"><div class="num" id="bqdCount">{{ b.items.length }}</div><div class="lbl">بنود</div></div>
              <div class="stat-card"><div class="num" id="bqdTotal">{{ money(b.total) }}</div><div class="lbl">الإجمالي</div></div>
              <div class="stat-card"><div class="num" id="bqdStatus">{{ b.status }}</div><div class="lbl">الحالة</div></div>
              <div class="stat-card"><div class="num" id="bqdContract" style="font-size:15px;">{{ b.contractCode || '— غير مربوطة —' }}@if (b.contractLink) { <small> ({{ b.contractLink === 'auto' ? 'تلقائي' : 'يدوي' }})</small> }</div><div class="lbl">العقد</div></div>
            </div>
            <div class="btn-row" style="margin-bottom:10px;">
              <button type="button" class="btn btn-outline btn-sm" id="btnEditBoq" [disabled]="!o()?.can?.edit || b.status === 'ملغي'" (click)="openEdit(b)">تعديل</button>
              <button type="button" class="btn btn-outline btn-sm" id="btnCancelBoq" [disabled]="!o()?.can?.edit || b.status === 'ملغي' || busy()" (click)="cancel(b)">إلغاء المقايسة</button>
            </div>
            @if (b.notes) { <p style="color:var(--ink-soft);">{{ b.notes }}</p> }
            <div class="table-wrap"><table class="data-table" id="bqdItems"><thead><tr><th>كود</th><th>البند</th><th>وحدة</th><th>كمية</th><th>سعر</th><th>إجمالي</th></tr></thead>
              <tbody>@for (i of b.items; track i.lineNo) { <tr><td>{{ i.code }}</td><td>{{ i.name }}</td><td>{{ i.unit }}</td><td>{{ money(i.qty) }}</td><td>{{ money(i.price) }}</td><td><b>{{ money(i.total) }}</b></td></tr> }
              @empty { <tr><td colspan="6" style="text-align:center;color:var(--ink-soft);">لا بنود</td></tr> }</tbody></table></div>
          </div>
        </div>
      </div>
    }`,
})
export class ClientBoqsPage implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly toast = new LegacyToast();
  readonly list = signal<R[] | null>(null); readonly o = signal<R>(null); readonly error = signal(''); readonly busy = signal(false);
  readonly f = signal<R>(null); readonly det = signal<R>(null); readonly surveys = signal<string[]>([]);
  readonly surveyOpts = computed<MbOption[]>(() => this.surveys().map((s) => ({ value: s, label: s })));
  customerId = ''; q = '';
  readonly contracts = signal<R[]>([]);
  money = money; blank = emptyItem;
  readonly catalog = signal<R[]>([]);
  /** بند من الكتالوج: بينسخ الكود والاسم والوحدة والسعر (السعر المقترح، والمستخدم يعدّله) — مفيش ربط بأثر رجعي */
  fromCatalog(fm: R, el: HTMLSelectElement) {
    const c = this.catalog().find((x) => x.id === el.value); el.value = ''; if (!c) return;
    const row = { ...emptyItem(), code: c.code, name: c.name, unit: c.unit || 'م3', price: c.price === '0.000000' ? '' : c.price };
    const blank = fm.items.findIndex((x: R) => !x.code && !x.name && !String(x.qty ?? '').trim() && !String(x.price ?? '').trim());
    if (blank >= 0) fm.items[blank] = row; else fm.items.push(row);
  }
  nameOf = (id: string) => (this.o()?.customers ?? []).find((x: R) => x.id === id)?.name ?? id;
  filtered() { const q = this.q.trim().toLowerCase(); return (this.list() ?? []).filter((b) => !q || `${b.code} ${b.title}`.toLowerCase().includes(q)); }

  async ngOnInit() {
    try { this.o.set(await firstValueFrom(this.http.get<R>('/api/v1/client-boqs/options'))); } catch (err) { this.error.set(errorMessage(err, 'تعذر تحميل المقايسات')); return; }
    try { this.catalog.set(((await firstValueFrom(this.http.get<R>('/api/v1/boq-catalog?active=1'))) as R).list ?? []); } catch { this.catalog.set([]); }
    await this.load();
  }
  private seq = 0;
  async load() {
    const my = ++this.seq; // رد متأخر من فلتر سابق مايكتبش فوق الأحدث
    this.error.set('');
    let p = new HttpParams(); if (this.customerId) p = p.set('customerId', this.customerId);
    try { const d = await firstValueFrom(this.http.get<R[]>('/api/v1/client-boqs', { params: p })); if (my === this.seq) this.list.set(d); } catch (err) { if (my === this.seq) this.error.set(errorMessage(err, 'تعذر تحميل المقايسات')); }
  }
  async open(id: string) { try { this.det.set(await firstValueFrom(this.http.get<R>(`/api/v1/client-boqs/${id}`))); } catch (err) { this.toast.show(errorMessage(err, 'تعذر التحميل')); } }
  async loadSurveys() {
    const c = this.f()?.customerId; if (!c) { this.surveys.set([]); this.contracts.set([]); return; }
    try { this.contracts.set((await firstValueFrom(this.http.get<R[]>('/api/v1/client-contracts', { params: new HttpParams().set('customerId', c) }))).filter((x) => x.status !== 'ملغي')); } catch { this.contracts.set([]); }
    try { this.surveys.set(await firstValueFrom(this.http.get<string[]>('/api/v1/client-boqs/survey-codes', { params: new HttpParams().set('customerId', c) }))); } catch { this.surveys.set([]); }
  }
  openNew() { this.surveys.set([]); this.f.set({ customerId: '', projectId: '', title: '', notes: '', surveyIds: [], contractId: '', items: [emptyItem(), emptyItem()] }); }
  async openEdit(b: R) {
    this.f.set({ id: b.id, code: b.code, rev: b.rev, customerId: b.customerId, projectId: b.projectId ?? '', title: b.title, notes: b.notes ?? '', surveyIds: b.surveyIds ?? [], contractId: b.contractLink === 'manual' ? (b.contractId ?? '') : '',
      items: b.items.length ? b.items.map((i: R) => ({ ...emptyItem(), code: i.code ?? '', name: i.name ?? '', unit: i.unit ?? '', qty: i.qty, price: i.price })) : [emptyItem()] });
    await this.loadSurveys();
  }
  async save() {
    const f = this.f(); if (!f) return;
    if (!f.customerId) { this.toast.show('اختر العميل'); return; }
    if (!String(f.title).trim()) { this.toast.show('العنوان مطلوب'); return; }
    const body: R = { title: String(f.title).trim(), notes: f.notes || undefined, surveyIds: f.surveyIds ?? [], items: f.items.map((i: R) => itemBody(i, false)).filter((i: R) => i.name || i.code || i.qty) };
    if (f.projectId) body.projectId = f.projectId;
    if (f.contractId === '__unlink__') body.contractId = ''; else if (f.contractId) body.contractId = f.contractId;
    this.busy.set(true);
    try {
      if (f.id) { await firstValueFrom(this.http.patch(`/api/v1/client-boqs/${f.id}`, { ...body, rev: f.rev })); this.f.set(null); await this.open(f.id); }
      else { await firstValueFrom(this.http.post('/api/v1/client-boqs', { ...body, customerId: f.customerId }, idemKey())); this.f.set(null); }
      this.toast.show('تم الحفظ'); await this.load();
    } catch (err) { this.toast.show(errorMessage(err, 'تعذّر الحفظ')); } finally { this.busy.set(false); }
  }
  async cancel(b: R) {
    const reason = prompt('سبب إلغاء المقايسة؟') ?? ''; if (reason.trim().length < 3) { this.toast.show('سبب الإلغاء إلزامي'); return; }
    this.busy.set(true);
    try { await firstValueFrom(this.http.post(`/api/v1/client-boqs/${b.id}/cancel`, { rev: b.rev, reason: reason.trim() }, idemKey())); this.toast.show('تم الإلغاء'); await this.open(b.id); await this.load(); }
    catch (err) { this.toast.show(errorMessage(err, 'تعذّر الإلغاء')); } finally { this.busy.set(false); }
  }
  toolsSpec = (): ToolsSpec => ({ title: 'المقايسات', file: 'المقايسات.xlsx', head: ['الكود', 'العنوان', 'العميل', 'الإجمالي', 'الحالة'], numCols: [3],
    rows: (this.list() ?? []).map((b: R) => [b.code, b.title, this.nameOf(b.customerId), b.total, b.status]) });
  async autoLink() {
    this.busy.set(true);
    try { const r = await firstValueFrom(this.http.post<{ linked: number; skipped: number }>('/api/v1/client-boqs/auto-link', {}, idemKey())); this.toast.show(`اتربط ${r.linked} مقايسة${r.skipped ? ` — ${r.skipped} محتاجة اختيار يدوي` : ''}`); await this.load(); }
    catch (err) { this.toast.show(errorMessage(err, 'تعذّر الربط')); } finally { this.busy.set(false); }
  }
}
