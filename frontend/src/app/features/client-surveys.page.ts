import { HttpClient, HttpParams } from '@angular/common/http';
import { Component, inject, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { firstValueFrom } from 'rxjs';
import { fmtDate } from '../core/legacy-format';
import { errorMessage } from '../core/session.service';
import { emptyItem, idemKey, itemBody, METHODS } from './client-quantities.shared';
import { LegacyToast } from './legacy-toast';
import { money } from './supplier-extras.shared';

import { DocAttachComponent, PageToolsComponent, ToolsSpec } from './client-tools';

/* eslint-disable @typescript-eslint/no-explicit-any */
type R = any;
const STATUSES = ['مسودة', 'معتمد', 'تم التفاوض', 'تم التعاقد', 'مرفوض'];

/**
 * أعمال الحصر (13م.6ب، DEC-0156 م-4) — بدل pages-work-surveys.js: بنود بطرق حصر (يدوي/حجم/مساحة/طول/عدد) والكمية والإجمالي بـ Money في السيرفر،
 * وعناوين فرعية، وحالات المتابعة. الإلغاء بسبب بدل الحذف. البيانات من `/api/v1/client-surveys`.
 */
@Component({
  selector: 'app-client-surveys',
  imports: [FormsModule, DocAttachComponent, PageToolsComponent],
  template: `
    <div class="page" id="wsPage">
      <div style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:10px;margin-bottom:14px;">
        <div><h2 class="page-title" style="margin:0;">📏 أعمال الحصر</h2><p class="page-sub" style="margin:4px 0 0;">حصر الأعمال بالأبعاد والكميات</p></div>
        <div class="btn-row page-header-actions"><app-page-tools [spec]="toolsSpec()" /><button type="button" class="btn btn-primary" id="btnNewSurvey" [disabled]="!o()?.can?.add" (click)="openNew()">+ حصر</button></div>
      </div>
      <div class="filters-bar">
        <select id="wsFCust" class="input" [(ngModel)]="customerId" (ngModelChange)="load()"><option value="">كل العملاء</option>@for (c of o()?.customers ?? []; track c.id) { <option [value]="c.id">{{ c.name }}</option> }</select>
        <select id="wsFStatus" class="input" [(ngModel)]="status" (ngModelChange)="load()"><option value="">كل الحالات</option>@for (s of statuses; track s) { <option [value]="s">{{ s }}</option> }<option value="ملغي">ملغي</option></select>
      </div>
      @if (error()) { <div class="alert alert-danger" id="wsError">{{ error() }}</div> }
      @if (list(); as l) {
        <div class="table-wrap"><table class="data-table" id="wsTable">
          <thead><tr><th>الكود</th><th>نوع العمل</th><th>العميل</th><th>الموقع</th><th>التاريخ</th><th>الإجمالي</th><th>الحالة</th><th></th></tr></thead>
          <tbody>
            @for (s of l; track s.id) {
              <tr [attr.data-ws]="s.id"><td>{{ s.code }}</td><td><b>{{ s.workType }}</b></td><td>{{ nameOf(s.customerId) }}</td><td>{{ s.location }}</td><td>{{ fmtDate(s.execDate) }}</td><td><b>{{ money(s.total) }}</b></td><td>{{ s.status }}</td>
                <td style="white-space:nowrap;"><button type="button" class="btn btn-outline btn-sm btn-open-ws" [attr.data-id]="s.id" (click)="open(s.id)">فتح</button> <app-doc-attach collection="client-surveys" [recordId]="s.id" [canEdit]="!!o()?.can?.edit && s.status !== 'ملغي'" /></td></tr>
            } @empty { <tr><td colspan="8" style="text-align:center;color:var(--ink-soft);padding:24px;">لا أعمال حصر</td></tr> }
          </tbody>
        </table></div>
      } @else if (!error()) { <p>جاري التحميل…</p> }
    </div>

    @if (f(); as fm) {
      <div class="modal-overlay" id="wsModal" (click)="f.set(null)">
        <div class="modal" style="max-width:1100px;" (click)="$event.stopPropagation()">
          <div class="modal-header"><h3>{{ fm.id ? 'تعديل الحصر ' + fm.code : 'حصر جديد' }}</h3><button type="button" class="modal-close" (click)="f.set(null)">×</button></div>
          <div class="modal-body">
            <div class="form-grid form-grid-2 g2">
              <label>العميل *<select class="input" id="wsfCust" [(ngModel)]="fm.customerId" [disabled]="!!fm.id"><option value="">— اختر —</option>@for (c of o()?.customers ?? []; track c.id) { <option [value]="c.id">{{ c.name }}</option> }</select></label>
              <label>المشروع<select class="input" id="wsfProj" [(ngModel)]="fm.projectId"><option value="">— بدون —</option>@for (p of o()?.projects ?? []; track p.id) { <option [value]="p.id">{{ p.name }}</option> }</select></label>
              <label>نوع العمل<input class="input" id="wsfType" [(ngModel)]="fm.workType" /></label>
              <label>تاريخ التنفيذ<input class="input" id="wsfDate" type="date" [(ngModel)]="fm.execDate" /></label>
              <label style="grid-column:1/-1;">الموقع<input class="input" id="wsfLoc" [(ngModel)]="fm.location" /></label>
              <label>المسؤول<input class="input" id="wsfOfficer" [(ngModel)]="fm.officer" /></label>
              <label>المشرف<input class="input" id="wsfSup" [(ngModel)]="fm.supervisor" /></label>
              <label style="grid-column:1/-1;">ملاحظات<textarea class="input" id="wsfNotes" rows="2" [(ngModel)]="fm.notes"></textarea></label>
            </div>
            <div style="display:flex;justify-content:space-between;margin:12px 0 6px;">
              <strong>بنود الحصر</strong>
              <span class="btn-row" style="margin:0;"><button type="button" class="btn btn-outline btn-sm" id="wsAddHeader" (click)="addHeader()">+ عنوان فرعي</button> <button type="button" class="btn btn-outline btn-sm" id="wsAddItem" (click)="fm.items.push(blank())">+ بند</button></span>
            </div>
            <div class="table-wrap"><table class="data-table"><thead><tr><th>كود</th><th>البند</th><th>وحدة</th><th>الطريقة</th><th>طول</th><th>عرض</th><th>ارتفاع</th><th>عدد</th><th>كمية</th><th>سعر</th><th></th></tr></thead>
              <tbody id="wsItemsBody">
                @for (it of fm.items; track $index) {
                  <tr [attr.data-ii]="$index" [style.background]="it.isHeader ? 'var(--bg-soft, #f3f3f3)' : ''">
                    <td><input class="input" [(ngModel)]="it.code" style="min-width:60px;" /></td>
                    <td><input class="input it-name" [(ngModel)]="it.name" style="min-width:140px;" /></td>
                    @if (it.isHeader) { <td colspan="8" style="color:var(--ink-soft);">عنوان فرعي (من غير كمية)</td> } @else {
                      <td><input class="input" [(ngModel)]="it.unit" style="width:60px;" /></td>
                      <td><select class="input it-method" [(ngModel)]="it.method">@for (m of methods; track m) { <option [value]="m">{{ m }}</option> }</select></td>
                      <td><input class="input it-len" inputmode="decimal" [(ngModel)]="it.length" style="width:70px;" /></td>
                      <td><input class="input it-wid" inputmode="decimal" [(ngModel)]="it.width" style="width:70px;" /></td>
                      <td><input class="input it-hei" inputmode="decimal" [(ngModel)]="it.height" style="width:70px;" /></td>
                      <td><input class="input it-cnt" inputmode="decimal" [(ngModel)]="it.count" style="width:60px;" /></td>
                      <td><input class="input it-qty" inputmode="decimal" [(ngModel)]="it.qty" style="width:80px;" /></td>
                      <td><input class="input it-price" inputmode="decimal" [(ngModel)]="it.price" style="width:90px;" /></td>
                    }
                    <td><button type="button" class="btn btn-outline btn-sm it-del" (click)="fm.items.splice($index, 1)">🗑️</button></td>
                  </tr>
                }
              </tbody></table></div>
            <p style="color:var(--ink-soft);font-size:.85em;">الكمية بالأبعاد (حجم/مساحة/طول/عدد) والإجماليات بتتحسب في السيرفر عند الحفظ.</p>
          </div>
          <div class="modal-footer"><button type="button" class="btn btn-outline" (click)="f.set(null)">إلغاء</button><button type="button" class="btn btn-primary" id="btnSaveSurvey" [disabled]="busy()" (click)="save()">حفظ</button></div>
        </div>
      </div>
    }

    @if (det(); as s) {
      <div class="modal-overlay" id="wsDetail" (click)="det.set(null)">
        <div class="modal" style="max-width:1000px;" (click)="$event.stopPropagation()">
          <div class="modal-header"><h3>{{ s.code }} — {{ s.workType }}</h3><button type="button" class="modal-close" (click)="det.set(null)">×</button></div>
          <div class="modal-body">
            <div class="stats-row" style="margin-bottom:12px;">
              <div class="stat-card"><div class="num" id="wsdCount">{{ s.items.length }}</div><div class="lbl">بنود</div></div>
              <div class="stat-card"><div class="num" id="wsdTotal">{{ money(s.total) }}</div><div class="lbl">الإجمالي</div></div>
              <div class="stat-card"><div class="num" id="wsdStatus">{{ s.status }}</div><div class="lbl">الحالة</div></div>
            </div>
            <div class="btn-row" style="margin-bottom:10px;">
              <button type="button" class="btn btn-outline btn-sm" id="btnEditSurvey" [disabled]="!o()?.can?.edit || s.status === 'ملغي'" (click)="openEdit(s)">تعديل</button>
              @for (st of statuses; track st) { @if (st !== s.status) { <button type="button" class="btn btn-outline btn-sm btn-ws-st" [attr.data-st]="st" [disabled]="!o()?.can?.edit || s.status === 'ملغي' || busy()" (click)="setStatus(s, st)">{{ st }}</button> } }
              <button type="button" class="btn btn-outline btn-sm" id="btnCancelSurvey" [disabled]="!o()?.can?.edit || s.status === 'ملغي' || busy()" (click)="setStatus(s, 'ملغي')">إلغاء الحصر</button>
            </div>
            <div class="table-wrap"><table class="data-table" id="wsdItems"><thead><tr><th>كود</th><th>البند</th><th>وحدة</th><th>الطريقة</th><th>كمية</th><th>سعر</th><th>إجمالي</th></tr></thead>
              <tbody>@for (i of s.items; track i.lineNo) { <tr [style.font-weight]="i.isHeader ? 700 : 400"><td>{{ i.code }}</td><td>{{ i.name }}</td><td>{{ i.unit }}</td><td>{{ i.isHeader ? '' : i.method }}</td><td>{{ i.isHeader ? '' : money(i.qty) }}</td><td>{{ i.isHeader ? '' : money(i.price) }}</td><td>{{ i.isHeader ? '' : money(i.total) }}</td></tr> }
              @empty { <tr><td colspan="7" style="text-align:center;color:var(--ink-soft);">لا بنود</td></tr> }</tbody></table></div>
          </div>
        </div>
      </div>
    }`,
})
export class ClientSurveysPage implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly toast = new LegacyToast();
  readonly list = signal<R[] | null>(null); readonly o = signal<R>(null); readonly error = signal(''); readonly busy = signal(false);
  readonly f = signal<R>(null); readonly det = signal<R>(null);
  customerId = ''; status = '';
  readonly statuses = STATUSES; readonly methods = METHODS;
  fmtDate = fmtDate; money = money; blank = emptyItem;
  nameOf = (id: string) => (this.o()?.customers ?? []).find((x: R) => x.id === id)?.name ?? id;

  async ngOnInit() {
    try { this.o.set(await firstValueFrom(this.http.get<R>('/api/v1/client-surveys/options'))); } catch (err) { this.error.set(errorMessage(err, 'تعذر تحميل أعمال الحصر')); return; }
    await this.load();
  }
  private seq = 0;
  async load() {
    const my = ++this.seq; // رد متأخر من فلتر سابق مايكتبش فوق الأحدث
    this.error.set('');
    let p = new HttpParams(); if (this.customerId) p = p.set('customerId', this.customerId); if (this.status) p = p.set('status', this.status);
    try { const d = await firstValueFrom(this.http.get<R[]>('/api/v1/client-surveys', { params: p })); if (my === this.seq) this.list.set(d); } catch (err) { if (my === this.seq) this.error.set(errorMessage(err, 'تعذر تحميل أعمال الحصر')); }
  }
  async open(id: string) { try { this.det.set(await firstValueFrom(this.http.get<R>(`/api/v1/client-surveys/${id}`))); } catch (err) { this.toast.show(errorMessage(err, 'تعذر التحميل')); } }
  openNew() { this.f.set({ customerId: '', projectId: '', workType: '', location: '', officer: '', supervisor: '', execDate: '', notes: '', items: [emptyItem()] }); }
  addHeader() { this.f()?.items.push({ ...emptyItem(), isHeader: true }); }
  openEdit(s: R) {
    this.f.set({ id: s.id, code: s.code, rev: s.rev, customerId: s.customerId, projectId: s.projectId ?? '', workType: s.workType ?? '', location: s.location ?? '', officer: s.officer ?? '', supervisor: s.supervisor ?? '', execDate: s.execDate ?? '', notes: s.notes ?? '',
      items: s.items.length ? s.items.map((i: R) => ({ ...emptyItem(), code: i.code ?? '', name: i.name ?? '', unit: i.unit ?? '', method: i.method, qty: i.qty, price: i.price, length: i.length ?? '', width: i.width ?? '', height: i.height ?? '', count: i.count ?? '', notes: i.notes ?? '', isHeader: !!i.isHeader })) : [emptyItem()] });
  }
  async save() {
    const f = this.f(); if (!f) return;
    if (!f.customerId) { this.toast.show('اختر العميل'); return; }
    const body: R = { notes: f.notes || undefined, items: f.items.map((i: R) => itemBody(i, true)).filter((i: R) => i.name || i.code || i.qty || i.count || i.length || i.isHeader) };
    for (const k of ['workType', 'location', 'officer', 'supervisor', 'execDate']) if (String(f[k] ?? '').trim()) body[k] = String(f[k]).trim();
    if (f.projectId) body.projectId = f.projectId;
    this.busy.set(true);
    try {
      if (f.id) { await firstValueFrom(this.http.patch(`/api/v1/client-surveys/${f.id}`, { ...body, rev: f.rev })); this.f.set(null); await this.open(f.id); }
      else { await firstValueFrom(this.http.post('/api/v1/client-surveys', { ...body, customerId: f.customerId }, idemKey())); this.f.set(null); }
      this.toast.show('تم الحفظ'); await this.load();
    } catch (err) { this.toast.show(errorMessage(err, 'تعذّر الحفظ')); } finally { this.busy.set(false); }
  }
  async setStatus(s: R, status: string) {
    let reason: string | undefined;
    if (status === 'ملغي') { reason = (prompt('سبب إلغاء الحصر؟') ?? '').trim(); if (reason.length < 3) { this.toast.show('سبب الإلغاء إلزامي'); return; } }
    this.busy.set(true);
    try { await firstValueFrom(this.http.post(`/api/v1/client-surveys/${s.id}/status`, { rev: s.rev, status, reason }, idemKey())); this.toast.show('تم'); await this.open(s.id); await this.load(); }
    catch (err) { this.toast.show(errorMessage(err, 'تعذّر التغيير')); } finally { this.busy.set(false); }
  }
  toolsSpec = (): ToolsSpec => ({ title: 'أعمال الحصر', file: 'أعمال-الحصر.xlsx', head: ['الكود', 'نوع العمل', 'العميل', 'الموقع', 'التاريخ', 'الإجمالي', 'الحالة'], numCols: [5],
    rows: (this.list() ?? []).map((s: R) => [s.code, s.workType, this.nameOf(s.customerId), s.location ?? '', s.execDate ?? '', s.total, s.status]) });
}
