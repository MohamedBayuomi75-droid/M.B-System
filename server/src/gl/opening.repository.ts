import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import type { J } from './gl-rules';

const SCOLS = `id, to_char(as_of, 'YYYY-MM-DD') AS as_of, status, journal_id, approval_request_id, accepted_differences, differences_reason, created_by, posted_by, posted_at, cancel_reason, row_version, created_at`;

/** طبقة الوصول (10.6): مجموعات الأرصدة الافتتاحية وسطورها */
@Injectable()
export class OpeningRepository {
  constructor(@InjectDataSource() private readonly ds: DataSource) {}
  private m(em?: EntityManager) { return em ?? this.ds.manager; }
  sets(em?: EntityManager): Promise<J[]> { return this.m(em).query(`SELECT ${SCOLS} FROM gl_opening_sets ORDER BY created_at DESC`); }
  async set(id: string, em?: EntityManager, lock = false): Promise<J | null> { return (await this.m(em).query(`SELECT ${SCOLS} FROM gl_opening_sets WHERE id = $1${lock ? ' FOR UPDATE' : ''}`, [id]))[0] ?? null; }
  async insertSet(em: EntityManager, id: string, asOf: string, by: string): Promise<void> { await em.query(`INSERT INTO gl_opening_sets (id, as_of, created_by) VALUES ($1, $2, $3)`, [id, asOf, by]); }
  async updateSet(em: EntityManager, id: string, set: J): Promise<void> {
    const keys = Object.keys(set); if (!keys.length) return;
    await em.query(`UPDATE gl_opening_sets SET ${keys.map((k, i) => `${k} = $${i + 2}`).join(', ')}, row_version = row_version + 1, updated_at = now() WHERE id = $1`, [id, ...keys.map((k) => set[k])]);
  }
  lines(setId: string, em?: EntityManager): Promise<J[]> {
    return this.m(em).query(`SELECT l.line_no, l.account_id, a.code AS account_code, a.name AS account_name, a.system_key, l.cost_center_id, cc.code AS cc_code, l.party_type, l.party_id,
      l.debit::text AS debit, l.credit::text AS credit, l.description, l.evidence FROM gl_opening_lines l JOIN gl_accounts a ON a.id = l.account_id LEFT JOIN cost_centers cc ON cc.id = l.cost_center_id
      WHERE l.set_id = $1 ORDER BY l.line_no`, [setId]);
  }
  async replaceLines(em: EntityManager, setId: string, lines: J[]): Promise<void> {
    await em.query(`DELETE FROM gl_opening_lines WHERE set_id = $1`, [setId]);
    for (const [i, l] of lines.entries()) {
      await em.query(`INSERT INTO gl_opening_lines (set_id, line_no, account_id, cost_center_id, party_type, party_id, debit, credit, description, evidence) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [setId, i + 1, l.account_id, l.cost_center_id ?? null, l.party_type ?? null, l.party_id ?? null, l.debit, l.credit, l.description ?? '', l.evidence ?? '']);
    }
  }
  async insertJournal(em: EntityManager, j: J, lines: J[]): Promise<void> {
    await em.query(`INSERT INTO gl_journals (id, date, description, total, created_by, source, source_type, source_id) VALUES ($1, $2, $3, $4, $5, 'opening', 'opening', $6)`, [j.id, j.date, j.description, j.total, j.created_by, j.source_id]);
    for (const [i, l] of lines.entries()) {
      await em.query(`INSERT INTO gl_journal_lines (journal_id, line_no, account_id, cost_center_id, debit, credit, description, party_type, party_id) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
        [j.id, i + 1, l.account_id, l.cost_center_id ?? null, l.debit, l.credit, l.description || l.evidence || '', l.party_type ?? null, l.party_id ?? null]);
    }
  }
  async postJournal(em: EntityManager, id: string, number: string, by: string): Promise<void> {
    await em.query(`UPDATE gl_journals SET status = 'posted', number = $2, posted_by = $3, posted_at = now(), row_version = row_version + 1, updated_at = now() WHERE id = $1`, [id, number, by]);
  }
  async addEvent(em: EntityManager, type: string, id: string, payload: J, by: string): Promise<void> {
    const [{ n }] = await em.query(`SELECT count(*)::int AS n FROM integration_events WHERE aggregate_type = 'gl-opening' AND aggregate_id = $1`, [id]);
    await em.query(`INSERT INTO integration_events (event_type, aggregate_type, aggregate_id, idempotency_key, payload, created_by) VALUES ($1, 'gl-opening', $2, $3, $4::jsonb, $5)
      ON CONFLICT (idempotency_key) DO NOTHING`, [type, id, `${type}:${id}:${n + 1}`, JSON.stringify(payload), by]);
  }
}
