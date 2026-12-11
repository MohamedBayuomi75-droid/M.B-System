import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';

export type Tx = EntityManager;
export interface OppRow { id: string; code: string; customer_id: string; title: string; stage: string; expected_value: string; source: string | null; opp_date: string | null; next_follow_up: string | null;
  notes: string | null; status: string; cancel_reason: string | null; rev: number; created_by: string; created_at: Date; updated_at: Date }
export interface ActRow { id: string; code: string; customer_id: string; opportunity_id: string | null; channel: string; activity_date: string; note: string; next_date: string | null; done_at: Date | null;
  status: string; cancel_reason: string | null; rev: number; created_by: string; created_at: Date }

/** طبقة الوصول لـ CRM — SQL بس (التواريخ ::text عشان مفيش إزاحة منطقة زمنية) */
@Injectable()
export class ClientCrmRepository {
  constructor(@InjectDataSource() private readonly ds: DataSource) {}
  private m(em?: Tx) { return em ?? this.ds.manager; }
  private static readonly OPP = `id, code, customer_id, title, stage, expected_value, source, opp_date::text AS opp_date, next_follow_up::text AS next_follow_up, notes, status, cancel_reason, rev, created_by, created_at, updated_at`;
  private static readonly ACT = `id, code, customer_id, opportunity_id::text AS opportunity_id, channel, activity_date::text AS activity_date, note, next_date::text AS next_date, done_at, status, cancel_reason, rev, created_by, created_at`;

  opps(customerId?: string): Promise<OppRow[]> {
    return this.ds.query(`SELECT ${ClientCrmRepository.OPP} FROM client_opportunities ${customerId ? 'WHERE customer_id = $1' : ''} ORDER BY created_at DESC LIMIT 2000`, customerId ? [customerId] : []);
  }
  async opp(id: string, em?: Tx, lock = false): Promise<OppRow | null> {
    return (await this.m(em).query(`SELECT ${ClientCrmRepository.OPP} FROM client_opportunities WHERE id::text = $1 ${lock ? 'FOR UPDATE' : ''}`, [id]))[0] ?? null;
  }
  acts(customerId?: string): Promise<ActRow[]> {
    return this.ds.query(`SELECT ${ClientCrmRepository.ACT} FROM client_activities ${customerId ? 'WHERE customer_id = $1' : ''} ORDER BY activity_date DESC, created_at DESC LIMIT 2000`, customerId ? [customerId] : []);
  }
  async act(id: string, em?: Tx, lock = false): Promise<ActRow | null> {
    return (await this.m(em).query(`SELECT ${ClientCrmRepository.ACT} FROM client_activities WHERE id::text = $1 ${lock ? 'FOR UPDATE' : ''}`, [id]))[0] ?? null;
  }
  newId(em: Tx): Promise<string> { return em.query(`SELECT gen_random_uuid() AS id`).then((r) => r[0].id); }
  async insert(em: Tx, table: 'client_opportunities' | 'client_activities', id: string, c: Record<string, unknown>): Promise<void> {
    const k = Object.keys(c);
    await em.query(`INSERT INTO ${table} (id, ${k.join(', ')}) VALUES ($1, ${k.map((_, i) => `$${i + 2}`).join(', ')})`, [id, ...k.map((x) => c[x])]);
  }
  async update(em: Tx, table: 'client_opportunities' | 'client_activities', id: string, set: Record<string, unknown>): Promise<void> {
    const k = Object.keys(set);
    await em.query(`UPDATE ${table} SET ${k.map((x, i) => `${x} = $${i + 2}`).join(', ')}, rev = rev + 1, updated_at = now() WHERE id = $1`, [id, ...k.map((x) => set[x])]);
  }
  async customerExists(id: string): Promise<boolean> {
    return (await this.ds.query(`SELECT 1 FROM legacy_records WHERE collection = 'clients.customers' AND id = $1 AND deleted_at IS NULL`, [id])).length > 0;
  }
  customerNames(): Promise<{ id: string; name: string }[]> {
    return this.ds.query(`SELECT id, coalesce(data->>'name', id) AS name FROM legacy_records WHERE collection = 'clients.customers' AND deleted_at IS NULL ORDER BY 2 LIMIT 5000`);
  }
}
