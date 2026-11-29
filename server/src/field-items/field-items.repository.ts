import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import type { J } from './field-item-rules';

const COLS = `id, kind, number, project_id, project, to_char(date, 'YYYY-MM-DD') AS date, title, description, owner_id, to_char(due_date, 'YYYY-MM-DD') AS due_date, priority, status, details,
  source_kind, source_id, opened_by, closed_by, closed_at, closure_note, row_version, created_at, updated_at`;

/** طبقة الوصول (9.1): جدول field_items وسجله، والمرفقات (عدد دليل الإغلاق)، والمستخدمين والمشاريع للاختيار */
@Injectable()
export class FieldItemsRepository {
  constructor(@InjectDataSource() private readonly ds: DataSource) {}
  private m(em?: EntityManager) { return em ?? this.ds.manager; }
  list(em?: EntityManager): Promise<J[]> { return this.m(em).query(`SELECT ${COLS} FROM field_items WHERE deleted_at IS NULL ORDER BY date DESC, number DESC`); }
  async one(id: string, em?: EntityManager, lock = false): Promise<J | null> {
    return (await this.m(em).query(`SELECT ${COLS} FROM field_items WHERE id = $1 AND deleted_at IS NULL${lock ? ' FOR UPDATE' : ''}`, [id]))[0] ?? null;
  }
  async insert(em: EntityManager, r: J): Promise<void> {
    await em.query(`INSERT INTO field_items (id, kind, number, project_id, project, date, title, description, owner_id, due_date, priority, details, source_kind, source_id, opened_by)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::jsonb, $13, $14, $15)`,
      [r.id, r.kind, r.number, r.project_id, r.project, r.date, r.title, r.description, r.owner_id, r.due_date, r.priority, JSON.stringify(r.details || {}), r.source_kind, r.source_id, r.opened_by]);
  }
  async update(em: EntityManager, id: string, set: J): Promise<void> {
    const keys = Object.keys(set); if (!keys.length) return;
    const sql = keys.map((k, i) => `${k} = $${i + 2}${k === 'details' ? '::jsonb' : ''}`).join(', ');
    await em.query(`UPDATE field_items SET ${sql}, row_version = row_version + 1, updated_at = now() WHERE id = $1`, [id, ...keys.map((k) => (k === 'details' ? JSON.stringify(set[k]) : set[k]))]);
  }
  async history(id: string, em?: EntityManager): Promise<J[]> {
    return this.m(em).query(`SELECT h.at, h.action, h.from_status, h.to_status, h.note, h.changes, coalesce(nullif(u.name, ''), u.username, '') AS by_name
      FROM field_item_history h LEFT JOIN users u ON u.id = h.by WHERE h.item_id = $1 ORDER BY h.at, h.id`, [id]);
  }
  async addHistory(em: EntityManager, h: { item_id: string; by: string; action: string; from_status?: string | null; to_status?: string | null; note?: string | null; changes?: J }): Promise<void> {
    await em.query(`INSERT INTO field_item_history (item_id, by, action, from_status, to_status, note, changes) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)`,
      [h.item_id, h.by, h.action, h.from_status ?? null, h.to_status ?? null, h.note ?? null, JSON.stringify(h.changes || {})]);
  }
  async evidenceCount(id: string, em?: EntityManager): Promise<number> {
    return (await this.m(em).query(`SELECT count(*)::int AS n FROM attachments WHERE owner_collection = 'safety.items' AND owner_id = $1 AND deleted_at IS NULL AND superseded_at IS NULL`, [id]))[0].n;
  }
  async evidenceCounts(em?: EntityManager): Promise<Map<string, number>> {
    const rows = await this.m(em).query(`SELECT owner_id, count(*)::int AS n FROM attachments WHERE owner_collection = 'safety.items' AND deleted_at IS NULL AND superseded_at IS NULL GROUP BY owner_id`);
    return new Map(rows.map((r: { owner_id: string; n: number }) => [r.owner_id, r.n]));
  }
  users(em?: EntityManager): Promise<{ id: string; name: string; username: string }[]> {
    return this.m(em).query(`SELECT id, coalesce(name, '') AS name, username FROM users WHERE active ORDER BY name, username`);
  }
  projects(em?: EntityManager): Promise<{ id: string; name: string; code: string }[]> {
    return this.m(em).query(`SELECT id, coalesce(data->>'name', '') AS name, coalesce(data->>'code', '') AS code FROM legacy_records WHERE collection = 'projects' AND deleted_at IS NULL ORDER BY data->>'name'`);
  }
  /** أسماء من البرنامج القديم للربط (العمال والمعدات) */
  people(collection: 'workers' | 'equipment', em?: EntityManager): Promise<{ id: string; name: string; code: string }[]> {
    return this.m(em).query(`SELECT id, coalesce(data->>'name', '') AS name, coalesce(data->>'code', '') AS code FROM legacy_records WHERE collection = $1 AND deleted_at IS NULL ORDER BY data->>'name'`, [collection]);
  }
  /** البنود اللي اتفتحت من بند تاني (متابعة التفتيش، والإجراءات التصحيحية) */
  children(kind: string, id: string, em?: EntityManager): Promise<J[]> {
    return this.m(em).query(`SELECT id, kind, number, title, status FROM field_items WHERE source_kind = $1 AND source_id = $2 AND deleted_at IS NULL ORDER BY number`, [kind, id]);
  }
  async addEvent(em: EntityManager, action: string, id: string, payload: J, by: string): Promise<void> {
    const [{ n }] = await em.query(`SELECT count(*)::int AS n FROM integration_events WHERE aggregate_type = 'field-item' AND aggregate_id = $1`, [id]);
    await em.query(`INSERT INTO integration_events (event_type, aggregate_type, aggregate_id, idempotency_key, payload, created_by) VALUES ($1, 'field-item', $2, $3, $4::jsonb, $5)
      ON CONFLICT (idempotency_key) DO NOTHING`, [`field-item.${action}`, id, `field-item.${action}:${id}:${n + 1}`, JSON.stringify(payload), by]);
  }
}
