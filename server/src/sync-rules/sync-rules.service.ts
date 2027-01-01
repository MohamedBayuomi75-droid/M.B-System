import { BadRequestException, Injectable, OnModuleInit } from '@nestjs/common';
import { Money } from '../common/money';
import { AfterWrites, DataService, PublicWrite } from '../data/data.service';
import { touchesJournal } from '../data/posted-guard';
import { AutoPostingService } from '../gl/auto-posting.service';
import { FundsService } from '../gl/funds.service';
import { GlService } from '../gl/gl.service';
import { SOURCE_COLLECTION } from '../gl/posting-templates';
import { PartyActiveService } from '../party-status/party-active.service';
import type { PartyKind } from '../party-status/party-status.rules';
import { SupplierPaymentsService } from '../supplier-payments/supplier-payments.service';

type Data = Record<string, unknown>;
type Runner = Parameters<Parameters<DataService['registerPublicRules']>[0]>[0];
const s = (v: unknown) => (v == null ? '' : String(v));
const money = (v: unknown) => { try { return Money.of(s(v) || '0'); } catch { return Money.zero(); } };
const PERSON_KINDS = ['worker', 'supervisor', 'driver', 'employee'];

/** نوع الحركة: هل بتلمس خزنة أصلاً، وهل بتطلّع منها فلوس دلوقتي (الشيك بيخرج وقت إشعار الصرف) */
const RULES: Record<string, { cash: (d: Data) => boolean; out: (d: Data) => boolean; party: (d: Data) => [PartyKind, string] | null }> = {
  'ledger.payments': {
    cash: (d) => d.direction === 'pay' || d.direction === 'collect',
    out: (d) => d.direction === 'pay' && d.method !== 'شيك',
    party: (d) => ['supplier', s(d.supplierId)],
  },
  workerPayments: {
    cash: (d) => d.type === 'pay',
    out: (d) => d.type === 'pay' && d.method !== 'شيك',
    party: (d) => { const kind = s(d.personType) || 'worker'; return PERSON_KINDS.includes(kind) ? [kind as PartyKind, s(d.personId || d.workerId)] : null; },
  },
};

/** بيتكتبوا من شاشات الصرف والشيكات بقواعدهم بس، مش من المزامنة */
const SERVER_FIELDS: Record<string, readonly string[]> = { 'ledger.payments': ['chequeBounced'], workerPayments: ['chequeBounced', 'advanceDeduction'] };
/** استرداد الفلوس من شخص ليه حدود (اللي عليه بس) وتوزيع على السلفة والمستحقات — نافذة التحصيل هي اللي بتسجّله */
const isRefund = (w: PublicWrite) => w.collection === 'workerPayments' && [w.before, w.after].some((d) => d?.type === 'refund');
/** اللي بيخرج من الخزنة: المبلغ وعمولة التحويل */
const cost = (d: Data) => money(d.amount).plus(money(d.bankFee));

/** المجموعة ← أنواع القيود اللي مستنداتها بتولّدها */
const DOC_TYPES = new Map<string, string[]>();
for (const [docType, collection] of Object.entries(SOURCE_COLLECTION)) DOC_TYPES.set(collection, [...(DOC_TYPES.get(collection) ?? []), docType]);

/** الدفعات الجاية من المزامنة القديمة بتمشي على نفس قواعد شاشاتها: الخزنة إلزامية، والرصيد يكفي، والطرف مش موقوف، والمورد مابياخدش أكتر من المستحق له */
@Injectable()
export class SyncRulesService implements OnModuleInit {
  constructor(private readonly data: DataService, private readonly gl: GlService, private readonly funds: FundsService, private readonly party: PartyActiveService, private readonly auto: AutoPostingService, private readonly suppliers: SupplierPaymentsService) {}
  onModuleInit(): void {
    this.data.registerPublicRules((qr, writes) => this.check(qr, writes));
    this.data.registerAfterWrites((...a) => this.postJournals(...a));
  }

  /** المستندات المحفوظة في المجموعات القديمة: الحفظ بيرحّل القيد، والإلغاء بيرحّل عكسه — في نفس المعاملة */
  private async postJournals(...[qr, user, writes, posted]: Parameters<AfterWrites>): Promise<void> {
    if (posted.relabel) return;
    const items: { docType: string; docId: string }[] = [];
    for (const w of writes) for (const docType of DOC_TYPES.get(w.collection) ?? []) {
      if (w.kind === 'delete') await this.auto.reverse(qr.manager, docType, w.id, user, posted.reason ?? '');
      else if (w.kind !== 'update' || touchesJournal(w.collection, w.fields)) items.push({ docType, docId: w.id });
    }
    if (items.length) await this.auto.postMany(qr.manager, items, user);
  }

  private async check(qr: Runner, writes: PublicWrite[]): Promise<void> {
    /** اللي هيخرج من كل خزنة في الطلب كله — دفعتين مع بعض مايعدّوش الرصيد */
    const need = new Map<string, Money>();
    for (const w of writes) {
      const rule = RULES[w.collection];
      if (!rule || w.fields.every((f) => f === 'attachments')) continue;
      if (w.fields.some((f) => SERVER_FIELDS[w.collection].includes(f))) throw new BadRequestException({ statusCode: 400, code: 'SERVER_FIELD', message: 'ارتداد الشيك وخصم السلفة بيتسجّلوا من شاشتي الشيكات والمستحقات بس' });
      if (isRefund(w)) throw new BadRequestException({ statusCode: 400, code: 'REFUND_WINDOW', message: 'الاسترداد من شخص بيتسجّل من نافذة التحصيل بس، وتصحيحه بالإلغاء بسبب' });
      const p = rule.party(w.after);
      if (p) await this.party.assertActive(p[0], p[1], qr);
      const before = w.before, moved = !before || s(before.treasuryId) !== s(w.after.treasuryId);
      if (rule.cash(w.after) && (moved || !rule.cash(before!))) await this.gl.resolveTreasury(s(w.after.treasuryId), qr.manager);
      const id = s(w.after.treasuryId);
      if (!id || !rule.out(w.after)) continue;
      const had = before && !moved && rule.out(before) ? cost(before) : Money.zero();
      const more = cost(w.after).minus(had);
      if (more.cmp('0') > 0) need.set(id, (need.get(id) ?? Money.zero()).plus(more));
    }
    for (const [id, amount] of need) await this.funds.assertTreasury(qr.manager, id, amount);
    await this.suppliers.assertWithinDue(qr.manager, writes);
  }
}
