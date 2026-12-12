import { HttpClient } from '@angular/common/http';
import { Component, ElementRef, HostListener, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { errorMessage } from '../core/session.service';

interface Hit { id: string; name: string; code: string; sub: string }
interface Group { type: string; label: string; route: string; open: boolean; total: number; items: Hit[] }

/**
 * بحث شامل في الهيدر (عملاء، مشاريع، موردين، موظفين، مواقع). السيرفر هو اللي بيفلتر بالصلاحية ونطاق المشاريع؛
 * هنا بس عرض: بحث بعد توقف الكتابة، والضغط على نتيجة بيفتح صفحتها (المشاريع والموظفين بتفتح السجل نفسه).
 */
@Component({
  selector: 'app-global-search',
  template: `
    <div class="gs" role="search">
      <input id="gSearch" class="input gs-in" type="search" placeholder="🔍 بحث شامل…" autocomplete="off" aria-label="بحث شامل"
        [value]="q()" (input)="onInput($any($event.target).value)" (focus)="open.set(true)" (keydown.escape)="open.set(false)" />
      @if (open() && q().trim().length >= 2) {
        <div class="gs-pop" id="gsPop">
          @if (busy()) { <div class="gs-msg">بيدوّر…</div> }
          @else if (err()) { <div class="gs-msg gs-err">{{ err() }}</div> }
          @else if (!groups().length) { <div class="gs-msg" id="gsEmpty">مفيش نتايج</div> }
          @for (g of groups(); track g.type) {
            <div class="gs-grp" [attr.data-type]="g.type">
              <div class="gs-h">{{ g.label }} <span class="gs-n">({{ g.total }})</span></div>
              @for (h of g.items; track h.id) {
                <button type="button" class="gs-item" [attr.data-id]="h.id" (mousedown)="$event.preventDefault()" (click)="go(g, h)">
                  <b>{{ h.name }}</b>@if (h.code) { <span class="gs-c" dir="ltr">{{ h.code }}</span> }@if (h.sub) { <span class="gs-s">{{ h.sub }}</span> }
                </button>
              }
              @if (g.total > g.items.length) { <button type="button" class="gs-more" (mousedown)="$event.preventDefault()" (click)="goList(g)">كل النتايج في {{ g.label }}</button> }
            </div>
          }
        </div>
      }
    </div>`,
  styles: [`
    .gs { position: relative; }
    .gs-in { width: 190px; min-width: 120px; padding: 4px 10px; font-size: 12px; }
    .gs-pop { position: absolute; top: calc(100% + 4px); inset-inline-end: 0; z-index: 60; width: 320px; max-height: 60vh; overflow: auto; background: #fff; color: #222; border: 1px solid #c9ced6; border-radius: 8px; box-shadow: 0 8px 24px rgba(0,0,0,.18); padding: 4px 0; }
    .gs-msg { padding: 10px 12px; color: #667; font-size: 12px; } .gs-err { color: #b00020; }
    .gs-h { padding: 6px 12px 2px; font-size: 11px; font-weight: 700; color: #8a6d1d; } .gs-n { font-weight: 400; color: #889; }
    .gs-item, .gs-more { display: flex; gap: 8px; align-items: baseline; width: 100%; text-align: start; background: none; border: 0; padding: 6px 12px; cursor: pointer; font: inherit; font-size: 13px; color: inherit; }
    .gs-item:hover, .gs-more:hover { background: #f3efe2; }
    .gs-c, .gs-s { font-size: 11px; color: #778; } .gs-more { font-size: 11px; color: #8a6d1d; }
  `],
})
export class GlobalSearchComponent {
  private readonly http = inject(HttpClient);
  private readonly router = inject(Router);
  private readonly el = inject(ElementRef<HTMLElement>);
  readonly q = signal(''); readonly open = signal(false); readonly busy = signal(false); readonly err = signal('');
  readonly groups = signal<Group[]>([]);
  private timer: ReturnType<typeof setTimeout> | undefined; private seq = 0;

  @HostListener('document:click', ['$event']) outside(e: Event) { if (!this.el.nativeElement.contains(e.target as Node)) this.open.set(false); }

  onInput(v: string) {
    this.q.set(v); this.open.set(true); clearTimeout(this.timer);
    if (v.trim().length < 2) { this.groups.set([]); this.err.set(''); return; }
    this.busy.set(true);
    this.timer = setTimeout(() => void this.run(v.trim()), 300);
  }
  private async run(v: string) {
    const my = ++this.seq;
    try {
      const r = await firstValueFrom(this.http.get<{ groups: Group[] }>('/api/v1/search', { params: { q: v } }));
      if (my !== this.seq) return; this.groups.set(r.groups); this.err.set('');
    } catch (e) { if (my !== this.seq) return; this.groups.set([]); this.err.set(errorMessage(e, 'تعذر البحث')); }
    finally { if (my === this.seq) this.busy.set(false); }
  }
  go(g: Group, h: Hit) { this.open.set(false); void this.router.navigate([g.route], { queryParams: g.open ? { open: h.id } : {} }); }
  goList(g: Group) { this.open.set(false); void this.router.navigate([g.route]); }
}
