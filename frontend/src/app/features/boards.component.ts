import { Component, input } from '@angular/core';
import { RouterLink } from '@angular/router';

type Query = Record<string, string>;
/** وسم جوه الكارت: قسم أو شاشة فرعية. من غير `path` = نص بس */
export interface BoardChip { key: string; label: string; count?: number; path?: string; query?: Query }
export interface Board { key: string; icon: string; label: string; sub: string; path: string; query?: Query; id?: string | null; count?: number; unit?: string; chips?: BoardChip[]; chipsEmpty?: string }

/**
 * الشكل الواحد لكل لوحات الأقسام (الموارد البشرية و/section/* والصفحات الرئيسية): هيدر داكن بسطر وصف، وشبكة كروت.
 * الكارت كله بيفتح صفحته (رابط العنوان ممدود على الكارت)، والوسوم روابط لوحدها فوقه.
 * الكارت الداكن والنجمة من UiEnhancer.boards، والألوان في styles.scss («لوحات الأقسام»).
 */
@Component({
  selector: 'app-boards',
  imports: [RouterLink],
  styles: ':host { display: block; }',
  template: `
    <div class="page-header brd-head">
      <div>
        @if (back(); as b) { <a class="page-back" [routerLink]="b.path">→ {{ b.label }}</a> }
        <h2 class="page-title">{{ icon() }} {{ heading() }}</h2>
        <p class="page-sub">{{ sub() }}</p>
      </div>
      <ng-content select="[boardAction]" />
    </div>
    <ng-content />
    @if (boards(); as list) {
      @if (list.length) {
        <div class="hrh-grid" id="sectionBoards">
          @for (c of list; track c.key) {
            <div class="hrh-card" [attr.id]="c.id" [attr.data-board]="c.key">
              <div class="hrh-top">
                <span class="hrh-ico" aria-hidden="true">{{ c.icon }}</span>
                <div class="hrh-txt"><h3 class="hrh-lbl"><a class="hrh-link" [routerLink]="c.path" [queryParams]="c.query ?? null">{{ c.label }}</a></h3><div class="hrh-sub">{{ c.sub }}</div></div>
                @if (c.count !== undefined) { <div class="hrh-kpi"><b class="hrh-num">{{ num(c.count) }}</b>@if (c.unit) { <span class="hrh-unit">{{ c.unit }}</span> }</div> }
              </div>
              @if (c.chips?.length) {
                <div class="hrh-chips">
                  @for (x of c.chips; track x.key) {
                    @if (x.path) { <a class="hrh-chip" [attr.data-chip]="x.key" [routerLink]="x.path" [queryParams]="x.query ?? null">@if (x.count !== undefined) { <b>{{ num(x.count) }}</b> }{{ x.label }}</a> }
                    @else { <span class="hrh-chip hrh-more">{{ x.label }}</span> }
                  }
                </div>
              } @else if (c.chipsEmpty) { <div class="hrh-empty">{{ c.chipsEmpty }}</div> }
              <div class="hrh-go" aria-hidden="true">اضغط للدخول ←</div>
            </div>
          }
        </div>
      } @else { <p>مفيش صفحات متاحة لصلاحياتك.</p> }
    }`,
})
export class BoardsComponent {
  readonly icon = input('');
  readonly heading = input.required<string>();
  readonly sub = input('');
  readonly back = input<{ path: string; label: string } | null>(null);
  /** `null` = لسه بيحمّل */
  readonly boards = input<Board[] | null>(null);
  num(n: number) { return n.toLocaleString('en-US'); }
}
