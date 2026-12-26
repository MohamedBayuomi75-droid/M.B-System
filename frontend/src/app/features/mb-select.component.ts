import { Component, computed, ElementRef, forwardRef, HostListener, inject, input, signal, viewChild } from '@angular/core';
import { ControlValueAccessor, NG_VALUE_ACCESSOR } from '@angular/forms';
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
        <div class="mbs-pnl">
          @if (searchable()) { <div class="mbs-sb"><input #q type="text" autocomplete="off" placeholder="بحث..." [value]="query()" (input)="onQuery($event)" aria-label="بحث في الخيارات"></div> }
          <div class="mbs-lst" role="listbox">
            @for (o of shown(); track o.value; let i = $index) {
              @if (o.group && o.group !== shown()[i - 1]?.group) { <div class="mbs-grp" role="presentation">{{ o.group }}</div> }
              <div class="mbs-opt" role="option" [attr.aria-selected]="isOn(o)" [class.hi]="i === hi()" [class.so]="isOn(o)" (mousemove)="hi.set(i)" (click)="choose(o)">
                @if (o.avatar) { <span class="mbs-av">{{ o.avatar }}</span> } @else if (o.dot) { <span class="mbs-dot" [style.background]="o.dot"></span> }
                <span class="mbs-ot">{{ o.label }}@if (o.sub) { <small>{{ o.sub }}</small> }</span>
                @if (o.count !== undefined && o.count !== null) { <span class="mbs-cn">{{ o.count }}</span> }
                @if (isOn(o)) { <i class="mbs-ck" aria-hidden="true">✓</i> }
              </div>
            } @empty { <div class="mbs-none">مفيش نتائج</div> }
          </div>
        </div>
      }
    </div>`,
  styles: [`
    :host { display: block; position: relative; min-width: 150px; }
    .mbs { position: relative; }
    .mbs-tr { width: 100%; display: flex; align-items: center; gap: 8px; min-height: 38px; padding: 6px 16px; border: 1px solid #c4b58d; border-radius: 999px; background: #fff; color: #2b2620; font: inherit; font-weight: 600; cursor: pointer; text-align: start; transition: border-color .4s cubic-bezier(.4, 0, .2, 1), box-shadow .4s cubic-bezier(.4, 0, .2, 1), background-color .4s cubic-bezier(.4, 0, .2, 1); }
    .mbs-tr:hover:not(:disabled) { border-color: #b08a2e; background: #f3ecd8; }
    .mbs.open .mbs-tr, .mbs-tr:focus-visible { outline: 0; border-color: #b08a2e; box-shadow: 0 0 0 3px rgba(176, 138, 46, .18); background: #fff; }
    .mbs-tr:disabled { background: #ebe1c8; cursor: not-allowed; color: #6b6555; }
    .mbs-v { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .mbs-ph { color: #6b6555; font-weight: 500; }
    .mbs-chv { flex: none; width: 8px; height: 8px; border-inline-end: 2px solid #8f6d12; border-bottom: 2px solid #8f6d12; transform: translateY(-2px) rotate(45deg); transition: transform .5s cubic-bezier(.22, .61, .36, 1); }
    .mbs.open .mbs-chv { transform: translateY(2px) rotate(225deg); }
    .mbs-pnl { position: absolute; top: calc(100% + 6px); inset-inline: 0; min-width: 190px; z-index: 60; background: #fff; border: 1px solid #d8cdaf; border-radius: 22px; box-shadow: 0 14px 34px rgba(43, 38, 32, .16); padding: 6px; animation: mbsIn .4s cubic-bezier(.4, 0, .2, 1) both; }
    @keyframes mbsIn { from { opacity: 0; } }
    .mbs-sb { margin: 2px 2px 6px; }
    .mbs-sb input { width: 100%; box-sizing: border-box; height: 34px; padding: 0 14px; border: 1px solid #d8cdaf; border-radius: 999px; background: #f6f1e4; color: #2b2620; font: inherit; }
    .mbs-sb input:focus { outline: 0; border-color: #b08a2e; }
    .mbs-lst { max-height: 220px; overflow: auto; }
    .mbs-opt { display: flex; align-items: center; gap: 9px; padding: 8px 16px; border-radius: 999px; cursor: pointer; font-size: 13px; font-weight: 600; transition: background .35s cubic-bezier(.4, 0, .2, 1); }
    .mbs-grp { padding: 8px 14px 2px; font-size: 11.5px; font-weight: 700; color: #8f6d12; }
    .mbs-opt.hi { background: #f3ecd8; }
    .mbs-opt.so { background: #f5ebc8; font-weight: 700; }
    .mbs-ot { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; }
    .mbs-ot small { display: block; font-size: 11px; color: #6b6555; font-weight: 400; }
    .mbs-cn { font-size: 11px; color: #6b6555; background: #f3ecd8; border-radius: 999px; padding: 0 8px; }
    .mbs-ck { color: #8f6d12; font-style: normal; }
    .mbs-av { flex: none; width: 24px; height: 24px; border-radius: 50%; background: #f5ebc8; color: #8f6d12; font-size: 10.5px; font-weight: 700; display: inline-flex; align-items: center; justify-content: center; margin-inline-end: 6px; vertical-align: middle; }
    .mbs-dot { flex: none; display: inline-block; width: 9px; height: 9px; border-radius: 50%; margin-inline-end: 8px; }
    .mbs-chips { display: flex; flex-wrap: wrap; gap: 5px; white-space: normal; }
    .mbs-chip { display: inline-flex; align-items: center; gap: 4px; background: #f5ebc8; color: #8f6d12; border-radius: 999px; padding: 2px 6px 2px 12px; font-size: 12px; font-weight: 700; }
    .mbs-chip i { font-style: normal; cursor: pointer; font-size: 11px; border-radius: 999px; padding: 0 3px; }
    .mbs-chip i:hover { background: rgba(176, 138, 46, .3); }
    .mbs-none { padding: 12px; text-align: center; color: #6b6555; font-size: 12px; }
    @media (prefers-reduced-motion: reduce) { .mbs-pnl { animation: none; } .mbs-tr, .mbs-opt, .mbs-chv { transition: none; } }
  `],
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
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly searchable = computed(() => this.search() || this.options().length > 5);
  readonly current = computed(() => this.options().find((o) => o.value === this.value()) ?? null);
  readonly shown = computed(() => { const q = searchKey(this.query()); return q ? this.options().filter((o) => searchKey(`${o.label} ${o.sub ?? ''}`).includes(q)) : this.options(); });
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
    setTimeout(() => this.q()?.nativeElement.focus(), 30);
  }
  private close() { this.open.set(false); this.onTouched(); }
  onQuery(e: Event) { this.query.set((e.target as HTMLInputElement).value); this.hi.set(0); }
  choose(o: MbOption) {
    if (this.multiple()) { const next = this.values().includes(o.value) ? this.values().filter((x) => x !== o.value) : [...this.values(), o.value]; this.values.set(next); this.onChange(next); return; } // القائمة تفضل مفتوحة للاختيار المتعدد
    this.value.set(o.value); this.onChange(o.value); this.close(); this.host.nativeElement.querySelector<HTMLElement>('.mbs-tr')?.focus();
  }
  remove(o: MbOption, e: Event) { e.stopPropagation(); const next = this.values().filter((x) => x !== o.value); this.values.set(next); this.onChange(next); }
  onKey(e: KeyboardEvent) {
    const n = this.shown().length;
    if (!this.open()) { if (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ') { if (e.target instanceof HTMLButtonElement) { this.openPanel(); e.preventDefault(); } } return; }
    if (e.key === 'ArrowDown') { this.hi.set(Math.min(n - 1, this.hi() + 1)); e.preventDefault(); }
    else if (e.key === 'ArrowUp') { this.hi.set(Math.max(0, this.hi() - 1)); e.preventDefault(); }
    else if (e.key === 'Enter') { const o = this.shown()[this.hi()]; if (o) this.choose(o); e.preventDefault(); }
    else if (e.key === 'Escape') { this.close(); this.host.nativeElement.querySelector<HTMLElement>('.mbs-tr')?.focus(); e.stopPropagation(); }
  }
  @HostListener('document:click', ['$event']) outside(e: Event) { if (this.open() && !this.host.nativeElement.contains(e.target as Node)) this.close(); }
}
