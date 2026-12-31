import { HttpClient } from '@angular/common/http';
import { Component, inject, OnInit, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { PAGE_ROUTES } from '../core/page-routes';
import { errorMessage } from '../core/session.service';
import { NavService } from '../core/nav.service';
import { BOARD_LOOK, SECTION_LOOK } from './board-look';
import { Board, BoardChip, BoardsComponent } from './boards.component';

interface HrCard { page: string; icon: string; label: string; count: number; sub: string; depts: { top: { id: string; name: string; count: number }[]; more: number; none: number } | null }

/**
 * لوحات الموارد البشرية (hrHome) — 13م.4أ، DEC-0156 م-2: كارت لكل صفحة بعدد سجلاتها، وكروت الأشخاص بعدد النشطين وأول 4 أقسام
 * بالعدد و«+N أقسام» و«بدون قسم». الضغط على الكارت بيفتح الصفحة، وعلى القسم بيفتح الصفحة على القسم ده (`?dept=`).
 * الأعداد من `/api/v1/hr-home` (كارت لكل مجموعة المستخدم يقدر يقراها، في نطاق مشاريعه).
 */
@Component({
  selector: 'app-hr-home',
  imports: [BoardsComponent],
  template: `
    <div class="page hr-home" id="hrHome">
      <app-boards [icon]="look[0]" heading="لوحات الموارد البشرية" [sub]="look[1]" [boards]="cards()">
        @if (error()) { <div class="alert alert-danger" id="hrhError">{{ error() }}</div> } @else if (!cards()) { <p>جاري التحميل…</p> }
      </app-boards>
    </div>
  `,
})
export class HrHomePage implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly nav = inject(NavService);
  readonly look = SECTION_LOOK['hr'];
  /** «الوظائف» جنب الأقسام: صفحة ويب من غير كارت في أعداد السيرفر */
  private jobs(): Board[] { return this.nav.visible('departments') ? [{ key: 'departments', id: 'navJobTitles', icon: BOARD_LOOK['/job-titles'][0], label: 'الوظائف', sub: BOARD_LOOK['/job-titles'][1], path: '/job-titles' }] : []; }
  readonly cards = signal<Board[] | null>(null); readonly error = signal('');

  async ngOnInit() {
    try { this.cards.set([...(await firstValueFrom(this.http.get<{ cards: HrCard[] }>('/api/v1/hr-home'))).cards.filter((c) => c.page !== 'equipment' /* المعدات بقت قسم لوحدها */).flatMap((c) => this.board(c)), ...this.jobs()]); }
    catch (e) { this.error.set(errorMessage(e, 'تعذر تحميل اللوحات')); }
  }
  private board(c: HrCard): Board[] {
    const path = PAGE_ROUTES.find((p) => p.key === c.page && p.target === 'angular' && !p.pilot)?.path;
    if (!path) return [];
    const dp = c.depts;
    const chips: BoardChip[] = dp ? [
      ...dp.top.map((x) => ({ key: x.id, label: x.name, count: x.count, path, query: { dept: x.id } })),
      ...(dp.more ? [{ key: '__more__', label: `+${dp.more} أقسام` }] : []),
      ...(dp.none ? [{ key: '__none__', label: 'بدون قسم', count: dp.none, path, query: { dept: '__none__' } }] : []),
    ] : [];
    // «17 نشط» تحت 17 تكرار: لو كلهم نشطين يكفي «نشط»
    return [{ key: c.page, icon: c.icon, label: c.label, sub: BOARD_LOOK[c.page]?.[1] ?? '', path, count: c.count, unit: c.sub === `${c.count} نشط` ? 'نشط' : c.sub, chips, chipsEmpty: dp ? 'لا أقسام بعد' : undefined }];
  }
}
