import { Component, HostListener, input, output } from '@angular/core';

/** سؤال تأكيد بشكل البرنامج بدل رسالة المتصفح. القرار بزرار بس: الضغط برة مابيقفلوش */
@Component({
  selector: 'app-ask',
  template: `
    <div class="modal-overlay arc-modal" id="askBox" style="z-index:500000;">
      <div class="modal arc-narrow app-confirm-modal" role="alertdialog" aria-modal="true" [attr.aria-label]="title()">
        <div class="modal-header app-confirm-head"><h3>{{ title() }}</h3></div>
        <div class="modal-body" id="askText">{{ text() }}</div>
        <div class="modal-footer">
          <button type="button" class="btn" id="askYes" [class.btn-danger]="danger()" [class.btn-primary]="!danger()" [disabled]="busy()" (click)="yes.emit()">{{ ok() }}</button>
          <button type="button" class="btn btn-outline" id="askNo" (click)="no.emit()">رجوع</button>
        </div>
      </div>
    </div>`,
})
export class AskComponent {
  readonly title = input.required<string>();
  readonly text = input('');
  readonly ok = input('تأكيد');
  readonly danger = input(false);
  readonly busy = input(false);
  readonly yes = output<void>();
  readonly no = output<void>();
  @HostListener('document:keydown.escape') esc() { this.no.emit(); }
}
