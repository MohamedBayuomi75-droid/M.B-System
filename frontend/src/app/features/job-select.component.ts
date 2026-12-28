import { HttpClient } from '@angular/common/http';
import { Component, computed, inject, input, OnInit, output, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';

export interface JobTitle { kind: string; name: string; active: boolean; used: number }

/** اختيار الوظيفة من القايمة (قرار 2026-12-13). القيمة الحالية بتفضل ظاهرة حتى لو موقوفة أو مش في القايمة */
@Component({
  selector: 'mb-job-select',
  imports: [RouterLink],
  template: `
    <select class="input" [id]="selectId()" (change)="valueChange.emit($any($event.target).value)">
      <option value="" [selected]="!current()">— اختر الوظيفة —</option>
      @for (n of options(); track n) { <option [value]="n" [selected]="n === current()">{{ n }}</option> }
    </select>
    @if (canAdd()) { <a class="mbj" routerLink="/job-titles">⚙️ إدارة الوظائف</a> }
  `,
  styles: [':host { display: block; position: relative; width: 100%; } select { width: 100%; } .mbj { position: absolute; inset-inline-end: 0; bottom: calc(100% + 4px); font-size: 12px; font-weight: 600; line-height: 1.4; white-space: nowrap; }'],
})
export class JobSelectComponent implements OnInit {
  private readonly http = inject(HttpClient);
  readonly kind = input.required<string>();
  readonly selectId = input.required<string>();
  readonly value = input<unknown>('');
  readonly valueChange = output<string>();
  private readonly jobs = signal<JobTitle[]>([]);
  readonly canAdd = signal(false);
  readonly current = computed(() => String(this.value() ?? ''));
  readonly options = computed(() => {
    const list = this.jobs().filter((j) => j.kind === this.kind() && j.active).map((j) => j.name);
    const cur = this.current();
    return cur && !list.includes(cur) ? [cur, ...list] : list;
  });
  async ngOnInit() {
    try {
      const r = await firstValueFrom(this.http.get<{ items: JobTitle[]; canAdd: boolean }>('/api/v1/job-titles'));
      this.jobs.set(r.items); this.canAdd.set(r.canAdd);
    } catch { /* من غير صلاحية: القيمة الحالية بس */ }
  }
}
