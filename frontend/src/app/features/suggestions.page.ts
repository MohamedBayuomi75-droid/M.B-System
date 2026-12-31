import { HttpClient, HttpParams } from '@angular/common/http';
import { Component, inject, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { firstValueFrom } from 'rxjs';
import { AskService } from '../core/ask.service';
import { exportReport, xn } from '../core/report-export';
import { errorMessage, SessionService } from '../core/session.service';
import { LegacyToast } from './legacy-toast';
import { money, num } from './supplier-extras.shared';

/* eslint-disable @typescript-eslint/no-explicit-any */
type R = any;
const norm = (v: unknown) => String(v ?? '').toLowerCase().replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').trim();

/**
 * إدارة الاقتراحات (ledger.categories) — 13م.3، DEC-0156 م-3، بنفس شكل pages-categories.js: تبويب التصنيفات (بعدد وإجمالي فواتيرها)،
 * والمشاريع، واقتراحات أكواد وأصناف كل مورد. الكتابة في نفس المفاتيح اللي القديمة ونافذة الفاتورة الجديدة بيقروها (`/api/v1/suggestions`).
 * ق-2: الحذف وتغيير الاسم في القايمة بس؛ الفواتير بتفضل زي ما هي، والشاشة بتقول عدد الفواتير اللي عليها الاسم.
 */
@Component({
  selector: 'app-suggestions',
  imports: [FormsModule],
  template: `
    <div class="page">
    <div class="page-header"><div><h2 class="page-title">الاقتراحات</h2>
    <p class="page-sub">{{ tab === 'categories' ? 'إدارة التصنيفات والمشاريع واقتراحات أصناف وأكواد كل مورد' : tab === 'projects' ? 'مشاريع الفواتير — إضافة وتعديل وحذف' : 'اقتراحات أكواد وأصناف لكل مورد — مربوطة بحقول الفاتورة والمرتجع (الصنف / كود المورد / الكود الداخلي / الوصف)' }}</p></div></div>
    <div class="tk-tabs" id="sgTabs" role="tablist">
      <button type="button" role="tab" [class.on]="tab === 'categories'" [attr.aria-selected]="tab === 'categories'" data-tab="categories" (click)="setTab('categories')">التصنيفات</button>
      <button type="button" role="tab" [class.on]="tab === 'projects'" [attr.aria-selected]="tab === 'projects'" data-tab="projects" (click)="setTab('projects')">المشاريع</button>
      <button type="button" role="tab" [class.on]="tab === 'items'" [attr.aria-selected]="tab === 'items'" data-tab="items" (click)="setTab('items')">اقتراحات أكواد وأصناف الموردين</button>
    </div>
    @if (error()) { <div class="alert alert-danger" id="sgError">{{ error() }}</div> }
    @if (d(); as d) {
      @if (tab === 'categories') {
        <div class="btn-row" style="margin-bottom:16px;">
          @if (canAdd) { <input class="search-box" id="sgNewCat" placeholder="اسم تصنيف جديد..." style="max-width:220px;" [(ngModel)]="newName" (keyup.enter)="addCategory()" />
            <button type="button" class="btn btn-gold btn-sm" id="sgAddCat" (click)="addCategory()">+ إضافة تصنيف</button> }
          <button type="button" class="btn btn-outline btn-sm" id="sgExportCats" (click)="exportCats()">تصدير Excel (الظاهر)</button>
        </div>
        @if (!d.categories.length) { <div class="table-empty">لا توجد تصنيفات بعد</div> } @else {
          <div class="cat-grid" id="sgCats">
            @for (c of d.categories; track c.name) {
              <div class="cat-card" [attr.data-cat]="c.name">
                @if (canDel) { <span class="cat-del" [attr.data-del-cat]="c.name" title="حذف التصنيف" (click)="delCategory(c); $event.stopPropagation()">✕</span> }
                <div class="cname">{{ c.name }}</div>
                <div class="cinfo"><span>{{ num(c.count) }} فاتورة</span><span>{{ money(c.total) }}</span></div>
              </div>
            }
          </div>
        }
      }
      @if (tab === 'projects') {
        <div class="btn-row" style="margin-bottom:14px;flex-wrap:wrap;gap:8px;">
          @if (canAdd) { <input class="search-box" id="sgNewProj" placeholder="اسم مشروع جديد..." style="max-width:220px;" [(ngModel)]="newName" (keyup.enter)="addProject()" />
            <button type="button" class="btn btn-gold btn-sm" id="sgAddProj" (click)="addProject()">+ إضافة مشروع</button> }
          <input class="search-box" id="sgSearch" placeholder="بحث..." [(ngModel)]="q" style="max-width:200px;" />
          <span style="font-size:12.5px;color:var(--ink-soft);font-weight:700;">{{ num(projects().length) }} مشروع</span>
        </div>
        @if (!projects().length) { <div class="table-empty">لا مشاريع بعد</div> } @else {
          <div class="table-wrap"><table id="sgProjects">
            <thead><tr><th>المشروع</th><th>عدد الفواتير</th><th>إجراءات</th></tr></thead>
            <tbody>
              @for (p of projects(); track p.name) {
                <tr [attr.data-project]="p.name">
                  <td style="font-weight:800;">{{ p.name }}</td><td>{{ num(p.count) }}</td>
                  <td>
                    @if (canEdit) { <button type="button" class="btn btn-outline btn-sm" data-act="edit" (click)="renameProject(p)">تعديل</button> }
                    @if (canDel) { <button type="button" class="btn btn-outline btn-sm" data-act="del" style="color:var(--debt);" (click)="delProject(p)">حذف</button> }
                  </td>
                </tr>
              }
            </tbody>
          </table></div>
        }
      }
      @if (tab === 'items') {
        <div class="card" style="padding:14px 16px;margin-bottom:14px;background:var(--card);border:1px solid var(--line);border-radius:12px;">
          <div class="btn-row" style="flex-wrap:wrap;gap:10px;align-items:end;margin:0;">
            <div class="field" style="min-width:280px;flex:1;margin:0;"><label>اختر المورد *</label>
              <select id="sgSupplier" [(ngModel)]="supplierId" (ngModelChange)="load()"><option value="">— اختر المورد —</option>@for (s of d.suppliers; track s.id) { <option [value]="s.id">{{ s.name }}</option> }</select></div>
            @if (canAdd && supplierId) { <button type="button" class="btn btn-gold btn-sm" id="sgAddItem" (click)="openItem(null)">＋ إضافة صنف / أكواد للمورد</button> }
            @if (supplierId) { <input class="search-box" id="sgItemSearch" placeholder="بحث في اقتراحات المورد..." [(ngModel)]="q" style="max-width:200px;" /> }
          </div>
        </div>
        @if (!supplierId) { <div class="table-empty">اختر المورد من الأعلى لعرض وإدارة اقتراحات الأصناف والأكواد الخاصة به</div> } @else {
          <div class="section-title" style="margin-top:4px;">اقتراحات: {{ supplierName() }} ({{ num(items().length) }})</div>
          @if (!items().length) { <div class="table-empty">لا اقتراحات لهذا المورد بعد — أضف صنف مربوط أو سجّل فاتورة له</div> } @else {
            <div class="table-wrap"><table id="sgItems">
              <thead><tr><th>الصنف</th><th>كود المورد</th><th>الكود الداخلي</th><th>الوصف</th><th>سعر الوحدة</th><th>المصدر</th><th style="width:140px;">إجراءات</th></tr></thead>
              <tbody>
                @for (r of items(); track $index) {
                  <tr [attr.data-item]="r.id || ''" [attr.data-source]="r.source">
                    <td style="font-weight:800;">{{ r.desc || '—' }}</td>
                    <td style="direction:ltr;text-align:right;">{{ r.supplierCode || '—' }}</td><td style="direction:ltr;text-align:right;">{{ r.internalCode || '—' }}</td>
                    <td>{{ r.itemDescription || '—' }}</td><td>{{ r.unitPrice || '—' }}</td>
                    <td style="font-size:12px;color:var(--ink-soft);">{{ r.source === 'saved' ? 'محفوظ' : 'من الفواتير' }}</td>
                    <td><div style="display:flex;gap:6px;flex-wrap:wrap;">
                      @if (r.source === 'saved' && canEdit) { <button type="button" class="btn btn-outline btn-sm" data-act="edit" (click)="openItem(r)">تعديل</button> }
                      @if (r.source === 'saved' && canDel) { <button type="button" class="btn btn-outline btn-sm" data-act="del" style="color:var(--debt);" (click)="delItem(r)">حذف</button> }
                      @if (r.source !== 'saved' && canAdd) { <button type="button" class="btn btn-outline btn-sm" data-act="promote" (click)="openItem(r, true)">حفظ كاقتراح</button> }
                    </div></td>
                  </tr>
                }
              </tbody>
            </table></div>
          }
        }
      }
    } @else if (!error()) { <p>جاري التحميل…</p> }

    @if (item; as e) {
      <div class="modal-overlay" id="sgItemForm">
        <div class="modal" style="max-width:560px;" (click)="$event.stopPropagation()">
          <div class="modal-header"><h3>{{ e.id ? 'تعديل اقتراح صنف' : 'إضافة اقتراح صنف للمورد' }}</h3><button type="button" class="modal-close" aria-label="إغلاق" (click)="item = null">×</button></div>
          <div class="modal-body">
          <p class="page-sub" style="margin-top:0;">الصنف والأكواد والوصف مربوطين مع بعض — هيظهروا في فاتورة/مرتجع هذا المورد فقط</p>
          <div class="form-grid g2">
            <div class="field" style="grid-column:1/-1;"><label>اسم الصنف</label><input id="li_desc" [(ngModel)]="e.desc" placeholder="اسم الصنف" /></div>
            <div class="field"><label>كود المورد</label><input id="li_supplierCode" [(ngModel)]="e.supplierCode" placeholder="كود عند المورد" /></div>
            <div class="field"><label>الكود الداخلي</label><input id="li_internalCode" [(ngModel)]="e.internalCode" placeholder="الكود الداخلي" /></div>
            <div class="field" style="grid-column:1/-1;"><label>وصف الصنف</label><input id="li_itemDescription" [(ngModel)]="e.itemDescription" placeholder="الوصف" /></div>
            <div class="field"><label>سعر الوحدة (اختياري)</label><input id="li_unitPrice" inputmode="decimal" dir="ltr" style="text-align:right;" [(ngModel)]="e.unitPrice" placeholder="0.00" /></div>
          </div>
          </div>
          <div class="modal-footer">
            <button type="button" class="btn btn-primary" id="li_save" [disabled]="busy()" (click)="saveItem()">حفظ</button>
          </div>
        </div>
      </div>
    }
    </div>
  `,
})
export class SuggestionsPage implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly session = inject(SessionService);
  private readonly ask = inject(AskService);
  private readonly toast = new LegacyToast();
  readonly d = signal<R>(null);
  readonly error = signal('');
  readonly busy = signal(false);
  tab: 'categories' | 'projects' | 'items' = 'categories';
  q = ''; newName = ''; supplierId = '';
  item: R = null;
  readonly canAdd = this.session.can('ledger.categories', 'add');
  readonly canEdit = this.session.can('ledger.categories', 'edit');
  readonly canDel = this.session.can('ledger.categories', 'delete');
  money = money; num = num;

  ngOnInit() { void this.load(); }
  setTab(t: 'categories' | 'projects' | 'items') { this.tab = t; this.q = ''; this.newName = ''; }
  projects() { const t = norm(this.q).split(/\s+/).filter(Boolean); return (this.d()?.projects ?? []).filter((p: R) => t.every((x) => norm(p.name).includes(x))); }
  items() { const t = norm(this.q).split(/\s+/).filter(Boolean); return (this.d()?.items ?? []).filter((r: R) => t.every((x) => norm([r.desc, r.supplierCode, r.internalCode, r.itemDescription].join(' ')).includes(x))); }
  supplierName() { return this.d()?.suppliers.find((s: R) => s.id === this.supplierId)?.name ?? 'المورد'; }

  private seq = 0;
  async load() {
    const my = ++this.seq; // رد متأخر من فلتر سابق مايكتبش فوق الأحدث
    this.error.set('');
    try { const res = await firstValueFrom(this.http.get<R>('/api/v1/suggestions', { params: this.supplierId ? new HttpParams().set('supplierId', this.supplierId) : undefined })); if (my === this.seq) this.d.set(res); }
    catch (err) { if (my === this.seq) this.error.set(errorMessage(err, 'تعذر تحميل الاقتراحات')); }
  }
  private async run(f: () => Promise<unknown>, ok: string) {
    this.busy.set(true);
    try { await f(); await this.load(); this.toast.show(ok); return true; }
    catch (err) { this.toast.show(errorMessage(err, 'تعذّر الحفظ')); return false; }
    finally { this.busy.set(false); }
  }
  async addCategory() {
    const name = this.newName.trim(); if (!name) { this.toast.show('اكتب اسم التصنيف'); return; }
    if (await this.run(() => firstValueFrom(this.http.post('/api/v1/suggestions/categories', { name })), 'تم إضافة التصنيف')) this.newName = '';
  }
  async delCategory(c: R) {
    const msg = c.count > 0 ? `هذا التصنيف مستخدم في ${c.count} فاتورة. هيتشال من قايمة الاقتراحات بس، والفواتير هتفضل عليه زي ما هي (وهيفضل ظاهر هنا طول ما فيه فواتير عليه). تكمل؟` : `هل تريد حذف تصنيف "${c.name}"؟`;
    if (!(await this.ask.confirm({ title: `حذف التصنيف «${c.name}»؟`, text: msg, ok: 'حذف', danger: true }))) return;
    await this.run(() => firstValueFrom(this.http.delete('/api/v1/suggestions/categories', { params: new HttpParams().set('name', c.name) })), 'تم حذف التصنيف');
  }
  async addProject() {
    const name = this.newName.trim(); if (!name) { this.toast.show('اكتب اسم المشروع'); return; }
    if (await this.run(() => firstValueFrom(this.http.post('/api/v1/suggestions/projects', { name })), 'تم إضافة المشروع')) this.newName = '';
  }
  async renameProject(p: R) {
    const to = await this.ask.prompt({ title: `تغيير اسم «${p.name}»`, text: p.count > 0 ? `في قايمة الاقتراحات بس. ${p.count} فاتورة هتفضل بالاسم القديم.` : undefined, ok: 'حفظ', input: { label: 'الاسم الجديد *', value: p.name } });
    if (to == null || !to.trim() || to.trim() === p.name) return;
    await this.run(() => firstValueFrom(this.http.patch('/api/v1/suggestions/projects', { from: p.name, to: to.trim() })), 'تم التعديل');
  }
  async delProject(p: R) {
    if (!(await this.ask.confirm({ title: `حذف المشروع «${p.name}»؟`, text: `من قايمة الاقتراحات بس.${p.count > 0 ? ` ${p.count} فاتورة عليه هتفضل زي ما هي.` : ''}`, ok: 'حذف', danger: true }))) return;
    await this.run(() => firstValueFrom(this.http.delete('/api/v1/suggestions/projects', { params: new HttpParams().set('name', p.name) })), 'تم الحذف');
  }
  openItem(r: R, promote = false) { this.item = r ? { ...r, id: promote ? null : r.id } : { id: null, desc: '', supplierCode: '', internalCode: '', itemDescription: '', unitPrice: '' }; }
  async saveItem() {
    const e = this.item; if (!e) return;
    if (!e.desc?.trim() && !e.supplierCode?.trim() && !e.internalCode?.trim()) { this.toast.show('اكتب اسم الصنف أو أحد الأكواد'); return; }
    const body = { supplierId: this.supplierId, desc: e.desc, supplierCode: e.supplierCode, internalCode: e.internalCode, itemDescription: e.itemDescription, unitPrice: String(e.unitPrice ?? '').replace(/[,٬]/g, '').trim() };
    const ok = await this.run(() => firstValueFrom(e.id ? this.http.patch(`/api/v1/suggestions/items/${e.id}`, body) : this.http.post('/api/v1/suggestions/items', body)), 'تم الحفظ');
    if (ok) this.item = null;
  }
  async delItem(r: R) {
    if (!(await this.ask.confirm({ title: `حذف الاقتراح «${r.desc || r.supplierCode || r.internalCode}»؟`, text: 'الفواتير القديمة مابتتأثرش.', ok: 'حذف', danger: true }))) return;
    await this.run(() => firstValueFrom(this.http.delete(`/api/v1/suggestions/items/${r.id}`)), 'تم الحذف');
  }
  async exportCats() {
    const cats = this.d()?.categories ?? [];
    try { await exportReport({ title: 'التصنيفات', sheet: 'التصنيفات', file: 'التصنيفات.xlsx', head: ['التصنيف', 'عدد الفواتير', 'الإجمالي'], rows: cats.map((c: R) => [c.name, c.count, xn(c.total)]), wide: [0] }); }
    catch (err) { this.error.set(errorMessage(err, 'تعذّر التصدير')); }
  }
}
