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
const API = '/api/v1/client-guarantees';

/**
 * خطابات ضمان العملاء (13م.6هـ، DEC-0156 م-4) — بدل صفحة «خطابات الضمان» القديمة (guarantees.js).
 * GR-سنة-nnnnn بدون فجوات، والساري/قيد التجديد بس هو اللي بيتجدد أو يتعدّل؛ التحرير والمصادرة والإلغاء نهائية وبسبب، ومفيش حذف.
 * «منتهي» بتتحسب على السيرفر من تاريخ الانتهاء. البيانات من `/api/v1/client-guarantees`.
 */
@Component({
  selector: 'app-client-guarantees',
  imports: [FormsModule, DocAttachComponent, PageToolsComponent],
  template: `
    <div class="page" id="gaPage">
      <div style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:10px;margin-bottom:14px;">
        <div><h2 class="page-title" style="margin:0;">🛡️ خطابات الضمان</h2><p class="page-sub" style="margin:4px 0 0;">ضمانات العملاء · متابعة الانتهاء والتجديد</p></div>
        <app-page-tools [spec]="toolsSpec()" /> <button type="button" class="btn btn-primary" id="btnNewGar" [disabled]="!o()?.can?.add" (click)="openNew()">+ ضمان</button>
      </div>
      @if (data(); as d) {
        <div class="stats-row" style="margin-bottom:12px;">
          <div class="stat-card"><div class="num" id="gaLive">{{ money(d.totals.live) }}</div><div class="lbl">سارية ({{ d.totals.liveCount }})</div></div>
          <div class="stat-card"><div class="num" id="gaExpired">{{ money(d.totals.expired) }}</div><div class="lbl">منتهية ({{ d.totals.expiredCount }})</div></div>
          <div class="stat-card"><div class="num" id="gaSoon">{{ d.totals.soon }}</div><div class="lbl">تنتهي خلال 30 يوم</div></div>
          <div class="stat-card"><div class="num">{{ money(d.totals.released) }}</div><div class="lbl">محرَّرة</div></div>
          <div class="stat-card"><div class="num">{{ money(d.totals.seized) }}</div><div class="lbl">مصادَرة</div></div>
        </div>
      }
      <div class="filters-bar">
        <select id="gaCust" class="input" [(ngModel)]="customerId" (ngModelChange)="load()"><option value="">كل العملاء</option>@for (c of o()?.customers ?? []; track c.id) { <option [value]="c.id">{{ c.name }}</option> }</select>
        <select id="gaStatus" class="input" [(ngModel)]="status" (ngModelChange)="load()"><option value="">كل الحالات</option>@for (s of statuses; track s) { <option [value]="s">{{ s }}</option> }</select>
        <select id="gaType" class="input" [(ngModel)]="type" (ngModelChange)="load()"><option value="">كل الأنواع</option>@for (s of types; track s) { <option [value]="s">{{ s }}</option> }</select>
      </div>
      @if (error()) { <div class="alert alert-danger" id="gaError">{{ error() }}</div> }
      @if (data(); as d) {
        <div class="table-wrap"><table class="data-table" id="gaTable">
          <thead><tr><th>الكود</th><th>النوع</th><th>العميل</th><th>رقم الخطاب / البنك</th><th>المبلغ</th><th>الانتهاء</th><th>الحالة</th><th></th></tr></thead>
          <tbody>
            @for (g of d.items; track g.id) {
              <tr [attr.data-ga]="g.id">
                <td>{{ g.code }}</td><td>{{ g.type }}</td><td>{{ nameOf(g.customerId) }}</td>
                <td>{{ g.letterNo || '—' }}<div style="font-size:.8em;color:var(--ink-soft);">{{ g.issuer }}</div></td>
                <td><b>{{ money(g.amount) }}</b></td><td>{{ g.expiryDate ? fmtDate(g.expiryDate) : '—' }}@if (g.daysLeft !== null && g.daysLeft >= 0 && g.daysLeft <= 30) { <small style="color:#d97706;"> (باقي {{ g.daysLeft }} يوم)</small> }</td>
                <td class="ga-eff">{{ g.effectiveStatus }}</td>
                <td style="white-space:nowrap;">
                  <app-doc-attach collection="client-guarantees" [recordId]="g.id" [canEdit]="!!o()?.can?.edit && g.status !== 'ملغي'" />
                  @if (g.status === 'ساري' || g.status === 'قيد التجديد') {
                    <button type="button" class="btn btn-outline btn-sm btn-ga-renew" [attr.data-id]="g.id" [disabled]="!o()?.can?.edit || busy()" (click)="openAction(g, 'renew')">تجديد</button>
                    <button type="button" class="btn btn-outline btn-sm btn-ga-release" [attr.data-id]="g.id" [disabled]="!o()?.can?.edit || busy()" (click)="openAction(g, 'release')">تحرير</button>
                    <button type="button" class="btn btn-outline btn-sm btn-ga-seize" [attr.data-id]="g.id" [disabled]="!o()?.can?.edit || busy()" (click)="openAction(g, 'seize')">مصادرة</button>
                    <button type="button" class="btn btn-outline btn-sm btn-ga-cancel" [attr.data-id]="g.id" [disabled]="!o()?.can?.edit || busy()" (click)="cancel(g)">إلغاء</button>
                  }
                </td>
              </tr>
            } @empty { <tr><td colspan="8" style="text-align:center;color:var(--ink-soft);padding:24px;">لا ضمانات</td></tr> }
          </tbody>
        </table></div>
      } @else if (!error()) { <p>جاري التحميل…</p> }
    </div>

    @if (f(); as fm) {
      <div class="modal-overlay" id="gaModal" (click)="f.set(null)">
        <div class="modal" style="max-width:680px;" (click)="$event.stopPropagation()">
          <div class="modal-header"><h3>ضمان جديد</h3><button type="button" class="modal-close" (click)="f.set(null)">×</button></div>
          <div class="modal-body"><div class="form-grid form-grid-2">
            <label>العميل *<select class="input" id="gafCust" [(ngModel)]="fm.customerId" (ngModelChange)="fm.contractId = ''"><option value="">— اختر —</option>@for (c of o()?.customers ?? []; track c.id) { <option [value]="c.id">{{ c.name }}</option> }</select></label>
            <label>العقد<select class="input" id="gafContract" [(ngModel)]="fm.contractId"><option value="">— بدون عقد —</option>@for (c of contractsOf(fm.customerId); track c.id) { <option [value]="c.id">{{ c.code }} — {{ c.title }}</option> }</select></label>
            <label>النوع *<select class="input" id="gafType" [(ngModel)]="fm.type">@for (s of types; track s) { <option [value]="s">{{ s }}</option> }</select></label>
            <label>المشروع<select class="input" id="gafProj" [(ngModel)]="fm.projectId" [disabled]="!!fm.contractId"><option value="">— بدون —</option>@for (p of o()?.projects ?? []; track p.id) { <option [value]="p.id">{{ p.name }}</option> }</select></label>
            <label>رقم الخطاب<input class="input" id="gafLetter" [(ngModel)]="fm.letterNo" /></label>
            <label>البنك / الجهة المصدرة<input class="input" id="gafIssuer" [(ngModel)]="fm.issuer" /></label>
            <label>المبلغ *<input class="input" id="gafAmount" inputmode="decimal" [(ngModel)]="fm.amount" /></label>
            <label>النسبة من العقد %<input class="input" id="gafPct" inputmode="decimal" [(ngModel)]="fm.pct" /></label>
            <label>تاريخ الإصدار *<input class="input" id="gafIssue" type="date" [(ngModel)]="fm.issueDate" /></label>
            <label>تاريخ الانتهاء<input class="input" id="gafExpiry" type="date" [(ngModel)]="fm.expiryDate" /></label>
            <label style="grid-column:1/-1;">ملاحظات<textarea class="input" id="gafNotes" rows="2" [(ngModel)]="fm.notes"></textarea></label>
          </div></div>
          <div class="modal-footer">
            <button type="button" class="btn btn-outline" (click)="f.set(null)">إلغاء</button>
            <button type="button" class="btn btn-primary" id="btnSaveGar" [disabled]="busy()" (click)="save()">حفظ</button>
          </div>
        </div>
      </div>
    }

    @if (act(); as a) {
      <div class="modal-overlay" id="gaActModal" (click)="act.set(null)">
        <div class="modal" style="max-width:480px;" (click)="$event.stopPropagation()">
          <div class="modal-header"><h3>{{ a.title }} — {{ a.g.code }}</h3><button type="button" class="modal-close" (click)="act.set(null)">×</button></div>
          <div class="modal-body"><div class="form-grid form-grid-2">
            @if (a.kind === 'renew') {
              <label>تاريخ الانتهاء الجديد *<input class="input" id="gaaDate" type="date" [(ngModel)]="a.date" /></label>
              <label>رقم الخطاب الجديد<input class="input" id="gaaLetter" [(ngModel)]="a.letterNo" /></label>
            } @else { <label>التاريخ<input class="input" id="gaaDate" type="date" [(ngModel)]="a.date" /></label> }
            <label style="grid-column:1/-1;">{{ a.kind === 'seize' ? 'السبب *' : 'ملاحظات' }}<textarea class="input" id="gaaNote" rows="2" [(ngModel)]="a.note"></textarea></label>
          </div></div>
          <div class="modal-footer">
            <button type="button" class="btn btn-outline" (click)="act.set(null)">إلغاء</button>
            <button type="button" class="btn btn-primary" id="btnGaAct" [disabled]="busy()" (click)="runAction()">تأكيد</button>
          </div>
        </div>
      </div>
    }`,
})
export class ClientGuaranteesPage implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly toast = new LegacyToast();
  readonly data = signal<R>(null); readonly o = signal<R>(null); readonly error = signal(''); readonly busy = signal(false);
  readonly f = signal<R>(null); readonly act = signal<R>(null);
  customerId = ''; status = ''; type = '';
  readonly statuses = ['ساري', 'قيد التجديد', 'منتهي', 'محرَّر', 'مصادَر', 'ملغي'];
  readonly types = ['ضمان ابتدائي (مناقصة)', 'ضمان دفعة مقدمة', 'ضمان حسن تنفيذ', 'ضمان أعمال صيانة', 'ضمان نهائي', 'ضمان احتجاز', 'خطاب ضمان بنكي', 'أخرى'];
  fmtDate = fmtDate; money = money;
  nameOf = (id: string) => (this.o()?.customers ?? []).find((c: R) => c.id === id)?.name ?? id;
  contractsOf = (cid: string) => (this.o()?.contracts ?? []).filter((c: R) => c.customerId === cid);

  async ngOnInit() {
    try { this.o.set(await firstValueFrom(this.http.get<R>(`${API}/options`))); } catch (err) { this.error.set(errorMessage(err, 'تعذر تحميل الضمانات')); return; }
    await this.load();
  }
  private seq = 0;
  async load() {
    const my = ++this.seq; // رد متأخر من فلتر سابق مايكتبش فوق الأحدث
    this.error.set('');
    let p = new HttpParams();
    if (this.customerId) p = p.set('customerId', this.customerId);
    if (this.status) p = p.set('status', this.status);
    if (this.type) p = p.set('type', this.type);
    try { const d = await firstValueFrom(this.http.get<R>(API, { params: p })); if (my === this.seq) this.data.set(d); }
    catch (err) { if (my === this.seq) this.error.set(errorMessage(err, 'تعذر تحميل الضمانات')); }
  }
  openNew() { this.f.set({ customerId: '', contractId: '', projectId: '', type: this.types[2], letterNo: '', issuer: '', amount: '', pct: '', issueDate: new Date().toISOString().slice(0, 10), expiryDate: '', notes: '' }); }
  async save() {
    const f = this.f(); if (!f) return;
    if (!f.customerId) { this.toast.show('اختر العميل'); return; }
    if (!String(f.amount).trim()) { this.toast.show('أدخل المبلغ'); return; }
    const body: R = { customerId: f.customerId, type: f.type, amount: String(f.amount).trim(), issueDate: f.issueDate };
    if (f.contractId) body.contractId = f.contractId; else if (f.projectId) body.projectId = f.projectId;
    for (const k of ['letterNo', 'issuer', 'pct', 'expiryDate', 'notes']) if (String(f[k] ?? '').trim()) body[k] = String(f[k]).trim();
    this.busy.set(true);
    try { await firstValueFrom(this.http.post(API, body, key())); this.f.set(null); this.toast.show('تم حفظ الضمان'); await this.load(); }
    catch (err) { this.toast.show(errorMessage(err, 'تعذّر الحفظ')); }
    finally { this.busy.set(false); }
  }
  openAction(g: R, kind: 'renew' | 'release' | 'seize') {
    const titles = { renew: 'تجديد الضمان', release: 'تحرير الضمان', seize: 'مصادرة الضمان' };
    this.act.set({ g, kind, title: titles[kind], date: kind === 'renew' ? '' : new Date().toISOString().slice(0, 10), letterNo: '', note: '' });
  }
  async runAction() {
    const a = this.act(); if (!a) return;
    const note = String(a.note ?? '').trim();
    let body: R; let path: string;
    if (a.kind === 'renew') { if (!a.date) { this.toast.show('حدد تاريخ الانتهاء الجديد'); return; } path = 'renew'; body = { rev: a.g.rev, newExpiry: a.date, ...(String(a.letterNo).trim() ? { letterNo: String(a.letterNo).trim() } : {}), ...(note ? { note } : {}) }; }
    else { if (a.kind === 'seize' && !note) { this.toast.show('اكتب سبب المصادرة'); return; } path = a.kind; body = { rev: a.g.rev, ...(a.date ? { date: a.date } : {}), ...(note ? { note } : {}) }; }
    this.busy.set(true);
    try { await firstValueFrom(this.http.post(`${API}/${a.g.id}/${path}`, body, key())); this.act.set(null); this.toast.show('تم'); await this.load(); }
    catch (err) { this.toast.show(errorMessage(err, 'تعذّر التنفيذ')); }
    finally { this.busy.set(false); }
  }
  async cancel(g: R) {
    const reason = prompt('سبب إلغاء الضمان؟') ?? '';
    if (!reason.trim()) { this.toast.show('سبب الإلغاء إلزامي'); return; }
    this.busy.set(true);
    try { await firstValueFrom(this.http.post(`${API}/${g.id}/cancel`, { rev: g.rev, reason: reason.trim() }, key())); this.toast.show('تم الإلغاء'); await this.load(); }
    catch (err) { this.toast.show(errorMessage(err, 'تعذّر الإلغاء')); }
    finally { this.busy.set(false); }
  }
  toolsSpec = (): ToolsSpec => ({ title: 'خطابات الضمان', file: 'خطابات-الضمان.xlsx', head: ['الكود', 'النوع', 'العميل', 'رقم الخطاب', 'الجهة', 'المبلغ', 'الانتهاء', 'الحالة'], numCols: [5],
    rows: (this.data()?.items ?? []).map((g: R) => [g.code, g.type, this.nameOf(g.customerId), g.letterNo ?? '', g.issuer ?? '', g.amount, g.expiryDate ?? '', g.effectiveStatus]) });
}
