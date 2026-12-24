import { backStep } from '../core/back-step';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Component, inject, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { fmtDate } from '../core/legacy-format';
import { errorMessage } from '../core/session.service';
import { AttachmentsPanelComponent } from './attachments-panel.component';
import { LegacyToast } from './legacy-toast';

/* eslint-disable @typescript-eslint/no-explicit-any */
type R = any;

/**
 * أرشيف المخازن وأرشيف الحسابات (D3) — «محرك الأرشيف الموحّد» من نسخة سطح المكتب بشكل ERP: لوحات ← مجلدات (بطاقات + بحث) ← ملفات المجلد
 * بإصداراتها، وسلة بالاسترجاع بس (من غير حذف نهائي). المجلدات التلقائية (المخازن والأصناف) من بيانات النظام وبتتفعّل أول ما تتفتح.
 * الصفحة واحدة والأرشيف من بيانات المسار (`hub`): warehouses | accounts. الصلاحية والبيانات من `/api/v1/archive-hub/:hub` على السيرفر.
 */
@Component({
  selector: 'app-archive-hub',
  imports: [FormsModule, AttachmentsPanelComponent],
  template: `
    <div class="page" id="ahPage">
      @if (error()) { <div class="alert alert-danger" id="ahError">{{ error() }}</div> }
      @if (ov(); as o) {
        <div style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:10px;margin-bottom:12px;">
          <div>
            <h2 class="page-title" style="margin:{{ level() === 'boards' ? 0 : 10 }}px 0 0;">🗂️ {{ o.title }}</h2>
            <p class="page-sub" style="margin:2px 0 0;">{{ o.sub }}</p>
          </div>
        </div>

        @if (level() === 'boards') {
          <div class="cat-grid" id="ahBoards">
            @for (b of o.boards; track b.id) {
              <div class="cat-card" [attr.data-board]="b.id" tabindex="0" role="button" (click)="step.push(() => openBoard(b))" (keydown.enter)="openBoard(b)">
                <div class="cname">{{ b.icon }} {{ b.label }}</div>
                <div class="cinfo"><span>📁 {{ b.folders }} مجلد</span><span>📎 {{ b.files }} ملف</span></div>
              </div>
            }
            <div class="cat-card" id="ahTrashCard" tabindex="0" role="button" (click)="step.push(() => openTrash())" (keydown.enter)="openTrash()">
              <div class="cname">🗑️ السلة</div>
              <div class="cinfo"><span>{{ o.trash }} مجلد محذوف</span></div>
            </div>
          </div>
        }

        @if (level() === 'folders' && board(); as b) {
          <div class="filters-bar" style="margin-bottom:10px;">
            <h3 style="margin:0;flex:0 0 auto;">{{ b.icon }} {{ b.label }}</h3>
            <input type="search" id="ahSearch" class="input" placeholder="بحث بالاسم أو الكود…" [(ngModel)]="q" (ngModelChange)="loadFolders()" style="min-width:200px;flex:1;" />
            @if (o.can.edit && !b.auto) { <button type="button" class="btn btn-primary btn-sm" id="ahNew" (click)="newFolder()">+ مجلد جديد</button> }
          </div>
          @if (creating()) {
            <div class="card" style="padding:12px;margin-bottom:12px;" id="ahCreate">
              <div class="filters-bar">
                <input class="input" id="ahNewName" placeholder="اسم المجلد" [(ngModel)]="newName" (keyup.enter)="createFolder()" style="min-width:200px;flex:1;" />
                <input class="input" id="ahNewCode" placeholder="كود (اختياري)" [(ngModel)]="newCode" style="max-width:160px;" />
                <button type="button" class="btn btn-primary btn-sm" id="ahCreateSave" (click)="createFolder()">حفظ</button>
                <button type="button" class="btn btn-outline btn-sm" (click)="creating.set(false)">إلغاء</button>
              </div>
            </div>
          }
          @if (b.auto && o.can.edit) { <p class="page-sub" style="margin:0 0 8px;">المجلدات هنا من بيانات النظام — افتح أي مجلد وأرفق ملفاته.</p> }
          <div class="cat-grid" id="ahFolders">
            @for (f of folders(); track f.key) {
              <div class="cat-card" [attr.data-folder]="f.key" tabindex="0" role="button" (click)="step.push(() => openFolder(f))" (keydown.enter)="openFolder(f)">
                <div class="cname">📁 {{ f.name }}</div>
                <div class="cinfo"><span>{{ f.code || '—' }}</span><span>📎 {{ f.files }}</span></div>
              </div>
            } @empty { <div class="table-empty">{{ q ? 'لا مجلدات مطابقة' : 'لا مجلدات بعد' }}</div> }
          </div>
        }

        @if (level() === 'folder' && folder(); as f) {
          <div class="card" style="padding:14px;" id="ahFolder">
            <div style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:8px;align-items:center;">
              <div><div style="font-weight:800;font-size:16px;">📁 {{ f.name }}</div><div style="color:var(--ink-soft);font-size:12.5px;">{{ f.code || 'بدون كود' }}@if (f.auto) { · مجلد تلقائي من بيانات النظام }</div></div>
              @if (o.can.edit) {
                <div class="btn-row">
                  @if (!f.auto) { <button type="button" class="btn btn-outline btn-sm" id="ahRename" (click)="rename(f)">إعادة تسمية</button> }
                  <button type="button" class="btn btn-outline btn-sm" id="ahTrash" (click)="trashIt(f)">🗑️ نقل للسلة</button>
                </div>
              }
            </div>
            <div style="margin-top:12px;"><app-attachments [collection]="f.collection" [recordId]="f.id" [canEdit]="o.can.edit" /></div>
          </div>
        }

        @if (level() === 'trash') {
          <h3 style="margin:0 0 8px;">🗑️ السلة ({{ trash()?.total ?? 0 }})</h3>
          <p class="page-sub" style="margin:0 0 10px;">المجلد المنقول للسلة بيحتفظ بكل ملفاته، والاسترجاع بيرجّعه زي ما كان. مفيش حذف نهائي من هنا.</p>
          <div class="table-wrap"><table class="data-table" id="ahTrashTable">
            <thead><tr><th>المجلد</th><th>اللوحة</th><th>الملفات</th><th>اتحذف</th><th>بواسطة</th><th></th></tr></thead>
            <tbody>
              @for (t of trash()?.list ?? []; track t.id) {
                <tr [attr.data-trash]="t.id"><td>{{ t.name }}</td><td>{{ t.boardLabel }}</td><td>{{ t.files }}</td><td>{{ fmtDate(t.deletedAt) }}</td><td>{{ t.deletedBy || '—' }}</td>
                  <td>@if (o.can.edit) { <button type="button" class="btn btn-primary btn-sm btn-ah-restore" (click)="restore(t)">استرجاع</button> }</td></tr>
              } @empty { <tr><td colspan="6" class="table-empty">السلة فاضية</td></tr> }
            </tbody>
          </table></div>
        }
      } @else if (!error()) { <p>جاري التحميل…</p> }
    </div>`,
})
export class ArchiveHubPage implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly route = inject(ActivatedRoute);
  private readonly toast = new LegacyToast();
  readonly hub = String(this.route.snapshot.data['hub'] || 'warehouses');
  private readonly api = `/api/v1/archive-hub/${this.hub}`;
  readonly ov = signal<R>(null);
  readonly level = signal<'boards' | 'folders' | 'folder' | 'trash'>('boards');
  readonly board = signal<R>(null);
  readonly folders = signal<R[]>([]);
  readonly folder = signal<R>(null);
  readonly step = backStep(() => ({ level: this.level(), board: this.board(), folderId: this.folder()?.id ?? '' }), (s) => {
    this.board.set(s.board); void this.loadOverview();
    if (s.level === 'folder') void this.openFolder({ id: s.folderId });
    else if (s.level === 'trash') void this.openTrash();
    else { this.level.set(s.level); if (s.level === 'folders') void this.loadFolders(); }
  });
  readonly trash = signal<R>(null);
  readonly error = signal('');
  readonly creating = signal(false);
  q = ''; newName = ''; newCode = '';
  fmtDate = fmtDate;

  ngOnInit() { void this.loadOverview(); if (this.step.saved()) dispatchEvent(new PopStateEvent('popstate', { state: history.state })); }
  private async guard<T>(f: () => Promise<T>, msg: string, live = () => true): Promise<T | undefined> {
    try { this.error.set(''); return await f(); } catch (e) { if (live()) this.error.set(errorMessage(e, msg)); return undefined; }
  }
  async loadOverview() { const o = await this.guard(() => firstValueFrom(this.http.get<R>(this.api)), 'تعذر تحميل الأرشيف'); if (o) this.ov.set(o); }
  async openBoard(b: R) { this.board.set(b); this.q = ''; this.creating.set(false); this.level.set('folders'); await this.loadFolders(); }
  private seq = 0;
  async loadFolders() {
    const my = ++this.seq, live = () => my === this.seq; // رد متأخر من فلتر سابق مايكتبش فوق الأحدث
    let p = new HttpParams(); if (this.q) p = p.set('q', this.q);
    const r = await this.guard(() => firstValueFrom(this.http.get<R>(`${this.api}/boards/${this.board().id}`, { params: p })), 'تعذر تحميل المجلدات', live);
    if (r && live()) this.folders.set(r.folders);
  }
  /** المجلد التلقائي ملوش سجل لحد أول فتح: بنفعّله (idempotent) وبعدين نعرضه */
  async openFolder(f: R) {
    const d = await this.guard(async () => f.id ? firstValueFrom(this.http.get<R>(`${this.api}/folders/${f.id}`))
      : firstValueFrom(this.http.post<R>(`${this.api}/folders`, { board: this.board().id, autoKey: f.autoKey })), 'تعذر فتح المجلد');
    if (d) { this.folder.set(d); this.level.set('folder'); }
  }
  newFolder() { this.newName = ''; this.newCode = ''; this.creating.set(true); }
  async createFolder() {
    const d = await this.guard(() => firstValueFrom(this.http.post<R>(`${this.api}/folders`, { board: this.board().id, name: this.newName, code: this.newCode })), 'تعذر إنشاء المجلد');
    if (!d) return;
    this.creating.set(false); this.toast.show(`تم إنشاء «${d.name}»`); await this.loadFolders();
  }
  async rename(f: R) {
    const name = window.prompt('الاسم الجديد للمجلد', f.name)?.trim();
    if (!name || name === f.name) return;
    const d = await this.guard(() => firstValueFrom(this.http.patch<R>(`${this.api}/folders/${f.id}`, { name, code: f.code })), 'تعذر إعادة التسمية');
    if (d) { this.folder.set(d); this.toast.show('تم تعديل الاسم'); }
  }
  async trashIt(f: R) {
    if (!window.confirm(`نقل «${f.name}» للسلة؟ ملفاته هتفضل محفوظة وتقدر ترجّعه.`)) return;
    const r = await this.guard(() => firstValueFrom(this.http.delete<R>(`${this.api}/folders/${f.id}`)), 'تعذر النقل للسلة');
    if (!r) return;
    this.toast.show(`اتنقل «${f.name}» للسلة`); void this.loadOverview(); if (this.level() === 'folder') history.back(); else await this.loadFolders(); // المجلد اتشال: رجوع خطوة للمجلدات
  }
  async openTrash() { const t = await this.guard(() => firstValueFrom(this.http.get<R>(`${this.api}/trash`)), 'تعذر تحميل السلة'); if (t) { this.trash.set(t); this.level.set('trash'); } }
  async restore(t: R) {
    const r = await this.guard(() => firstValueFrom(this.http.post<R>(`${this.api}/trash/${t.id}/restore`, {})), 'تعذر الاسترجاع');
    if (!r) return;
    this.toast.show(`تم استرجاع «${t.name}» مع ملفاته`); void this.loadOverview(); await this.openTrash();
  }
}
