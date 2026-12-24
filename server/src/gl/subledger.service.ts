import { Injectable } from '@nestjs/common';
import { Money } from '../common/money';
import { costOf, fifoStock, stockValue } from '../inventory/inventory-rules';
import type { J } from './gl-rules';
import { PartiesRepository } from './parties.repository';
import { PostingRepository } from './posting.repository';
import { SubledgerRepository, SubledgerType } from './subledger.repository';
export type { SubledgerType } from './subledger.repository';

/**
 * رصيد طرف على حساب مراقبة واحد (العميل موجب = لينا، والمقاول موجب = علينا):
 *  - `docs`: مستنداته. `opening`: الباقي من الافتتاحي اللي مالوش مستند (رصيد بطاقة العميل، أو القيد الافتتاحي المرحَّل ناقص المستندات القديمة اللي هو مغطّيها).
 *  - `card`: رصيد البطاقة اللي لسه مش في الدفتر. `unposted`: مستندات لسه مش في الدفتر.
 */
export interface Position { docs: Money; opening: Money; card: Money; unposted: Money }
export interface PartyPositions { partyId: string; name: string; code: string; keys: Map<string, Position> }
export const SUBLEDGER_KEYS: Record<SubledgerType, string[]> = { customer: ['ar.control', 'ar.retention', 'ar.advances'], subcontractor: ['ap.subcontractors', 'ap.retention'] };
export const positionBalance = (p: Position) => p.docs.plus(p.opening);
const s = (v: unknown) => String(v ?? '').trim();
const amount = (v: unknown) => { const x = s(v); return /^-?\d+(\.\d+)?$/.test(x) ? Money.of(x) : Money.zero(); };

/** أرصدة العملاء ومقاولي الباطن من مستنداتهم وافتتاحيهم — مصدر واحد للافتتاحي والذمم والمطابقة */
@Injectable()
export class SubledgerService {
  constructor(private readonly repo: SubledgerRepository, private readonly parties: PartiesRepository, private readonly src: PostingRepository) {}

  async positions(type: SubledgerType, asOf: string): Promise<PartyPositions[]> {
    const posted = await this.src.openingDate();
    const from = posted && posted <= asOf ? posted : null;
    const [effects, openings, list, cards] = await Promise.all([this.repo.effects(type, asOf, from), from ? this.repo.openings(type, asOf) : [], this.parties.list(type), type === 'customer' && !from ? this.src.rows('clients.customers') : []]);
    const out = new Map<string, PartyPositions>(list.map((p) => [p.id, { partyId: p.id, name: p.name, code: p.code, keys: new Map() }]));
    const at = (id: string, key: string): Position => {
      const p = out.get(id) ?? out.set(id, { partyId: id, name: id, code: '', keys: new Map() }).get(id)!;
      return p.keys.get(key) ?? p.keys.set(key, { docs: Money.zero(), opening: Money.zero(), card: Money.zero(), unposted: Money.zero() }).get(key)!;
    };
    for (const e of effects) { const p = at(e.party_id, e.key); p.docs = Money.of(e.docs); p.unposted = Money.of(e.unposted); p.opening = p.opening.minus(e.before_opening); }
    for (const o of openings) { const p = at(o.party_id, o.key); p.opening = p.opening.plus(type === 'customer' ? o.balance : Money.of(o.balance).neg()); }
    for (const c of cards) { const v = amount(c.data.openingBalance); if (!v.isZero()) { const p = at(c.id, 'ar.control'); p.opening = v; p.card = v; } }
    return [...out.values()].filter((p) => p.keys.size);
  }

  /**
   * الجزء من الافتتاحي المرحَّل اللي مالوش مستند في البرنامج، لكل طرف وحساب — ده اللي بيتضاف على أرصدة المستندات في الذمم وحساب الطرف.
   * السالب بيتساب (الافتتاحي أقل من المستندات القديمة): المستند المفتوح مابيختفيش من الذمم بسبب رقم في الافتتاحي.
   */
  async postedOpenings(type: SubledgerType): Promise<{ partyId: string; name: string; keys: Map<string, Money> }[]> {
    if (!(await this.src.openingDate())) return [];
    return (await this.positions(type, '9999-12-31')).map((p) => ({ partyId: p.partyId, name: p.name, keys: new Map([...p.keys].filter(([, x]) => x.opening.cmp('0') > 0).map(([k, x]) => [k, x.opening])) })).filter((p) => p.keys.size);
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
}
