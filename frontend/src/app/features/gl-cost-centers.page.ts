import { Component } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { AccountingBase, GL_HEAD_END, GL_HEAD_START, GL_MODALS } from './accounting.base';

/** المحاسبة العامة — مراكز التكلفة (صفحة مستقلة؛ كانت تبويب جوه accounting.page.ts) */
@Component({
  selector: 'app-gl-cost-centers',
  imports: [FormsModule, RouterLink],
  template: GL_HEAD_START + `@if (cc(); as c) { @if (can('add')) { <button type="button" class="btn btn-primary btn-sm" id="btnSyncProjects" [disabled]="saving()" (click)="syncProjects()">مزامنة المشاريع{{ c.projectsWithout.length ? ' (' + c.projectsWithout.length + ' من غير مركز)' : '' }}</button> <button type="button" class="btn btn-outline btn-sm" id="btnAddCc" (click)="openCc(null)">+ مركز تكلفة</button> } }` + GL_HEAD_END + `
      @switch (tab()) {
        @case ('costCenters') {
          @if (cc(); as c) {
            <div class="table-wrap"><table class="data-table" id="glCcTable">
              <thead><tr><th>الكود</th><th>الاسم</th><th>النوع</th><th>الحالة</th><th></th></tr></thead>
              <tbody>
                @for (r of c.rows; track r.id) {
                  <tr [attr.data-code]="r.code"><td style="font-family:monospace;">{{ r.code }}</td><td>{{ r.name }}</td><td>{{ r.kindLabel }}</td>
                    <td><span class="badge {{ r.active ? 'badge-ok' : 'badge-muted' }}">{{ r.active ? 'شغّال' : 'موقوف' }}</span></td>
                    <td>@if (can('edit')) { <button type="button" class="icon-btn btn-edit-cc" [attr.data-code]="r.code" title="تعديل" (click)="openCc(r)">✏️</button> }</td></tr>
                } @empty { <tr><td colspan="5" style="text-align:center;color:var(--ink-soft);padding:24px;">لا مراكز — اضغط «مزامنة المشاريع»</td></tr> }
              </tbody>
            </table></div>
          }
        }
      }
    </div>` + GL_MODALS,
})
export class GlCostCentersPage extends AccountingBase {}
