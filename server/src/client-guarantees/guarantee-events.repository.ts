import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';

export type Tx = EntityManager;
export interface EventRow {
  id: string; code: string; guarantee_id: string | null; received_id: string | null; kind: 'issue' | 'renew' | 'release' | 'seize' | 'liquidate'; event_date: string; cover: string; commission: string; extra: string; treasury_id: string | null; treasury_name: string | null;
  tender: boolean; account_key: string | null; project_id: string | null; new_expiry: string | null; letter_no: string | null; note: string | null; prev: Record<string, string | null>; status: string; rev: number;
  created_by: string; updated_by: string | null; approved_by: string | null; reject_reason: string | null; cancel_reason: string | null; journal: string | null; created_by_name: string | null; approved_by_name: string | null;
}
const EVENT = `SELECT e.*, e.event_date::text AS event_date, e.new_expiry::text AS new_expiry, t.name AS treasury_name, coalesce(nullif(c.name, ''), c.username) AS created_by_name, coalesce(nullif(p.name, ''), p.username) AS approved_by_name,
    (SELECT j.number FROM gl_journals j WHERE j.source_type = 'guarantee-event' AND j.source_id = e.id::text AND j.status = 'posted') AS journal
  FROM guarantee_events e LEFT JOIN treasuries t ON t.id::text = e.treasury_id LEFT JOIN users c ON c.id = e.created_by LEFT JOIN users p ON p.id = e.approved_by`;
export type OwnerTable = 'client_guarantees' | 'received_guarantees';

/** الحركات المالية لخطابات الضمان (الصادرة والواردة) — SQL بس */
@Injectable()
export class GuaranteeEventsRepository {
  constructor(@InjectDataSource() private readonly ds: DataSource) {}
  private m(em?: Tx) { return em ?? this.ds.manager; }

  async get(id: string, em?: Tx): Promise<EventRow | null> {
    if (em) await em.query(`SELECT 1 FROM guarantee_events WHERE id::text = $1 FOR UPDATE`, [id]);
    return (await this.m(em).query(`${EVENT} WHERE e.id::text = $1`, [id]))[0] ?? null;
  }
  /** حركات خطاب واحد بترتيب التسجيل، أو كل الحركات المنتظرة */
  ofOwner(ownerId: string, em?: Tx): Promise<EventRow[]> { return this.m(em).query(`${EVENT} WHERE coalesce(e.guarantee_id, e.received_id)::text = $1 ORDER BY e.created_at, e.code`, [ownerId]); }
  pending(em?: Tx): Promise<EventRow[]> { return this.m(em).query(`${EVENT} WHERE e.status = 'بانتظار الاعتماد' ORDER BY e.created_at`); }
  async openingDate(em?: Tx): Promise<string | null> { return (await this.m(em).query(`SELECT to_char(min(as_of), 'YYYY-MM-DD') AS d FROM gl_opening_sets WHERE status = 'posted'`))[0]?.d ?? null; }
  newId(em: Tx): Promise<string> { return em.query(`SELECT gen_random_uuid() AS id`).then((r) => r[0].id); }
  async insert(em: Tx, c: Record<string, unknown>): Promise<void> {
    const k = Object.keys(c);
    await em.query(`INSERT INTO guarantee_events (${k.join(', ')}) VALUES (${k.map((_, i) => `$${i + 1}`).join(', ')})`, k.map((x) => c[x]));
  }
  async update(em: Tx, id: string, set: Record<string, unknown>): Promise<void> { await this.set(em, 'guarantee_events', id, set); }
  async updateOwner(em: Tx, table: OwnerTable, id: string, set: Record<string, unknown>): Promise<void> { await this.set(em, table, id, set); }
  private async set(em: Tx, table: string, id: string, set: Record<string, unknown>): Promise<void> {
    const k = Object.keys(set);
    await em.query(`UPDATE ${table} SET ${k.map((x, i) => `${x} = $${i + 2}, `).join('')}rev = rev + 1, updated_at = now() WHERE id = $1`, [id, ...k.map((x) => set[x])]);
  }
  /** الخطاب مقفول للتعديل طول الحركة */
  async owner(em: Tx, table: OwnerTable, id: string): Promise<{ id: string; code: string; status: string; expiry_date: string | null; project_id: string | null; party_type: string | null; party_id: string | null; customer_id: string | null; letter_no: string | null } | null> {
    const own = table === 'client_guarantees' ? 'NULL AS party_type, NULL AS party_id, customer_id' : 'party_type, party_id, NULL AS customer_id';
    return (await em.query(`SELECT id, code, status, expiry_date::text AS expiry_date, project_id, letter_no, ${own} FROM ${table} WHERE id::text = $1 FOR UPDATE`, [id]))[0] ?? null;
  }
  async addRenewal(em: Tx, guaranteeId: string, from: string | null, to: string, letterNo: string | null, note: string | null, by: string): Promise<void> {
    await em.query(`INSERT INTO client_guarantee_renewals (guarantee_id, from_date, to_date, letter_no, note, created_by) VALUES ($1,$2,$3,$4,$5,$6)`, [guaranteeId, from, to, letterNo, note, by]);
  }
}
