import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';

export type Tx = EntityManager;
export interface CertRow {
  id: string; code: string; contract_id: string; customer_id: string; project_id: string | null; cert_no: number; cert_date: string; prev_cert_id: string | null;
  prev_cumulative_gross: string; prev_cumulative_net: string; current_works: string; extras: string; excluded: string; deductions: string; labor_office_deduction: string; insurance_deduction: string; advance_deduct: string;
  retention_pct: string; withholding_pct: string; vat_pct: string; tax_unapproved: boolean; cumulative_gross: string; retention_amount: string; withholding_amount: string;
  cumulative_net: string; period_due: string; vat_amount: string; payable: string; collected: string; status: string; approval_request_id: string | null;
  approved_at: Date | null; cancel_reason: string | null; notes: string | null; rev: number; created_by: string; created_at: Date; updated_at: Date;
}
export interface ContractRef { id: string; code: string; customer_id: string; project_id: string | null; title: string; status: string; retention_pct: string; start_date: string | null }

/** طبقة الوصول لمستخلصات العملاء — SQL بس */
@Injectable()
export class ClientCertificatesRepository {
  constructor(@InjectDataSource() private readonly ds: DataSource) {}
  private m(em?: Tx) { return em ?? this.ds.manager; }

  list(f: { customerId?: string; contractId?: string; status?: string }): Promise<CertRow[]> {
    const w: string[] = []; const p: unknown[] = [];
    if (f.customerId) { p.push(f.customerId); w.push(`customer_id = $${p.length}`); }
    if (f.contractId) { p.push(f.contractId); w.push(`contract_id::text = $${p.length}`); }
    if (f.status) { p.push(f.status); w.push(`status = $${p.length}`); }
    return this.ds.query(`SELECT * FROM client_certificates ${w.length ? 'WHERE ' + w.join(' AND ') : ''} ORDER BY created_at DESC LIMIT 500`, p);
  }
  async get(id: string, em?: Tx, lock = false): Promise<CertRow | null> {
    return (await this.m(em).query(`SELECT * FROM client_certificates WHERE id::text = $1 ${lock ? 'FOR UPDATE' : ''}`, [id]))[0] ?? null;
  }
  newId(em: Tx): Promise<string> { return em.query(`SELECT gen_random_uuid() AS id`).then((r) => r[0].id); }
  async contract(id: string, em?: Tx, lock = false): Promise<ContractRef | null> {
    return (await this.m(em).query(`SELECT id, code, customer_id, project_id, title, status, retention_pct, start_date::text AS start_date FROM client_contracts WHERE id::text = $1 ${lock ? 'FOR UPDATE' : ''}`, [id]))[0] ?? null;
  }
  contracts(): Promise<ContractRef[]> { return this.ds.query(`SELECT id, code, customer_id, project_id, title, status, retention_pct, start_date::text AS start_date FROM client_contracts WHERE status IN ('ساري','موقوف') ORDER BY created_at DESC LIMIT 1000`); }
  /** آخر مستخلص معتمد للعقد (أساس «السابق») */
  async lastApproved(contractId: string, em?: Tx): Promise<CertRow | null> {
    return (await this.m(em).query(`SELECT * FROM client_certificates WHERE contract_id::text = $1 AND status IN ('معتمد','محصّل جزئياً','محصّل') ORDER BY cert_no DESC LIMIT 1`, [contractId]))[0] ?? null;
  }
  async nextNo(em: Tx, contractId: string): Promise<number> {
    return Number((await em.query(`SELECT coalesce(max(cert_no), 0) + 1 AS n FROM client_certificates WHERE contract_id::text = $1`, [contractId]))[0].n);
  }
  /** آخر مستخلص غير ملغي ولا مرفوض (لو اتلغى المعتمد وفيه بعده حاجة، السلسلة تتكسر) */
  async laterLive(contractId: string, certNo: number, em: Tx): Promise<number> {
    return Number((await em.query(`SELECT count(*)::int AS n FROM client_certificates WHERE contract_id::text = $1 AND cert_no > $2 AND status NOT IN ('ملغي','مرفوض')`, [contractId, certNo]))[0].n);
  }
  async inReview(contractId: string, exceptId: string, em: Tx): Promise<number> {
    return Number((await em.query(`SELECT count(*)::int AS n FROM client_certificates WHERE contract_id::text = $1 AND status = 'قيد الاعتماد' AND id::text <> $2`, [contractId, exceptId]))[0].n);
  }
  async insert(em: Tx, id: string, c: Record<string, unknown>): Promise<void> {
    const k = Object.keys(c);
    await em.query(`INSERT INTO client_certificates (id, ${k.join(', ')}) VALUES ($1, ${k.map((_, i) => `$${i + 2}`).join(', ')})`, [id, ...k.map((x) => c[x])]);
  }
  async update(em: Tx, id: string, set: Record<string, unknown>): Promise<void> {
    const k = Object.keys(set);
    await em.query(`UPDATE client_certificates SET ${k.map((x, i) => `${x} = $${i + 2}`).join(', ')}, rev = rev + 1, updated_at = now() WHERE id = $1`, [id, ...k.map((x) => set[x])]);
  }
  async names(collection: 'clients.customers' | 'projects'): Promise<{ id: string; name: string }[]> {
    return this.ds.query(`SELECT id, coalesce(data->>'name', data->>'title', id) AS name FROM legacy_records WHERE collection = $1 AND deleted_at IS NULL ORDER BY 2 LIMIT 2000`, [collection]);
  }
  async addEvent(em: Tx, type: string, id: string, payload: Record<string, unknown>, by: string): Promise<void> {
    const [{ n }] = await em.query(`SELECT count(*)::int AS n FROM integration_events WHERE aggregate_type = 'client-certificate' AND aggregate_id = $1`, [id]);
    await em.query(`INSERT INTO integration_events (event_type, aggregate_type, aggregate_id, idempotency_key, payload, created_by) VALUES ($1, 'client-certificate', $2, $3, $4::jsonb, $5)
      ON CONFLICT (idempotency_key) DO NOTHING`, [type, id, `${type}:${id}:${n + 1}`, JSON.stringify(payload), by]);
  }
}
