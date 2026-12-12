import { HttpClient, HttpHeaders } from '@angular/common/http';
import { Component, inject, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { errorMessage } from '../core/session.service';
import { LegacyToast } from './legacy-toast';

/* eslint-disable @typescript-eslint/no-explicit-any */
interface Fld { key: string; label: string; required?: boolean }
interface ImpType { id: string; label: string; fields: Fld[] }

function loadXlsx(): Promise<any> {
  const w = window as any;
  if (w.XLSX) return Promise.resolve(w.XLSX);
  return new Promise((resolve, reject) => {
    const sc = document.createElement('script'); sc.src = '/app/vendor/xlsx.full.min.js';
    sc.onload = () => resolve(w.XLSX); sc.onerror = () => reject(new Error('تعذّر تحميل مكتبة Excel'));
    document.head.appendChild(sc);
  });
}
const norm = (s: unknown) => String(s ?? '').replace(/[ً-ٟـ]/g, '').replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').replace(/[\s_\-:()]+/g, '').toLowerCase();

/**
 * استيراد Excel (D4): الملف بيتقرا في المتصفح بس، وتربط الأعمدة بالحقول، والسيرفر يعمل المعاينة (تحقق + كشف
 * المكرر من غير أي كتابة)، ومفيش حاجة بتتكتب إلا بعد «تأكيد». الكتابة بتعدّي على خدمات النظام الأصلية.
 */
@Component({
  selector: 'app-excel-import',
  imports: [FormsModule],
  template: `
    <div class="page" id="eiPage">
      <h2 class="page-title">📥 استيراد من Excel</h2>
      <p class="page-sub">اختار النوع وارفع الملف، اربط الأعمدة، وراجع المعاينة. مفيش حاجة بتتسجّل إلا بعد التأكيد.</p>
      @if (error()) { <div class="alert alert-danger" id="eiError">{{ error() }}</div> }
      <div class="card" style="padding:12px;margin-bottom:12px;">
        <div class="filters-bar">
          <select class="input" id="eiType" [ngModel]="typeId()" (ngModelChange)="setType($event)">
            @for (t of types(); track t.id) { <option [value]="t.id">{{ t.label }}</option> }
          </select>
          <input type="file" id="eiFile" accept=".xlsx,.xls,.csv" (change)="pick($event)" />
        </div>
        <small style="color:#64748b;">الحد الأقصى {{ max() }} صف في المرة. الأرقام والتواريخ بتتقرا من الملف، والسيرفر هو اللي يتحقق منها.</small>
      </div>

      @if (head().length) {
        <div class="card" style="padding:12px;margin-bottom:12px;" id="eiMap">
          <h3 style="margin:0 0 8px;">ربط الأعمدة ({{ data().length }} صف)</h3>
          <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(230px,1fr));gap:8px;">
            @for (f of fields(); track f.key) {
              <label style="font-size:13px;">{{ f.label }}@if (f.required) { <b style="color:#b91c1c;"> *</b> }
                <select class="input ei-map" [attr.data-key]="f.key" [ngModel]="map()[f.key] ?? -1" (ngModelChange)="setMap(f.key, $event)">
                  <option [ngValue]="-1">— مش موجود —</option>
                  @for (h of head(); track $index) { <option [ngValue]="$index">{{ h }}</option> }
                </select>
              </label>
            }
          </div>
          <div style="margin-top:10px;"><button type="button" class="btn btn-primary btn-sm" id="eiPreview" [disabled]="busy()" (click)="preview()">معاينة</button></div>
        </div>
      }

      @if (res(); as r) {
        <div class="card" style="padding:12px;" id="eiResult">
          <h3 style="margin:0 0 8px;">{{ r.commit ? 'تم الاستيراد' : 'المعاينة' }} — {{ r.label }}</h3>
          <div class="cat-grid" style="margin-bottom:8px;">
            <div class="cat-card"><div class="cname">الإجمالي</div><div class="cinfo">{{ r.total }}</div></div>
            <div class="cat-card"><div class="cname">{{ r.commit ? 'اتضاف' : 'صالح للإضافة' }}</div><div class="cinfo" id="eiGood">{{ r.commit ? r.added : r.good }}</div></div>
            <div class="cat-card"><div class="cname">مكرر (هيتخطّى)</div><div class="cinfo" id="eiDup">{{ r.duplicates }}</div></div>
            <div class="cat-card"><div class="cname">مرفوض</div><div class="cinfo" id="eiRej">{{ r.rejected }}</div></div>
          </div>
          @if (r.sample?.length) { <p style="margin:4px 0;font-size:13px;">عيّنة: {{ r.sample.join('، ') }}</p> }
          @if (r.errors?.length) {
            <table class="data-table" id="eiErrors"><thead><tr><th>الصف</th><th>السبب</th></tr></thead>
              <tbody>@for (e of r.errors; track $index) { <tr><td>{{ e.line }}</td><td>{{ e.error }}</td></tr> }</tbody></table>
          }
          @if (!r.commit && r.good > 0) {
            <div style="margin-top:10px;"><button type="button" class="btn btn-primary" id="eiCommit" [disabled]="busy()" (click)="commit()">تأكيد وإضافة {{ r.good }} صف</button></div>
          }
        </div>
      }
    </div>`,
})
export class ExcelImportPage implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly route = inject(ActivatedRoute);
  private readonly toast = new LegacyToast();
  readonly types = signal<ImpType[]>([]);
  readonly max = signal(2000);
  readonly typeId = signal('');
  readonly head = signal<string[]>([]);
  readonly data = signal<unknown[][]>([]);
  readonly map = signal<Record<string, number>>({});
  readonly res = signal<any>(null);
  readonly error = signal('');
  readonly busy = signal(false);

  fields(): Fld[] { return this.types().find((t) => t.id === this.typeId())?.fields ?? []; }

  async ngOnInit() {
    try {
      const d = await firstValueFrom(this.http.get<{ max: number; types: ImpType[] }>('/api/v1/imports/types'));
      this.types.set(d.types); this.max.set(d.max);
      const want = this.route.snapshot.queryParamMap.get('type');
      this.typeId.set(d.types.find((t) => t.id === want)?.id ?? d.types[0]?.id ?? '');
    } catch (e) { this.error.set(errorMessage(e, 'مفيش صلاحية استيراد')); }
  }
  setType(id: string) { this.typeId.set(id); this.res.set(null); this.automap(); }
  setMap(k: string, v: number) { this.map.update((m) => ({ ...m, [k]: v })); this.res.set(null); }

  private automap() {
    const h = this.head().map(norm), m: Record<string, number> = {};
    for (const f of this.fields()) {
      const l = norm(f.label.replace(/\(.*\)/, '')), k = norm(f.key);
      let i = h.findIndex((x) => x === l || x === k);
      if (i < 0) i = h.findIndex((x) => x && (l.includes(x) || x.includes(l)));
      m[f.key] = i;
    }
    this.map.set(m);
  }

  async pick(ev: Event) {
    const file = (ev.target as HTMLInputElement).files?.[0]; if (!file) return;
    this.error.set(''); this.res.set(null);
    try {
      const X = await loadXlsx();
      const wb = X.read(await file.arrayBuffer(), { type: 'array', cellDates: false });
      const ws = wb.Sheets[wb.SheetNames[0]];
      const rows: unknown[][] = X.utils.sheet_to_json(ws, { header: 1, raw: true, defval: '' }).filter((r: unknown[]) => r.some((c) => String(c ?? '').trim() !== ''));
      if (rows.length < 2) { this.error.set('الملف فاضي أو من غير صفوف بيانات'); this.head.set([]); return; }
      if (rows.length - 1 > this.max()) { this.error.set(`الملف فيه ${rows.length - 1} صف، والحد الأقصى ${this.max()} — قسّمه`); this.head.set([]); return; }
      this.head.set(rows[0].map((c, i) => String(c ?? '').trim() || `عمود ${i + 1}`));
      this.data.set(rows.slice(1)); this.automap();
    } catch (e) { this.error.set(errorMessage(e, 'تعذّرت قراءة الملف')); this.head.set([]); }
  }

  private body() {
    const m = this.map();
    return { rows: this.data().map((r) => { const o: Record<string, unknown> = {}; for (const f of this.fields()) { const i = m[f.key]; if (i !== undefined && i >= 0) o[f.key] = r[i]; } return o; }) };
  }
  async preview() { await this.send('preview'); }
  async commit() { await this.send('commit'); if (this.res()?.commit) this.toast.show(`تم إضافة ${this.res().added} صف`); }
  private async send(kind: 'preview' | 'commit') {
    const miss = this.fields().filter((f) => f.required && (this.map()[f.key] ?? -1) < 0);
    if (miss.length) { this.error.set(`اربط العمود المطلوب: ${miss.map((f) => f.label).join('، ')}`); return; }
    this.busy.set(true); this.error.set('');
    try { this.res.set(await firstValueFrom(this.http.post(`/api/v1/imports/${this.typeId()}/${kind}`, this.body(), { headers: new HttpHeaders({ 'Idempotency-Key': `imp-${crypto.randomUUID()}` }) }))); }
    catch (e) { this.error.set(errorMessage(e, 'تعذّر تنفيذ الطلب')); }
    finally { this.busy.set(false); }
  }
}
