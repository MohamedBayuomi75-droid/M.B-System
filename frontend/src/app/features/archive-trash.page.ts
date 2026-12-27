import { HttpClient } from '@angular/common/http';
import { Component, inject, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { fmtDate } from '../core/legacy-format';
import { errorMessage } from '../core/session.service';
import { ArchiveDoc, DOCS_API, docsText } from './archive.shared';
import { LegacyToast } from './legacy-toast';

/** سلة المستندات: استرجاع بس. الرقم والإصدارات محفوظين، ومفيش حذف نهائي */
@Component({
  selector: 'app-archive-trash',
  imports: [FormsModule, RouterLink],
  template: `
    <div class="page arc" id="arcTrashPage">
      <div class="page-header"><div><a class="page-back" routerLink="/section/archive">→ الأرشيف</a><h2 class="page-title">🗑️ سلة المستندات</h2><p class="page-sub">المستند بيفضل محفوظ برقمه وكل إصداراته، والاسترجاع بيرجّعه مكانه</p></div></div>
      <div class="arc-search"><label class="arc-f arc-grow"><span>بحث</span><input type="search" class="input" id="trashQ" placeholder="رقم المستند أو اسمه أو صاحبه" [(ngModel)]="q" (ngModelChange)="soon()" /></label></div>
      @if (error()) { <div class="alert alert-danger" id="arcError">{{ error() }}</div> }
      @if (items(); as list) {
        <p class="arc-count" id="docCount">{{ count(list.length) }}</p>
        <div class="table-wrap"><table class="data-table" id="docTrashTable">
          <thead><tr><th>رقم المستند</th><th>المستند</th><th>تابع لـ</th><th>اتنقل يوم</th><th>بواسطة</th><th></th></tr></thead>
          <tbody>
            @for (x of list; track x.id) {
              <tr [attr.data-doc]="x.docNo"><td><span class="arc-no" dir="ltr">{{ x.docNo || '—' }}</span></td><td>{{ x.title || x.filename }}</td><td>{{ x.owner ? x.source + ' — ' + x.owner : x.source }}</td><td>{{ date(x.deletedAt) }}</td><td>{{ x.deletedBy || '—' }}</td>
                <td><button type="button" class="btn btn-primary btn-sm btn-doc-restore" [disabled]="busy()" (click)="restore(x)">استرجاع</button></td></tr>
            } @empty { <tr><td colspan="6" class="table-empty">{{ q ? 'مفيش مستندات مطابقة' : 'السلة فاضية' }}</td></tr> }
          </tbody>
        </table></div>
      } @else if (!error()) { <p>جاري التحميل…</p> }
    </div>`,
})
export class ArchiveTrashPage implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly toast = new LegacyToast();
  readonly items = signal<ArchiveDoc[] | null>(null); readonly error = signal(''); readonly busy = signal(false);
  q = ''; count = docsText;
  private seq = 0; private timer: ReturnType<typeof setTimeout> | undefined;
  ngOnInit() { void this.load(); }
  date(v: string | null) { return fmtDate(v ?? ''); }
  soon() { clearTimeout(this.timer); this.timer = setTimeout(() => void this.load(), 350); }
  async load() {
    const my = ++this.seq, q = this.q.trim();
    try { const r = await firstValueFrom(this.http.get<{ items: ArchiveDoc[] }>(`${DOCS_API}/trash`, { params: q ? { q } : {} })); if (my === this.seq) { this.error.set(''); this.items.set(r.items); } }
    catch (e) { if (my === this.seq) this.error.set(errorMessage(e, 'تعذر تحميل السلة')); }
  }
  async restore(x: ArchiveDoc) {
    this.busy.set(true);
    try { await firstValueFrom(this.http.post(`${DOCS_API}/${x.id}/restore`, {})); this.toast.show(`المستند ${x.docNo ?? ''} رجع مكانه`); await this.load(); }
    catch (e) { this.error.set(errorMessage(e, 'تعذر الاسترجاع')); } finally { this.busy.set(false); }
  }
}
