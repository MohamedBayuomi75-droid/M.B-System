import { HttpClient } from '@angular/common/http';
import { Component, inject, input, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { firstValueFrom } from 'rxjs';
import { errorMessage, SessionService } from '../core/session.service';
import { AttachmentsPanelComponent } from './attachments-panel.component';

type P = any; // eslint-disable-line @typescript-eslint/no-explicit-any

/** «خلصت» بملاحظة وإثبات، وتأكيد أو إرجاع من اللي كلّف. الأزرار حسب اللي السيرفر سمح بيه */
@Component({
  selector: 'app-task-claim',
  imports: [FormsModule, AttachmentsPanelComponent],
  template: `
    @if (t(); as x) {
      @if (x.returned && !x.claim && !x.done) { <small class="tc-back">↩ رجعت: {{ x.returned }}</small> }
      @if (x.claim && !x.done) { <small class="tc-wait">⏳ مستنية تأكيد — {{ x.claim.by }}: {{ x.claim.note }}</small> }
      @if (x.claim && x.done) { <small>اتعمل: {{ x.claim.note }}</small> }
      @if (x.needProof && !x.done && !x.claim) { <small>📎 محتاجة صورة أو مستند</small> }
      <span class="tc-btns">
        @if (x.canClaim) { <button type="button" class="btn btn-primary btn-sm" data-claim (click)="toggle('claim')">خلصت</button> }
        @if (x.canManage && x.claim && !x.done) {
          <button type="button" class="btn btn-primary btn-sm" data-confirm [disabled]="busy()" (click)="send({ done: true })">✓ تأكيد</button>
          <button type="button" class="btn btn-outline btn-sm" data-return (click)="toggle('return')">↩ رجّع</button>
        }
        @if (x.claim || x.needProof) { <button type="button" class="btn btn-outline btn-sm" data-proof (click)="toggle('proof')">📎 الإثبات</button> }
      </span>
      @if (mode() === 'claim' || mode() === 'proof') { <app-attachments collection="dailyTasks" [recordId]="x.id" [canEdit]="mode() === 'claim'" /> }
      @if (mode() === 'claim' || mode() === 'return') {
        <span class="tc-form">
          <input class="input" [attr.aria-label]="mode() === 'claim' ? 'عملت إيه' : 'سبب الإرجاع'" [placeholder]="mode() === 'claim' ? 'اكتب إنت عملت إيه' : 'ليه بترجّعها'" maxlength="1000" [(ngModel)]="note">
          <button type="button" class="btn btn-primary btn-sm" data-send [disabled]="busy()" (click)="send(mode() === 'claim' ? { claim: true, note: note } : { done: false, note: note })">إرسال</button>
        </span>
      }
      @if (error()) { <small class="tc-back">{{ error() }}</small> }
    }`,
  styles: [`
    :host { display: block; }
    small { display: block; font-size: 12px; color: #7a6f62; } .tc-wait { color: #734500; } .tc-back { color: #8e2626; }
    .tc-btns { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 4px; } .tc-btns:empty { display: none; }
    .tc-form { display: flex; gap: 6px; margin-top: 6px; } .tc-form input { flex: 1; min-width: 0; margin: 0; }
  `],
})
export class TaskClaimComponent {
  private readonly http = inject(HttpClient);
  readonly t = input.required<P>();
  readonly changed = output<void>();
  readonly mode = signal('');
  readonly busy = signal(false);
  readonly error = signal('');
  note = '';
  toggle(m: string) { this.mode.set(this.mode() === m ? '' : m); this.error.set(''); this.note = ''; }
  async send(body: P) {
    this.busy.set(true); this.error.set('');
    try {
      await firstValueFrom(this.http.patch(`/api/v1/my-tasks/${this.t().id}`, { rev: this.t().rev, ...body }));
      this.mode.set(''); this.changed.emit();
    } catch (e) { this.error.set(errorMessage(e, 'تعذر تعديل المهمة')); }
    finally { this.busy.set(false); }
  }
}
