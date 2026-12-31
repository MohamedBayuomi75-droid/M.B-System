import { HttpClient } from '@angular/common/http';
import { Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { firstValueFrom } from 'rxjs';
import { cash, exact, gapOf, typed } from '../core/pay-check';
import { errorMessage } from '../core/session.service';

interface Kind { id: string; label: string; blocked: boolean; reason: string }
interface Closing { code: string; remaining: string; withheld: string; kinds: Kind[] }

/**
 * المحصّل أقل من متبقي المستخلص أو الفاتورة: الأصل تحصيل جزئي، والاختياري إقفال الباقي كله على حساب واحد من القايمة المقفولة اللي بيرجّعها السيرفر.
 * ضريبة الخصم مقفولة لو متخصومة في المستخلص نفسه. بتتحط في نافذتين التحصيل، والأرقام هنا عرض — السيرفر بيرفض لو المتبقي اتغيّر.
 */
@Component({
  selector: 'app-collection-difference',
  imports: [FormsModule],
  styles: [`
    .cd-grid { margin-top: 14px; }
    .cd-hint { margin: 10px 0 0; font-size: 13px; color: #57513f; }
    .cd-warn { margin: 12px 0 0; padding: 12px 14px; border-radius: 12px; background: #fde8cf; color: #6a3a00; font-size: 14px; font-weight: 700; }
    .cd-bad { margin: 10px 0 0; font-size: 13px; color: #8e2626; }
  `],
  template: `
    @if (gap(); as g) {
      <div class="form-grid cd-grid" id="cdBox">
        <label [style.grid-column]="closing() ? 'span 2' : '1 / -1'">الباقي بعد المبلغ ده {{ cash(g) }} <select class="input" id="cdMode" name="cdMode" [ngModel]="mode()" (ngModelChange)="mode.set($event)"><option value="part">تحصيل جزئي — الباقي يفضل مفتوح على العميل</option><option value="close">إقفال الفرق كاستقطاع / مصروف عند التحصيل</option></select></label>
        @if (closing()) { <label>الفرق يتقفل على * <select class="input" id="cdKind" name="cdKind" [ngModel]="kind()" (ngModelChange)="kind.set($event)"><option value="">اختار الحساب…</option>@for (k of doc()!.kinds; track k.id) { <option [value]="k.id" [disabled]="k.blocked">{{ k.label }}{{ k.blocked ? ' (متخصومة قبل كده)' : '' }}</option> }</select></label> }
      </div>
      @if (closing()) {
        @if (taken(); as t) { <p class="cd-warn" role="alert" id="cdWithheld">⚠️ {{ t }}.</p> }
        @if (label(); as l) { <p class="cd-hint" id="cdHint">{{ doc()!.code }} هيتقفل بالكامل: {{ cash(got()) }} محصّل، و{{ cash(g) }} على حساب «{{ l }}».</p> }
      }
    }
    @if (error()) { <p class="cd-bad" role="alert">{{ error() }}</p> }`,
})
export class CollectionDifferenceComponent {
  private readonly http = inject(HttpClient);
  readonly certificateId = input<string | null | undefined>('');
  readonly revenueInvoiceId = input<string | null | undefined>('');
  /** المبلغ زي ما اتكتب في النافذة */
  readonly amount = input<unknown>('');
  readonly doc = signal<Closing | null>(null);
  readonly mode = signal<'part' | 'close'>('part');
  readonly kind = signal('');
  readonly error = signal('');
  readonly cash = cash;

  readonly got = computed(() => typed(this.amount(), 6) ?? 0n);
  readonly gap = computed(() => { const d = this.doc(); return d ? gapOf(d.remaining, this.amount()) : null; });
  readonly closing = computed(() => this.mode() === 'close');
  readonly taken = computed(() => this.doc()?.kinds.find((k) => k.blocked)?.reason ?? '');
  readonly label = computed(() => this.doc()?.kinds.find((k) => k.id === this.kind())?.label ?? '');

  private seq = 0;
  constructor() {
    effect(() => { this.certificateId(); this.revenueInvoiceId(); untracked(() => { this.mode.set('part'); this.kind.set(''); this.doc.set(null); void this.load(); }); });
    // المبلغ بقى قد المتبقي: مفيش فرق، والاختيار بيرجع للأصل
    effect(() => { if (this.gap() === 0n) untracked(() => this.mode.set('part')); });
  }
  /** المتبقي والقايمة من السيرفر (وبتتنده تاني لو الحفظ اترفض عشان المتبقي اتغيّر) */
  async load(): Promise<void> {
    const my = ++this.seq, c = this.certificateId(), i = this.revenueInvoiceId();
    this.error.set('');
    if (!c && !i) return;
    try {
      const d = await firstValueFrom(this.http.get<Closing>('/api/v1/client-collections/closing', { params: c ? { certificateId: c } : { revenueInvoiceId: i! } }));
      if (my === this.seq) this.doc.set(d);
    } catch (err) { if (my === this.seq) this.error.set(errorMessage(err, 'تعذّر تحميل حسابات إقفال الفرق')); }
  }
  /** أول حاجة ناقصة قبل الحفظ */
  why(): string { return this.gap() && this.closing() && !this.kind() ? 'اختار الفرق هيتقفل على إيه' : ''; }
  /** بيتضاف على بيانات التحصيل؛ فاضي = تحصيل جزئي */
  value(): { differenceKind?: string; difference?: string } { const g = this.gap(); return g && this.closing() && this.kind() ? { differenceKind: this.kind(), difference: exact(g) } : {}; }
  /** للرسالة بعد الحفظ */
  text(): string { const v = this.value(); return v.difference ? `، واتقفل فرق ${cash(this.gap()!)} على «${this.label()}»` : ''; }
}
