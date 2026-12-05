import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import { sharedRows } from '../common/coalesce';

export interface Row { id: string; data: Record<string, any>; rev: number } // eslint-disable-line @typescript-eslint/no-explicit-any

/** طبقة الوصول للبيانات (8.4.4): الإجازات والأشخاص — القراية من legacy_records (قبل النقل وبعده بنفس الشكل) والإعدادات من docs */
@Injectable()
export class LeavesRepository {
  constructor(@InjectDataSource() private readonly ds: DataSource) {}
  /** 11.8: برا الـ transaction القراية المتزامنة بتشارك استعلام واحد (sharedRows) */
  rows(collection: string, em?: EntityManager): Promise<Row[]> {
    return !em || em === this.ds.manager ? sharedRows(this.ds, collection) : em.query(`SELECT id, data, rev FROM legacy_records WHERE collection = $1 AND deleted_at IS NULL ORDER BY created_at, id`, [collection]);
  }
  async doc(key: string, em: EntityManager = this.ds.manager): Promise<Record<string, any>> { // eslint-disable-line @typescript-eslint/no-explicit-any
    const [r] = await em.query(`SELECT data FROM docs WHERE key = $1`, [key]);
    return r?.data && typeof r.data === 'object' ? r.data : {};
  }
  /** قيمة مستند زي ما هي (ومنها العلامات true/false) — لتخطيط النافذة */
  async docValue(key: string, em: EntityManager = this.ds.manager): Promise<unknown> {
    const [r] = await em.query(`SELECT data FROM docs WHERE key = $1`, [key]);
    return r ? r.data : undefined;
  }
  events(id: string, em: EntityManager = this.ds.manager): Promise<{ type: string; key: string }[]> {
    return em.query(`SELECT event_type AS type, idempotency_key AS key FROM integration_events WHERE aggregate_type = 'leave' AND aggregate_id = $1 ORDER BY seq`, [id]);
  }
  /** حدث leave.<action> (مرة لكل حفظ) */
  async addEvent(em: EntityManager, action: string, id: string, payload: Record<string, unknown>, by: string): Promise<void> {
    const [{ n }] = await em.query(`SELECT count(*)::int AS n FROM integration_events WHERE aggregate_type = 'leave' AND aggregate_id = $1`, [id]);
    await em.query(`INSERT INTO integration_events (event_type, aggregate_type, aggregate_id, idempotency_key, payload, created_by) VALUES ($1, 'leave', $2, $3, $4::jsonb, $5)
      ON CONFLICT (idempotency_key) DO NOTHING`, [`leave.${action}`, id, `leave.${action}:${id}:${n + 1}`, JSON.stringify(payload), by]);
  }
  async source(em: EntityManager = this.ds.manager): Promise<'legacy-records' | 'relational'> {
    return (await em.query(`SELECT 1 FROM module_cutover WHERE collection = 'leaves'`)).length ? 'relational' : 'legacy-records';
  }
}
