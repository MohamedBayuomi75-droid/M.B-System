import { HttpClient, HttpHeaders } from '@angular/common/http';
import { Component, computed, inject, input, OnInit, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { firstValueFrom } from 'rxjs';
import { uploadAll } from '../core/document-files';
import { DuesMonth, DuesMonthRow, payMany } from '../core/dues-month';
import { formatMoney } from '../core/money';
import { cash, checkPay, exact, typed } from '../core/pay-check';
import { errorMessage, SessionService } from '../core/session.service';
import { loadTreasuryOptions, TreasuryOption, treasuryText } from '../core/treasury-options';
import { PAY_STYLES } from './pay-styles';
import { RecordFilesComponent } from './record-files.component';

type AddType = 'bonus' | 'penalty' | 'advance';
/** قايمة البنود المقترحة لكل نوع (نفس القوايم المحفوظة)؛ السلفة مالهاش قايمة */
const POOL: Record<AddType, string> = { bonus: 'paymentItemPool', penalty: 'penaltyItemPool', advance: '' };
/** أجرهم بيتحمّل على مشاريع؛ الموظف على الإدارة، والمعدة على مركزها */
const ON_PROJECTS = ['worker', 'driver', 'supervisor'];

/**
 * «＋ بدل / خصم / سلفة» على حساب شخص في شهر: البدل والخصم بيغيّروا الباقي بس، والسلفة فلوس بتطلع من الخزنة (بنفس سجلات المستحقات).
 * البدل على مشروع بيتسجّل تكلفة على الشخص: بتزود الباقي له، وقيد الشهر بيحطّها على مركز تكلفة المشروع.
 */
@Component({
  selector: 'app-dues-add',
  imports: [FormsModule, RecordFilesComponent],
  styles: [PAY_STYLES, `
    .da-items { list-style: none; margin: 0 0 12px; padding: 0; } .da-items li { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 8px 0; border-bottom: 1px solid var(--line, #e6decb); }
    .da-new { display: flex; gap: 8px; } .da-new .input { flex: 1; }
  `],
  template: `
    <div class="modal-overlay" id="daModal">
      <form class="modal wide" id="daForm" role="dialog" aria-modal="true" aria-labelledby="daTitle" (ngSubmit)="save()">
        <div class="modal-header"><h3 id="daTitle">إضافة على حساب {{ person().name }}</h3><button type="button" class="modal-close" aria-label="إغلاق" [disabled]="busy()" (click)="closed.emit()">×</button></div>
        <div class="modal-body">
          <div class="form-grid">
            <label>النوع * <select class="input" id="daType" name="type" [ngModel]="type()" (ngModelChange)="pick($event)"><option value="bonus">بدل أو مكافأة (بيزود الباقي)</option><option value="penalty">خصم أو جزاء (بيقلل الباقي)</option><option value="advance">سلفة نقدية (فلوس بتطلع من الخزنة)</option></select></label>
            <label>المبلغ * <input class="input" id="daAmount" name="amount" inputmode="decimal" autocomplete="off" [ngModel]="amount()" (ngModelChange)="amount.set($event); error.set('')"></label>
            <label>التاريخ * <input class="input" type="date" id="daDate" name="date" [min]="sheet().from" [attr.max]="type() === 'advance' ? null : sheet().to" [(ngModel)]="date" required></label>
            <label>البيان * <input class="input" id="daItem" name="item" maxlength="120" list="daItems" autocomplete="off" [placeholder]="type() === 'advance' ? 'مثال: سلفة نقدية' : 'اختار من القايمة أو اكتب بند جديد'" [(ngModel)]="item" (ngModelChange)="error.set('')"></label>
            <datalist id="daItems">@for (x of items(); track x) { <option [value]="x"></option> }</datalist>
            <label>عن شهر <input class="input" id="daMonth" name="month" disabled [value]="sheet().label"></label>
            @if (onProject()) { <label>المشروع <select class="input" id="daProject" name="project" [ngModel]="project()" (ngModelChange)="project.set($event); error.set('')"><option value="">من غير مشروع (الإدارة العامة)</option>@for (x of projects(); track x) { <option [value]="x">{{ x }}</option> }</select></label> }
            @if (type() === 'advance' && treasuries().length) {
              <label>الخزنة / البنك (المتاح) * <select class="input" id="daTreasury" name="treasury" [ngModel]="treasuryId()" (ngModelChange)="treasuryId.set($event); error.set('')"><option value="">اختار الخزنة أو البنك</option>@for (t of treasuries(); track t.id) { <option [value]="t.id">{{ treasuryText(t) }}</option> }</select></label>
            }
          </div>
          @if (type() !== 'advance' && canManage) { <p class="pay-hint">البند الجديد بيتضاف للقايمة لوحده.&ngsp;<button type="button" class="btn btn-outline btn-sm" id="daManage" (click)="error.set(''); managing.set(true)">إدارة البنود</button></p> }
          @if (charged()) { <p class="pay-hint" id="daProjectNote">البدل هيزود الباقي لـ {{ person().name }}، ويتحسب على تكلفة {{ charged() }}.</p> }
          @if (type() === 'advance') { <p class="pay-hint">السلفة المفتوحة عليه دلوقتي {{ money(person().advance) }}، والجديدة بتتضاف عليها. بتختار تخصم منها كام وقت دفع مستحقاته.</p> }
          <label class="gx-f fx-notes">ملاحظات<textarea class="input" id="daNotes" name="notes" rows="3" maxlength="1800" placeholder="اختياري" [(ngModel)]="notes"></textarea></label>
          <app-record-files [collection]="coll()" [files]="files" [canEdit]="canFile()" inputId="daFile" />
          @if (error()) { <div class="pay-bad" role="alert" id="daError">{{ error() }}</div> }
        </div>
        <div class="modal-footer"><button type="submit" class="btn btn-primary" id="daSave" [disabled]="busy()">{{ busy() ? 'جاري الحفظ…' : 'حفظ' }}</button></div>
      </form>
    </div>
    @if (managing()) {
      <div class="modal-overlay" id="daItemsModal">
        <form class="modal" role="dialog" aria-modal="true" aria-labelledby="daItemsTitle" (ngSubmit)="keepItems([newItem.trim()], [])">
          <div class="modal-header"><h3 id="daItemsTitle">{{ type() === 'penalty' ? 'بنود الخصم' : 'بنود البدلات' }}</h3><button type="button" class="modal-close" aria-label="إغلاق" [disabled]="busy()" (click)="managing.set(false)">×</button></div>
          <div class="modal-body">
            <ul class="da-items">@for (x of items(); track x) { <li><span>{{ x }}</span><button type="button" class="btn btn-outline btn-sm da-off" [attr.data-item]="x" [disabled]="busy()" (click)="keepItems([], [x])">شيله من القايمة</button></li> } @empty { <li>القايمة فاضية.</li> }</ul>
            <div class="da-new"><input class="input" id="daNewItem" name="newItem" aria-label="بند جديد" placeholder="بند جديد" maxlength="120" autocomplete="off" [(ngModel)]="newItem"><button type="submit" class="btn btn-primary" id="daNewItemSave" [disabled]="busy()">إضافة</button></div>
            <p class="pay-hint">شيل البند من القايمة مابيغيّرش الحركات المتسجّلة بيه.</p>
            @if (error()) { <div class="pay-bad" role="alert" id="daItemsError">{{ error() }}</div> }
          </div>
        </form>
      </div>
    }`,
})
export class DuesAddComponent implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly session = inject(SessionService);
  readonly sheet = input.required<DuesMonth>();
  readonly person = input.required<DuesMonthRow>();
  readonly closed = output<void>();
  readonly saved = output<string>();
  readonly type = signal<AddType>('bonus');
  readonly amount = signal('');
  readonly treasuries = signal<TreasuryOption[]>([]);
  readonly ready = signal(false);
  readonly treasuryId = signal('');
  readonly busy = signal(false);
  readonly error = signal('');
  /** البنود المقترحة، والمشاريع اللي البدل يتحمّل على واحد منها */
  private readonly pools = signal<Record<string, string[]>>({});
  readonly items = computed(() => this.pools()[POOL[this.type()]] ?? []);
  readonly canManage = this.session.can('workerDues', 'edit');
  readonly managing = signal(false);
  readonly projects = signal<string[]>([]);
  readonly project = signal('');
  readonly onProject = computed(() => this.type() === 'bonus' && this.projects().length > 0);
  /** المشروع اللي البدل هيتحمّل عليه؛ الخصم والسلفة مالهمش مشروع */
  readonly charged = computed(() => (this.onProject() ? this.project() : ''));
  date = ''; item = ''; notes = ''; newItem = '';
  files: File[] = [];
  readonly money = formatMoney; readonly treasuryText = treasuryText;
  /** خصم الموظف له سجل لوحده، والبدل على مشروع في التكاليف؛ الباقي كله في سجل الصرف */
  readonly coll = computed(() => (this.charged() ? 'costs' : this.type() === 'penalty' && this.person().kind === 'employee' ? 'employeePenalties' : 'workerPayments'));
  readonly canFile = computed(() => ({ costs: ['costs'], employeePenalties: ['payroll', 'employees'], workerPayments: ['workerDues'] })[this.coll()].some((p) => this.session.can(p, 'edit')));

  async ngOnInit() {
    this.date = this.dateFor('bonus');
    void this.loadPools(); void this.loadProjects();
    this.treasuries.set(await loadTreasuryOptions(this.http));
    if (this.treasuries().length === 1) this.treasuryId.set(this.treasuries()[0].id);
    this.ready.set(true);
  }
  /** القوايم اقتراح بس: لو ما اتحمّلتش البند بيتكتب باليد */
  private async loadPools(): Promise<void> {
    try { this.pools.set((await firstValueFrom(this.http.get<{ pools: Record<string, string[]> }>('/api/v1/dues/pay-options', { params: { kind: this.person().kind } }))).pools); } catch { /* البند بيتكتب */ }
  }
  private async loadProjects(): Promise<void> {
    if (!ON_PROJECTS.includes(this.person().kind) || !this.session.can('costs', 'add')) return;
    try { this.projects.set((await firstValueFrom(this.http.get<{ projects: string[] }>('/api/v1/costs/form-options'))).projects); } catch { /* من غير خانة المشروع */ }
  }
  async keepItems(add: string[], remove: string[]): Promise<void> {
    add = add.filter(Boolean); if (this.busy() || (!add.length && !remove.length)) return;
    this.busy.set(true); this.error.set('');
    try { await firstValueFrom(this.http.put('/api/v1/dues/items', { pool: POOL[this.type()], add, remove })); await this.loadPools(); this.newItem = ''; }
    catch (err) { this.error.set(errorMessage(err, 'تعذّر حفظ القايمة')); }
    finally { this.busy.set(false); }
  }
  /** البدل والخصم لازم تاريخهم جوه الشهر نفسه عشان يتحسبوا عليه؛ السلفة بتاريخ خروج الفلوس */
  private dateFor(t: AddType): string { const s = this.sheet(); return t === 'advance' ? s.payDate : s.today < s.from ? s.from : s.today > s.to ? s.to : s.today; }
  pick(t: AddType) { this.type.set(t); this.date = this.dateFor(t); this.error.set(''); }

  private problem(): string {
    const s = this.sheet(), t = this.treasuries().find((x) => x.id === this.treasuryId());
    if (!typed(this.amount())) return 'اكتب المبلغ.';
    if (!this.date || this.date < s.from) return `التاريخ لازم يكون من ${s.label}.`;
    if (this.type() !== 'advance' && this.date > s.to) return `التاريخ لازم يكون جوه ${s.label} عشان يتحسب عليه.`;
    if (!this.item.trim()) return 'اكتب البيان.';
    if (this.type() !== 'advance') return '';
    if (!this.ready()) return 'الخزائن لسه بتتحمّل. جرّب تاني بعد لحظة.';
    if (!this.treasuries().length) return '';
    if (!t) return 'اختار الخزنة اللي السلفة هتطلع منها.';
    const short = checkPay([{ key: '', payable: '0', text: this.amount() }], t.available).short;
    return short === null ? '' : `المتاح في ${t.name} ${formatMoney(t.available)}، أقل من المطلوب بـ ${cash(short)}.`;
  }
  async save(): Promise<void> {
    if (this.busy()) return;
    const bad = this.problem(); this.error.set(bad); if (bad) return;
    const p = this.person(), amount = exact(typed(this.amount())!), item = this.item.trim(), notes = this.notes.trim(), type = this.type(), project = this.charged();
    const send = (url: string, body: object) => firstValueFrom(this.http.post<{ ids?: string[]; id?: string }>(url, body, { headers: new HttpHeaders({ 'Idempotency-Key': `dues-add-${crypto.randomUUID()}` }) }));
    this.busy.set(true);
    try {
      const r = type === 'advance'
        ? await payMany(this.http, { month: this.sheet().month, date: this.date, type: 'advance', items: [{ personType: p.kind, personId: p.id, amount }], notes: [item, notes].filter(Boolean).join(' — '), ...(this.treasuryId() ? { treasuryId: this.treasuryId() } : {}) })
        : project ? await send('/api/v1/costs', { personKind: p.kind, personId: p.id, date: this.date, project, notes, lines: [{ item, amount }] })
        : await send('/api/v1/dues/pay', { mode: type === 'bonus' ? 'extras' : 'penalty', personType: p.kind, personId: p.id, date: this.date, notes, lines: [{ item, amount }] });
      const id = r.ids?.[0] ?? (r as { id?: string }).id, warn = id ? await uploadAll(this.http, this.coll(), id, this.files) : '';
      this.saved.emit(warn || `اتسجّل على حساب ${p.name}: ${type === 'bonus' ? 'بدل' : type === 'penalty' ? 'خصم' : 'سلفة'} ${formatMoney(amount)} ج.م${project ? ` على مشروع ${project}` : ''}`);
    } catch (err) { this.error.set(errorMessage(err, 'تعذّر الحفظ')); }
    finally { this.busy.set(false); }
  }
}
