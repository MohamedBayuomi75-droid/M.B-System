import { HttpClient, HttpHeaders, HttpParams } from '@angular/common/http';
import { Component, inject, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { firstValueFrom } from 'rxjs';
import { fmtDate } from '../core/legacy-format';
import { errorMessage } from '../core/session.service';
import { LegacyToast } from './legacy-toast';
import { money } from './supplier-extras.shared';

/* eslint-disable @typescript-eslint/no-explicit-any */
type R = any;
const key = () => ({ headers: new HttpHeaders({ 'Idempotency-Key': `ui-${Date.now()}-${Math.random().toString(36).slice(2, 10)}` }) });
const API = '/api/v1/client-crm';

/**
 * متابعة فرص العملاء (13م.6ز، DEC-0156 م-4) — بدل «CRM» القديمة (pages-crm.js): فرص مبيعات وأنشطة تواصل ومتابعات.
 * OP-/AC- بدون فجوات، مفيش حذف (إلغاء بسبب)، والمتابعة المنجزة بتتعلّم. القيم بـ Money من `/api/v1/client-crm`.
 */
@Component({
  selector: 'app-client-crm',
  imports: [FormsModule],
  template: `
    <div class="page" id="crmPage">
      <div style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:10px;margin-bottom:14px;">
        <div><h2 class="page-title" style="margin:0;">🤝 متابعة فرص العملاء</h2><p class="page-sub" style="margin:4px 0 0;">فرص المبيعات · أنشطة التواصل والمتابعة</p></div>
        <div style="display:flex;gap:6px;flex-wrap:wrap;">
          <button type="button" class="btn btn-outline" id="crmTabOpps" (click)="setTab('opps')">الفرص</button>
          <button type="button" class="btn btn-outline" id="crmTabActs" (click)="setTab('acts')">الأنشطة</button>
          @if (tab() === 'opps') { <button type="button" class="btn btn-primary" id="btnNewOpp" [disabled]="!o()?.can?.add" (click)="openOpp()">+ فرصة</button> }
          @else { <button type="button" class="btn btn-primary" id="btnNewAct" [disabled]="!o()?.can?.add" (click)="openAct()">+ نشاط</button> }
        </div>
      </div>
      @if (error()) { <div class="alert alert-danger" id="crmError">{{ error() }}</div> }
      @if (tab() === 'opps') {
        @if (opps(); as d) {
          <div class="stats-row" style="margin-bottom:12px;">
            <div class="stat-card"><div class="num" id="crmTotal">{{ d.summary.total }}</div><div class="lbl">كل الفرص</div></div>
            <div class="stat-card"><div class="num" id="crmPipeline">{{ money(d.summary.pipelineValue) }}</div><div class="lbl">قيمة المسار</div></div>
            <div class="stat-card"><div class="num" id="crmWins">{{ d.summary.wins }}</div><div class="lbl">فوز</div></div>
          </div>
          <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:12px;">
            @for (s of d.summary.byStage; track s.stage) {
              <div class="stat-card crm-stage" style="min-width:100px;padding:8px;cursor:pointer;" [attr.data-stage]="s.stage" (click)="stage = s.stage; loadOpps()">
                <div style="font-size:12px;font-weight:700;">{{ s.stage }}</div><div class="num" style="font-size:16px;">{{ s.count }}</div><div class="lbl">{{ money(s.value) }}</div>
              </div>
            }
          </div>
        }
        <div class="filters-bar">
          <input type="search" id="crmSearch" class="input" placeholder="بحث في الفرص..." [(ngModel)]="q" (ngModelChange)="loadOpps()" style="min-width:200px;flex:1;" />
          <select id="crmCust" class="input" [(ngModel)]="customerId" (ngModelChange)="reload()"><option value="">كل العملاء</option>@for (c of o()?.customers ?? []; track c.id) { <option [value]="c.id">{{ c.name }}</option> }</select>
          <select id="crmStage" class="input" [(ngModel)]="stage" (ngModelChange)="loadOpps()"><option value="">كل المراحل</option>@for (s of o()?.stages ?? []; track s) { <option [value]="s">{{ s }}</option> }</select>
          <button type="button" class="btn btn-outline btn-sm" id="crmClear" (click)="clear()">مسح</button>
        </div>
        @if (opps(); as d) {
          <div class="table-wrap"><table class="data-table" id="crmOppTable">
            <thead><tr><th>الكود</th><th>الفرصة</th><th>العميل</th><th>المرحلة</th><th>القيمة المتوقعة</th><th>التالي</th><th></th></tr></thead>
            <tbody>
              @for (r of d.items; track r.id) {
                <tr [attr.data-opp]="r.id">
                  <td>{{ r.code }}</td><td><strong>{{ r.title }}</strong></td><td>{{ r.customerName }}</td>
                  <td>
                    <select class="input crm-stage-sel" [attr.data-id]="r.id" [ngModel]="r.stage" (ngModelChange)="move(r, $event)" [disabled]="!o()?.can?.edit || busy()">@for (s of o()?.stages ?? []; track s) { <option [value]="s">{{ s }}</option> }</select>
                  </td>
                  <td>{{ money(r.expectedValue) }}</td><td>{{ r.nextFollowUp ? fmtDate(r.nextFollowUp) : '—' }}</td>
                  <td style="white-space:nowrap;">
                    <button type="button" class="btn btn-outline btn-sm btn-opp-act" [attr.data-id]="r.id" [disabled]="!o()?.can?.add" (click)="openAct(r)">💬 نشاط</button>
                    <button type="button" class="btn btn-outline btn-sm btn-opp-cancel" [attr.data-id]="r.id" [disabled]="!o()?.can?.edit || busy()" (click)="cancelOpp(r)">إلغاء</button>
                  </td>
                </tr>
              } @empty { <tr><td colspan="7" style="text-align:center;color:var(--ink-soft);padding:24px;">لا فرص — أضف فرصة مرتبطة بعميل</td></tr> }
            </tbody>
          </table></div>
        } @else if (!error()) { <p>جاري التحميل…</p> }
      } @else {
        @if (acts(); as d) {
          <div class="stats-row" style="margin-bottom:12px;">
            <div class="stat-card"><div class="num" id="crmActTotal">{{ d.total }}</div><div class="lbl">الأنشطة</div></div>
            <div class="stat-card"><div class="num" id="crmActDue">{{ d.dueCount }}</div><div class="lbl">متابعات مستحقة</div></div>
          </div>
        }
        <div class="filters-bar">
          <input type="search" id="crmActSearch" class="input" placeholder="بحث في الأنشطة..." [(ngModel)]="q" (ngModelChange)="loadActs()" style="min-width:200px;flex:1;" />
          <label style="font-size:13px;"><input type="checkbox" id="crmDueOnly" [(ngModel)]="dueOnly" (ngModelChange)="loadActs()" /> المستحقة فقط</label>
        </div>
        @if (acts(); as d) {
          <div class="table-wrap"><table class="data-table" id="crmActTable">
            <thead><tr><th>الكود</th><th>التاريخ</th><th>العميل</th><th>القناة</th><th>الملاحظة</th><th>متابعة</th><th></th></tr></thead>
            <tbody>
              @for (r of d.items; track r.id) {
                <tr [attr.data-act]="r.id" [style.background]="r.due ? 'rgba(200,80,60,.08)' : ''">
                  <td>{{ r.code }}</td><td>{{ fmtDate(r.activityDate) }}</td><td>{{ r.customerName }}</td><td>{{ r.channel }}</td><td>{{ r.note }}</td>
                  <td>{{ r.nextDate ? fmtDate(r.nextDate) : '—' }}@if (r.due) { ⚠ } @if (r.done) { ✔ }</td>
                  <td style="white-space:nowrap;">
                    @if (r.nextDate && !r.done) { <button type="button" class="btn btn-outline btn-sm btn-act-done" [attr.data-id]="r.id" [disabled]="!o()?.can?.edit || busy()" (click)="done(r)">تمت</button> }
                    <button type="button" class="btn btn-outline btn-sm btn-act-cancel" [attr.data-id]="r.id" [disabled]="!o()?.can?.edit || busy()" (click)="cancelAct(r)">إلغاء</button>
                  </td>
                </tr>
              } @empty { <tr><td colspan="7" style="text-align:center;color:var(--ink-soft);padding:24px;">لا أنشطة</td></tr> }
            </tbody>
          </table></div>
        } @else if (!error()) { <p>جاري التحميل…</p> }
      }
    </div>

    @if (fo(); as fm) {
      <div class="modal-overlay" id="crmOppModal" (click)="fo.set(null)">
        <div class="modal" style="max-width:640px;" (click)="$event.stopPropagation()">
          <div class="modal-header"><h3>فرصة جديدة</h3><button type="button" class="modal-close" (click)="fo.set(null)">×</button></div>
          <div class="modal-body"><div class="form-grid form-grid-2">
            <label>العميل *<select class="input" id="opfCust" [(ngModel)]="fm.customerId"><option value="">— اختر —</option>@for (c of o()?.customers ?? []; track c.id) { <option [value]="c.id">{{ c.name }}</option> }</select></label>
            <label>عنوان الفرصة *<input class="input" id="opfTitle" [(ngModel)]="fm.title" /></label>
            <label>المرحلة<select class="input" id="opfStage" [(ngModel)]="fm.stage">@for (s of o()?.stages ?? []; track s) { <option [value]="s">{{ s }}</option> }</select></label>
            <label>القيمة المتوقعة<input class="input" id="opfVal" inputmode="decimal" [(ngModel)]="fm.expectedValue" /></label>
            <label>المصدر<input class="input" id="opfSrc" [(ngModel)]="fm.source" /></label>
            <label>متابعة بتاريخ<input class="input" id="opfNext" type="date" [(ngModel)]="fm.nextFollowUp" /></label>
            <label style="grid-column:1/-1;">ملاحظات<textarea class="input" id="opfNotes" rows="2" [(ngModel)]="fm.notes"></textarea></label>
          </div></div>
          <div class="modal-footer"><button type="button" class="btn btn-outline" (click)="fo.set(null)">إلغاء</button><button type="button" class="btn btn-primary" id="btnSaveOpp" [disabled]="busy()" (click)="saveOpp()">حفظ</button></div>
        </div>
      </div>
    }
    @if (fa(); as fm) {
      <div class="modal-overlay" id="crmActModal" (click)="fa.set(null)">
        <div class="modal" style="max-width:560px;" (click)="$event.stopPropagation()">
          <div class="modal-header"><h3>نشاط تواصل</h3><button type="button" class="modal-close" (click)="fa.set(null)">×</button></div>
          <div class="modal-body"><div class="form-grid form-grid-2">
            <label>العميل *<select class="input" id="acfCust" [(ngModel)]="fm.customerId" [disabled]="!!fm.opportunityId"><option value="">— اختر —</option>@for (c of o()?.customers ?? []; track c.id) { <option [value]="c.id">{{ c.name }}</option> }</select></label>
            <label>القناة<select class="input" id="acfCh" [(ngModel)]="fm.channel">@for (s of o()?.channels ?? []; track s) { <option [value]="s">{{ s }}</option> }</select></label>
            <label>التاريخ *<input class="input" id="acfDate" type="date" [(ngModel)]="fm.activityDate" /></label>
            <label>متابعة بتاريخ<input class="input" id="acfNext" type="date" [(ngModel)]="fm.nextDate" /></label>
            <label style="grid-column:1/-1;">الملاحظة *<textarea class="input" id="acfNote" rows="3" [(ngModel)]="fm.note"></textarea></label>
          </div></div>
          <div class="modal-footer"><button type="button" class="btn btn-outline" (click)="fa.set(null)">إلغاء</button><button type="button" class="btn btn-primary" id="btnSaveAct" [disabled]="busy()" (click)="saveAct()">حفظ</button></div>
        </div>
      </div>
    }`,
})
export class ClientCrmPage implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly toast = new LegacyToast();
  readonly tab = signal<'opps' | 'acts'>('opps');
  readonly opps = signal<R>(null); readonly acts = signal<R>(null); readonly o = signal<R>(null);
  readonly error = signal(''); readonly busy = signal(false); readonly fo = signal<R>(null); readonly fa = signal<R>(null);
  q = ''; customerId = ''; stage = ''; dueOnly = false;
  fmtDate = fmtDate; money = money;

  async ngOnInit() {
    try { this.o.set(await firstValueFrom(this.http.get<R>(`${API}/options`))); } catch (err) { this.error.set(errorMessage(err, 'تعذر تحميل فرص العملاء')); return; }
    await this.reload();
  }
  setTab(t: 'opps' | 'acts') { this.tab.set(t); this.q = ''; void this.reload(); }
  async reload() { await (this.tab() === 'opps' ? this.loadOpps() : this.loadActs()); }
  clear() { this.q = ''; this.stage = ''; this.customerId = ''; void this.loadOpps(); }
  private oppsSeq = 0;
  async loadOpps() {
    const my = ++this.oppsSeq; // رد متأخر من فلتر سابق مايكتبش فوق الأحدث
    this.error.set('');
    let p = new HttpParams();
    if (this.customerId) p = p.set('customerId', this.customerId);
    if (this.stage) p = p.set('stage', this.stage);
    if (this.q.trim()) p = p.set('q', this.q.trim());
    try { const d = await firstValueFrom(this.http.get<R>(`${API}/opportunities`, { params: p })); if (my === this.oppsSeq) this.opps.set(d); } catch (err) { if (my === this.oppsSeq) this.error.set(errorMessage(err, 'تعذر تحميل الفرص')); }
  }
  private actsSeq = 0;
  async loadActs() {
    const my = ++this.actsSeq; // رد متأخر من فلتر سابق مايكتبش فوق الأحدث
    this.error.set('');
    let p = new HttpParams();
    if (this.customerId) p = p.set('customerId', this.customerId);
    if (this.q.trim()) p = p.set('q', this.q.trim());
    if (this.dueOnly) p = p.set('due', '1');
    try { const d = await firstValueFrom(this.http.get<R>(`${API}/activities`, { params: p })); if (my === this.actsSeq) this.acts.set(d); } catch (err) { if (my === this.actsSeq) this.error.set(errorMessage(err, 'تعذر تحميل الأنشطة')); }
  }
  openOpp() { this.fo.set({ customerId: '', title: '', stage: 'عميل محتمل', expectedValue: '', source: '', nextFollowUp: '', notes: '' }); }
  async saveOpp() {
    const f = this.fo(); if (!f) return;
    if (!f.customerId) { this.toast.show('اختر العميل'); return; }
    if (!String(f.title).trim()) { this.toast.show('العنوان مطلوب'); return; }
    const body: R = { customerId: f.customerId, title: String(f.title).trim(), stage: f.stage };
    for (const k of ['expectedValue', 'source', 'nextFollowUp', 'notes']) if (String(f[k] ?? '').trim()) body[k] = String(f[k]).trim();
    this.busy.set(true);
    try { await firstValueFrom(this.http.post(`${API}/opportunities`, body, key())); this.fo.set(null); this.toast.show('تم حفظ الفرصة'); await this.loadOpps(); }
    catch (err) { this.toast.show(errorMessage(err, 'تعذّر الحفظ')); }
    finally { this.busy.set(false); }
  }
  async move(r: R, stage: string) {
    if (stage === r.stage) return;
    this.busy.set(true);
    try { await firstValueFrom(this.http.patch(`${API}/opportunities/${r.id}`, { rev: r.rev, stage })); this.toast.show('تم نقل الفرصة'); }
    catch (err) { this.toast.show(errorMessage(err, 'تعذّر النقل')); }
    finally { this.busy.set(false); await this.loadOpps(); }
  }
  async cancelOpp(r: R) {
    const reason = prompt('سبب إلغاء الفرصة؟') ?? '';
    if (!reason.trim()) { this.toast.show('سبب الإلغاء إلزامي'); return; }
    this.busy.set(true);
    try { await firstValueFrom(this.http.post(`${API}/opportunities/${r.id}/cancel`, { rev: r.rev, reason: reason.trim() }, key())); this.toast.show('تم الإلغاء'); await this.loadOpps(); }
    catch (err) { this.toast.show(errorMessage(err, 'تعذّر الإلغاء')); }
    finally { this.busy.set(false); }
  }
  openAct(opp?: R) { this.fa.set({ customerId: opp?.customerId ?? '', opportunityId: opp?.id ?? '', channel: 'اتصال', activityDate: new Date().toISOString().slice(0, 10), nextDate: '', note: '' }); }
  async saveAct() {
    const f = this.fa(); if (!f) return;
    if (!f.customerId) { this.toast.show('اختر العميل'); return; }
    if (!String(f.note).trim()) { this.toast.show('الملاحظة مطلوبة'); return; }
    const body: R = { customerId: f.customerId, channel: f.channel, activityDate: f.activityDate, note: String(f.note).trim() };
    if (f.opportunityId) body.opportunityId = f.opportunityId;
    if (f.nextDate) body.nextDate = f.nextDate;
    this.busy.set(true);
    try { await firstValueFrom(this.http.post(`${API}/activities`, body, key())); this.fa.set(null); this.toast.show('تم تسجيل النشاط'); this.tab.set('acts'); await this.loadActs(); }
    catch (err) { this.toast.show(errorMessage(err, 'تعذّر الحفظ')); }
    finally { this.busy.set(false); }
  }
  async done(r: R) {
    this.busy.set(true);
    try { await firstValueFrom(this.http.post(`${API}/activities/${r.id}/complete`, { rev: r.rev }, key())); this.toast.show('تم تعليم المتابعة'); await this.loadActs(); }
    catch (err) { this.toast.show(errorMessage(err, 'تعذّر التنفيذ')); }
    finally { this.busy.set(false); }
  }
  async cancelAct(r: R) {
    const reason = prompt('سبب إلغاء النشاط؟') ?? '';
    if (!reason.trim()) { this.toast.show('سبب الإلغاء إلزامي'); return; }
    this.busy.set(true);
    try { await firstValueFrom(this.http.post(`${API}/activities/${r.id}/cancel`, { rev: r.rev, reason: reason.trim() }, key())); this.toast.show('تم الإلغاء'); await this.loadActs(); }
    catch (err) { this.toast.show(errorMessage(err, 'تعذّر الإلغاء')); }
    finally { this.busy.set(false); }
  }
}
