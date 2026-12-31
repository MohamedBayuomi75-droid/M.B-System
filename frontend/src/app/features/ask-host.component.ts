import { Component, computed, effect, inject, linkedSignal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { AskOptions, AskService } from '../core/ask.service';
import { AskComponent } from './ask.component';

type AskInput = NonNullable<AskOptions['input']>;

/** مكان واحد في الهيكل بيعرض أسئلة AskService */
@Component({
  selector: 'app-ask-host',
  imports: [AskComponent, FormsModule],
  template: `
    @if (ask.current(); as a) {
      @if (a.input; as f) {
        <div class="modal-overlay arc-modal" id="askBox" style="z-index:500000;" (keydown.escape)="a.done(null)">
          <form class="modal arc-narrow" role="dialog" aria-modal="true" [attr.aria-label]="a.title" (ngSubmit)="valid() && a.done(value())">
            <div class="modal-header"><h3>{{ a.title }}</h3><button type="button" class="modal-close" aria-label="إغلاق" (click)="a.done(null)">×</button></div>
            <div class="modal-body">
              @if (a.text) { <p id="askText" style="margin:0 0 12px;">{{ a.text }}</p> }
              @if (f.lines) { <label style="display:block;">{{ label(f) }}<textarea class="input" style="display:block;width:100%;" id="askInput" name="askInput" [rows]="f.lines" [ngModel]="value()" (ngModelChange)="value.set($event)"></textarea></label> }
              @else { <label>{{ label(f) }}<input class="input" id="askInput" name="askInput" [type]="f.type ?? 'text'" [attr.dir]="f.ltr ? 'ltr' : null" [autocomplete]="f.type === 'password' ? 'new-password' : 'off'" [ngModel]="value()" (ngModelChange)="value.set($event)" /></label> }
              @if (f.hint ?? minHint(f); as h) { <p class="page-sub" style="margin:8px 0 0;">{{ h }}</p> }
            </div>
            <div class="modal-footer"><button type="submit" class="btn" id="askYes" [class.btn-danger]="!!a.danger" [class.btn-primary]="!a.danger" [disabled]="!valid()">{{ a.ok ?? 'حفظ' }}</button></div>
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
  /** المؤشر في الخانة أول ما النافذة تفتح، زي رسالة المتصفح */
  private readonly focus = effect(() => { if (this.ask.current()?.input) setTimeout(() => document.getElementById('askInput')?.focus()); });
  /** الإلزامي لازم يوصل لأقل عدد حروف؛ الاختياري فاضي أو مكتوب */
  readonly valid = computed(() => { const f = this.ask.current()?.input, n = this.value().trim().length; return !!f && ((!!f.optional && !n) || n >= (f.min ?? 1)); });
  label = (f: AskInput) => (f.optional ? `${f.label} (اختياري)` : /\*\s*$/.test(f.label) ? f.label : `${f.label} *`);
  minHint = (f: AskInput) => ((f.min ?? 1) > 1 ? `${f.min} حروف على الأقل` : '');
}
