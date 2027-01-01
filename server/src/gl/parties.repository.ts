import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import { partyKey } from './parties';

const COLLECTION: Record<string, string> = { customer: 'clients.customers', supplier: 'ledger.suppliers', worker: 'workers', driver: 'drivers', supervisor: 'supervisors', employee: 'employees', equipment: 'equipment' };
const NAME = `coalesce(nullif(data->>'name', ''), nullif(data->>'typeLabel', ''), nullif(data->>'code', ''), id)`;
export interface PartyRow { id: string; code: string; name: string }

/** الأطراف اللي بتتكتب على سطور القيود: قوايمهم وأساميهم من سجلاتهم (قراءة بس) */
@Injectable()
export class PartiesRepository {
  constructor(@InjectDataSource() private readonly ds: DataSource) {}

  list(type: string, em?: EntityManager): Promise<PartyRow[]> {
    const db = em ?? this.ds;
    if (type === 'subcontractor') return db.query(`SELECT id::text AS id, code, name FROM subcontractors ORDER BY name`);
    return db.query(`SELECT id, coalesce(data->>'code', '') AS code, ${NAME} AS name FROM legacy_records WHERE collection = $1 AND deleted_at IS NULL ORDER BY 3`, [COLLECTION[type]]);
  }
  async exists(type: string, id: string): Promise<boolean> {
    const rows = type === 'subcontractor' ? await this.ds.query(`SELECT 1 FROM subcontractors WHERE id::text = $1`, [id])
      : await this.ds.query(`SELECT 1 FROM legacy_records WHERE collection = $1 AND id = $2 AND deleted_at IS NULL`, [COLLECTION[type], id]);
    return rows.length > 0;
  }
  /** «النوع:المعرّف» ← الاسم؛ المحذوف (حذف ناعم) اسمه بيفضل ظاهر على القيود القديمة */
  async names(refs: { type?: string | null; id?: string | null }[]): Promise<Map<string, string>> {
    const byType = new Map<string, Set<string>>();
    for (const r of refs) if (r.type && r.id) (byType.get(r.type) ?? byType.set(r.type, new Set()).get(r.type)!).add(r.id);
    const out = new Map<string, string>();
    await Promise.all([...byType].map(async ([type, ids]) => {
      const rows: { id: string; name: string }[] = type === 'subcontractor' ? await this.ds.query(`SELECT id::text AS id, name FROM subcontractors WHERE id::text = ANY($1)`, [[...ids]])
        : COLLECTION[type] ? await this.ds.query(`SELECT id, ${NAME} AS name FROM legacy_records WHERE collection = $1 AND id = ANY($2)`, [COLLECTION[type], [...ids]]) : [];
      for (const x of rows) out.set(partyKey(type, x.id), x.name);
    }));
    return out;
  }
}
