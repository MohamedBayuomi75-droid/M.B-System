import { Component, computed, input, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';

/** شريحة ضريبة معتمدة باسمها اللي اتسجّل في «الضرائب والاستقطاعات». النسبة من السيرفر، ومنها 0% للحالات المعفاة */
export interface TaxSlice { code: string; name: string; pct: string }
export const pctText = (p: string): string => String(Number(p));
export const sliceLabel = (s: TaxSlice): string => (new RegExp(`(^|[^\\d.])${pctText(s.pct).replace('.', '\\.')}\\s*[%٪]`).test(s.name) ? s.name : `${s.name} (${pctText(s.pct)}%)`);
/** الشريحة اللي تتعرض: المختارة طول ما نسبتها هي المكتوبة، وإلا الوحيدة اللي نسبتها كده، وإلا يدوي */
export function shownSlice(options: readonly TaxSlice[], picked: string, pct: string | null): string {
  const o = options.find((x) => x.code === picked);
  if (pct === null) return o ? o.code : '';
  if (!/^\d+(\.\d+)?$/.test(pct.trim())) return '';
  const same = options.filter((x) => Number(x.pct) === Number(pct));
  return o && same.includes(o) ? o.code : same.length === 1 ? same[0].code : '';
}

/** قايمة اختيار الشريحة. الاختيار بيملا خانة النسبة، والكتابة اليدوي في الخانة لسه متاحة */
@Component({
  selector: 'app-tax-slice',
  imports: [FormsModule],
  template: `<select class="input" [id]="inputId()" [attr.aria-label]="label()" [disabled]="!options().length" [ngModel]="value()" (ngModelChange)="choose($event)">
    <option value="">{{ options().length ? empty() : none() ?? 'مفيش شرائح معتمدة في التاريخ ده' }}</option>
    @for (s of options(); track s.code) { <option [value]="s.code">{{ text(s) }}</option> }
  </select>`,
})
export class TaxSliceComponent {
  readonly options = input<readonly TaxSlice[]>([]);
  readonly inputId = input.required<string>();
  readonly label = input.required<string>();
  readonly empty = input('إدخال يدوي');
  readonly none = input<string>();
  /** النسبة المكتوبة في المستند؛ null = المستند بيحفظ المبلغ مش النسبة */
  readonly pct = input<string | null>(null);
  readonly picked = output<TaxSlice>();
  private readonly code = signal('');
  readonly value = computed(() => shownSlice(this.options(), this.code(), this.pct()));
  text = sliceLabel;
  choose(code: string): void { this.code.set(code); const s = this.options().find((x) => x.code === code); if (s) this.picked.emit(s); }
}
