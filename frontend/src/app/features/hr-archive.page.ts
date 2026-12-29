import { backStep } from '../core/back-step';
import { ActivatedRoute } from '@angular/router';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Component, inject, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { firstValueFrom } from 'rxjs';
import { fmtDate } from '../core/legacy-format';
import { errorMessage } from '../core/session.service';
import { AttachmentsPanelComponent } from './attachments-panel.component';
import { LegacyToast } from './legacy-toast';

/* eslint-disable @typescript-eslint/no-explicit-any */
type R = any;
type Level = 'people' | 'folder' | 'trash';

/**
 * أرشيف الموارد البشرية (archive) — 13م.4د، DEC-0156 م-2، بنفس مستويات pages-archive.js: تبويبات الأنواع (ومعاها سلة المهملات) وتحتها أقسام النوع
 * ← مجلدات الأشخاص (بحث بالاسم/الكود) ← المجلد (ملفاته القديمة + المرفقات الجديدة بإصدارات)، وسلة المهملات (استرجاع بس، مفيش حذف نهائي).
 * البيانات من `/api/v1/hr-archive` (نفس السجلات: الكيان ومستنداته وarchiveTrash).
 */
@Component({
  selector: 'app-hr-archive',
  imports: [FormsModule, AttachmentsPanelComponent],
  template: `
    <div class="page" id="hrArchivePage">
      @if (error()) { <div class="alert alert-danger" id="arError">{{ error() }}</div> }

      <div style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:10px;margin-bottom:14px;">
        <div><h2 class="page-title" style="margin:0;">أرشيف الموارد البشرية</h2><p class="page-sub" style="margin:4px 0 0;">مجلد لكل شخص ومعدة ومشروع بكل مرفقاته</p></div>
      </div>
      <div class="board-grid tk-tabs arch-kind-boards" role="tablist" aria-label="الفئات">
        @if (kinds(); as k) {
          @for (b of k.kinds; track b.id) {
            <button type="button" role="tab" class="board-card arch-kind-board" [class.on]="level() !== 'trash' && b.id === kind()" [attr.aria-selected]="level() !== 'trash' && b.id === kind()" [attr.data-arch-kind]="b.id" (click)="step.push(() => openKind(b.id))">
              <div class="board-card-title">{{ b.label }}</div><div class="board-card-meta"><span>{{ b.people }} مجلد</span><span>{{ b.files }} مرفق</span></div>
            </button>
          }
          <button type="button" role="tab" class="board-card arch-kind-board" [class.on]="level() === 'trash'" [attr.aria-selected]="level() === 'trash'" id="btnArchOpenTrash" data-arch-special="trash" (click)="step.push(() => openTrash())">
            <div class="board-card-title">سلة المهملات</div><div class="board-card-meta"><span>{{ k.trash }} عنصر</span></div>
          </button>
        }
      </div>
      @if (level() !== 'trash' && sections(); as s) {
        <div class="board-grid tk-secs" role="tablist" aria-label="الأقسام">
          <button type="button" role="tab" class="board-card arch-sec-board" [class.on]="section() === ''" [attr.aria-selected]="section() === ''" data-arch-sec="" (click)="step.push(() => openSection(''))"><span class="board-card-title">الكل</span><span class="board-card-meta">{{ s.all.count }} مجلد</span></button>
          <button type="button" role="tab" class="board-card arch-sec-board" [class.on]="section() === '__none__'" [attr.aria-selected]="section() === '__none__'" data-arch-sec="__none__" (click)="step.push(() => openSection('__none__'))"><span class="board-card-title">بدون قسم</span><span class="board-card-meta">{{ s.none.count }} مجلد</span></button>
          @for (x of s.sections; track x.id) {
            <button type="button" role="tab" class="board-card arch-sec-board" [class.on]="section() === x.id" [attr.aria-selected]="section() === x.id" [attr.data-arch-sec]="x.id" (click)="step.push(() => openSection(x.id))"><span class="board-card-title">{{ x.name }}</span><span class="board-card-meta">{{ x.count }} مجلد</span></button>
          }
        </div>
      }

      @if (level() === 'people') {
        @if (people(); as p) {
          <div class="filters-bar" style="display:flex;gap:8px;margin-bottom:12px;flex-wrap:wrap;">
            <input type="search" id="archQ" class="input" placeholder="بحث بالاسم أو الكود..." [(ngModel)]="q" (keydown.enter)="loadPeople()" (input)="loadPeopleSoon()" style="min-width:200px;flex:1;" />
          </div>
          <div class="board-grid arch-folder-boards" style="margin-top:4px;">
            @for (x of p.folders; track x.id) {
              <div class="board-card arch-folder-card" [attr.data-folder]="x.id">
                <div class="board-card-icon" style="font-size:42px;line-height:1;margin-bottom:8px;">🗂️</div>
                <div class="board-card-title">{{ x.name }}</div>
                <div class="board-card-meta" style="justify-content:center;flex-wrap:wrap;gap:6px;"><span>{{ x.code || '—' }}</span>@if (x.dept) { <span>{{ x.dept }}</span> }</div>
                <div class="board-card-amt" style="margin-top:8px;">{{ x.files }} مرفق</div>
                <div style="margin-top:10px;display:flex;justify-content:center;"><button type="button" class="btn btn-primary btn-sm btn-arch-open-folder" [attr.data-key]="p.kind + '::' + x.id" (click)="step.push(() => openFolder(x.id))">فتح</button></div>
              </div>
            } @empty { <div style="grid-column:1/-1;text-align:center;color:var(--ink-soft);padding:36px;">لا مجلدات في هذا القسم</div> }
          </div>
        } @else if (!error()) { <p>جاري التحميل…</p> }
      }

      @if (level() === 'folder') {
        @if (folder(); as f) {
          <h3 class="section-title" id="archFolderTitle" style="margin:0 0 12px;">{{ f.name }} · {{ f.code || '—' }} · {{ f.kindLabel }}</h3>
          <div class="table-wrap"><table class="data-table" id="archFilesTable">
            <thead><tr><th>اسم الملف (من سطح المكتب)</th><th>المصدر</th><th>تاريخ الإضافة</th></tr></thead>
            <tbody>
              @for (a of f.legacy; track $index) { <tr><td>{{ a.name }}</td><td>{{ a.source }}</td><td>{{ fmtDate(a.date) }}</td></tr> }
              @empty { <tr><td colspan="3" style="text-align:center;color:var(--ink-soft);padding:20px;">مفيش ملفات قديمة</td></tr> }
            </tbody>
          </table></div>
          <p class="muted" style="font-size:12px;margin:6px 0 12px;">الملفات القديمة دي متخزّنة على جهاز سطح المكتب، وبتتفتح من نسخته. المرفقات الجديدة تحت بتتخزّن على السيرفر بإصدارات.</p>
          <div id="archNewFiles"><app-attachments [collection]="f.collection" [recordId]="f.id" [canEdit]="!!f.can.edit" /></div>
        } @else if (!error()) { <p>جاري التحميل…</p> }
      }

      @if (level() === 'trash') {
        @if (trash(); as t) {
          <div class="table-wrap"><table class="data-table" id="archTrashTable">
            <thead><tr><th>النوع</th><th>الكود</th><th>الاسم</th><th>القسم السابق</th><th>المرفقات</th><th>تاريخ الحذف</th><th></th></tr></thead>
            <tbody>
              @for (x of t.list; track x.id) {
                <tr [attr.data-trash]="x.id">
                  <td>{{ x.kindLabel }}</td><td>{{ x.code || '—' }}</td><td><strong>{{ x.name || '—' }}</strong></td><td>{{ x.sectionName || '—' }}</td><td>{{ x.files }}</td><td>{{ fmtDate(x.deletedAt) }}</td>
                  <td style="white-space:nowrap;">
                    <button type="button" class="btn btn-primary btn-sm btn-arch-restore" [attr.data-id]="x.id" [disabled]="!t.can.edit || busy()" (click)="restore(x)">استرجاع</button>
                  </td>
                </tr>
              } @empty { <tr><td colspan="7" style="text-align:center;color:var(--ink-soft);padding:28px;">سلة المهملات فارغة</td></tr> }
            </tbody>
          </table></div>
        } @else if (!error()) { <p>جاري التحميل…</p> }
      }
    </div>`,
})
export class HrArchivePage implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly toast = new LegacyToast();
  readonly level = signal<Level>('people');
  private folderId = '';
  readonly step = backStep(() => ({ level: this.level(), kind: this.kind(), section: this.section(), folderId: this.folderId }), (s) => {
    if (s.kind !== this.kind()) { this.kind.set(s.kind); void this.loadSections(); }
    this.section.set(s.section);
    if (s.level === 'people') { this.level.set('people'); this.folder.set(null); void this.loadPeople(); }
    else if (s.level === 'folder') void this.openFolder(s.folderId);
    else void this.openTrash();
  });
  readonly kinds = signal<R>(null); readonly sections = signal<R>(null); readonly people = signal<R>(null); readonly folder = signal<R>(null); readonly trash = signal<R>(null);
  readonly error = signal(''); readonly busy = signal(false);
  readonly kind = signal(''); readonly section = signal(''); q = '';
  fmtDate = fmtDate;
  private timer: ReturnType<typeof setTimeout> | undefined;

  private readonly openAt = inject(ActivatedRoute).snapshot.queryParamMap.get('view');
  ngOnInit() {
    void this.loadKinds(true);
    const saved = this.step.saved();
    if (saved) dispatchEvent(new PopStateEvent('popstate', { state: history.state }));
    else if (this.openAt === 'trash') void this.openTrash();
  }
  private async get<T>(url: string, params?: HttpParams, live = () => true): Promise<T | null> {
    this.error.set('');
    try { return await firstValueFrom(this.http.get<T>(url, { params })); } catch (e) { if (live()) this.error.set(errorMessage(e, 'تعذر التحميل')); return null; }
  }
  async loadKinds(open = false) { const k: R = await this.get('/api/v1/hr-archive'); if (k) this.kinds.set(k); if (open && !this.kind() && this.level() === 'people' && k?.kinds?.length) await this.openKind(k.kinds[0].id); }
  private secSeq = 0; private seq = 0;
  async openKind(k: string) {
    if (k !== this.kind()) { this.sections.set(null); this.people.set(null); }
    this.kind.set(k); this.section.set(''); this.q = ''; this.folder.set(null); this.level.set('people');
    await Promise.all([this.loadSections(), this.loadPeople()]);
  }
  private async loadSections() {
    const my = ++this.secSeq, live = () => my === this.secSeq; // رد متأخر من نوع سابق مايكتبش فوق الأحدث
    if (this.kind() === 'project') { this.sections.set(null); return; } // المشاريع من غير أقسام
    const d = await this.get('/api/v1/hr-archive/sections', new HttpParams().set('kind', this.kind()), live);
    if (live()) this.sections.set(d);
  }
  async openSection(s: string) { this.section.set(s); this.q = ''; this.folder.set(null); this.level.set('people'); await this.loadPeople(); }
  async loadPeople() {
    const my = ++this.seq, live = () => my === this.seq; // رد متأخر من فلتر سابق مايكتبش فوق الأحدث
    const d = await this.get('/api/v1/hr-archive/people', new HttpParams().set('kind', this.kind()).set('section', this.section()).set('q', this.q), live);
    if (live()) this.people.set(d);
  }
  loadPeopleSoon() { clearTimeout(this.timer); this.timer = setTimeout(() => void this.loadPeople(), 250); }
  async openFolder(id: string) { this.folderId = id; this.folder.set(null); this.level.set('folder'); this.folder.set(await this.get(`/api/v1/hr-archive/folder/${this.kind()}/${encodeURIComponent(id)}`)); }
  async openTrash() { this.trash.set(null); this.level.set('trash'); this.trash.set(await this.get('/api/v1/hr-archive/trash')); }
  async restore(x: R) {
    this.busy.set(true);
    try { await firstValueFrom(this.http.post(`/api/v1/hr-archive/trash/${x.id}/restore`, {})); this.toast.show(`تم استرجاع «${x.name}» مع المرفقات`); this.trash.set(await this.get('/api/v1/hr-archive/trash')); void this.loadKinds(); }
    catch (e) { this.toast.show(errorMessage(e, 'تعذّر الاسترجاع')); }
    finally { this.busy.set(false); }
  }
}
