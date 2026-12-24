import { Injectable, OnModuleInit } from '@nestjs/common';
import { Money } from '../common/money';
import { DataService, PublicWrite } from '../data/data.service';
import { FundsService } from '../gl/funds.service';
import { GlService } from '../gl/gl.service';
import { PartyActiveService } from '../party-status/party-active.service';
import type { PartyKind } from '../party-status/party-status.rules';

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
    out: (d) => d.type === 'pay',
    party: (d) => { const kind = s(d.personType) || 'worker'; return PERSON_KINDS.includes(kind) ? [kind as PartyKind, s(d.personId || d.workerId)] : null; },
  },
};

/** الدفعات الجاية من المزامنة القديمة بتمشي على نفس قواعد شاشاتها: الخزنة إلزامية، والرصيد يكفي، والطرف مش موقوف */
@Injectable()
export class SyncRulesService implements OnModuleInit {
  constructor(private readonly data: DataService, private readonly gl: GlService, private readonly funds: FundsService, private readonly party: PartyActiveService) {}
  onModuleInit(): void { this.data.registerPublicRules((qr, writes) => this.check(qr, writes)); }

  private async check(qr: Runner, writes: PublicWrite[]): Promise<void> {
    /** اللي هيخرج من كل خزنة في الطلب كله — دفعتين مع بعض مايعدّوش الرصيد */
    const need = new Map<string, Money>();
    for (const w of writes) {
      const rule = RULES[w.collection];
      if (!rule || w.fields.every((f) => f === 'attachments')) continue;
      const p = rule.party(w.after);
      if (p) await this.party.assertActive(p[0], p[1], qr);
      const before = w.before, moved = !before || s(before.treasuryId) !== s(w.after.treasuryId);
      if (rule.cash(w.after) && (moved || !rule.cash(before!))) await this.gl.resolveTreasury(s(w.after.treasuryId));
      const id = s(w.after.treasuryId);
      if (!id || !rule.out(w.after)) continue;
      const had = before && !moved && rule.out(before) ? money(before.amount) : Money.zero();
      const more = money(w.after.amount).minus(had);
      if (more.cmp('0') > 0) need.set(id, (need.get(id) ?? Money.zero()).plus(more));
    }
    for (const [id, amount] of need) await this.funds.assertTreasury(qr.manager, id, amount);
  }
}
