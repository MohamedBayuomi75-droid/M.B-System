import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';

export type Tx = EntityManager;
export interface CollectionRow {
  id: string; code: string; customer_id: string; project_id: string | null; certificate_id: string | null; collection_date: string; amount: string; method: string; treasury_id: string | null;
  ref_no: string | null; cheque_bank: string | null; cheque_due: string | null; notes: string | null; status: string; cancel_reason: string | null; rev: number; created_by: string; created_at: Date;
  /** الباقي اللي اتقفل مع التحصيل، وحسابه */
  difference: string; difference_kind: string | null;
}
/** `withheld`: ضريبة الخصم اللي اتخصمت في المستخلص ده (التراكمي ناقص المستخلص اللي قبله) */
export interface CertRef { id: string; code: string; customer_id: string; project_id: string | null; status: string; payable: string; collected: string; withheld: string }
const CERT = `SELECT c.id, c.code, c.customer_id, c.project_id, c.status, c.payable, c.collected,
  (c.withholding_amount - coalesce((SELECT p.withholding_amount FROM client_certificates p WHERE p.id = c.prev_cert_id), 0))::text AS withheld FROM client_certificates c`;

/** طبقة الوصول لتحصيلات العملاء — SQL بس */
@Injectable()
export class ClientCollectionsRepository {
  constructor(@InjectDataSource() private readonly ds: DataSource) {}
  private m(em?: Tx) { return em ?? this.ds.manager; }

  list(f: { customerId?: string; certificateId?: string; status?: string }): Promise<CollectionRow[]> {
    const w: string[] = []; const p: unknown[] = [];
    if (f.customerId) { p.push(f.customerId); w.push(`customer_id = $${p.length}`); }
    if (f.certificateId) { p.push(f.certificateId); w.push(`certificate_id::text = $${p.length}`); }
    if (f.status) { p.push(f.status); w.push(`status = $${p.length}`); }
    return this.ds.query(`SELECT * FROM client_collections ${w.length ? 'WHERE ' + w.join(' AND ') : ''} ORDER BY collection_date DESC, created_at DESC LIMIT 500`, p);
  }
  async get(id: string, em?: Tx, lock = false): Promise<CollectionRow | null> {
    return (await this.m(em).query(`SELECT * FROM client_collections WHERE id::text = $1 ${lock ? 'FOR UPDATE' : ''}`, [id]))[0] ?? null;
  }
  /** في شيك حي بنفس الرقم لنفس العميل؟ */
  async chequeExists(em: Tx, customerId: string, no: string): Promise<boolean> {
    return (await em.query(`SELECT 1 FROM client_collections WHERE customer_id = $1 AND method = 'شيك' AND status <> 'ملغي' AND btrim(coalesce(ref_no, '')) = $2 LIMIT 1`, [customerId, no])).length > 0;
  }
  newId(em: Tx): Promise<string> { return em.query(`SELECT gen_random_uuid() AS id`).then((r) => r[0].id); }
  async cert(id: string, em?: Tx, lock = false): Promise<CertRef | null> {
    return (await this.m(em).query(`${CERT} WHERE c.id::text = $1 ${lock ? 'FOR UPDATE OF c' : ''}`, [id]))[0] ?? null;
  }
  /** مستخلصات معتمدة لسه عليها متبقي (للاختيار في الشاشة) */
  openCerts(): Promise<CertRef[]> {
    return this.ds.query(`${CERT} WHERE c.status IN ('معتمد','محصّل جزئياً') ORDER BY c.created_at DESC LIMIT 1000`);
  }
  async setCertCollected(em: Tx, id: string, collected: string, status: string): Promise<void> {
    await em.query(`UPDATE client_certificates SET collected = $2, status = $3, rev = rev + 1, updated_at = now() WHERE id::text = $1`, [id, collected, status]);
  }
  async exists(collection: 'clients.customers' | 'projects', id: string): Promise<boolean> {
    return (await this.ds.query(`SELECT 1 FROM legacy_records WHERE collection = $1 AND id = $2 AND deleted_at IS NULL`, [collection, id])).length > 0;
  }
  async names(collection: 'clients.customers' | 'projects'): Promise<{ id: string; name: string }[]> {
    return this.ds.query(`SELECT id, coalesce(data->>'name', data->>'title', id) AS name FROM legacy_records WHERE collection = $1 AND deleted_at IS NULL ORDER BY 2 LIMIT 2000`, [collection]);
  }
  async insert(em: Tx, id: string, c: Record<string, unknown>): Promise<void> {
    const k = Object.keys(c);
    await em.query(`INSERT INTO client_collections (id, ${k.join(', ')}) VALUES ($1, ${k.map((_, i) => `$${i + 2}`).join(', ')})`, [id, ...k.map((x) => c[x])]);
  }
  async update(em: Tx, id: string, set: Record<string, unknown>): Promise<void> {
    const k = Object.keys(set);
    await em.query(`UPDATE client_collections SET ${k.map((x, i) => `${x} = $${i + 2}`).join(', ')}, rev = rev + 1, updated_at = now() WHERE id = $1`, [id, ...k.map((x) => set[x])]);
  }
  async addEvent(em: Tx, type: string, id: string, payload: Record<string, unknown>, by: string): Promise<void> {
    const [{ n }] = await em.query(`SELECT count(*)::int AS n FROM integration_events WHERE aggregate_type = 'client-collection' AND aggregate_id = $1`, [id]);
    await em.query(`INSERT INTO integration_events (event_type, aggregate_type, aggregate_id, idempotency_key, payload, created_by) VALUES ($1, 'client-collection', $2, $3, $4::jsonb, $5)
      ON CONFLICT (idempotency_key) DO NOTHING`, [type, id, `${type}:${id}:${n + 1}`, JSON.stringify(payload), by]);
  }
  async revenueInvoice(id: string, em?: EntityManager, lock = false): Promise<{ code: string; customer_id: string; project_id: string | null; status: string; settlement: string; amount: string } | null> {
    return (await (em ?? this.ds.manager).query(`SELECT code, customer_id, project_id, status, settlement, amount::text AS amount FROM revenue_invoices WHERE id::text = $1${lock ? ' FOR UPDATE' : ''}`, [id]))[0] ?? null;
  }
  /** اللي اتقفل من الفاتورة: المحصّل وفروق التحصيل */
  async collectedOnInvoice(id: string, em?: EntityManager): Promise<string> {
    return (await this.m(em).query(`SELECT coalesce(sum(amount + difference), 0)::text AS s FROM client_collections WHERE revenue_invoice_id::text = $1 AND status = 'مسجّل'`, [id]))[0].s;
  }
}
