import { Component, computed, inject, signal, viewChild } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Params, Router, RouterLink } from '@angular/router';
import { CLIENT_PAGES, PAYABLE_PAGES, PAYMENTS_LOG_PAGES, RECEIVABLE_PAGES } from '../core/page-routes';
import { SessionService } from '../core/session.service';
import { PageToolsComponent } from './client-tools';
import { CollectKind, collectKinds, CollectStart, CollectWindowComponent } from './collect-window.component';
import { OpenItemsComponent } from './open-items.page';
import { PayKind, payKinds, PayStart, PayWindowComponent } from './pay-window.component';
import { PaymentViewComponent } from './payment-view.component';
import { LogStart, PaymentsLogComponent } from './payments-log.component';
import { StandingStripComponent } from './standing-strip.component';

type TabId = 'payable' | 'receivable' | 'log';
const TABS: { id: TabId; btn: string; label: string; pages: readonly string[] }[] = [
  { id: 'payable', btn: 'oiOut', label: 'علينا', pages: PAYABLE_PAGES },
  { id: 'receivable', btn: 'oiIn', label: 'لنا', pages: RECEIVABLE_PAGES },
  { id: 'log', btn: 'oiLog', label: 'سجل المدفوعات والمقبوضات', pages: PAYMENTS_LOG_PAGES },
];

/**
 * الذمم والمدفوعات: علينا، ولنا، وسجل كل المدفوعات والمقبوضات، وفوقهم شريط المركز الكلي. الشهر واحد للشريط والتبويبين، والصرف والتحصيل نافذتين في مكانهم من أي تبويب.
 * كل تبويب وزرار بيظهر بصلاحيته، والرابط بيحدد اللي مفتوح (core/moved-links.ts فيه معاملاته).
 */
@Component({
  selector: 'app-parties-hub',
  imports: [RouterLink, PageToolsComponent, StandingStripComponent, OpenItemsComponent, PaymentsLogComponent, PayWindowComponent, CollectWindowComponent, PaymentViewComponent],
  styles: [`.ph-done { margin: 0 0 12px; padding: 10px 14px; border-radius: 10px; background: #eaf5ec; color: #1d6b34; font-weight: 700; }`],
  template: `
    <div class="page" id="partiesHub">
      <div class="page-header" id="partiesHeader">
        <div><a class="page-back" routerLink="/section/accounts" style="font-size:12.5px;color:var(--ink-soft);text-decoration:none;">→ المحاسبة والحسابات</a>
          <h2 class="page-title" style="margin:0;">⚖️ الذمم والمدفوعات (لنا وعلينا)</h2><p class="page-sub" style="margin:4px 0 0;">اللي علينا واللي لنا بأعماره، وكل فلوس دخلت أو خرجت في سجل واحد</p></div>
        <div class="page-header-actions btn-row">
          <app-page-tools [spec]="spec()" [all]="log()?.allRows ?? null" />
          @if (canCollect) { <button type="button" class="btn btn-outline btn-sm" id="btnNewReceipt" (click)="collect({})">+ سند قبض / تحصيل</button> }
          @if (canPay) { <button type="button" class="btn btn-primary btn-sm" id="btnNewPay" (click)="pay({})">+ سند صرف / سلفة</button> }
        </div>
      </div>
      <app-standing-strip [month]="month()" (go)="go($event)" />
      <div class="tk-tabs" role="tablist">
        @for (t of tabs; track t.id) { <button type="button" role="tab" class="btn btn-sm" [id]="t.btn" [attr.aria-selected]="tab() === t.id" [class.btn-primary]="tab() === t.id" [class.btn-outline]="tab() !== t.id" (click)="go({ tab: t.id })">{{ t.label }}</button> }
      </div>
      @if (done()) { <p class="ph-done" role="status" id="payDone">{{ done() }}</p> }
      @if (failed()) { <div class="alert alert-error" role="alert" id="payFailed">{{ failed() }}</div> }
      <div style="display:contents" (click)="done.set(''); failed.set('')">
        @switch (tab()) {
          @case ('log') { <app-payments-log [start]="logStart()" (touched)="strip()?.load()" /> }
          @case (undefined) {}
          @default { <app-open-items [side]="tab() === 'receivable' ? 'receivable' : 'payable'" [(month)]="month" [type]="type()" (typeChange)="go({ tab: tab(), type: $event || null })" [only]="link()['only'] ?? ''" [person]="link()['person'] ?? ''" [add]="!!link()['add']" (pay)="pay($event)" (collect)="collect($event)" (view)="viewing.set($event)" (touched)="strip()?.load()" /> }
        }
      </div>
      @if (paying(); as p) { <app-pay-window [start]="p" (closed)="close()" (saved)="saved($event)" /> }
      @if (collecting(); as c) { <app-collect-window [start]="c" (closed)="close()" (saved)="saved($event)" /> }
      @if (viewing(); as v) { <app-payment-view [type]="v.type" [id]="v.id" (closed)="viewing.set(null)" (changed)="viewed($event)" (failed)="viewing.set(null); failed.set($event)" /> }
    </div>`,
})
export class PartiesHubPage {
  private readonly session = inject(SessionService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  readonly tabs = TABS.filter((t) => t.pages.some((p) => this.session.can(p)));
  /** معاملات الرابط زي ما هي؛ هي اللي بتحدد المفتوح حتى لو الشاشة مفتوحة أصلًا */
  readonly link = signal<Params>({});
  /** اللي شغله العملاء بس بيبدأ من «لنا»: «علينا» عنده الدفعات المقدمة منهم بس */
  private readonly first = this.tabs.find((t) => t.id !== 'payable' || t.pages.some((p) => !CLIENT_PAGES.includes(p) && this.session.can(p)));
  readonly tab = computed(() => (this.tabs.find((t) => t.id === (this.old() ? 'payable' : this.link()['tab'])) ?? this.first)?.id);
  /** «مستحقات الشهر» كان تبويب لوحده، وبقى جوه «علينا» */
  private readonly old = computed(() => this.link()['tab'] === 'month');
  readonly type = computed<string>(() => (this.old() ? 'people' : this.link()['type'] ?? ''));
  readonly logStart = computed<LogStart>(() => { const { part, party, method, status, from, to, show } = this.link(); return { part, party, method, status, from, to, show }; });
  /** فاضي = آخر شهر، وبعدها بيفضل على اللي المستخدم اختاره في التبويبين */
  readonly month = signal('');
  /** نافذة السند المفتوحة، ومعاها الطرف أو المستند اللي بدأت منه */
  readonly paying = signal<PayStart | null>(null);
  readonly collecting = signal<CollectStart | null>(null);
  /** ورقة دفعة مقدمة، عشان تتربط بفاتورة من «لنا» على طول */
  readonly viewing = signal<{ type: string; id: string } | null>(null);
  readonly failed = signal('');
  /** رسالة آخر سند اتسجّل؛ بتختفي مع أول ضغطة بعدها، عشان ماتتقريش على إنها بتاعة عملية تانية */
  readonly done = signal('');
  readonly canPay = payKinds(this.session).length > 0;
  readonly canCollect = collectKinds(this.session).length > 0;
  readonly log = viewChild(PaymentsLogComponent);
  readonly strip = viewChild(StandingStripComponent);
  private readonly items = viewChild(OpenItemsComponent);
  readonly spec = computed(() => (this.log() ?? this.items())?.toolsSpec() ?? null);

  constructor() {
    this.route.queryParams.pipe(takeUntilDestroyed()).subscribe((q) => {
      this.link.set(q);
      if (q['month']) this.month.set(q['month']);
      const { kind, party, method, invoiceId, certificateId, revenueInvoiceId } = q, given = (x: object) => Object.fromEntries(Object.entries(x).filter(([, v]) => v));
      if (q['pay'] && this.canPay) this.pay(given({ kind: kind as PayKind, party, method, invoiceId }));
      if (q['collect'] && this.canCollect) this.collect(given({ kind: kind as CollectKind, party, method, certificateId, revenueInvoiceId }));
    });
  }
  go(queryParams: Params) { this.done.set(''); void this.router.navigate(['/receivables'], { queryParams, replaceUrl: true }); }
  pay(start: PayStart) { this.done.set(''); this.collecting.set(null); this.paying.set(start); }
  collect(start: CollectStart) { this.done.set(''); this.paying.set(null); this.collecting.set(start); }
  /** نافذة السند ماتتفتحش تاني لوحدها مع تحديث الصفحة: الرابط بيرجع للتبويب بس */
  close() {
    this.paying.set(null); this.collecting.set(null);
    if (this.link()['pay'] || this.link()['collect']) this.go({ tab: this.tab(), ...(this.tab() !== 'log' && this.type() ? { type: this.type() } : {}) });
  }
  private load() { void this.items()?.load(); void this.log()?.load(); void this.strip()?.load(); }
  saved(text: string) { this.close(); this.done.set(text); this.load(); }
  /** الربط بفاتورة بيسيب الورقة مفتوحة، والإلغاء بيقفلها برسالته */
  viewed(text: string) { if (text) this.viewing.set(null); this.done.set(text); this.load(); }
}
