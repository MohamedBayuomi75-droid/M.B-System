import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import { thresholdsOf } from '../common/alert-periods';

export type Tx = EntityManager;
export interface ReceivedRow {
  id: string; code: string; party_type: 'subcontractor' | 'supplier'; party_id: string; party_name: string | null; project_id: string | null; project_name: string | null; type: string; letter_no: string | null; bank: string | null; amount: string;
  issue_date: string; expiry_date: string | null; notes: string | null; status: string; closed_date: string | null; closed_note: string | null; cancel_reason: string | null; rev: number; created_by: string;
}
const RECEIVED = `SELECT r.*, r.issue_date::text AS issue_date, r.expiry_date::text AS expiry_date, r.closed_date::text AS closed_date, coalesce(c.name, s.data->>'name') AS party_name, p.data->>'name' AS project_name
  FROM received_guarantees r LEFT JOIN subcontractors c ON r.party_type = 'subcontractor' AND c.id::text = r.party_id LEFT JOIN legacy_records s ON r.party_type = 'supplier' AND s.collection = 'ledger.suppliers' AND s.id = r.party_id
  LEFT JOIN legacy_records p ON p.collection = 'projects' AND p.id = r.project_id`;

/** خطابات الضمان الواردة (لصالحنا) — SQL بس */
@Injectable()
export class ReceivedGuaranteesRepository {
  constructor(@InjectDataSource() private readonly ds: DataSource) {}
  private m(em?: Tx) { return em ?? this.ds.manager; }
  /** مدة تنبيه قرب الانتهاء من الإعدادات */
  async soonDays(): Promise<number> { return thresholdsOf((await this.ds.query(`SELECT data FROM docs WHERE key = 'settings'`))[0]?.data).guaranteeSoonDays; }

  list(): Promise<ReceivedRow[]> { return this.ds.query(`${RECEIVED} ORDER BY coalesce(r.expiry_date, '9999-12-31'::date), r.created_at LIMIT 1000`); }
  async get(id: string, em?: Tx): Promise<ReceivedRow | null> {
    if (em) await em.query(`SELECT 1 FROM received_guarantees WHERE id::text = $1 FOR UPDATE`, [id]);
    return (await this.m(em).query(`${RECEIVED} WHERE r.id::text = $1`, [id]))[0] ?? null;
  }
  suppliers(): Promise<{ id: string; name: string }[]> { return this.ds.query(`SELECT id, coalesce(data->>'name', id) AS name FROM legacy_records WHERE collection = 'ledger.suppliers' AND deleted_at IS NULL ORDER BY 2 LIMIT 3000`); }
  subcontractors(): Promise<{ id: string; name: string }[]> { return this.ds.query(`SELECT id::text AS id, name FROM subcontractors WHERE active ORDER BY name`); }
  projects(): Promise<{ id: string; name: string }[]> { return this.ds.query(`SELECT id, coalesce(data->>'name', id) AS name FROM legacy_records WHERE collection = 'projects' AND deleted_at IS NULL ORDER BY 2`); }
  /** null = مش موجود؛ false = موقوف */
  async party(type: string, id: string): Promise<boolean | null> {
    const [r] = type === 'subcontractor' ? await this.ds.query(`SELECT active FROM subcontractors WHERE id::text = $1`, [id]) : await this.ds.query(`SELECT true AS active FROM legacy_records WHERE collection = 'ledger.suppliers' AND id = $1 AND deleted_at IS NULL`, [id]);
    return r ? !!r.active : null;
  }
  async projectExists(id: string, em?: Tx): Promise<boolean> { return (await this.m(em).query(`SELECT 1 FROM legacy_records WHERE collection = 'projects' AND id = $1 AND deleted_at IS NULL`, [id])).length > 0; }
  newId(em: Tx): Promise<string> { return em.query(`SELECT gen_random_uuid() AS id`).then((r) => r[0].id); }
  async insert(em: Tx, c: Record<string, unknown>): Promise<void> {
    const k = Object.keys(c);
    await em.query(`INSERT INTO received_guarantees (${k.join(', ')}) VALUES (${k.map((_, i) => `$${i + 1}`).join(', ')})`, k.map((x) => c[x]));
  }
  async update(em: Tx, id: string, set: Record<string, unknown>): Promise<void> {
    const k = Object.keys(set);
    await em.query(`UPDATE received_guarantees SET ${k.map((x, i) => `${x} = $${i + 2}, `).join('')}rev = rev + 1, updated_at = now() WHERE id = $1`, [id, ...k.map((x) => set[x])]);
  }
}
