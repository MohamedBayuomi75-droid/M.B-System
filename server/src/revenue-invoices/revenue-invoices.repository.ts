import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';

export type Tx = EntityManager;
export interface InvoiceRow {
  id: string; code: string; kind: string; customer_id: string; project_id: string | null; invoice_date: string; due_date: string | null; description: string;
  amount: string; settlement: 'cash' | 'credit'; treasury_id: string | null; account_id: string; item_id: string | null; location_id: string | null; qty: string | null;
  movement_id: string | null; cost: string; status: string; cancel_reason: string | null; rev: number; created_by: string;
  customer_name?: string; project_name?: string; account_name?: string; collected?: string; posted?: boolean;
}
const SELECT = `SELECT i.*, to_char(i.invoice_date, 'YYYY-MM-DD') AS invoice_date, to_char(i.due_date, 'YYYY-MM-DD') AS due_date,
  cu.data->>'name' AS customer_name, p.data->>'name' AS project_name, a.code || ' — ' || a.name AS account_name,
  (SELECT coalesce(sum(x.amount), 0)::text FROM client_collections x WHERE x.revenue_invoice_id = i.id AND x.status = 'مسجّل') AS collected,
  EXISTS (SELECT 1 FROM gl_journals j WHERE j.source_type = 'revenue-invoice' AND j.source_id = i.id::text AND j.status = 'posted') AS posted
  FROM revenue_invoices i JOIN gl_accounts a ON a.id = i.account_id
  LEFT JOIN legacy_records cu ON cu.collection = 'clients.customers' AND cu.id = i.customer_id
  LEFT JOIN legacy_records p ON p.collection = 'projects' AND p.id = i.project_id`;

@Injectable()
export class RevenueInvoicesRepository {
  constructor(@InjectDataSource() private readonly ds: DataSource) {}
  private m(em?: Tx) { return em ?? this.ds.manager; }

  list(): Promise<InvoiceRow[]> { return this.ds.query(`${SELECT} ORDER BY i.invoice_date DESC, i.code DESC LIMIT 1000`); }
  async get(id: string, em?: Tx): Promise<InvoiceRow | null> { return (await this.m(em).query(`${SELECT} WHERE i.id::text = $1`, [id]))[0] ?? null; }
  async lock(id: string, em: Tx): Promise<void> { await em.query(`SELECT 1 FROM revenue_invoices WHERE id::text = $1 FOR UPDATE`, [id]); }
  async newId(em: Tx): Promise<string> { return (await em.query(`SELECT gen_random_uuid()::text AS id`))[0].id; }
  async insert(em: Tx, row: Record<string, unknown>): Promise<void> {
    const cols = Object.keys(row);
    await em.query(`INSERT INTO revenue_invoices (${cols.join(', ')}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(', ')})`, cols.map((c) => row[c]));
  }
  async update(em: Tx, id: string, set: Record<string, unknown>): Promise<void> {
    const cols = Object.keys(set);
    await em.query(`UPDATE revenue_invoices SET ${cols.map((c, i) => `${c} = $${i + 2}`).join(', ')}, rev = rev + 1, updated_at = now() WHERE id::text = $1`, [id, ...cols.map((c) => set[c])]);
  }
  async hasJournal(id: string, em: Tx): Promise<boolean> {
    return (await em.query(`SELECT 1 FROM gl_journals WHERE source_type = 'revenue-invoice' AND source_id = $1 AND status <> 'cancelled' LIMIT 1`, [id])).length > 0;
  }
  async exists(collection: 'clients.customers' | 'projects', id: string): Promise<boolean> {
    return (await this.ds.query(`SELECT 1 FROM legacy_records WHERE collection = $1 AND id = $2 AND deleted_at IS NULL`, [collection, id])).length > 0;
  }
  /** حسابات الإيراد التحليلية تحت بادئة */
  /** قوايم الاختيار: العملاء والأصناف والمخازن (أسماء بس) */
  names(collection: string): Promise<{ id: string; name: string }[]> {
    return this.ds.query(`SELECT id, coalesce(data->>'name', '') AS name FROM legacy_records WHERE collection = $1 AND deleted_at IS NULL ORDER BY 2`, [collection]);
  }
  revenueAccounts(prefix: string): Promise<{ id: string; code: string; name: string }[]> {
    return this.ds.query(`SELECT a.id, a.code, a.name FROM gl_accounts a WHERE a.code LIKE $1 AND a.active AND NOT EXISTS (SELECT 1 FROM gl_accounts c WHERE c.parent_id = a.id) ORDER BY a.code`, [`${prefix}%`]);
  }
  /** الصرف اللي اتعمل لفاتورة بيع قبل كده (لو الاعتماد اتقطع بعد الصرف) */
  async movementOf(invoiceId: string): Promise<{ id: string; unit_cost: string; qty: string } | null> {
    return (await this.ds.query(`SELECT id, coalesce(data->>'unitCost', '0') AS unit_cost, data->>'qty' AS qty FROM legacy_records WHERE collection = 'warehouses.movements' AND deleted_at IS NULL AND data->>'revenueInvoiceId' = $1 LIMIT 1`, [invoiceId]))[0] ?? null;
  }
}
