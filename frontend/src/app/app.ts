import { Component, inject } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { AppUpdates } from './core/app-updates.service';

@Component({
  selector: 'app-root', imports: [RouterOutlet],
  template: `<router-outlet />
    @if (updates.ready()) {
      <div class="app-update" role="status"><span>فيه تحديث جديد للبرنامج. احفظ اللي بتكتبه الأول.</span><button type="button" (click)="updates.apply()">عرض التحديث</button><button type="button" class="quiet" (click)="updates.later()">بعدين</button></div>
    }`,
})
export class App {
  protected readonly updates = inject(AppUpdates);
  constructor() { this.updates.start(); }
}
