import { HttpClient } from '@angular/common/http';
import { Component, input } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { firstValueFrom } from 'rxjs';

export interface CfDef { id?: string; label: string; type: 'text' | 'number' | 'date' | 'list'; required: boolean; options: string[]; active: boolean }
export interface CfValue { label: string; value: string }

/** الخانات المخصصة الفعّالة لنوع (عملاء/موردين). لو فشل التحميل بنكمّل من غيرها — الشاشة الأساسية ماتتعطلش */
export async function loadCustomFields(http: HttpClient, entity: 'customers' | 'suppliers' | 'projects' | 'employees'): Promise<CfDef[]> {
  try { return (await firstValueFrom(http.get<{ fields: CfDef[] }>(`/api/v1/custom-fields/${entity}`))).fields; } catch { return []; }
}
/** بيضيف صفوف الخانات المعرّفة الناقصة (قيمة فاضية) في أول الخانات، والباقي (الحرّة القديمة) زي ما هو */
export function withDefs(extra: CfValue[] | undefined, defs: CfDef[]): CfValue[] {
  const cur = (extra ?? []).map((x) => ({ ...x }));
  const missing = defs.filter((d) => !cur.some((x) => x.label.trim().toLowerCase() === d.label.toLowerCase())).map((d) => ({ label: d.label, value: '' }));
  return [...missing, ...cur];
}

@Component({
  selector: 'app-cf-input',
  imports: [FormsModule],
  template: `
    @if (def(); as d) {
      @switch (d.type) {
        @case ('list') {
          <select class="input ef-value" [ngModel]="x().value" (ngModelChange)="x().value = $event" [ngModelOptions]="{ standalone: true }" [disabled]="ro()">
            <option value="">—</option>
            @for (o of d.options; track o) { <option [value]="o">{{ o }}</option> }
          </select>
        }
        @case ('date') { <input class="input ef-value" type="date" [ngModel]="x().value" (ngModelChange)="x().value = $event" [ngModelOptions]="{ standalone: true }" [readonly]="ro()" /> }
        @case ('number') { <input class="input ef-value" inputmode="decimal" [ngModel]="x().value" (ngModelChange)="x().value = $event" [ngModelOptions]="{ standalone: true }" [readonly]="ro()" /> }
        @default { <input class="input ef-value" [ngModel]="x().value" (ngModelChange)="x().value = $event" [ngModelOptions]="{ standalone: true }" [readonly]="ro()" /> }
      }
    } @else {
      <input class="input ef-value" [ngModel]="x().value" (ngModelChange)="x().value = $event" [ngModelOptions]="{ standalone: true }" [readonly]="ro()" />
    }`,
})
export class CfInputComponent {
  readonly x = input.required<CfValue>();
  readonly defs = input<CfDef[]>([]);
  readonly ro = input(false);
  def(): CfDef | undefined { const l = this.x().label.trim().toLowerCase(); return this.defs().find((d) => d.label.toLowerCase() === l); }
}
/** علامة «مطلوب» جنب اسم الخانة */
export const cfRequired = (defs: CfDef[], label: string) => defs.some((d) => d.required && d.label.toLowerCase() === label.trim().toLowerCase());
