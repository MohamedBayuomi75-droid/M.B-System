import { HttpClient, HttpParams } from '@angular/common/http';
import { Component, inject, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { firstValueFrom } from 'rxjs';
import { fmtDate } from '../core/legacy-format';
import { errorMessage } from '../core/session.service';
import { AttachmentsPanelComponent } from './attachments-panel.component';
import { PageToolsComponent, ToolsSpec } from './client-tools';

/* eslint-disable @typescript-eslint/no-explicit-any */
type R = any;
const API = '/api/v1/client-archive';
const kb = (n: number) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

/**
 * أرشيف العملاء (13م.6ح، DEC-0156 م-4) — بدل «أرشيف العملاء والمشاريع» القديمة (pages-archive.js): كل مرفقات العقود والمستخلصات والتحصيلات
 * والضمانات والمقايسات والحصر وبطاقة العميل في مكان واحد (آخر إصدار)، بفلتر العميل والنوع وبحث، وتنزيل. الرفع على مستند بيتم من هنا
 * بصلاحية «تعديل» صفحة المستند نفسها (لوحة المرفقات بالإصدارات). قراءة بس من `/api/v1/client-archive`.
 */
@Component({
  selector: 'app-client-archive',
  imports: [FormsModule, AttachmentsPanelComponent, PageToolsComponent],
  template: `
    <div class="page" id="caPage">
      <h2 class="page-title" style="margin:0 0 4px;">🗂️ أرشيف العملاء</h2>
      <app-page-tools [spec]="toolsSpec()" />
      <p class="page-sub" style="margin:0 0 14px;">كل مرفقات العملاء والعقود والمستخلصات والتحصيلات والضمانات والمقايسات والحصر</p>
      @if (error()) { <div class="alert alert-danger" id="caError">{{ error() }}</div> }
      @if (data(); as d) {
        <div class="stats-row" style="margin-bottom:12px;">
          <div class="stat-card"><div class="num" id="caTotal">{{ d.total }}</div><div class="lbl">كل المرفقات</div></div>
          @for (k of keys(d.counts); track k) { <div class="stat-card"><div class="num ca-count" [attr.data-type]="k">{{ d.counts[k] }}</div><div class="lbl">{{ k }}</div></div> }
        </div>
      }
      <div class="filters-bar">
        <input type="search" id="caSearch" class="input" placeholder="بحث..." [(ngModel)]="q" (ngModelChange)="load()" style="min-width:200px;flex:1;" />
        <select id="caCust" class="input" [(ngModel)]="customerId" (ngModelChange)="load()"><option value="">كل العملاء</option>@for (c of o()?.customers ?? []; track c.id) { <option [value]="c.id">{{ c.name }}</option> }</select>
        <select id="caType" class="input" [(ngModel)]="type" (ngModelChange)="load()"><option value="">كل الأنواع</option>@for (t of o()?.types ?? []; track t) { <option [value]="t">{{ t }}</option> }<option value="عميل">عميل</option></select>
        <button type="button" class="btn btn-outline btn-sm" id="caClear" (click)="q = ''; customerId = ''; type = ''; load()">مسح</button>
      </div>
      @if (data(); as d) {
        <div class="table-wrap"><table class="data-table" id="caTable">
          <thead><tr><th>الملف</th><th>النوع</th><th>المستند</th><th>العميل</th><th>التاريخ</th><th>الحجم</th><th></th></tr></thead>
          <tbody>
            @for (r of d.items; track r.attachmentId) {
              <tr [attr.data-att]="r.attachmentId">
                <td>{{ r.filename }}@if (r.version > 1) { <small> (إصدار {{ r.version }})</small> }</td><td>{{ r.entity }}</td><td>{{ r.docLabel }}</td><td>{{ r.customerName || '—' }}</td>
                <td>{{ fmtDate(r.createdAt) }}</td><td>{{ kb(r.size) }}</td>
                <td><button type="button" class="btn btn-outline btn-sm btn-ca-dl" [attr.data-id]="r.attachmentId" (click)="download(r)">تنزيل</button></td>
              </tr>
            } @empty { <tr><td colspan="7" style="text-align:center;color:var(--ink-soft);padding:28px;">لا مرفقات مسجّلة بعد — ارفع من «إضافة مرفق» تحت</td></tr> }
          </tbody>
        </table></div>
      } @else if (!error()) { <p>جاري التحميل…</p> }

      @if (o()?.canUpload) {
        <div class="card" style="padding:12px;margin-top:16px;" id="caUpload">
          <h3 style="margin:0 0 8px;">إضافة مرفق لمستند</h3>
          <div class="filters-bar">
            <select id="caUpType" class="input" [(ngModel)]="upType" (ngModelChange)="upDoc = ''"><option value="">— نوع المستند —</option>@for (t of upTypes(); track t.collection) { <option [value]="t.collection">{{ t.label }}</option> }</select>
            <select id="caUpDoc" class="input" [(ngModel)]="upDoc" style="min-width:260px;"><option value="">— المستند —</option>@for (d of docsOf(upType); track d.docId) { <option [value]="d.docId">{{ d.label }}</option> }</select>
          </div>
          @if (upType && upDoc) { <app-attachments [collection]="upType" [recordId]="upDoc" [canEdit]="true" /> }
        </div>
      }
    </div>`,
})
export class ClientArchivePage implements OnInit {
  private readonly http = inject(HttpClient);
  readonly data = signal<R>(null); readonly o = signal<R>(null); readonly error = signal('');
  q = ''; customerId = ''; type = ''; upType = ''; upDoc = '';
  fmtDate = fmtDate; kb = kb;
  keys = (m: Record<string, number>) => Object.keys(m ?? {});
  readonly labels: Record<string, string> = { 'client-contracts': 'عقد', 'client-certificates': 'مستخلص', 'client-collections': 'تحصيل', 'client-guarantees': 'ضمان', 'client-boqs': 'مقايسة', 'client-surveys': 'حصر' };
  upTypes = () => [...new Set<string>((this.o()?.docs ?? []).map((d: R) => d.collection))].map((c) => ({ collection: c, label: this.labels[c] ?? c }));
  docsOf = (c: string) => (this.o()?.docs ?? []).filter((d: R) => d.collection === c);

  async ngOnInit() {
    try { this.o.set(await firstValueFrom(this.http.get<R>(`${API}/options`))); } catch (err) { this.error.set(errorMessage(err, 'تعذر تحميل الأرشيف')); return; }
    await this.load();
  }
  private seq = 0;
  async load() {
    const my = ++this.seq; // رد متأخر من فلتر سابق مايكتبش فوق الأحدث
    this.error.set('');
    let p = new HttpParams();
    if (this.customerId) p = p.set('customerId', this.customerId);
    if (this.type) p = p.set('type', this.type);
    if (this.q.trim()) p = p.set('q', this.q.trim());
    try { const d = await firstValueFrom(this.http.get<R>(API, { params: p })); if (my === this.seq) this.data.set(d); } catch (err) { if (my === this.seq) this.error.set(errorMessage(err, 'تعذر تحميل الأرشيف')); }
  }
  async download(r: R) {
    try {
      const blob = await firstValueFrom(this.http.get(`/api/attachments/${r.attachmentId}/content`, { responseType: 'blob' }));
      const url = URL.createObjectURL(blob); const a = document.createElement('a');
      a.href = url; a.download = r.filename; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) { this.error.set(errorMessage(err, 'تعذر التنزيل')); }
  }
  toolsSpec = (): ToolsSpec => ({ title: 'أرشيف العملاء', file: 'أرشيف-العملاء.xlsx', head: ['الملف', 'النوع', 'المستند', 'العميل', 'التاريخ', 'الحجم'],
    rows: (this.data()?.items ?? []).map((r: R) => [r.filename, r.entity, r.docLabel, r.customerName ?? '', fmtDate(r.createdAt), r.size]) });
}
