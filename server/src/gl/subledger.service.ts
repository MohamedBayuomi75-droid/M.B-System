import { Injectable } from '@nestjs/common';
import { dayBefore } from '../common/date-only';
import { Money } from '../common/money';
import { costOf, fifoStock, stockValue } from '../inventory/inventory-rules';
import type { J } from './gl-rules';
import { partyKey } from './parties';
import { PartiesRepository } from './parties.repository';
import { PostingRepository } from './posting.repository';
import { SubledgerRepository, SubledgerType } from './subledger.repository';
export type { SubledgerType } from './subledger.repository';

/**
 * رصيد طرف على حساب مراقبة واحد (العميل موجب = لينا، والمقاول موجب = علينا):
 *  - `docs`: مستنداته. `opening`: الباقي من الافتتاحي اللي مالوش مستند (رصيد بطاقة العميل، أو القيد الافتتاحي المرحَّل ناقص المستندات القديمة اللي هو مغطّيها).
 *    لو الافتتاحي المرحَّل مش مغطّي المستندات القديمة، المستندات بتفضل بقيمتها كاملة، فالفرق بيظهر «مش مفسّر» في المطابقة وما بيتغطّاش.
 *    `before`: قد إيه — رصيد الطرف من قبل تاريخ القطع (مستنداته وبطاقته) ناقص اللي في القيد الافتتاحي.
 *  - `card`: رصيد البطاقة اللي لسه مش في الدفتر. `unposted`: مستندات لسه مش في الدفتر.
 */
export interface Position { docs: Money; opening: Money; before: Money; card: Money; unposted: Money }
export interface PartyPositions { partyId: string; name: string; code: string; keys: Map<string, Position> }
export const SUBLEDGER_KEYS: Record<SubledgerType, string[]> = { customer: ['ar.control', 'ar.retention', 'ar.advances'], subcontractor: ['ap.subcontractors', 'ap.retention'] };
export const positionBalance = (p: Position) => p.docs.plus(p.opening);
/** الافتتاحي مغطّي المستندات القديمة: في نفس اتجاهها ومش أقل منها */
const covers = (opening: Money, old: Money) => old.isZero() || (opening.isNegative() === old.isNegative() && opening.abs().cmp(old.abs()) >= 0);
const s = (v: unknown) => String(v ?? '').trim();
/** اتصال الحفظ اللي شغّال: من غيره القراية بتطلب اتصال تاني وهي ماسكة الأول */
type Em = Parameters<PostingRepository['openingDate']>[0];
const amount = (v: unknown) => { const x = s(v); return /^-?\d+(\.\d+)?$/.test(x) ? Money.of(x) : Money.zero(); };

/** أرصدة العملاء ومقاولي الباطن من مستنداتهم وافتتاحيهم — مصدر واحد للافتتاحي والذمم والمطابقة */
@Injectable()
export class SubledgerService {
  constructor(private readonly repo: SubledgerRepository, private readonly parties: PartiesRepository, private readonly src: PostingRepository) {}

  async positions(type: SubledgerType, asOf: string, em?: Em): Promise<PartyPositions[]> {
    const posted = await this.src.openingDate(em);
    const from = posted && posted <= asOf ? posted : null;
    const [effects, openings, list, cards] = [await this.repo.effects(type, asOf, from, em), from ? await this.repo.openings(type, asOf, em) : [], await this.parties.list(type, em), type === 'customer' ? await this.src.rows('clients.customers', em) : []];
    const out = new Map<string, PartyPositions>(list.map((p) => [p.id, { partyId: p.id, name: p.name, code: p.code, keys: new Map() }]));
    const at = (id: string, key: string): Position => {
      const p = out.get(id) ?? out.set(id, { partyId: id, name: id, code: '', keys: new Map() }).get(id)!;
      return p.keys.get(key) ?? p.keys.set(key, { docs: Money.zero(), opening: Money.zero(), before: Money.zero(), card: Money.zero(), unposted: Money.zero() }).get(key)!;
    };
    for (const e of effects) { const p = at(e.party_id, e.key); p.docs = Money.of(e.docs); p.unposted = Money.of(e.unposted); }
    // رصيد البطاقة: قبل الترحيل لسه برّه الدفتر، وبعده جزء من القديم اللي الافتتاحي المفروض يغطيه
    for (const c of cards) { const v = amount(c.data.openingBalance); if (!v.isZero()) { const p = at(c.id, 'ar.control'); p.opening = v; if (!from) p.card = v; } }
    if (from) {
      const k = (id: string, key: string) => `${id}\u0000${key}`;
      const docsBefore = new Map(effects.map((e) => [k(e.party_id, e.key), Money.of(e.before_opening)])), inLedger = new Map(openings.map((o) => [k(o.party_id, o.key), type === 'customer' ? Money.of(o.balance) : Money.of(o.balance).neg()]));
      for (const o of openings) at(o.party_id, o.key);
      for (const [id, party] of out) for (const [key, p] of party.keys) {
        const old = docsBefore.get(k(id, key)) ?? Money.zero(), opening = inLedger.get(k(id, key)) ?? Money.zero();
        if (covers(opening, old.plus(p.opening))) p.opening = opening.minus(old); else p.before = old.plus(p.opening).minus(opening);
      }
    }
    return [...out.values()].filter((p) => p.keys.size);
  }

  /**
   * الجزء من الافتتاحي المرحَّل اللي مالوش مستند في البرنامج، لكل طرف وحساب — ده اللي بيتضاف على أرصدة المستندات في حساب الطرف. السالب = الطرف مدين لينا (دفعة مقدمة من قبل الافتتاحي).
   * الافتتاحي اللي مش مغطّي المستندات القديمة بيتساب: المستند المفتوح مابيختفيش من الذمم بسبب رقم في الافتتاحي.
   */
  async postedOpenings(type: SubledgerType, em?: Em): Promise<{ partyId: string; name: string; keys: Map<string, Money> }[]> {
    if (!(await this.src.openingDate(em))) return [];
    return (await this.positions(type, '9999-12-31', em)).map((p) => ({ partyId: p.partyId, name: p.name, keys: new Map([...p.keys].filter(([, x]) => !x.opening.isZero()).map(([k, x]) => [k, x.opening])) })).filter((p) => p.keys.size);
  }

  /** رصيد كل طرف في الأستاذ على حسابات المراقبة بتاعته، والسطور اللي من غير طرف */
  async ledger(type: SubledgerType, accountIds: string[], asOf: string): Promise<{ map: Map<string, Money>; noParty: Money }> {
    const rows = type === 'subcontractor' ? await this.repo.subcontractorLedger(accountIds, asOf)
      : (await this.src.partyBalances(accountIds, asOf)).map((r) => ({ party_id: r.party_type === 'customer' ? r.party_id : null, balance: r.balance }));
    const map = new Map<string, Money>(); let noParty = Money.zero();
    const signed = (v: string) => (type === 'customer' ? Money.of(v).neg() : Money.of(v));
    for (const r of rows) { if (r.party_id) map.set(r.party_id, (map.get(r.party_id) ?? Money.zero()).plus(signed(r.balance))); else noParty = noParty.plus(signed(r.balance)); }
    return { map, noParty };
  }

  /** قيمة المخزون بالوارد أولاً لحد التاريخ (كل المخازن)، والحركات بترتيبها */
  async stock(asOf: string): Promise<{ value: Money; moves: { id: string; data: J }[] }> {
    const [items, all] = await Promise.all([this.src.rows('warehouses.items'), this.src.rows('warehouses.movements')]);
    const date = (d: J) => s(d.date) || '0000-01-01', no = (id: string) => BigInt(/(\d+)\s*$/.exec(id)?.[1] ?? 0);
    const moves = all.filter((m) => m.data.itemId != null && date(m.data) <= asOf)
      .sort((a, b) => date(a.data).localeCompare(date(b.data)) || (no(a.id) < no(b.id) ? -1 : no(a.id) > no(b.id) ? 1 : a.id.localeCompare(b.id)));
    const st = fifoStock(moves.map((m) => ({ type: s(m.data.type), item_id: s(m.data.itemId), qty: s(m.data.qty) || '0', location_id: s(m.data.locationId), to_location_id: s(m.data.toLocationId), unit_cost: s(m.data.unitCost) || null })));
    return { value: Money.sum(items.map((i) => stockValue(st, i.id, null, costOf(s(i.data.avgCost) || null, s(i.data.lastCost) || null)).value)), moves };
  }
  soldCost(from: string, to: string) { return this.repo.soldCost(from, to); }
  /** مخزون أول المدة اللي مش في القيد الافتتاحي: قيمته قبل تاريخ القطع − رصيد حسابه في القيد */
  async stockBeforeOpening(accountId: string, openingDate: string, asOf: string): Promise<Money> {
    const [stock, entry] = await Promise.all([this.stock(dayBefore(openingDate)), this.repo.openingOf(accountId, asOf)]);
    return stock.value.minus(entry);
  }
  /** رصيد كل مورد على 2211 في القيد الافتتاحي المرحَّل (دائن − مدين) */
  async supplierOpenings(asOf: string): Promise<Map<string, Money>> {
    return new Map((await this.repo.openings('supplier', asOf)).filter((o) => o.key === 'ap.control').map((o) => [o.party_id, Money.of(o.balance).neg()]));
  }
  /** القيود اليدوية على حسابات الأطراف دي (دائن − مدين) لكل طرف — مالهاش مستند، فمش في رصيده الفرعي */
  async manual(accountIds: string[], asOf: string): Promise<Map<string, Money>> {
    return new Map((await this.repo.manual(accountIds, asOf)).map((r) => [partyKey(r.party_type, r.party_id), Money.of(r.balance)]));
  }
}
