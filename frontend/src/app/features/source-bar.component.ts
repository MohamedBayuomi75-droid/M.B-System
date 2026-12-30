import { Component, input, output } from '@angular/core';
import { formatMoney } from '../core/money';

export interface SourceSum { source: string; label: string; count: number; sum: string }

/** الرقم متقسّم بمصدره: زرار لكل مستند رحّل على الدفتر بعدد سطوره وصافيها، والضغط عليه بيعرض سطوره بس */
@Component({
  selector: 'app-source-bar',
  styles: [`
    .src-bar { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; margin-bottom: 10px; font-size: 12.5px; }
    .src-bar .btn { white-space: normal; text-align: start; }
    .src-bar strong { margin-inline-start: 6px; }
  `],
  template: `
    @if (sources().length) {
      <div class="src-bar" role="group" aria-label="مصدر الأرقام">
        <span>المصدر:</span>
        <button type="button" class="btn btn-sm" data-src="" [class.btn-primary]="!picked()" [class.btn-outline]="!!picked()" [attr.aria-pressed]="!picked()" (click)="pick.emit('')">الكل</button>
        @for (s of sources(); track s.source) {
          <button type="button" class="btn btn-sm" [attr.data-src]="s.source" [class.btn-primary]="picked() === s.source" [class.btn-outline]="picked() !== s.source" [attr.aria-pressed]="picked() === s.source" (click)="pick.emit(s.source)">{{ s.label }} ({{ s.count }})<strong>{{ fmt()(s.sum) }}</strong></button>
        }
      </div>
    }`,
})
export class SourceBarComponent {
  readonly sources = input<SourceSum[]>([]);
  readonly picked = input('');
  readonly fmt = input<(v: string) => string>(formatMoney);
  readonly pick = output<string>();
}
