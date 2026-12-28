import { HttpClient } from '@angular/common/http';
import { Component, inject, OnInit, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { firstValueFrom } from 'rxjs';
import { errorMessage } from '../core/session.service';
import { DayPipe } from '../core/display.pipes';

type P = any; // eslint-disable-line @typescript-eslint/no-explicit-any

/** 🔁 التفويض (زي النموذج): حد يعتمد ويوزّع مكانك وإنت غايب. السيرفر هو اللي بيفرض الصلاحية. */
@Component({
  selector: 'app-delegation-card',
  imports: [FormsModule, DayPipe],
  template: `
    @if (data(); as d) {
      <section class="dg" id="dashDelegation">
        <h3>🔁 التفويض</h3>
        <p>حد يعتمد ويوزّع مواعيد قسمك مكانك وإنت غايب. مقدّم الطلب مايعتمدش طلبه.</p>
        @for (x of d.items; track x.from) {
          <div class="dg-row" [attr.data-from]="x.from">
            <span><b>{{ x.to === d.me ? 'إنت' : x.toName }}</b> مكان <b>{{ x.from === d.me ? 'إنت' : x.fromName }}</b> · من {{ x.since }} لحد {{ x.until | day }}@if (!x.active) { (لسه ما بدأش) }</span>
            @if (d.admin || x.from === d.me) { <button type="button" class="btn btn-outline btn-sm" data-cancel (click)="save(x.from, '')">إلغاء التفويض</button> }
          </div>
        } @empty { <p>مفيش تفويض ساري.</p> }
        <form (ngSubmit)="save(from || d.me, to)">
          @if (d.admin) { <label>عن<select class="input" name="from" [(ngModel)]="from" (ngModelChange)="to = ''"><option value="">أنا</option>@for (u of d.users; track u.id) { @if (u.id !== d.me) { <option [value]="u.id">{{ u.name }}</option> } }</select></label> }
          <label>المفوَّض<select class="input" name="to" [(ngModel)]="to" required><option value="">اختار</option>@for (u of d.users; track u.id) { @if (u.id !== (from || d.me) && (!from || u.id !== d.me)) { <option [value]="u.id">{{ u.name }}</option> } }</select></label>
          <label>من<input class="input" type="date" name="since" [(ngModel)]="since" [min]="d.today"></label>
          <label>لحد<input class="input" type="date" name="until" [(ngModel)]="until" [min]="d.today"></label>
          <button type="submit" class="btn btn-primary btn-sm" data-delegate [disabled]="busy() || !to || !until">فوّض</button>
        </form>
        @if (error()) { <div class="alert alert-danger">{{ error() }}</div> }
      </section>
    }`,
  styles: [`
    .dg { display: block; background: #fff; border: 1px solid #e6dfd3; border-radius: 12px; padding: 14px 16px; margin-bottom: 16px; }
    .dg h3 { margin: 0 0 4px; font-size: 15px; } .dg p { margin: 0 0 8px; font-size: 13px; color: #7a6f62; }
    .dg-row { display: flex; flex-wrap: wrap; gap: 10px; justify-content: space-between; align-items: center; background: #fbeade; border-radius: 10px; padding: 8px 12px; margin-bottom: 8px; }
    .dg form { display: flex; flex-wrap: wrap; gap: 10px; align-items: end; }
    .dg label { display: grid; gap: 4px; font-size: 13px; margin: 0; min-width: 160px; }
    .dg .input { margin: 0; }
  `],
})
export class DelegationCardComponent implements OnInit {
  private readonly http = inject(HttpClient);
  readonly changed = output<void>();
  readonly data = signal<P>(null);
  readonly busy = signal(false);
  readonly error = signal('');
  from = ''; to = ''; since = ''; until = '';
  async ngOnInit() {
    try { this.data.set(await firstValueFrom(this.http.get<P>('/api/v1/delegations'))); } catch { /* من غير الكارت */ }
  }
  async save(fromUserId: string, toUserId: string) {
    this.busy.set(true); this.error.set('');
    try {
      this.data.set(await firstValueFrom(this.http.put<P>('/api/v1/delegations', { fromUserId, toUserId, ...(toUserId ? { since: this.since || undefined, until: this.until } : {}) })));
      this.to = ''; this.since = ''; this.until = ''; this.changed.emit();
    } catch (e) { this.error.set(errorMessage(e, 'تعذر حفظ التفويض')); }
    finally { this.busy.set(false); }
  }
}
