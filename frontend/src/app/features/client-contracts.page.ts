import { ActivatedRoute } from '@angular/router';
import { HttpClient, HttpHeaders, HttpParams } from '@angular/common/http';
import { Component, inject, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { firstValueFrom } from 'rxjs';
import { fmtDate } from '../core/legacy-format';
import { errorMessage } from '../core/session.service';
import { LegacyToast } from './legacy-toast';
import { money } from './supplier-extras.shared';

import { DocAttachComponent, PageToolsComponent, ToolsSpec } from './client-tools';

/* eslint-disable @typescript-eslint/no-explicit-any */
type R = any;
const key = () => ({ headers: new HttpHeaders({ 'Idempotency-Key': `ui-${Date.now()}-${Math.random().toString(36).slice(2, 10)}` }) });

/**
 * عقود العملاء وأوامر التغيير (13م.6أ، DEC-0156 م-4) — بدل صفحة «عقود العملاء» القديمة (pages-contracts.js + change-orders.js).
 * القيمة الحالية = الأصلية + أوامر التغيير المعتمدة (الحساب على السيرفر بـ Money). أمر التغيير: مسودة ← إرسال للاعتماد (من «بانتظار اعتمادي») ← معتمد؛
 * المعتمد مابيتعدّلش (التصحيح بأمر عكسي). البيانات من `/api/v1/client-contracts`.
 */
@Component({
  selector: 'app-client-contracts',
  imports: [FormsModule, DocAttachComponent, PageToolsComponent],
  template: `
    <div class="page" id="ccPage">
      <div style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:10px;margin-bottom:14px;">
        <div><h2 class="page-title" style="margin:0;">📑 عقود العملاء</h2><p class="page-sub" style="margin:4px 0 0;">العقود وأوامر التغيير والقيمة الحالية</p></div>
        <div class="btn-row page-header-actions"><app-page-tools [spec]="toolsSpec()" /><button type="button" class="btn btn-primary" id="btnNewContract" [disabled]="!o()?.can?.add" (click)="openNew()">+ عقد جديد</button></div>
      </div>
      <div class="filters-bar">
        <select id="ccCust" class="input" [(ngModel)]="customerId" (ngModelChange)="load()"><option value="">كل العملاء</option>@for (c of o()?.customers ?? []; track c.id) { <option [value]="c.id">{{ c.name }}</option> }</select>
        <select id="ccStatus" class="input" [(ngModel)]="status" (ngModelChange)="load()"><option value="">كل الحالات</option>@for (s of statuses; track s) { <option [value]="s">{{ s }}</option> }</select>
      </div>
      @if (error()) { <div class="alert alert-danger" id="ccError">{{ error() }}</div> }
      @if (list(); as l) {
        <div class="stats-row" style="margin-bottom:12px;">
          <div class="stat-card"><div class="num" id="ccCount">{{ l.length }}</div><div class="lbl">عقود</div></div>
        </div>
        <div class="table-wrap"><table class="data-table" id="ccTable">
          <thead><tr><th>الرقم</th><th>العميل</th><th>المشروع</th><th>العنوان</th><th>القيمة الأصلية</th><th>القيمة الحالية</th><th>الحالة</th><th></th></tr></thead>
          <tbody>
            @for (c of l; track c.id) {
              <tr [attr.data-cc]="c.id">
                <td>{{ c.code }}</td><td>{{ nameOf(o()?.customers, c.customerId) }}</td><td>{{ nameOf(o()?.projects, c.projectId) }}</td><td>{{ c.title }}</td>
                <td>{{ money(c.originalValue) }}</td><td><b>{{ money(c.currentValue) }}</b></td><td>{{ c.status }}</td>
                <td style="white-space:nowrap;"><button type="button" class="btn btn-outline btn-sm btn-open-cc" [attr.data-id]="c.id" (click)="open(c.id)">فتح</button> <app-doc-attach collection="client-contracts" [recordId]="c.id" [canEdit]="!!o()?.can?.edit && c.status !== 'ملغي'" /></td>
              </tr>
            } @empty { <tr><td colspan="8" style="text-align:center;color:var(--ink-soft);padding:24px;">لا عقود</td></tr> }
          </tbody>
        </table></div>
      } @else if (!error()) { <p>جاري التحميل…</p> }
    </div>

    @if (f(); as fm) {
      <div class="modal-overlay" id="ccModal" (click)="f.set(null)">
        <div class="modal" style="max-width:680px;" (click)="$event.stopPropagation()">
          <div class="modal-header"><h3>{{ fm.id ? 'تعديل العقد ' + fm.code : 'عقد جديد' }}</h3><button type="button" class="modal-close" (click)="f.set(null)">×</button></div>
          <div class="modal-body"><div class="form-grid form-grid-2">
            <label>العميل *<select class="input" id="ccfCust" [(ngModel)]="fm.customerId" [disabled]="!!fm.id"><option value="">— اختر —</option>@for (c of o()?.customers ?? []; track c.id) { <option [value]="c.id">{{ c.name }}</option> }</select></label>
            <label style="grid-column:span 2;">المشروع<select class="input" id="ccfProj" [(ngModel)]="fm.projectId"><option value="">— بدون —</option>@for (p of o()?.projects ?? []; track p.id) { <option [value]="p.id">{{ p.name }}</option> }</select></label>
            <label style="grid-column:1/-1;">عنوان العقد *<input class="input" id="ccfTitle" [(ngModel)]="fm.title" /></label>
            <label>تاريخ البداية<input class="input" id="ccfStart" type="date" [(ngModel)]="fm.startDate" /></label>
            <label>تاريخ النهاية<input class="input" id="ccfEnd" type="date" [(ngModel)]="fm.endDate" /></label>
            <label>القيمة الأصلية *<input class="input" id="ccfValue" inputmode="decimal" [(ngModel)]="fm.originalValue" /></label>
            <label>نسبة الاحتجاز %<input class="input" id="ccfRet" inputmode="decimal" [(ngModel)]="fm.retentionPct" /></label>
            <label>نسبة الدفعة المقدمة %<input class="input" id="ccfAdv" inputmode="decimal" [(ngModel)]="fm.advancePct" /></label>
            <label>مرجع جدول الكميات<input class="input" id="ccfBoq" [(ngModel)]="fm.boqRef" /></label>
            <label style="grid-column:1/-1;">شروط الدفع<textarea class="input" id="ccfTerms" rows="2" [(ngModel)]="fm.paymentTerms"></textarea></label>
            <label style="grid-column:1/-1;">ملاحظات<textarea class="input" id="ccfNotes" rows="2" [(ngModel)]="fm.notes"></textarea></label>
          </div></div>
          <div class="modal-footer">
            <button type="button" class="btn btn-outline" (click)="f.set(null)">إلغاء</button>
            <button type="button" class="btn btn-primary" id="btnSaveCc" [disabled]="busy()" (click)="save()">حفظ</button>
          </div>
        </div>
      </div>
    }

    @if (det(); as c) {
      <div class="modal-overlay" id="ccDetail" (click)="det.set(null)">
        <div class="modal" style="max-width:900px;" (click)="$event.stopPropagation()">
          <div class="modal-header"><h3>{{ c.code }} — {{ c.title }}</h3><button type="button" class="modal-close" (click)="det.set(null)">×</button></div>
          <div class="modal-body">
            <div class="stats-row" style="margin-bottom:12px;">
              <div class="stat-card"><div class="num" id="ccdOrig">{{ money(c.originalValue) }}</div><div class="lbl">القيمة الأصلية</div></div>
              <div class="stat-card"><div class="num" id="ccdCur">{{ money(c.currentValue) }}</div><div class="lbl">القيمة الحالية</div></div>
              <div class="stat-card"><div class="num" id="ccdStatus">{{ c.status }}</div><div class="lbl">الحالة</div></div>
            </div>
            <div class="btn-row" style="margin-bottom:10px;">
              <button type="button" class="btn btn-outline btn-sm" id="btnEditCc" [disabled]="!o()?.can?.edit || c.status === 'ملغي'" (click)="openEdit(c)">تعديل</button>
              @for (s of nextStatuses(c.status); track s) { <button type="button" class="btn btn-outline btn-sm btn-st" [attr.data-st]="s" [disabled]="!o()?.can?.edit" (click)="setStatus(c, s)">{{ s === 'ساري' ? 'إعادة تفعيل' : s }}</button> }
              <button type="button" class="btn btn-primary btn-sm" id="btnNewVo" [disabled]="!o()?.can?.add || !['ساري','موقوف'].includes(c.status)" (click)="openVo(c)">+ أمر تغيير</button>
            </div>
            <h4>المقايسات المربوطة</h4>
            <div class="table-wrap"><table class="data-table" id="ctBoqs">
              <thead><tr><th>الكود</th><th>العنوان</th><th>الإجمالي</th><th>الحالة</th><th>الربط</th></tr></thead>
              <tbody>@for (b of c.boqs ?? []; track b.id) { <tr [attr.data-boq]="b.id"><td>{{ b.code }}</td><td>{{ b.title }}</td><td>{{ money(b.total) }}</td><td>{{ b.status }}</td><td>{{ b.link === 'auto' ? 'تلقائي' : 'يدوي' }}</td></tr> } @empty { <tr><td colspan="5" style="text-align:center;color:var(--ink-soft);padding:12px;">لا مقايسات مربوطة</td></tr> }</tbody>
            </table></div>
            <h4>أوامر التغيير</h4>
            <div class="table-wrap"><table class="data-table" id="voTable">
              <thead><tr><th>الرقم</th><th>التاريخ</th><th>العنوان</th><th>القيمة</th><th>الحالة</th><th></th></tr></thead>
              <tbody>
                @for (v of c.changeOrders; track v.id) {
                  <tr [attr.data-vo]="v.id">
                    <td>{{ v.code }}</td><td>{{ fmtDate(v.orderDate) }}</td><td>{{ v.title }}<div style="font-size:.8em;color:var(--ink-soft);">{{ v.reason }}</div></td><td>{{ money(v.amount) }}</td><td>{{ v.status }}</td>
                    <td style="white-space:nowrap;">
                      @if (v.status === 'مسودة') { <button type="button" class="btn btn-primary btn-sm btn-vo-submit" [attr.data-id]="v.id" [disabled]="!o()?.can?.edit || busy()" (click)="submitVo(c, v)">إرسال للاعتماد</button> }
                      @if (['مسودة','قيد الاعتماد','مرفوض'].includes(v.status)) { <button type="button" class="btn btn-outline btn-sm btn-vo-cancel" [attr.data-id]="v.id" [disabled]="!o()?.can?.edit || busy()" (click)="cancelVo(c, v)">إلغاء</button> }
                    </td>
                  </tr>
                } @empty { <tr><td colspan="6" style="text-align:center;color:var(--ink-soft);padding:16px;">لا أوامر تغيير</td></tr> }
              </tbody>
            </table></div>
          </div>
        </div>
      </div>
    }

    @if (vo(); as v) {
      <div class="modal-overlay" id="voModal" (click)="vo.set(null)">
        <div class="modal" style="max-width:560px;" (click)="$event.stopPropagation()">
          <div class="modal-header"><h3>أمر تغيير جديد</h3><button type="button" class="modal-close" (click)="vo.set(null)">×</button></div>
          <div class="modal-body"><div class="form-grid form-grid-2">
            <label style="grid-column:1/-1;">العنوان *<input class="input" id="vofTitle" [(ngModel)]="v.title" /></label>
            <label>التاريخ *<input class="input" id="vofDate" type="date" [(ngModel)]="v.orderDate" /></label>
            <label>القيمة (+ زيادة / − تخفيض) *<input class="input" id="vofAmount" inputmode="decimal" [(ngModel)]="v.amount" placeholder="مثال: 25000 أو -5000" /></label>
            <label style="grid-column:1/-1;">السبب *<textarea class="input" id="vofReason" rows="2" [(ngModel)]="v.reason"></textarea></label>
            <label style="grid-column:1/-1;">ملاحظة البنود<textarea class="input" id="vofItems" rows="2" [(ngModel)]="v.itemsNote"></textarea></label>
          </div></div>
          <div class="modal-footer">
            <button type="button" class="btn btn-outline" (click)="vo.set(null)">إلغاء</button>
            <button type="button" class="btn btn-primary" id="btnSaveVo" [disabled]="busy()" (click)="saveVo()">حفظ كمسودة</button>
          </div>
        </div>
      </div>
    }`,
})
export class ClientContractsPage implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly toast = new LegacyToast();
  readonly list = signal<R[] | null>(null); readonly o = signal<R>(null); readonly error = signal(''); readonly busy = signal(false);
  readonly f = signal<R>(null); readonly det = signal<R>(null); readonly vo = signal<R>(null);
  customerId = ''; status = '';
  readonly statuses = ['ساري', 'منتهي', 'موقوف', 'ملغي'];
  fmtDate = fmtDate; money = money;
  private readonly NEXT: Record<string, string[]> = { 'ساري': ['منتهي', 'موقوف', 'ملغي'], 'موقوف': ['ساري', 'منتهي', 'ملغي'], 'منتهي': ['ساري'], 'ملغي': [] };
  nextStatuses = (s: string) => this.NEXT[s] ?? [];
  nameOf = (l: R[] | undefined, id: string | null) => (l ?? []).find((x) => x.id === id)?.name ?? (id ?? '');

  private readonly route = inject(ActivatedRoute);
  async ngOnInit() {
    try { this.o.set(await firstValueFrom(this.http.get<R>('/api/v1/client-contracts/options'))); } catch (err) { this.error.set(errorMessage(err, 'تعذر تحميل عقود العملاء')); return; }
    await this.load();
    const one = this.route.snapshot.queryParamMap.get('open'); // من اللوحة: يفتح العقد نفسه
    if (one) await this.open(one);
  }
  private seq = 0;
  async load() {
    const my = ++this.seq; // رد متأخر من فلتر سابق مايكتبش فوق الأحدث
    this.error.set('');
    let p = new HttpParams();
    if (this.customerId) p = p.set('customerId', this.customerId);
    if (this.status) p = p.set('status', this.status);
    try { const d = await firstValueFrom(this.http.get<R[]>('/api/v1/client-contracts', { params: p })); if (my === this.seq) this.list.set(d); }
    catch (err) { if (my === this.seq) this.error.set(errorMessage(err, 'تعذر تحميل عقود العملاء')); }
  }
  async open(id: string) {
    try { this.det.set(await firstValueFrom(this.http.get<R>(`/api/v1/client-contracts/${id}`))); }
    catch (err) { this.toast.show(errorMessage(err, 'تعذر التحميل')); }
  }
  openNew() { this.f.set({ customerId: '', projectId: '', title: '', startDate: '', endDate: '', originalValue: '', retentionPct: '', advancePct: '', paymentTerms: '', boqRef: '', notes: '' }); }
  openEdit(c: R) { this.f.set({ ...c, customerId: c.customerId, projectId: c.projectId ?? '', startDate: c.startDate ?? '', endDate: c.endDate ?? '', paymentTerms: c.paymentTerms ?? '', boqRef: c.boqRef ?? '', notes: c.notes ?? '' }); }
  async save() {
    const f = this.f(); if (!f) return;
    if (!f.customerId) { this.toast.show('اختر العميل'); return; }
    if (!String(f.title).trim()) { this.toast.show('أدخل عنوان العقد'); return; }
    if (!String(f.originalValue).trim()) { this.toast.show('أدخل القيمة'); return; }
    const body: R = { title: String(f.title).trim(), originalValue: String(f.originalValue).trim() };
    for (const k of ['startDate', 'endDate', 'paymentTerms', 'boqRef', 'notes']) if (String(f[k] ?? '').trim()) body[k] = String(f[k]).trim();
    if (f.projectId) body.projectId = f.projectId;
    if (String(f.retentionPct).trim()) body.retentionPct = String(f.retentionPct).trim();
    if (String(f.advancePct).trim()) body.advancePct = String(f.advancePct).trim();
    this.busy.set(true);
    try {
      if (f.id) { await firstValueFrom(this.http.patch(`/api/v1/client-contracts/${f.id}`, { ...body, rev: f.rev })); this.f.set(null); await this.open(f.id); }
      else { await firstValueFrom(this.http.post('/api/v1/client-contracts', { ...body, customerId: f.customerId }, key())); this.f.set(null); }
      this.toast.show('تم الحفظ'); await this.load();
    } catch (err) { this.toast.show(errorMessage(err, 'تعذّر الحفظ')); }
    finally { this.busy.set(false); }
  }
  async setStatus(c: R, status: string) {
    let reason: string | undefined;
    if (status === 'ملغي') { reason = prompt('سبب إلغاء العقد؟') ?? ''; if (reason.trim().length < 3) { this.toast.show('سبب الإلغاء إلزامي'); return; } }
    else if (!confirm(`تغيير حالة العقد إلى «${status}»؟`)) return;
    this.busy.set(true);
    try { await firstValueFrom(this.http.post(`/api/v1/client-contracts/${c.id}/status`, { rev: c.rev, status, reason })); this.toast.show('تم'); await this.open(c.id); await this.load(); }
    catch (err) { this.toast.show(errorMessage(err, 'تعذّر التغيير')); }
    finally { this.busy.set(false); }
  }
  openVo(c: R) { this.vo.set({ contractId: c.id, title: '', orderDate: new Date().toISOString().slice(0, 10), amount: '', reason: '', itemsNote: '' }); }
  async saveVo() {
    const v = this.vo(); if (!v) return;
    if (!String(v.title).trim() || !String(v.amount).trim() || !String(v.reason).trim()) { this.toast.show('أكمل العنوان والقيمة والسبب'); return; }
    this.busy.set(true);
    try {
      await firstValueFrom(this.http.post(`/api/v1/client-contracts/${v.contractId}/change-orders`, { title: String(v.title).trim(), orderDate: v.orderDate, amount: String(v.amount).trim(), reason: String(v.reason).trim(), ...(String(v.itemsNote).trim() ? { itemsNote: String(v.itemsNote).trim() } : {}) }, key()));
      this.vo.set(null); this.toast.show('تم حفظ أمر التغيير كمسودة'); await this.open(v.contractId);
    } catch (err) { this.toast.show(errorMessage(err, 'تعذّر الحفظ')); }
    finally { this.busy.set(false); }
  }
  async submitVo(c: R, v: R) {
    this.busy.set(true);
    try { await firstValueFrom(this.http.post(`/api/v1/client-contracts/change-orders/${v.id}/submit`, {}, key())); this.toast.show('اتبعت للاعتماد'); await this.open(c.id); }
    catch (err) { this.toast.show(errorMessage(err, 'تعذّر الإرسال')); }
    finally { this.busy.set(false); }
  }
  async cancelVo(c: R, v: R) {
    const reason = prompt('سبب إلغاء أمر التغيير؟') ?? '';
    if (!reason.trim()) { this.toast.show('سبب الإلغاء إلزامي'); return; }
    this.busy.set(true);
    try { await firstValueFrom(this.http.post(`/api/v1/client-contracts/change-orders/${v.id}/cancel`, { reason: reason.trim() }, key())); this.toast.show('تم الإلغاء'); await this.open(c.id); }
    catch (err) { this.toast.show(errorMessage(err, 'تعذّر الإلغاء')); }
    finally { this.busy.set(false); }
  }
  toolsSpec = (): ToolsSpec => ({ title: 'عقود العملاء', file: 'عقود-العملاء.xlsx', head: ['الرقم', 'العميل', 'المشروع', 'العنوان', 'القيمة الأصلية', 'القيمة الحالية', 'الحالة'], numCols: [4, 5],
    rows: (this.list() ?? []).map((c: R) => [c.code, this.nameOf(this.o()?.customers, c.customerId), this.nameOf(this.o()?.projects, c.projectId), c.title, c.originalValue, c.currentValue, c.status]) });
}
