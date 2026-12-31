import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import { thresholdsOf } from '../common/alert-periods';

export type Tx = EntityManager;
export interface GuaranteeRow {
  id: string; code: string; customer_id: string; contract_id: string | null; project_id: string | null; type: string; letter_no: string | null; issuer: string | null;
  amount: string; pct: string | null; issue_date: string; expiry_date: string | null; status: string; closed_date: string | null; closed_note: string | null;
  cancel_reason: string | null; notes: string | null; rev: number; created_by: string; created_at: Date; updated_at: Date;
  cover_amount: string; cover_pct: string | null; commission: string; cover_held: string; fund: string; treasury_id: string | null; tender_name: string | null; treasury_name?: string | null;
}
export interface RenewalRow { id: string; guarantee_id: string; from_date: string | null; to_date: string; letter_no: string | null; note: string | null; created_by: string; created_at: Date }
export interface ContractRef { id: string; code: string; title: string; customer_id: string; project_id: string | null; status: string }

/** طبقة الوصول لخطابات ضمان العملاء — SQL بس */
@Injectable()
export class ClientGuaranteesRepository {
  constructor(@InjectDataSource() private readonly ds: DataSource) {}
  private m(em?: Tx) { return em ?? this.ds.manager; }
  /** مدة تنبيه قرب الانتهاء من الإعدادات */
  async soonDays(): Promise<number> { return thresholdsOf((await this.ds.query(`SELECT data FROM docs WHERE key = 'settings'`))[0]?.data).guaranteeSoonDays; }

  list(f: { customerId?: string; contractId?: string; type?: string }): Promise<GuaranteeRow[]> {
    const w: string[] = []; const p: unknown[] = [];
    if (f.customerId) { p.push(f.customerId); w.push(`customer_id = $${p.length}`); }
    if (f.contractId) { p.push(f.contractId); w.push(`contract_id::text = $${p.length}`); }
    if (f.type) { p.push(f.type); w.push(`type = $${p.length}`); }
    return this.ds.query(`SELECT client_guarantees.*, (SELECT t.name FROM treasuries t WHERE t.id::text = client_guarantees.treasury_id) AS treasury_name FROM client_guarantees ${w.length ? 'WHERE ' + w.join(' AND ') : ''} ORDER BY coalesce(expiry_date, '9999-12-31'::date), created_at LIMIT 1000`, p);
  }
  async get(id: string, em?: Tx, lock = false): Promise<GuaranteeRow | null> {
    return (await this.m(em).query(`SELECT client_guarantees.*, (SELECT t.name FROM treasuries t WHERE t.id::text = client_guarantees.treasury_id) AS treasury_name FROM client_guarantees WHERE id::text = $1 ${lock ? 'FOR UPDATE' : ''}`, [id]))[0] ?? null;
  }
  renewals(id: string): Promise<RenewalRow[]> { return this.ds.query(`SELECT * FROM client_guarantee_renewals WHERE guarantee_id::text = $1 ORDER BY created_at, id`, [id]); }
  newId(em: Tx): Promise<string> { return em.query(`SELECT gen_random_uuid() AS id`).then((r) => r[0].id); }
  async contract(id: string): Promise<ContractRef | null> {
    return (await this.ds.query(`SELECT id, code, title, customer_id, project_id, status FROM client_contracts WHERE id::text = $1`, [id]))[0] ?? null;
  }
  contracts(): Promise<ContractRef[]> { return this.ds.query(`SELECT id, code, title, customer_id, project_id, status FROM client_contracts WHERE status <> 'ملغي' ORDER BY created_at DESC LIMIT 1000`); }
  /** المحتجز من مستخلصات العقد المعتمدة (للعرض بجانب الضمانات) */
  async retained(contractId: string): Promise<string> {
    return (await this.ds.query(`SELECT coalesce(sum(retention_amount), 0)::text AS s FROM client_certificates WHERE contract_id::text = $1 AND status IN ('معتمد','محصّل جزئياً','محصّل')`, [contractId]))[0].s;
  }
  async exists(collection: 'clients.customers' | 'projects', id: string): Promise<boolean> {
    return (await this.ds.query(`SELECT 1 FROM legacy_records WHERE collection = $1 AND id = $2 AND deleted_at IS NULL`, [collection, id])).length > 0;
  }
  async names(collection: 'clients.customers' | 'projects'): Promise<{ id: string; name: string }[]> {
    return this.ds.query(`SELECT id, coalesce(data->>'name', data->>'title', id) AS name FROM legacy_records WHERE collection = $1 AND deleted_at IS NULL ORDER BY 2 LIMIT 2000`, [collection]);
  }
  async insert(em: Tx, id: string, c: Record<string, unknown>): Promise<void> {
    const k = Object.keys(c);
    await em.query(`INSERT INTO client_guarantees (id, ${k.join(', ')}) VALUES ($1, ${k.map((_, i) => `$${i + 2}`).join(', ')})`, [id, ...k.map((x) => c[x])]);
  }
  async update(em: Tx, id: string, set: Record<string, unknown>): Promise<void> {
    const k = Object.keys(set);
    await em.query(`UPDATE client_guarantees SET ${k.map((x, i) => `${x} = $${i + 2}, `).join('')}rev = rev + 1, updated_at = now() WHERE id = $1`, [id, ...k.map((x) => set[x])]);
  }
  async addRenewal(em: Tx, r: { guaranteeId: string; from: string | null; to: string; letterNo: string | null; note: string | null; by: string }): Promise<void> {
    await em.query(`INSERT INTO client_guarantee_renewals (guarantee_id, from_date, to_date, letter_no, note, created_by) VALUES ($1,$2,$3,$4,$5,$6)`, [r.guaranteeId, r.from, r.to, r.letterNo, r.note, r.by]);
  }
}
