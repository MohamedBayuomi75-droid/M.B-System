import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import { sharedRows } from '../common/coalesce';

export interface Row { id: string; data: Record<string, any>; rev: number } // eslint-disable-line @typescript-eslint/no-explicit-any

/** طبقة الوصول للبيانات (8.8.3): التكاليف ومدخلات تكلفة المشروع — القراية من legacy_records (قبل النقل وبعده بنفس الشكل) والمستندات من docs */
@Injectable()
export class CostsRepository {
  constructor(@InjectDataSource() private readonly ds: DataSource) {}
  /** 11.8: برا الـ transaction القراية المتزامنة بتشارك استعلام واحد (sharedRows) */
  rows(collection: string, em?: EntityManager): Promise<Row[]> {
    return sharedRows(this.ds, collection, em); // 12.5ب: الكاش برا الـ transaction وجوه الحفظ قبل الكتابة (common/coalesce.ts)
  }
  private subcontract: { sig: string; rows: Record<string, unknown>[] } = { sig: '[]', rows: [] };
  /** أعمال المستخلصات المعتمدة لمقاولي الباطن. نفس المصفوفة طول ما البيانات ماتغيرتش (عشان memo التكلفة) */
  async subcontractRows(em: EntityManager = this.ds.manager): Promise<Record<string, unknown>[]> {
    const rows = await em.query(`SELECT c.id::text AS id, coalesce(r.data->>'name', '') AS project, to_char(c.cert_date, 'YYYY-MM-DD') AS date, c.works::text AS amount
      FROM subcontractor_certificates c JOIN legacy_records r ON r.collection = 'projects' AND r.id = c.project_id WHERE c.status = 'معتمد' ORDER BY c.id`);
    const sig = JSON.stringify(rows);
    if (sig !== this.subcontract.sig) this.subcontract = { sig, rows };
    return this.subcontract.rows;
  }
  async doc(key: string, em: EntityManager = this.ds.manager): Promise<{ data: unknown; rev: number } | null> {
    const [r] = await em.query(`SELECT data, rev FROM docs WHERE key = $1`, [key]);
    return r ? { data: r.data, rev: Number(r.rev) } : null;
  }
  /** حدث cost.saved / cost.deleted (مرة لكل حفظ) */
  async addEvent(em: EntityManager, action: 'saved' | 'deleted', id: string, payload: Record<string, unknown>, by: string): Promise<void> {
    const [{ n }] = await em.query(`SELECT count(*)::int AS n FROM integration_events WHERE aggregate_type = 'cost' AND aggregate_id = $1`, [id]);
    await em.query(`INSERT INTO integration_events (event_type, aggregate_type, aggregate_id, idempotency_key, payload, created_by) VALUES ($1, 'cost', $2, $3, $4::jsonb, $5)
      ON CONFLICT (idempotency_key) DO NOTHING`, [`cost.${action}`, id, `cost.${action}:${id}:${n + 1}`, JSON.stringify(payload), by]);
  }
  events(id: string, em: EntityManager = this.ds.manager): Promise<{ type: string; key: string }[]> {
    return em.query(`SELECT event_type AS type, idempotency_key AS key FROM integration_events WHERE aggregate_type = 'cost' AND aggregate_id = $1 ORDER BY seq`, [id]);
  }
}
