import { HttpClient, HttpHeaders, HttpParams } from '@angular/common/http';
import { AskService } from '../core/ask.service';
import { Component, inject, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { errorMessage } from '../core/session.service';
import { DocAttachComponent } from './client-tools';
import { LegacyToast } from './legacy-toast';
import { AmountPipe } from '../core/display.pipes';

/* eslint-disable @typescript-eslint/no-explicit-any */
type R = any;
const key = () => ({ headers: new HttpHeaders({ 'Idempotency-Key': `site-${crypto.randomUUID()}` }) });

/**
 * المواقع (D5): مواقع/فرص قبل ما تبقى مشروع — تسجيل ومعاينة وتسعير، وبعدين «تحويل لمشروع» مرة واحدة بنفس قواعد إنشاء المشروع.
 * مفيش حذف: الموقع الخسران بيتحفظ بسببه. الصلاحية من صفحة المشاريع، والمنطق كله على السيرفر (`/api/v1/sites`).
 */
@Component({
  selector: 'app-sites',
  imports: [FormsModule, AmountPipe, DocAttachComponent],
  template: `
    <div class="page" id="sitesPage">
      <div style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:10px;margin-bottom:12px;">
        <div><h2 class="page-title" style="margin:0;">📍 المواقع</h2><p class="page-sub" style="margin:4px 0 0;">مواقع وفرص قبل المشروع · تحويل لمشروع بضغطة</p></div>
        @if (o()?.can.add) { <button type="button" class="btn btn-primary" id="siteNew" (click)="openNew()">+ موقع</button> }
      </div>
      @if (error()) { <div class="alert alert-danger" id="siteError">{{ error() }}</div> }
      @if (o(); as d) {
        <div class="filters-bar" style="margin-bottom:10px;">
          <input type="search" class="input" id="siteSearch" placeholder="بحث بالاسم أو الكود أو العنوان…" [(ngModel)]="q" (ngModelChange)="load()" />
          <select class="input" id="siteStatus" [(ngModel)]="status" (ngModelChange)="load()"><option value="">كل الحالات ({{ total() }})</option>
            @for (s of statusKeys(); track s) { <option [value]="s">{{ d.statuses[s] }} ({{ d.counts[s] || 0 }})</option> }</select>
        </div>
        <div class="table-wrap"><table class="data-table" id="sitesTable">
          <thead><tr><th>الكود</th><th>الموقع</th><th>العميل</th><th>القيمة التقديرية</th><th>الحالة</th><th></th></tr></thead>
          <tbody>
            @for (s of d.list; track s.id) {
              <tr [attr.data-site]="s.id">
                <td>{{ s.code }}</td><td><a href="javascript:void(0)" class="site-open" (click)="open(s)">{{ s.name }}</a><div style="font-size:12px;color:var(--ink-soft);">{{ s.address }}</div></td>
                <td>{{ s.customerName || '—' }}</td><td>{{ s.estValue | amount }}</td>
                <td><span class="badge site-st" [attr.data-st]="s.status">{{ s.statusLabel }}</span>@if (s.projectCode) { <div style="font-size:12px;">{{ s.projectCode }}</div> }</td>
                <td style="white-space:nowrap;"><app-doc-attach collection="sites" [recordId]="s.id" [canEdit]="d.can.edit" /> @if (d.can.edit && s.status !== 'won') { <button type="button" class="btn btn-outline btn-sm site-convert" (click)="convert(s)">⇢ مشروع</button> }</td>
              </tr>
            } @empty { <tr><td colspan="6" style="color:var(--ink-soft);">لا مواقع مطابقة</td></tr> }
          </tbody></table></div>
      }

      @if (f(); as m) {
        <div class="modal-overlay" id="siteModal">
          <div class="modal" style="max-width:640px;">
            <div class="modal-header"><h3 style="margin:0;">{{ m.id ? 'موقع ' + m.code : 'موقع جديد' }}</h3><button type="button" class="modal-close" (click)="f.set(null)">×</button></div>
            <div class="modal-body" style="display:grid;grid-template-columns:1fr 1fr;gap:10px;">
              <label style="grid-column:1/-1;">الاسم *<input class="input" id="sfName" [(ngModel)]="m.name" [readonly]="locked()" /></label>
              <label style="grid-column:1/-1;">العنوان<input class="input" id="sfAddress" [(ngModel)]="m.address" [readonly]="locked()" /></label>
              <label>العميل<select class="input" id="sfCustomer" [(ngModel)]="m.customerId" [disabled]="locked()"><option value="">—</option>@for (c of customers(); track c.id) { <option [value]="c.id">{{ c.name }}</option> }</select></label>
              <label>القيمة التقديرية<input class="input" id="sfValue" inputmode="decimal" [(ngModel)]="m.estValue" [readonly]="locked()" /></label>
              <label>تاريخ المعاينة<input class="input" id="sfVisit" type="date" [(ngModel)]="m.visitDate" [readonly]="locked()" /></label>
              <label>الكود<input class="input" [(ngModel)]="m.code" [readonly]="!!m.id" [title]="m.id ? 'الكود ثابت بعد الإنشاء' : 'فاضي = تلقائي'" /></label>
              <label style="grid-column:1/-1;">ملاحظات<textarea class="input" id="sfNotes" rows="2" [(ngModel)]="m.notes"></textarea></label>
              @if (m.id && m.status !== 'won' && o()?.can.edit) {
                <div style="grid-column:1/-1;display:flex;gap:6px;flex-wrap:wrap;align-items:center;" id="siteStatusBar">
                  <span>الحالة:</span>
                  @for (s of settable; track s) { <button type="button" class="btn btn-sm site-set" [class.btn-primary]="m.status === s" [class.btn-outline]="m.status !== s" [attr.data-set]="s" (click)="setStatus(m, s)">{{ o()!.statuses[s] }}</button> }
                </div>
              }
              @if (m.lostReason) { <p style="grid-column:1/-1;margin:0;">سبب الخسارة: {{ m.lostReason }}</p> }
              @if (m.projectCode) { <p style="grid-column:1/-1;margin:0;">اتحوّل للمشروع <b>{{ m.projectCode }}</b></p> }
              @if (merr()) { <div class="err" role="alert" id="siteFormError" style="grid-column:1/-1;">{{ merr() }}</div> }
            </div>
            <div class="modal-footer">
              @if (o()?.can.edit || (!m.id && o()?.can.add)) { <button class="btn btn-primary" type="button" id="siteSave" [disabled]="busy()" (click)="save()">حفظ</button> }</div>
          </div>
        </div>
      }
    </div>`,
})
export class SitesPage implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly ask = inject(AskService);
  private readonly router = inject(Router);
  private readonly toast = new LegacyToast();
  readonly settable = ['new', 'visited', 'quoted', 'lost'];
  readonly o = signal<R>(null); readonly f = signal<R>(null); readonly customers = signal<R[]>([]);
  readonly error = signal(''); readonly merr = signal(''); readonly busy = signal(false);
  q = ''; status = '';
  total() { return Object.values(this.o()?.counts ?? {}).reduce((a: number, b: any) => a + Number(b), 0); }
  statusKeys() { return Object.keys(this.o()?.statuses ?? {}); }
  locked() { return this.f()?.status === 'won'; }

  async ngOnInit() {
    try { this.customers.set(((await firstValueFrom(this.http.get<R>('/api/v1/customers'))) as R).items ?? []); } catch { this.customers.set([]); }
    await this.load();
  }
  private seq = 0;
  async load() {
    const my = ++this.seq; // رد متأخر من فلتر سابق مايكتبش فوق الأحدث
    try {
      let p = new HttpParams(); if (this.q.trim()) p = p.set('q', this.q.trim()); if (this.status) p = p.set('status', this.status);
      const d = await firstValueFrom(this.http.get<R>('/api/v1/sites', { params: p })); if (my !== this.seq) return; this.o.set(d); this.error.set('');
    } catch (e) { if (my === this.seq) this.error.set(errorMessage(e, 'تعذر تحميل المواقع')); }
  }
  openNew() { this.merr.set(''); this.f.set({ name: '', address: '', customerId: '', estValue: '', visitDate: '', notes: '', code: '' }); }
  open(s: R) { this.merr.set(''); this.f.set({ ...s, estValue: s.estValue === '0.000000' ? '' : s.estValue }); }
  private body(m: R) { const b: R = { name: m.name, address: m.address || undefined, customerId: m.customerId || undefined, estValue: String(m.estValue ?? '').trim() || undefined, visitDate: m.visitDate || undefined, notes: m.notes || undefined }; if (!m.id && m.code?.trim()) b.code = m.code.trim(); return b; }
  async save() {
    const m = this.f(); if (!m) return; this.busy.set(true); this.merr.set('');
    try {
      const r = m.id ? await firstValueFrom(this.http.patch<R>(`/api/v1/sites/${m.id}`, { ...this.body(m), code: m.code, rev: m.rev }, key())) : await firstValueFrom(this.http.post<R>('/api/v1/sites', this.body(m), key()));
      this.f.set({ ...r, estValue: r.estValue === '0.000000' ? '' : r.estValue }); this.toast.show('تم حفظ الموقع'); await this.load();
    } catch (e) { this.merr.set(errorMessage(e, 'تعذر الحفظ')); } finally { this.busy.set(false); }
  }
  async setStatus(m: R, st: string) {
    let reason = ''; if (st === 'lost') { const why = await this.ask.reason('الموقع اتخسر', { label: 'سبب الخسارة', ok: 'حفظ' }); if (!why) return; reason = why; }
    this.merr.set('');
    try { { const r = await firstValueFrom(this.http.post<R>(`/api/v1/sites/${m.id}/status`, { rev: m.rev, status: st, reason: reason || undefined }, key())); this.f.set({ ...r, estValue: r.estValue === '0.000000' ? '' : r.estValue }); } await this.load(); }
    catch (e) { this.merr.set(errorMessage(e, 'تعذر تغيير الحالة')); }
  }
  async convert(s: R) {
    if (!(await this.ask.confirm({ title: `تحويل «${s.name}» لمشروع؟`, text: 'ده بيتعمل مرة واحدة.', ok: 'تحويل' }))) return;
    this.error.set('');
    try {
      const r = await firstValueFrom(this.http.post<R>(`/api/v1/sites/${s.id}/convert`, { rev: s.rev }, key()));
      this.toast.show(`اتعمل المشروع ${r.project.code}`); await this.load(); void this.router.navigateByUrl('/projects');
    } catch (e) { this.error.set(errorMessage(e, 'تعذر التحويل')); }
  }
}
