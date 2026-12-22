import { HttpClient, HttpHeaders } from '@angular/common/http';
import { Component, computed, inject, Injectable, input, OnInit, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { firstValueFrom } from 'rxjs';
import { errorMessage } from '../core/session.service';

/* eslint-disable @typescript-eslint/no-explicit-any */
type P = any;
export type PartyKind = 'supplier' | 'customer' | 'worker' | 'supervisor' | 'driver' | 'employee' | 'project' | 'item' | 'location';

/** الموقوفين لكل نوع (بيتحمّل مرة وبيتحدّث بعد أي إيقاف/إعادة تفعيل) */
@Injectable({ providedIn: 'root' })
export class PartyStatusStore {
  private readonly http = inject(HttpClient);
  private readonly sets = signal<Record<string, Set<string>>>({});
  private readonly pending = new Set<string>();
  has(kind: string, id: string) { return !!this.sets()[kind]?.has(id); }
  async load(kind: string, force = false) {
    if (!force && (this.sets()[kind] || this.pending.has(kind))) return;
    this.pending.add(kind);
    try { const rows = await firstValueFrom(this.http.get<P[]>(`/api/v1/party-status/${kind}`)); this.sets.update((s) => ({ ...s, [kind]: new Set(rows.map((r) => r.entityId)) })); }
    catch { this.sets.update((s) => ({ ...s, [kind]: new Set() })); }
    finally { this.pending.delete(kind); }
  }
}

/**
 * زر «إيقاف/أرشفة» بسبب إلزامي (13م.8ب) — بديل الحذف النهائي: مفيش حذف لسجل تاريخي. بيفتح نافذة بحالة الطرف وأسباب المنع
 * (معاملات مفتوحة) والسبب، وإعادة التفعيل بسبب كمان. كل المنطق والصلاحيات على السيرفر.
 */
@Component({
  selector: 'app-party-deactivate',
  imports: [FormsModule],
  template: `
    @if (store.has(kind(), id())) { <span class="badge badge-muted party-inactive-tag" title="موقوف">موقوف</span> }
    <button type="button" class="icon-btn icon-del btn-deact" [attr.data-id]="id()" [title]="store.has(kind(), id()) ? 'إعادة تفعيل' : 'إيقاف / أرشفة بسبب'" (click)="open($event)">{{ store.has(kind(), id()) ? '♻️' : '🗑️' }}</button>
    @if (show()) {
      <div class="modal-backdrop" style="position:fixed;inset:0;background:rgba(0,0,0,.4);z-index:100000;display:flex;align-items:center;justify-content:center;" (click)="close($event)">
        <div class="modal party-deact-modal" role="dialog" style="background:#fff;border-radius:12px;padding:18px;max-width:460px;width:92%;" (click)="$event.stopPropagation()">
          <h3 style="margin-top:0;">{{ st()?.inactive ? 'إعادة تفعيل' : 'إيقاف / أرشفة' }} {{ name() }}</h3>
          @if (error()) { <div class="err" role="alert" id="pdError">{{ error() }}</div> }
          @if (st(); as s) {
            @if (!s.inactive && s.blockers.length) {
              <div class="err" id="pdBlockers"><b>ماينفعش الإيقاف دلوقتي:</b><ul style="margin:6px 0 0;padding-inline-start:18px;">@for (b of s.blockers; track b) { <li>{{ b }}</li> }</ul></div>
            }
            @if (s.inactive) { <p style="font-size:13px;">موقوف بسبب: <b>{{ s.current.reason }}</b></p> }
            <p style="font-size:12px;color:#666;">مفيش حذف نهائي — السجل وتاريخه كله محفوظ، والإيقاف بيتسجّل في سجل التدقيق.</p>
            <label style="display:block;">{{ s.inactive ? 'سبب إعادة التفعيل' : 'سبب الإيقاف (إلزامي)' }}<textarea id="pdReason" class="input" rows="2" [(ngModel)]="reason" style="width:100%;"></textarea></label>
            <div style="display:flex;gap:8px;margin-top:12px;justify-content:flex-end;">
              <button type="button" class="btn btn-outline btn-sm" id="pdCancel" (click)="show.set(false)">إلغاء</button>
              <button type="button" class="btn btn-primary btn-sm" id="pdConfirm" [disabled]="busy() || reason.trim().length < 3 || (!s.inactive && s.blockers.length > 0)" (click)="confirm()">{{ s.inactive ? 'إعادة التفعيل' : 'تأكيد الإيقاف' }}</button>
            </div>
          }
        </div>
      </div>
    }`,
})
export class PartyDeactivateComponent implements OnInit {
  private readonly http = inject(HttpClient);
  readonly store = inject(PartyStatusStore);
  readonly kind = input.required<PartyKind>();
  readonly id = input.required<string>();
  readonly name = input('');
  readonly changed = output<void>();
  readonly show = signal(false);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly st = signal<P>(null);
  readonly canConfirm = computed(() => true);
  reason = '';

  ngOnInit() { void this.store.load(this.kind()); }
  async open(e: Event) {
    e.stopPropagation(); this.error.set(''); this.reason = ''; this.st.set(null); this.show.set(true);
    try { this.st.set(await firstValueFrom(this.http.get<P>(`/api/v1/party-status/${this.kind()}/${encodeURIComponent(this.id())}`))); } catch (x) { this.error.set(errorMessage(x, 'تعذر التحميل')); }
  }
  close(e: Event) { e.stopPropagation(); this.show.set(false); }
  async confirm() {
    this.error.set(''); this.busy.set(true);
    const act = this.st()?.inactive ? 'reactivate' : 'deactivate';
    try {
      await firstValueFrom(this.http.post(`/api/v1/party-status/${this.kind()}/${encodeURIComponent(this.id())}/${act}`, { reason: this.reason.trim() }, { headers: new HttpHeaders({ 'Idempotency-Key': `ps-${crypto.randomUUID()}` }) }));
      await this.store.load(this.kind(), true); this.show.set(false); this.changed.emit();
    } catch (x) { this.error.set(errorMessage(x, 'تعذّر التنفيذ')); } finally { this.busy.set(false); }
  }
}
