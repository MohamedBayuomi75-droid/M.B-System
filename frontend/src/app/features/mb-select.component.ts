import { Component, computed, effect, ElementRef, forwardRef, HostListener, inject, input, signal, viewChild } from '@angular/core';
import { ControlValueAccessor, NG_VALUE_ACCESSOR } from '@angular/forms';
import { dockPanel, revealIn } from '../core/drop-panel';
import { searchKey } from '../core/search-key';

export interface MbOption { value: string; label: string; count?: number | string; sub?: string; avatar?: string; dot?: string; group?: string }

/**
 * قائمة منسدلة موحّدة (شكل بس): بتشتغل مع [(ngModel)] زي الـ select، وبتدّي بحث لو الخيارات أكتر من 5،
 * وتنقل بالأسهم، وعدّاد جنب الخيار. الـ input المخفي (inputId) بيحمل القيمة عشان الاختبارات والـ label-for.
 */
@Component({
  selector: 'mb-select',
  providers: [{ provide: NG_VALUE_ACCESSOR, useExisting: forwardRef(() => MbSelectComponent), multi: true }],
  template: `
    <div class="mbs" [class.open]="open()" (keydown)="onKey($event)">
      <button type="button" class="mbs-tr" role="combobox" aria-haspopup="listbox" [attr.aria-expanded]="open()" [attr.aria-label]="ariaLabel()" [disabled]="disabled()" (click)="toggle()">
        @if (multiple()) {
          <span class="mbs-v mbs-chips">@for (o of picked(); track o.value) { <span class="mbs-chip">{{ o.label }}<i role="button" tabindex="0" [attr.aria-label]="'إزالة ' + o.label" (click)="remove(o, $event)" (keydown.enter)="remove(o, $event)">✕</i></span> } @empty { <span class="mbs-ph">{{ placeholder() }}</span> }</span>
        } @else {
          <span class="mbs-v" [class.mbs-ph]="!current()">@if (current(); as c) { @if (c.avatar) { <span class="mbs-av">{{ c.avatar }}</span> } @else if (c.dot) { <span class="mbs-dot" [style.background]="c.dot"></span> } }{{ current()?.label ?? placeholder() }}</span>
        }
        <i class="mbs-chv" aria-hidden="true"></i>
      </button>
      <input type="hidden" [attr.id]="inputId() || null" [value]="hiddenValue()">
      @if (open()) {
        <div class="mbs-pnl" #pnl>
          @if (searchable()) { <div class="mbs-sb"><input #q type="text" autocomplete="off" placeholder="بحث..." [value]="query()" (input)="onQuery($event)" aria-label="بحث في الخيارات"></div> }
          <div class="mbs-lst" role="listbox" (mousedown)="$event.preventDefault()">
            @for (o of shown(); track o.value; let i = $index) {
              @if (o.group && o.group !== shown()[i - 1]?.group) { <div class="mbs-grp" role="presentation">{{ o.group }}</div> }
              <div class="mbs-opt" role="option" [attr.aria-selected]="isOn(o)" [class.hi]="i === hi()" [class.so]="isOn(o)" (mousemove)="hi.set(i)" (click)="choose(o)">
                @if (multiple()) { <i class="mbs-box" [class.on]="isOn(o)" aria-hidden="true"></i> }
                @if (o.avatar) { <span class="mbs-av">{{ o.avatar }}</span> } @else if (o.dot) { <span class="mbs-dot" [style.background]="o.dot"></span> }
                <span class="mbs-ot">{{ o.label }}@if (o.sub) { <small>{{ o.sub }}</small> }</span>
                @if (o.count !== undefined && o.count !== null) { <span class="mbs-cn">{{ o.count }}</span> }
                @if (isOn(o) && !multiple()) { <i class="mbs-ck" aria-hidden="true">✓</i> }
              </div>
            } @empty { <div class="mbs-none">مفيش نتائج</div> }
          </div>
        </div>
      }
    </div>`,
  styles: [':host { display: block; min-width: 150px; }'], // باقي الشكل مشترك مع كل القوايم في styles.scss
})
export class MbSelectComponent implements ControlValueAccessor {
  readonly options = input<MbOption[]>([]);
  readonly placeholder = input('اختر...');
  readonly inputId = input('');
  readonly ariaLabel = input<string | null>(null);
  readonly multiple = input(false);
  /** البحث يظهر مهما كان عدد الخيارات */
  readonly search = input(false);
  readonly value = signal('');
  /** الاختيار المتعدد: القيم المختارة (الـ ngModel بيستلم/بيرجّع مصفوفة نصوص) */
  readonly values = signal<string[]>([]);
  readonly picked = computed(() => this.options().filter((o) => this.values().includes(o.value)));
  readonly hiddenValue = computed(() => (this.multiple() ? this.values().join(',') : this.value()));
  isOn(o: MbOption) { return this.multiple() ? this.values().includes(o.value) : o.value === this.value(); }
  readonly disabled = signal(false);
  readonly open = signal(false);
  readonly query = signal('');
  readonly hi = signal(0);
  private readonly q = viewChild<ElementRef<HTMLInputElement>>('q');
  private readonly pnl = viewChild<ElementRef<HTMLElement>>('pnl');
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly searchable = computed(() => this.search() || this.options().length > 5);
  readonly current = computed(() => this.options().find((o) => o.value === this.value()) ?? null);
  readonly shown = computed(() => { const q = searchKey(this.query()); return q ? this.options().filter((o) => searchKey(`${o.label} ${o.sub ?? ''}`).includes(q)) : this.options(); });
  constructor() {
    effect((onCleanup) => {
      const p = this.pnl()?.nativeElement, tr = this.host.nativeElement.querySelector<HTMLElement>('.mbs-tr');
      if (!p || !tr) return;
      onCleanup(dockPanel(p, tr, () => this.close()));
      revealIn(p.querySelector('.mbs-opt.hi'));
      this.q()?.nativeElement.focus({ preventScroll: true });
    });
  }
  private onChange: (v: string | string[]) => void = () => {};
  private onTouched: () => void = () => {};

  writeValue(v: unknown) {
    if (this.multiple()) this.values.set(Array.isArray(v) ? v.map(String) : []);
    else this.value.set(v === null || v === undefined ? '' : String(v));
  }
  registerOnChange(fn: (v: string | string[]) => void) { this.onChange = fn; }
  registerOnTouched(fn: () => void) { this.onTouched = fn; }
  setDisabledState(d: boolean) { this.disabled.set(d); }

  toggle() { this.open() ? this.close() : this.openPanel(); }
  private openPanel() {
    this.query.set('');
    this.hi.set(Math.max(0, this.options().findIndex((o) => o.value === this.value())));
    this.open.set(true);
  }
  private close() { this.open.set(false); this.onTouched(); }
  onQuery(e: Event) { this.query.set((e.target as HTMLInputElement).value); this.hi.set(0); }
  choose(o: MbOption) {
    if (this.multiple()) { const next = this.values().includes(o.value) ? this.values().filter((x) => x !== o.value) : [...this.values(), o.value]; this.values.set(next); this.onChange(next); return; } // القائمة تفضل مفتوحة للاختيار المتعدد
    this.value.set(o.value); this.onChange(o.value); this.close(); this.host.nativeElement.querySelector<HTMLElement>('.mbs-tr')?.focus();
  }
  remove(o: MbOption, e: Event) { e.stopPropagation(); const next = this.values().filter((x) => x !== o.value); this.values.set(next); this.onChange(next); }
  private move(i: number) { this.hi.set(i); revealIn(this.pnl()?.nativeElement.querySelectorAll('.mbs-opt')[i]); }
  onKey(e: KeyboardEvent) {
    const n = this.shown().length;
    if (!this.open()) { if (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ') { if (e.target instanceof HTMLButtonElement) { this.openPanel(); e.preventDefault(); } } return; }
    if (e.key === 'ArrowDown') { this.move(Math.min(n - 1, this.hi() + 1)); e.preventDefault(); }
    else if (e.key === 'ArrowUp') { this.move(Math.max(0, this.hi() - 1)); e.preventDefault(); }
    else if (e.key === 'Enter') { const o = this.shown()[this.hi()]; if (o) this.choose(o); e.preventDefault(); }
    else if (e.key === 'Tab') this.close();
    else if (e.key === 'Escape') { this.close(); this.host.nativeElement.querySelector<HTMLElement>('.mbs-tr')?.focus(); e.stopPropagation(); }
  }
  @HostListener('document:click', ['$event']) outside(e: Event) { if (this.open() && !this.host.nativeElement.contains(e.target as Node)) this.close(); }
}
