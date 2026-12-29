import { Component, computed, inject, input } from '@angular/core';
import { DomSanitizer, SafeHtml } from '@angular/platform-browser';
import { RouterLink } from '@angular/router';
import { boardArt, BoardArt } from './board-art';

type Query = Record<string, string>;
/** وسم جوه الكارت: قسم أو شاشة فرعية. من غير `path` = نص بس */
export interface BoardChip { key: string; label: string; count?: number; path?: string; query?: Query }
/** `icon` بتظهر مكان الرسمة لو الصفحة لسه مالهاش رسمة، و`art` اسم رسمة صريح (board-art.ts) */
export interface Board { key: string; icon: string; art?: string; label: string; sub: string; path: string; query?: Query; id?: string | null; count?: number; unit?: string; chips?: BoardChip[]; chipsEmpty?: string }

/**
 * الشكل الواحد لكل لوحات الأقسام (الموارد البشرية و/section/* والصفحات الرئيسية): هيدر داكن بسطر وصف، وشبكة كروت برسمة لكل صفحة.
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
    @if (cards(); as list) {
      @if (list.length) {
        <div class="hrh-grid" id="sectionBoards">
          @for (c of list; track c.b.key) {
            <div class="hrh-card" [attr.id]="c.b.id" [attr.data-board]="c.b.key">
              @if (c.art; as p) { <div class="hrh-pic" [attr.data-tone]="p.tone" aria-hidden="true" [innerHTML]="p.svg"></div> }
              @else { <div class="hrh-pic" aria-hidden="true">{{ c.b.icon }}</div> }
              <div class="hrh-top">
                <div class="hrh-txt"><h3 class="hrh-lbl"><a class="hrh-link" [routerLink]="c.b.path" [queryParams]="c.b.query ?? null">{{ c.b.label }}</a></h3><div class="hrh-sub">{{ c.b.sub }}</div></div>
                @if (c.b.count !== undefined) { <div class="hrh-kpi"><b class="hrh-num">{{ num(c.b.count) }}</b>@if (c.b.unit) { <span class="hrh-unit">{{ c.b.unit }}</span> }</div> }
              </div>
              @if (c.b.chips?.length) {
                <div class="hrh-chips">
                  @for (x of c.b.chips; track x.key) {
                    @if (x.path) { <a class="hrh-chip" [attr.data-chip]="x.key" [routerLink]="x.path" [queryParams]="x.query ?? null">@if (x.count !== undefined) { <b>{{ num(x.count) }}</b> }{{ x.label }}</a> }
                    @else { <span class="hrh-chip hrh-more">{{ x.label }}</span> }
                  }
                </div>
              } @else if (c.b.chipsEmpty) { <div class="hrh-empty">{{ c.b.chipsEmpty }}</div> }
            </div>
          }
        </div>
      } @else { <p>مفيش صفحات متاحة لصلاحياتك.</p> }
    }`,
})
export class BoardsComponent {
  private readonly dom = inject(DomSanitizer);
  readonly icon = input('');
  readonly heading = input.required<string>();
  readonly sub = input('');
  readonly back = input<{ path: string; label: string } | null>(null);
  /** `null` = لسه بيحمّل */
  readonly boards = input<Board[] | null>(null);
  /** نفس الرسمة بترجع نفس القيمة، فتحديث الأعداد ما بيعيدش رسمها */
  private readonly drawn = new Map<BoardArt, { tone: string; svg: SafeHtml }>();
  readonly cards = computed(() => this.boards()?.map((b) => ({ b, art: this.draw(boardArt(b)) })) ?? null);
  private draw(a: BoardArt | undefined) {
    if (!a) return null;
    let d = this.drawn.get(a);
    if (!d) this.drawn.set(a, (d = { tone: a.tone, svg: this.dom.bypassSecurityTrustHtml(a.svg) })); // نص ثابت من board-art.ts، مفيش فيه أي بيانات مستخدم
    return d;
  }
  num(n: number) { return n.toLocaleString('en-US'); }
}
