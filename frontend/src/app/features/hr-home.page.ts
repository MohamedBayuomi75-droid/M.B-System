import { HttpClient } from '@angular/common/http';
import { Component, inject, OnInit, signal } from '@angular/core';
import { Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { PAGE_ROUTES } from '../core/page-routes';
import { errorMessage } from '../core/session.service';

/* eslint-disable @typescript-eslint/no-explicit-any */
type R = any;

/**
 * لوحات الموارد البشرية (hrHome) — 13م.4أ، DEC-0156 م-2، بنفس شكل boards.js (renderHrHomePage): كارت لكل صفحة بعدد سجلاتها،
 * وكروت الأشخاص والمعدات بعدد النشطين وأول 4 أقسام بالعدد و«+N أقسام» و«بدون قسم». الضغط على الكارت بيفتح الصفحة، وعلى القسم
 * بيفتح الصفحة على القسم ده (`?dept=`). الأعداد من `/api/v1/hr-home` (كارت لكل مجموعة المستخدم يقدر يقراها، في نطاق مشاريعه).
 */
@Component({
  selector: 'app-hr-home',
  template: `
    <div class="page hr-home" id="hrHome">
      <div class="fc-head"><div><h2 class="page-title" style="margin:0;">👥 لوحات الموارد البشرية</h2><p class="page-sub" style="margin:4px 0 0;">اضغط أي لوحة للدخول — ولوحات الأقسام جواها</p></div></div>
      @if (error()) { <div class="alert alert-danger" id="hrhError">{{ error() }}</div> }
      @if (cards(); as cs) {
        <div class="hrh-grid">
          @for (c of cs; track c.page) {
            <div class="hrh-card" role="button" tabindex="0" [attr.data-hrh-page]="c.page" (click)="open(c.page)" (keydown.enter)="open(c.page)">
              <div class="hrh-top"><span class="hrh-ico">{{ c.icon }}</span><div><div class="hrh-lbl">{{ c.label }}</div><div class="hrh-sub">{{ c.sub }}</div></div><b class="hrh-num">{{ c.count }}</b></div>
              @if (c.depts; as dp) {
                <div class="hrh-chips">
                  @for (x of dp.top; track x.id) { <span class="hrh-chip" [attr.data-hrh-dept]="x.id" (click)="open(c.page, x.id, $event)"><b>{{ x.count }}</b> {{ x.name }}</span> }
                  @if (dp.more) { <span class="hrh-chip hrh-more">+{{ dp.more }} أقسام</span> }
                  @if (dp.none) { <span class="hrh-chip" data-hrh-dept="__none__" (click)="open(c.page, '__none__', $event)"><b>{{ dp.none }}</b> بدون قسم</span> }
                  @if (!dp.top.length && !dp.none) { <span class="hrh-empty">لا أقسام بعد</span> }
                </div>
              }
              <div class="hrh-go">اضغط للدخول ←</div>
            </div>
          }
        </div>
      } @else if (!error()) { <p>جاري التحميل…</p> }
    </div>
  `,
})
export class HrHomePage implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly router = inject(Router);
  readonly cards = signal<R[] | null>(null); readonly error = signal('');

  async ngOnInit() {
    try { this.cards.set((await firstValueFrom(this.http.get<R>('/api/v1/hr-home'))).cards.filter((c: R) => c['page'] !== 'equipment')); /* المعدات بقت قسم لوحدها */ }
    catch (e) { this.error.set(errorMessage(e, 'تعذر تحميل اللوحات')); }
  }
  /** الصفحة الجديدة لو اتنقلت (جدول التوجيه)، وإلا الواجهة القديمة */
  open(page: string, dept?: string, ev?: Event) {
    ev?.stopPropagation();
    const a = PAGE_ROUTES.find((p) => p.key === page && p.target === 'angular' && !p.pilot);
    if (a?.path) void this.router.navigate([a.path], dept !== undefined ? { queryParams: { dept } } : {});
  }
}
