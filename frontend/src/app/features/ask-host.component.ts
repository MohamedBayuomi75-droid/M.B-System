import { Component, inject, linkedSignal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { AskService } from '../core/ask.service';
import { AskComponent } from './ask.component';

/** مكان واحد في الهيكل بيعرض أسئلة AskService */
@Component({
  selector: 'app-ask-host',
  imports: [AskComponent, FormsModule],
  template: `
    @if (ask.current(); as a) {
      @if (a.input; as f) {
        <div class="modal-overlay arc-modal" id="askBox" style="z-index:500000;" (keydown.escape)="a.done(null)">
          <form class="modal arc-narrow" role="dialog" aria-modal="true" [attr.aria-label]="a.title" (ngSubmit)="value().trim() && a.done(value())">
            <div class="modal-header"><h3>{{ a.title }}</h3><button type="button" class="modal-close" aria-label="إغلاق" (click)="a.done(null)">×</button></div>
            <div class="modal-body">
              @if (a.text) { <p id="askText" style="margin:0 0 12px;">{{ a.text }}</p> }
              <label>{{ f.label }}<input class="input" id="askInput" name="askInput" [type]="f.type ?? 'text'" [attr.dir]="f.ltr ? 'ltr' : null" [autocomplete]="f.type === 'password' ? 'new-password' : 'off'" [ngModel]="value()" (ngModelChange)="value.set($event)" /></label>
              @if (f.hint) { <p class="page-sub" style="margin:8px 0 0;">{{ f.hint }}</p> }
            </div>
            <div class="modal-footer"><button type="submit" class="btn btn-primary" id="askYes" [disabled]="!value().trim()">{{ a.ok ?? 'حفظ' }}</button></div>
          </form>
        </div>
      } @else {
        <app-ask [title]="a.title" [text]="a.text ?? ''" [ok]="a.ok ?? 'تأكيد'" [danger]="!!a.danger" (yes)="a.done('')" (no)="a.done(null)" />
      }
    }`,
})
export class AskHostComponent {
  readonly ask = inject(AskService);
  readonly value = linkedSignal(() => this.ask.current()?.input?.value ?? '');
}
