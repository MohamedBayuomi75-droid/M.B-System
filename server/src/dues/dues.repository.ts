import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import { sharedDoc, sharedRows } from '../common/coalesce';

export interface Row { id: string; data: Record<string, any>; rev: number } // eslint-disable-line @typescript-eslint/no-explicit-any

/** طبقة الوصول للبيانات (8.6.3): الصرف والخصومات ومدخلات الأرصدة — القراية من legacy_records (قبل النقل وبعده بنفس الشكل) */
@Injectable()
export class DuesRepository {
  constructor(@InjectDataSource() private readonly ds: DataSource) {}
  /** 11.8: برا الـ transaction القراية المتزامنة بتشارك استعلام واحد (sharedRows) */
  rows(collection: string, em?: EntityManager): Promise<Row[]> {
    return !em || em === this.ds.manager ? sharedRows(this.ds, collection) : em.query(`SELECT id, data, rev FROM legacy_records WHERE collection = $1 AND deleted_at IS NULL ORDER BY created_at, id`, [collection]);
  }
  async doc(key: string, em?: EntityManager): Promise<{ data: unknown; rev: number } | null> {
    if (!em || em === this.ds.manager) return sharedDoc(this.ds, key); // 11.8: القراية المتزامنة بتشارك
    const [r] = await em.query(`SELECT data, rev FROM docs WHERE key = $1`, [key]);
    return r ? { data: r.data, rev: Number(r.rev) } : null;
  }
  async docValue(key: string, em: EntityManager = this.ds.manager): Promise<unknown> { return (await this.doc(key, em))?.data; }
  async addEvent(em: EntityManager, action: string, id: string, payload: Record<string, unknown>, by: string): Promise<void> {
    const [{ n }] = await em.query(`SELECT count(*)::int AS n FROM integration_events WHERE aggregate_type = 'payment' AND aggregate_id = $1`, [id]);
    await em.query(`INSERT INTO integration_events (event_type, aggregate_type, aggregate_id, idempotency_key, payload, created_by) VALUES ($1, 'payment', $2, $3, $4::jsonb, $5)
      ON CONFLICT (idempotency_key) DO NOTHING`, [`payment.${action}`, id, `payment.${action}:${id}:${n + 1}`, JSON.stringify(payload), by]);
  }
}
