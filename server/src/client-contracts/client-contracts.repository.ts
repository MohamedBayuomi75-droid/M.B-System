import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';

export type Tx = EntityManager;
export interface ContractRow {
  id: string; code: string; legacy_ref: string | null; customer_id: string; project_id: string | null; title: string; start_date: string | null; end_date: string | null;
  original_value: string; current_value: string; retention_pct: string; advance_pct: string; payment_terms: string | null; status: string; boq_ref: string | null; notes: string | null;
  rev: number; created_by: string | null; created_at: Date; updated_at: Date;
}
export interface ChangeOrderRow {
  id: string; code: string; contract_id: string; title: string; order_date: string; amount: string; reason: string; items_note: string | null; status: string;
  approval_request_id: string | null; approved_at: Date | null; approved_by: string | null; cancel_reason: string | null; rev: number; created_by: string; created_at: Date;
}

/** طبقة الوصول لعقود العملاء وأوامر التغيير — SQL بس */
@Injectable()
export class ClientContractsRepository {
  constructor(@InjectDataSource() private readonly ds: DataSource) {}
  private m(em?: Tx) { return em ?? this.ds.manager; }

  async list(f: { customerId?: string; projectId?: string; status?: string }): Promise<ContractRow[]> {
    const w: string[] = []; const p: unknown[] = [];
    if (f.customerId) { p.push(f.customerId); w.push(`customer_id = $${p.length}`); }
    if (f.projectId) { p.push(f.projectId); w.push(`project_id = $${p.length}`); }
    if (f.status) { p.push(f.status); w.push(`status = $${p.length}`); }
    return this.ds.query(`SELECT * FROM client_contracts ${w.length ? 'WHERE ' + w.join(' AND ') : ''} ORDER BY created_at DESC LIMIT 500`, p);
  }
  async get(id: string, em?: Tx, lock = false): Promise<ContractRow | null> {
    return (await this.m(em).query(`SELECT * FROM client_contracts WHERE id::text = $1 ${lock ? 'FOR UPDATE' : ''}`, [id]))[0] ?? null;
  }
  async insert(em: Tx, c: { code: string; legacyRef: string | null; customerId: string; projectId: string | null; title: string; startDate: string | null; endDate: string | null; value: string;
    retentionPct: string; advancePct: string; paymentTerms: string | null; boqRef: string | null; notes: string | null; by: string }, id: string): Promise<void> {
    await em.query(`INSERT INTO client_contracts (id, code, legacy_ref, customer_id, project_id, title, start_date, end_date, original_value, current_value, retention_pct, advance_pct, payment_terms, boq_ref, notes, created_by)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$9,$10,$11,$12,$13,$14,$15)`,
      [id, c.code, c.legacyRef, c.customerId, c.projectId, c.title, c.startDate, c.endDate, c.value, c.retentionPct, c.advancePct, c.paymentTerms, c.boqRef, c.notes, c.by]);
  }
  newId(em: Tx): Promise<string> { return em.query(`SELECT gen_random_uuid() AS id`).then((r) => r[0].id); }
  async updateContract(em: Tx, id: string, set: Record<string, unknown>): Promise<void> {
    const k = Object.keys(set);
    await em.query(`UPDATE client_contracts SET ${k.map((x, i) => `${x} = $${i + 2}`).join(', ')}, rev = rev + 1, updated_at = now() WHERE id = $1`, [id, ...k.map((x) => set[x])]);
  }
  async approvedAmounts(em: Tx, contractId: string): Promise<string[]> {
    return (await em.query(`SELECT amount FROM client_change_orders WHERE contract_id = $1 AND status = 'معتمد'`, [contractId])).map((r: { amount: string }) => r.amount);
  }
  async openOrApprovedCount(contractId: string): Promise<number> {
    return Number((await this.ds.query(`SELECT count(*)::int AS n FROM client_change_orders WHERE contract_id = $1 AND status IN ('قيد الاعتماد','معتمد')`, [contractId]))[0].n);
  }
  /** قوايم الاختيار (العملاء والمشاريع) — الاسم من بيانات السجل */
  async names(collection: 'clients.customers' | 'projects'): Promise<{ id: string; name: string }[]> {
    return this.ds.query(`SELECT id, COALESCE(data->>'name', data->>'title', id) AS name FROM legacy_records WHERE collection = $1 AND deleted_at IS NULL ORDER BY 2 LIMIT 2000`, [collection]);
  }
  async exists(collection: 'clients.customers' | 'projects', id: string): Promise<boolean> {
    return (await this.ds.query(`SELECT 1 FROM legacy_records WHERE collection = $1 AND id = $2 AND deleted_at IS NULL`, [collection, id])).length > 0;
  }

  listOrders(contractId: string): Promise<ChangeOrderRow[]> { return this.ds.query(`SELECT * FROM client_change_orders WHERE contract_id = $1 ORDER BY created_at`, [contractId]); }
  async getOrder(id: string, em?: Tx, lock = false): Promise<ChangeOrderRow | null> {
    return (await this.m(em).query(`SELECT * FROM client_change_orders WHERE id::text = $1 ${lock ? 'FOR UPDATE' : ''}`, [id]))[0] ?? null;
  }
  async insertOrder(em: Tx, id: string, o: { code: string; contractId: string; title: string; orderDate: string; amount: string; reason: string; itemsNote: string | null; by: string }): Promise<void> {
    await em.query(`INSERT INTO client_change_orders (id, code, contract_id, title, order_date, amount, reason, items_note, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [id, o.code, o.contractId, o.title, o.orderDate, o.amount, o.reason, o.itemsNote, o.by]);
  }
  async updateOrder(em: Tx, id: string, set: Record<string, unknown>): Promise<void> {
    const k = Object.keys(set);
    await em.query(`UPDATE client_change_orders SET ${k.map((x, i) => `${x} = $${i + 2}`).join(', ')}, rev = rev + 1, updated_at = now() WHERE id = $1`, [id, ...k.map((x) => set[x])]);
  }
  /** المقايسات المربوطة بالعقد (backlog #8) — قراءة بس */
  linkedBoqs(contractId: string): Promise<{ id: string; code: string; title: string; total: string; status: string; contract_link: string }[]> {
    return this.ds.query(`SELECT id, code, title, total, status, contract_link FROM client_boqs WHERE contract_id = $1 ORDER BY created_at`, [contractId]);
  }
}
