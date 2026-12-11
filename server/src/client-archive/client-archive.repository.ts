import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { TYPES } from './client-archive-rules';

export interface ArchiveRow { collection: string; doc_id: string; doc_label: string; customer_id: string | null; project_id: string | null; att_id: string; filename: string; kind: string; size_bytes: string; created_at: Date; version: number }
export interface DocRef { collection: string; doc_id: string; doc_label: string; customer_id: string; project_id: string | null; status: string }
/** عمود تسمية المستند لكل جدول (من قايمة ثابتة، مش من مدخلات المستخدم) */
const LABEL: Record<string, { table: string; label: string }> = {
  'client-contracts': { table: 'client_contracts', label: `t.code || ' — ' || coalesce(t.title, '')` }, 'client-certificates': { table: 'client_certificates', label: 't.code' },
  'client-collections': { table: 'client_collections', label: 't.code' }, 'client-guarantees': { table: 'client_guarantees', label: `t.code || coalesce(' — ' || t.letter_no, '')` },
  'client-boqs': { table: 'client_boqs', label: `t.code || coalesce(' — ' || t.title, '')` }, 'client-surveys': { table: 'client_surveys', label: 't.code' },
};

/** قراءة بس: مرفقات مستندات العملاء (آخر إصدار) — SQL هنا */
@Injectable()
export class ClientArchiveRepository {
  constructor(@InjectDataSource() private readonly ds: DataSource) {}

  attachments(): Promise<ArchiveRow[]> {
    const parts = TYPES.map((ty) => {
      const l = LABEL[ty.collection];
      return `SELECT '${ty.collection}' AS collection, t.id::text AS doc_id, ${l.label} AS doc_label, t.customer_id, t.project_id, a.id::text AS att_id, a.filename, a.kind, a.size_bytes::text, a.created_at, a.version
              FROM attachments a JOIN ${l.table} t ON t.id::text = a.owner_id
              WHERE a.owner_collection = '${ty.collection}' AND a.deleted_at IS NULL AND a.content IS NOT NULL AND a.superseded_at IS NULL`;
    });
    parts.push(`SELECT 'clients.customers' AS collection, r.id AS doc_id, coalesce(r.data->>'name', r.id) AS doc_label, r.id AS customer_id, NULL::text AS project_id, a.id::text AS att_id, a.filename, a.kind, a.size_bytes::text, a.created_at, a.version
              FROM attachments a JOIN legacy_records r ON r.collection = 'clients.customers' AND r.id = a.owner_id AND r.deleted_at IS NULL
              WHERE a.owner_collection = 'clients.customers' AND a.deleted_at IS NULL AND a.content IS NOT NULL AND a.superseded_at IS NULL`);
    return this.ds.query(`${parts.join(' UNION ALL ')} ORDER BY created_at DESC LIMIT 5000`);
  }
  /** المستندات اللي ينفع نرفع عليها مرفق (غير الملغية) */
  async docs(): Promise<DocRef[]> {
    const out: DocRef[] = [];
    for (const ty of TYPES) {
      const l = LABEL[ty.collection];
      out.push(...(await this.ds.query(`SELECT '${ty.collection}' AS collection, t.id::text AS doc_id, ${l.label} AS doc_label, t.customer_id, t.project_id, t.status FROM ${l.table} t WHERE t.status <> 'ملغي' ORDER BY t.created_at DESC LIMIT 500`)));
    }
    return out;
  }
  customers(): Promise<{ id: string; name: string }[]> {
    return this.ds.query(`SELECT id, coalesce(data->>'name', id) AS name FROM legacy_records WHERE collection = 'clients.customers' AND deleted_at IS NULL ORDER BY 2 LIMIT 5000`);
  }
}
