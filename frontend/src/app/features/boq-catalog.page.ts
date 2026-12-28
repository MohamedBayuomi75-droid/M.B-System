import { HttpClient, HttpHeaders, HttpParams } from '@angular/common/http';
import { Component, inject, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { firstValueFrom } from 'rxjs';
import { errorMessage } from '../core/session.service';
import { LegacyToast } from './legacy-toast';
import { AmountPipe } from '../core/display.pipes';

/* eslint-disable @typescript-eslint/no-explicit-any */
type R = any;
const key = () => ({ headers: new HttpHeaders({ 'Idempotency-Key': `cat-${crypto.randomUUID()}` }) });

/**
 * كتالوج بنود المقايسة (D5): مكتبة بنود جاهزة (كود/اسم/وحدة/سعر مقترح) بتتختار من شاشة المقايسة بدل الكتابة كل مرة.
 * السعر بيتنسخ في البند وقت الإضافة. الكود ثابت، ومفيش حذف (تعطيل بس). الصلاحية من «المقايسات».
 */
@Component({
  selector: 'app-boq-catalog',
  imports: [FormsModule, AmountPipe],
  template: `
    <div class="page" id="catPage">
      <div style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:10px;margin-bottom:12px;">
        <div><h2 class="page-title" style="margin:0;">📚 كتالوج البنود</h2><p class="page-sub" style="margin:4px 0 0;">بنود جاهزة للمقايسات — الاختيار من شاشة المقايسة</p></div>
        @if (o()?.can.add) { <button type="button" class="btn btn-primary" id="catNew" (click)="openNew()">+ بند</button> }
      </div>
      @if (error()) { <div class="alert alert-danger" id="catError">{{ error() }}</div> }
      @if (o(); as d) {
        <div class="filters-bar" style="margin-bottom:10px;">
          <input type="search" class="input" id="catSearch" placeholder="بحث بالكود أو الاسم أو التصنيف…" [(ngModel)]="q" (ngModelChange)="load()" />
          <label style="display:flex;align-items:center;gap:4px;"><input type="checkbox" id="catActiveOnly" [(ngModel)]="activeOnly" (ngModelChange)="load()" /> الفعّال بس</label>
        </div>
        <div class="table-wrap"><table class="data-table" id="catTable">
          <thead><tr><th>الكود</th><th>البند</th><th>الوحدة</th><th>السعر</th><th>التصنيف</th><th>الحالة</th><th></th></tr></thead>
          <tbody>
            @for (i of d.list; track i.id) {
              <tr [attr.data-item]="i.id"><td>{{ i.code }}</td><td>{{ i.name }}</td><td>{{ i.unit }}</td><td>{{ i.price | amount }}</td><td>{{ i.category }}</td>
                <td>{{ i.active ? 'فعّال' : 'معطّل' }}</td>
                <td>@if (d.can.edit) { <button type="button" class="btn btn-outline btn-sm cat-edit" (click)="edit(i)">تعديل</button> }</td></tr>
            } @empty { <tr><td colspan="7" style="color:var(--ink-soft);">لا بنود</td></tr> }
          </tbody></table></div>
      }
      @if (f(); as m) {
        <div class="modal-overlay" id="catModal" (click)="onOverlay($event)">
          <div class="modal" style="max-width:560px;">
            <div class="modal-header"><h3 style="margin:0;">{{ m.id ? 'بند ' + m.code : 'بند جديد' }}</h3></div>
            <div class="modal-body" style="display:grid;grid-template-columns:1fr 1fr;gap:10px;">
              <label style="grid-column:1/-1;">اسم البند *<input class="input" id="cfName" [(ngModel)]="m.name" /></label>
              <label>الكود<input class="input" id="cfCode" [(ngModel)]="m.code" [readonly]="!!m.id" [title]="m.id ? 'الكود ثابت بعد الإنشاء' : 'فاضي = تلقائي'" /></label>
              <label>الوحدة<input class="input" id="cfUnit" [(ngModel)]="m.unit" /></label>
              <label>السعر المقترح<input class="input" id="cfPrice" inputmode="decimal" [(ngModel)]="m.price" /></label>
              <label>التصنيف<input class="input" id="cfCategory" [(ngModel)]="m.category" /></label>
              <label style="grid-column:1/-1;display:flex;gap:6px;align-items:center;"><input type="checkbox" id="cfActive" [(ngModel)]="m.active" /> فعّال (يظهر في اختيار المقايسة)</label>
              @if (merr()) { <div class="err" role="alert" id="catFormError" style="grid-column:1/-1;">{{ merr() }}</div> }
            </div>
            <div class="modal-footer"><button class="btn btn-outline" type="button" (click)="f.set(null)">إلغاء</button><button class="btn btn-primary" type="button" id="catSave" [disabled]="busy()" (click)="save()">حفظ</button></div>
          </div>
        </div>
      }
    </div>`,
})
export class BoqCatalogPage implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly toast = new LegacyToast();
  readonly o = signal<R>(null); readonly f = signal<R>(null);
  readonly error = signal(''); readonly merr = signal(''); readonly busy = signal(false);
  q = ''; activeOnly = false;
  ngOnInit() { void this.load(); }
  private seq = 0;
  async load() {
    const my = ++this.seq; // رد متأخر من فلتر سابق مايكتبش فوق الأحدث
    try {
      let p = new HttpParams(); if (this.q.trim()) p = p.set('q', this.q.trim()); if (this.activeOnly) p = p.set('active', '1');
      const d = await firstValueFrom(this.http.get<R>('/api/v1/boq-catalog', { params: p })); if (my !== this.seq) return; this.o.set(d); this.error.set('');
    } catch (e) { if (my === this.seq) this.error.set(errorMessage(e, 'تعذر تحميل الكتالوج')); }
  }
  openNew() { this.merr.set(''); this.f.set({ name: '', code: '', unit: '', price: '', category: '', active: true }); }
  edit(i: R) { this.merr.set(''); this.f.set({ ...i, price: i.price === '0.000000' ? '' : i.price }); }
  onOverlay(e: MouseEvent) { if (e.target === e.currentTarget) this.f.set(null); }
  async save() {
    const m = this.f(); if (!m) return; this.busy.set(true); this.merr.set('');
    const body: R = { name: m.name, unit: m.unit || undefined, price: String(m.price ?? '').trim() || undefined, category: m.category || undefined, active: !!m.active };
    if (m.code?.trim()) body.code = m.code.trim();
    try {
      if (m.id) await firstValueFrom(this.http.patch(`/api/v1/boq-catalog/${m.id}`, { ...body, rev: m.rev }, key())); else await firstValueFrom(this.http.post('/api/v1/boq-catalog', body, key()));
      this.f.set(null); this.toast.show('تم حفظ البند'); await this.load();
    } catch (e) { this.merr.set(errorMessage(e, 'تعذر الحفظ')); } finally { this.busy.set(false); }
  }
}
