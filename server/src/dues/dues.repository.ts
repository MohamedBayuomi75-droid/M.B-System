import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import { sharedDoc, sharedRows } from '../common/coalesce';
import { loadPersonOpening, PersonOpening } from '../common/person-opening';

export interface Row { id: string; data: Record<string, any>; rev: number } // eslint-disable-line @typescript-eslint/no-explicit-any

/** طبقة الوصول للبيانات (8.6.3): الصرف والخصومات ومدخلات الأرصدة — القراية من legacy_records (قبل النقل وبعده بنفس الشكل) */
@Injectable()
export class DuesRepository {
  constructor(@InjectDataSource() private readonly ds: DataSource) {}
  /** 11.8: برا الـ transaction القراية المتزامنة بتشارك استعلام واحد (sharedRows) */
  rows(collection: string, em?: EntityManager): Promise<Row[]> {
    return sharedRows(this.ds, collection, em); // 12.5ب: الكاش برا الـ transaction وجوه الحفظ قبل الكتابة (common/coalesce.ts)
  }
  async doc(key: string, em?: EntityManager): Promise<{ data: unknown; rev: number } | null> {
    return sharedDoc(this.ds, key, em); // 11.8 و12.5ب: الكاش (common/coalesce.ts)
  }
  /** رصيد أول المدة للأشخاص من القيد الافتتاحي المرحَّل */
  personOpening(em?: EntityManager): Promise<PersonOpening | null> { return loadPersonOpening(em ?? this.ds.manager); }
  async docValue(key: string, em: EntityManager = this.ds.manager): Promise<unknown> { return (await this.doc(key, em))?.data; }
  async addEvent(em: EntityManager, action: string, id: string, payload: Record<string, unknown>, by: string): Promise<void> {
    const [{ n }] = await em.query(`SELECT count(*)::int AS n FROM integration_events WHERE aggregate_type = 'payment' AND aggregate_id = $1`, [id]);
    await em.query(`INSERT INTO integration_events (event_type, aggregate_type, aggregate_id, idempotency_key, payload, created_by) VALUES ($1, 'payment', $2, $3, $4::jsonb, $5)
      ON CONFLICT (idempotency_key) DO NOTHING`, [`payment.${action}`, id, `payment.${action}:${id}:${n + 1}`, JSON.stringify(payload), by]);
  }
}
