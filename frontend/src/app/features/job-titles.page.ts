import { HttpClient, HttpHeaders } from '@angular/common/http';
import { Component, inject, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { firstValueFrom } from 'rxjs';
import { errorMessage } from '../core/session.service';
import { JobTitle } from './job-select.component';

/** قايمة الوظايف لكل فئة: إضافة وإيقاف (مفيش حذف) */
@Component({
  selector: 'mb-job-titles-page',
  imports: [FormsModule],
  template: `
    <div class="page">
      <h2 class="page-title">الوظايف</h2>
      <p class="page-sub">الوظايف اللي بتتختار في نافذة إضافة وتعديل الأفراد. الموقوفة مابتظهرش في الاختيار، ومفيش حذف.</p>
      @if (error()) { <div class="err" role="alert">{{ error() }}</div> }
      <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(280px,1fr));gap:14px;">
        @for (k of kinds; track k.id) {
          <div class="card job-kind" [attr.data-kind]="k.id" style="padding:14px;">
            <h3 style="margin-top:0;">{{ k.label }}</h3>
            @for (j of of(k.id); track j.name) {
              <div class="job-row" style="display:flex;gap:8px;align-items:center;margin-bottom:6px;">
                <span style="flex:1;">{{ j.name }}</span>
                @if (j.used) { <span class="badge badge-muted">{{ j.used }} شخص</span> }
                @if (!j.active) { <span class="badge badge-muted">موقوفة</span> }
                @if (canEdit()) { <button type="button" class="btn btn-outline btn-sm job-toggle" (click)="toggle(j)">{{ j.active ? 'إيقاف' : 'تفعيل' }}</button> }
              </div>
            } @empty { <p class="page-sub">لسه مفيش وظايف.</p> }
            @if (canAdd()) {
              <div style="display:flex;gap:8px;margin-top:10px;">
                <input class="input job-new" placeholder="وظيفة جديدة" [(ngModel)]="draft[k.id]" (keydown.enter)="add(k.id)" style="flex:1;">
                <button type="button" class="btn btn-primary btn-sm job-add" (click)="add(k.id)">+ إضافة</button>
              </div>
            }
          </div>
        }
      </div>
    </div>
  `,
})
export class JobTitlesPage implements OnInit {
  private readonly http = inject(HttpClient);
  readonly kinds = [{ id: 'worker', label: 'العمال' }, { id: 'supervisor', label: 'المشرفين' }, { id: 'employee', label: 'الموظفين' }, { id: 'driver', label: 'السائقين' }];
  readonly items = signal<JobTitle[]>([]);
  readonly canAdd = signal(false);
  readonly canEdit = signal(false);
  readonly error = signal('');
  draft: Record<string, string> = {};
  of = (kind: string) => this.items().filter((j) => j.kind === kind);
  ngOnInit() { void this.load(); }
  private async load() {
    try {
      const r = await firstValueFrom(this.http.get<{ items: JobTitle[]; canAdd: boolean; canEdit: boolean }>('/api/v1/job-titles'));
      this.items.set(r.items); this.canAdd.set(r.canAdd); this.canEdit.set(r.canEdit);
    } catch (e) { this.error.set(errorMessage(e, 'تعذر التحميل')); }
  }
  private async run(call: () => Promise<unknown>) {
    this.error.set('');
    try { await call(); await this.load(); } catch (e) { this.error.set(errorMessage(e, 'تعذر الحفظ')); }
  }
  add(kind: string) {
    const name = (this.draft[kind] ?? '').trim();
    if (!name) return;
    void this.run(async () => {
      await firstValueFrom(this.http.post('/api/v1/job-titles', { kind, name }, { headers: new HttpHeaders({ 'Idempotency-Key': `job-${crypto.randomUUID()}` }) }));
      this.draft[kind] = '';
    });
  }
  toggle(j: JobTitle) { void this.run(() => firstValueFrom(this.http.patch('/api/v1/job-titles', { kind: j.kind, name: j.name, active: !j.active }))); }
}
