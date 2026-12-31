import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import { bouncedOn, stands } from '../gl/cheque-sql';
import type { J } from '../gl/gl-rules';
import { ORIGIN_JOIN, SOURCE_SQL } from '../gl/ledger-source';
import { LEDGER_AGG } from './general-expenses-rules';

const VIEW_SQL = `SELECT g.*, g.expense_date::text AS expense_date_s, g.due_date::text AS due_date_s, g.prepaid_from::text AS prepaid_from_s, a.code AS account_code, a.name AS account_name, c.name AS cost_center_name,
        (SELECT p.data->>'name' FROM legacy_records p WHERE p.collection = 'projects' AND p.id = g.project_id AND p.deleted_at IS NULL) AS project_name,
        (SELECT e.data->>'name' FROM legacy_records e WHERE e.collection = 'equipment' AND e.id = g.equipment_id AND e.deleted_at IS NULL) AS equipment_name,
        (SELECT row_to_json(j) FROM (SELECT number, status FROM gl_journals j WHERE j.source_type = 'expense-item' AND j.source_id = g.id::text AND j.status <> 'cancelled' LIMIT 1) j) AS journal
      FROM general_expenses g JOIN gl_accounts a ON a.id = g.account_id LEFT JOIN cost_centers c ON c.id = g.cost_center_id`;

/** «يحتاج انتباه»: بانتظار الاعتماد، أو مرفوض، أو معتمد لسه ماترحّلش، أو آجل معتمد عدّى استحقاقه وفيه باقي */
const ATTENTION_SQL = `(g.status IN ('بانتظار الاعتماد', 'مرفوض') OR (g.status = 'معتمد' AND (NOT EXISTS (SELECT 1 FROM gl_journals j WHERE j.source_type = 'expense-item' AND j.source_id = g.id::text AND j.status <> 'cancelled')
  OR (g.pay_method = 'credit' AND g.due_date < CURRENT_DATE AND g.total > coalesce((SELECT sum(p.amount) FROM general_expense_payments p WHERE p.expense_id = g.id AND p.status = 'مسجّلة' AND ${stands('expense-payment', 'p.id')}), 0)))))`;

const codesSql = (n: number) => `g.account_id IN (SELECT id FROM gl_accounts WHERE code LIKE ANY($${n}))`;
const prefixes = (codes: string) => codes.split(',').map((c) => `${c}%`);
/** الملغي والمرفوض مش مصروف: برّه العدد والإجمالي */
const LIVE_SQL = `g.status NOT IN ('ملغي', 'مرفوض')`;
/**
 * القيود المرحّلة على حسابات المصروفات من غير مستند مصروف (مسيّر، إهلاك ومخصصات، ضرائب، تسويات).
 * قيد المستند وإطفاء المدفوع مقدماً برّه (مستندهم ظاهر أصلاً فمايتعدّوش مرتين)، وكمان إقفال السنة، وعكس أي قيد منهم.
 */
const LEDGER_SQL = `FROM gl_journal_lines l JOIN gl_journals j ON j.id = l.journal_id ${ORIGIN_JOIN} JOIN gl_accounts a ON a.id = l.account_id LEFT JOIN cost_centers c ON c.id = l.cost_center_id
      WHERE j.status = 'posted' AND a.type = 'expense' AND ${SOURCE_SQL} NOT IN ('expense-item', 'expense-prepaid', 'year-closing')`;
/** شروط بتتطبق على السندات والقيود بنفس المدخلات */
class Filters {
  readonly p: unknown[] = []; private readonly gx: string[] = []; private readonly gl: string[] = [];
  both(v: unknown, gx: (n: number) => string, gl: (n: number) => string) { this.p.push(v); this.gx.push(gx(this.p.length)); this.gl.push(gl(this.p.length)); }
  common(f: { from?: string; to?: string; codes?: string; scope?: string[] | null }) {
    if (f.from) this.both(f.from, (n) => `g.expense_date >= $${n}`, (n) => `j.date >= $${n}`);
    if (f.to) this.both(f.to, (n) => `g.expense_date <= $${n}`, (n) => `j.date <= $${n}`);
    if (f.codes) this.both(prefixes(f.codes), codesSql, (n) => `a.code LIKE ANY($${n})`);
    if (f.scope) this.both(f.scope, (n) => `g.project_id = ANY($${n})`, (n) => `c.project_id = ANY($${n})`);
  }
  docs(sql: string, v?: unknown) { if (v !== undefined) { this.p.push(v); sql = sql.replace('?', () => `$${this.p.length}`); } this.gx.push(sql); }
  get where() { return this.gx.length ? `WHERE ${this.gx.join(' AND ')}` : ''; }
  get ledger() { return `${LEDGER_SQL}${this.gl.map((x) => ` AND ${x}`).join('')}`; }
}

/** طبقة الوصول لمستند المصروف العام وبنوده وخيارات الفورم */
/** حسابات المراقبة (رصيدها لازم يساوي أرصدة أطرافها) وتفريعاتها: المصروف الآجل مالوش طرف فماينزلش عليها */
const NOT_PARTY_CONTROL = `NOT EXISTS (SELECT 1 FROM gl_accounts k WHERE k.system_key IN ('ap.control', 'ap.subcontractors', 'ap.retention', 'cheques.payable', 'ar.advances', 'payroll.workers_payable', 'payroll.employees_payable', 'payroll.equipment_payable') AND a.code LIKE k.code || '%')`;

@Injectable()
export class GeneralExpensesRepository {
  constructor(@InjectDataSource() private readonly ds: DataSource) {}
  private m(em?: EntityManager) { return em ?? this.ds.manager; }

  // ---------- المستند
  async one(id: string, em?: EntityManager, lock = false): Promise<J | null> {
    if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
    return (await this.m(em).query(`SELECT g.*, g.expense_date::text AS expense_date_s, g.due_date::text AS due_date_s, g.prepaid_from::text AS prepaid_from_s FROM general_expenses g WHERE g.id = $1${lock ? ' FOR UPDATE' : ''}`, [id]))[0] ?? null;
  }
  async boqItemOfProject(itemId: string, projectId: string, em?: EntityManager): Promise<boolean> {
    return (await this.m(em).query(`SELECT 1 FROM client_boq_items i JOIN client_boqs q ON q.id = i.boq_id WHERE i.id::text = $1 AND q.project_id = $2 AND q.status = 'ساري'`, [itemId, projectId])).length > 0;
  }
  lines(id: string, em?: EntityManager): Promise<J[]> { return this.m(em).query(`SELECT * FROM general_expense_lines WHERE expense_id = $1 ORDER BY line_no`, [id]); }
  async insert(em: EntityManager, r: J): Promise<void> {
    await em.query(`INSERT INTO general_expenses (id, expense_date, description, account_id, project_id, cost_center_id, party_name, doc_type, external_ref, pay_method, credit_account_id, due_date, notes, total, created_by, prepaid_months, prepaid_from, pay_account_id, equipment_id, boq_item_id)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20)`,
    [r.id, r.expense_date, r.description, r.account_id, r.project_id, r.cost_center_id, r.party_name, r.doc_type, r.external_ref, r.pay_method, r.credit_account_id, r.due_date, r.notes, r.total, r.created_by, r.prepaid_months ?? null, r.prepaid_from ?? null, r.pay_account_id ?? null, r.equipment_id ?? null, r.boq_item_id ?? null]);
  }
  async update(em: EntityManager, id: string, set: J): Promise<void> {
    const keys = Object.keys(set);
    await em.query(`UPDATE general_expenses SET ${keys.map((k, i) => `${k} = $${i + 2}`).join(', ')}${keys.length ? ', ' : ''}row_version = row_version + 1, updated_at = now() WHERE id = $1`, [id, ...keys.map((k) => set[k])]);
  }
  /** بنود المسودة/المرفوض بس بتتبدّل (المعتمد ثابت) — الخدمة هي اللي بتضمن الحالة */
  async replaceLines(em: EntityManager, id: string, lines: J[]): Promise<void> {
    await em.query(`DELETE FROM general_expense_lines WHERE expense_id = $1`, [id]);
    for (const [i, l] of lines.entries()) {
      await em.query(`INSERT INTO general_expense_lines (expense_id, line_no, description, quantity, unit, unit_price, discount, total) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [id, i + 1, l.description, l.quantity, l.unit, l.unit_price, l.discount, l.total]);
    }
  }
  allocations(id: string, em?: EntityManager): Promise<J[]> {
    return this.m(em).query(`SELECT a.line_no, a.project_id, a.cost_center_id, a.amount::text AS amount, (SELECT p.data->>'name' FROM legacy_records p WHERE p.collection = 'projects' AND p.id = a.project_id AND p.deleted_at IS NULL) AS project_name, c.name AS cost_center_name
      FROM general_expense_allocations a JOIN cost_centers c ON c.id = a.cost_center_id WHERE a.expense_id = $1 ORDER BY a.line_no`, [id]);
  }
  /** توزيع المسودة/المرفوض بس بيتبدّل (الخدمة بتضمن الحالة) */
  async replaceAllocations(em: EntityManager, id: string, rows: J[]): Promise<void> {
    await em.query(`DELETE FROM general_expense_allocations WHERE expense_id = $1`, [id]);
    for (const [i, a] of rows.entries()) await em.query(`INSERT INTO general_expense_allocations (expense_id, line_no, project_id, cost_center_id, amount) VALUES ($1, $2, $3, $4, $5)`, [id, i + 1, a.project_id, a.cost_center_id, a.amount]);
  }
  /**
   * السندات بالفلاتر، ومعاها (ledger) القيود المرحّلة على نفس الحسابات بترتيب تاريخ واحد. فلتر الحالة و«يحتاج انتباه» للسندات بس.
   * `source` مع القيود: docs = السندات بس، أو مصدر واحد من القيود. `groups` مجموع كل مصدر من غير الفلتر ده.
   */
  async list(f: { q?: string; status?: string; from?: string; to?: string; accountId?: string; codes?: string; attention?: boolean; ledger?: boolean; source?: string; scope?: string[] | null; offset: number; limit: number }) {
    const w = new Filters();
    if (f.q) w.both(`%${f.q}%`, (n) => `(g.code ILIKE $${n} OR g.description ILIKE $${n} OR g.party_name ILIKE $${n})`, (n) => `(j.number ILIKE $${n} OR j.description ILIKE $${n} OR l.description ILIKE $${n})`);
    if (f.accountId) w.both(f.accountId, (n) => `g.account_id = $${n}`, (n) => `l.account_id = $${n}`);
    w.common(f);
    if (f.status) w.docs('g.status = ?', f.status);
    if (f.attention) w.docs(ATTENTION_SQL);
    const ledger = !!f.ledger && !f.status && !f.attention, source = ledger ? f.source : undefined;
    const one = source && source !== 'docs' ? source : null;
    const parts = [
      ...(one ? [] : [`SELECT 'gx' AS k, g.id::text AS id, g.expense_date AS d, g.created_at AS t FROM general_expenses g ${w.where}`]),
      ...(ledger && source !== 'docs' ? [`SELECT 'gl' AS k, l.id::text AS id, j.date AS d, j.created_at AS t ${w.ledger}${one ? ` AND ${SOURCE_SQL} = $${w.p.length + 1}` : ''}`] : []),
    ];
    const keys: { k: string; id: string }[] = await this.ds.query(`SELECT k, id FROM (${parts.join(' UNION ALL ')}) x
      ORDER BY d DESC, t DESC, id DESC LIMIT ${Number(f.limit)} OFFSET ${Number(f.offset)}`, one ? [...w.p, one] : w.p);
    const ids = (k: string) => keys.filter((x) => x.k === k).map((x) => x.id);
    const docs: J[] = await this.ds.query(`${VIEW_SQL} WHERE g.id = ANY($1::uuid[])`, [ids('gx')]);
    const lines: J[] = ledger ? await this.ds.query(`SELECT l.id::text AS id, true AS ledger, j.id AS journal_id, j.number, j.source_type, coalesce(j.source_id, o.source_id) AS source_id, j.reversal_of, ${SOURCE_SQL} AS source, j.date::text AS date, coalesce(nullif(l.description, ''), j.description) AS title, a.id AS account_id, a.code AS account_code, a.name AS account_name,
        c.name AS cost_center_name, (l.debit - l.credit)::text AS amount ${LEDGER_SQL} AND l.id = ANY($1::bigint[])`, [ids('gl')]) : [];
    const found = new Map<string, J>([...docs.map((r): [string, J] => [`gx${r.id}`, r]), ...lines.map((r): [string, J] => [`gl${r.id}`, r])]);
    const [agg] = await this.ds.query(`SELECT count(*)::int AS n, (count(*) FILTER (WHERE ${LIVE_SQL}))::int AS live, coalesce(sum(g.total) FILTER (WHERE ${LIVE_SQL}), 0)::text AS sum,
        (count(*) FILTER (WHERE g.status = 'معتمد' AND NOT EXISTS (SELECT 1 FROM gl_journals j WHERE j.source_type = 'expense-item' AND j.source_id = g.id::text AND j.status = 'posted')))::int AS unposted,
        (count(*) FILTER (WHERE ${LIVE_SQL} AND NOT EXISTS (SELECT 1 FROM attachments t WHERE t.owner_collection = 'general-expenses' AND t.owner_id = g.id::text AND t.deleted_at IS NULL AND t.superseded_at IS NULL)))::int AS "noFiles"
      FROM general_expenses g ${w.where}`, w.p);
    const byStatus: J[] = await this.ds.query(`SELECT g.status, count(*)::int AS n, coalesce(sum(g.total), 0)::text AS sum FROM general_expenses g ${w.where} GROUP BY g.status`, w.p);
    const groups: { source: string; n: number; sum: string }[] = ledger ? await this.ds.query(`SELECT ${SOURCE_SQL} AS source, count(*)::int AS n, sum(l.debit - l.credit)::text AS sum ${w.ledger} GROUP BY 1 ORDER BY abs(sum(l.debit - l.credit)) DESC, 1`, w.p) : [];
    return { rows: keys.map((x) => found.get(x.k + x.id)).filter((r): r is J => !!r), docs: agg as { n: number; live: number; sum: string; unposted: number; noFiles: number }, groups, byStatus, ledger, source };
  }
  /** مجاميع المصروفات حسب الحساب والحالة (للشجرة) + عدد اللي يحتاج انتباه، ومعاها (ledger) القيود المرحّلة، وكل حسابات المصروفات للتجميع */
  async treeData(f: { from?: string; to?: string; codes?: string; attention?: boolean; ledger?: boolean; scope?: string[] | null }): Promise<{ accounts: J[]; aggs: J[] }> {
    const w = new Filters();
    w.common(f);
    if (f.attention) w.docs(ATTENTION_SQL);
    const aggs: J[] = await this.ds.query(`SELECT g.account_id::text AS account_id, g.status, count(*)::int AS n, coalesce(sum(g.total), 0)::text AS sum, (count(*) FILTER (WHERE ${ATTENTION_SQL}))::int AS attention FROM general_expenses g ${w.where} GROUP BY g.account_id, g.status`, w.p);
    if (f.ledger) aggs.push(...await this.ds.query(`SELECT l.account_id::text AS account_id, '${LEDGER_AGG}' AS status, count(*)::int AS n, coalesce(sum(l.debit - l.credit), 0)::text AS sum, 0 AS attention ${w.ledger} GROUP BY l.account_id`, w.p));
    const accounts = await this.ds.query(`SELECT id::text AS id, parent_id::text AS parent_id, code, name FROM gl_accounts WHERE type = 'expense' ORDER BY code`);
    return { accounts, aggs };
  }
  async detail(id: string): Promise<J | null> {
    if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
    return (await this.ds.query(`${VIEW_SQL} WHERE g.id = $1`, [id]))[0] ?? null;
  }
  /** اقتراحات اسم الطرف: أفراد الشركة، والأسماء اللي اتكتبت قبل كده في سندات مشروعات المستخدم */
  async peopleNames(scope: string[] | null): Promise<string[]> {
    const rows: { name: string }[] = await this.ds.query(`SELECT DISTINCT name FROM (SELECT data->>'name' AS name FROM legacy_records WHERE collection IN ('workers', 'supervisors', 'drivers', 'employees') AND deleted_at IS NULL
        UNION ALL SELECT g.party_name FROM general_expenses g WHERE g.status <> 'ملغي' AND ($1::text[] IS NULL OR g.project_id = ANY($1))) x WHERE coalesce(name, '') <> '' ORDER BY 1`, [scope]);
    return rows.map((r) => r.name);
  }
  /** الخزاين والبنوك الشغّالة (للاختيار في السداد) */
  async treasuries(em?: EntityManager): Promise<J[]> {
    return this.m(em).query(`SELECT t.name, CASE WHEN t.kind = 'bank' THEN 'bank' WHEN t.kind = 'custody' OR a.code LIKE '1212%' THEN 'custody' ELSE 'cash' END AS kind, t.custodian, a.id, a.code FROM treasuries t JOIN gl_accounts a ON a.id = t.account_id WHERE t.active AND a.active ORDER BY a.code`);
  }
  /** آخر حركات مرحَّلة على حساب خزنة (الأحدث الأول) */
  async recentLines(accountId: string, limit = 20): Promise<J[]> {
    return this.ds.query(`SELECT j.date::text AS date, j.number, l.debit::text AS debit, l.credit::text AS credit FROM gl_journal_lines l JOIN gl_journals j ON j.id = l.journal_id
      WHERE l.account_id = $1 AND j.status = 'posted' ORDER BY j.date DESC, j.number DESC, l.line_no LIMIT ${Number(limit)}`, [accountId]);
  }
  /** حركة الخزنة الفرعية/العُهدة (1212) المرحَّلة بالترتيب الزمني */
  async custodyLines(accountId?: string | null, em?: EntityManager): Promise<J[]> {
    return this.m(em).query(`SELECT j.date::text AS date, l.debit::text AS debit, l.credit::text AS credit FROM gl_journal_lines l JOIN gl_journals j ON j.id = l.journal_id JOIN gl_accounts a ON a.id = l.account_id
      WHERE (a.id = $1 OR ($1::text IS NULL AND a.system_key = 'cash.sites')) AND j.status = 'posted' ORDER BY j.date, j.number, l.line_no`, [accountId ?? null]);
  }
  /** مصروفات العُهدة اللي اتبعتت أو اتعتمدت ولسه ماترحّلتش (ملتزم بيها من الرصيد) */
  async custodyPending(excludeId?: string, accountId?: string | null, em?: EntityManager): Promise<string> {
    const r = await this.m(em).query(`SELECT coalesce(sum(g.total), 0)::text AS s FROM general_expenses g LEFT JOIN gl_accounts sa ON sa.system_key = 'cash.sites' WHERE g.pay_method = 'sites' AND g.status IN ('بانتظار الاعتماد', 'معتمد') AND ($1::uuid IS NULL OR g.id <> $1::uuid)
      AND coalesce(g.pay_account_id, sa.id) = coalesce($2::text, sa.id)
      AND NOT EXISTS (SELECT 1 FROM gl_journals j WHERE j.source_type = 'expense-item' AND j.source_id = g.id::text AND j.status <> 'cancelled')`, [excludeId ?? null, accountId ?? null]);
    return r[0].s;
  }
  async prepaidAccountId(em?: EntityManager): Promise<string | null> { return (await this.m(em).query(`SELECT id FROM gl_accounts WHERE system_key = 'asset.prepaid' AND active`))[0]?.id ?? null; }
  // ---------- دفعات السداد
  payments(expenseId: string, em?: EntityManager): Promise<J[]> {
    return this.m(em).query(`SELECT p.*, p.pay_date::text AS pay_date_s, p.cheque_due::text AS cheque_due_s, ${bouncedOn('expense-payment', 'p.id')}::text AS bounced_on, (SELECT row_to_json(j) FROM (SELECT number, status FROM gl_journals j WHERE j.source_type = 'expense-payment' AND j.source_id = p.id::text AND j.status <> 'cancelled' LIMIT 1) j) AS journal
      FROM general_expense_payments p WHERE p.expense_id = $1 ORDER BY p.created_at, p.code`, [expenseId]);
  }
  async payment(id: string, em?: EntityManager, lock = false): Promise<J | null> {
    if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
    return (await this.m(em).query(`SELECT p.*, p.pay_date::text AS pay_date_s FROM general_expense_payments p WHERE p.id = $1${lock ? ' FOR UPDATE' : ''}`, [id]))[0] ?? null;
  }
  /** المسدَّد: الدفعات السارية من غير اللي شيكها ارتدّ */
  async paidTotal(expenseId: string, em?: EntityManager): Promise<string> {
    return (await this.m(em).query(`SELECT coalesce(sum(p.amount), 0)::text AS s FROM general_expense_payments p WHERE p.expense_id = $1 AND p.status = 'مسجّلة' AND ${stands('expense-payment', 'p.id')}`, [expenseId]))[0].s;
  }
  async insertPayment(em: EntityManager, r: J): Promise<void> {
    await em.query(`INSERT INTO general_expense_payments (id, code, expense_id, pay_date, amount, pay_method, reference, notes, created_by, pay_account_id, method, cheque_bank, cheque_due, bank_fee) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
      [r.id, r.code, r.expense_id, r.pay_date, r.amount, r.pay_method, r.reference, r.notes, r.created_by, r.pay_account_id ?? null, r.method, r.cheque_bank, r.cheque_due, r.bank_fee]);
  }
  async cancelPayment(em: EntityManager, id: string, by: string, reason: string): Promise<void> {
    await em.query(`UPDATE general_expense_payments SET status = 'ملغية', cancel_reason = $2, cancelled_by = $3, cancelled_at = now(), row_version = row_version + 1, updated_at = now() WHERE id = $1`, [id, reason, by]);
  }
  async journalOf(id: string, em?: EntityManager): Promise<J | null> {
    return (await this.m(em).query(`SELECT id, number, status FROM gl_journals WHERE source_type = 'expense-item' AND source_id = $1 AND status <> 'cancelled' LIMIT 1`, [id]))[0] ?? null;
  }
  /** المصروف المقدم له قسط إطفاء في الدفتر (أو في دفعة) ولسه مااتعكسش */
  async amortized(id: string, em?: EntityManager): Promise<boolean> {
    return (await this.m(em).query(`SELECT 1 FROM gl_journals WHERE source_type = 'expense-prepaid' AND source_id LIKE $1 || ':%' AND status <> 'cancelled' AND reversed_by IS NULL LIMIT 1`, [id])).length > 0;
  }
  async attachmentCount(id: string, em?: EntityManager): Promise<number> {
    return (await this.m(em).query(`SELECT count(*)::int AS n FROM attachments WHERE owner_collection = 'general-expenses' AND owner_id = $1 AND deleted_at IS NULL AND superseded_at IS NULL`, [id]))[0].n;
  }
  async userNames(ids: string[], em?: EntityManager): Promise<Map<string, string>> {
    if (!ids.length) return new Map();
    const rows = await this.m(em).query(`SELECT id::text AS id, coalesce(nullif(name, ''), username) AS name FROM users WHERE id::text = ANY($1)`, [ids]);
    return new Map(rows.map((r: J) => [r.id, r.name]));
  }

  // ---------- خيارات الفورم والتحقق
  /** بند مصروف: حساب + خصائصه (لو اتعملت مزامنة) */
  async item(accountId: string, em?: EntityManager): Promise<J | null> {
    return (await this.m(em).query(`SELECT a.id, a.code, a.name, a.type, a.active, a.requires_cost_center, a.system_key, (SELECT count(*)::int FROM gl_accounts c WHERE c.parent_id = a.id) AS child_count,
        i.cost_type, i.manual_entry, i.requires_project, i.requires_attachment, i.splittable, i.max_amount::text AS max_amount
      FROM gl_accounts a LEFT JOIN gl_expense_items i ON i.account_id = a.id WHERE a.id = $1`, [accountId]))[0] ?? null;
  }
  items(em?: EntityManager): Promise<J[]> {
    return this.m(em).query(`SELECT g.name AS group_name, a.id, a.code, a.name, a.system_key, i.manual_entry, i.cost_type, i.requires_project, i.requires_attachment, i.splittable, i.max_amount::text AS max_amount
      FROM gl_accounts a LEFT JOIN gl_expense_items i ON i.account_id = a.id LEFT JOIN gl_accounts g ON g.id = a.parent_id WHERE a.active AND a.type = 'expense' AND NOT EXISTS (SELECT 1 FROM gl_accounts c WHERE c.parent_id = a.id) ORDER BY a.code`);
  }
  equipment(em?: EntityManager): Promise<{ id: string; name: string }[]> {
    return this.m(em).query(`SELECT id, coalesce(data->>'name', '') AS name FROM legacy_records WHERE collection = 'equipment' AND deleted_at IS NULL ORDER BY 2`);
  }
  creditAccounts(em?: EntityManager): Promise<J[]> {
    return this.m(em).query(`SELECT a.id, a.code, a.name FROM gl_accounts a WHERE a.type = 'liability' AND a.active AND NOT EXISTS (SELECT 1 FROM gl_accounts c WHERE c.parent_id = a.id) AND ${NOT_PARTY_CONTROL} ORDER BY a.code`);
  }
  async creditAccount(id: string, em?: EntityManager): Promise<J | null> {
    return (await this.m(em).query(`SELECT a.id, a.code, a.name FROM gl_accounts a WHERE a.id = $1 AND a.type = 'liability' AND a.active AND NOT EXISTS (SELECT 1 FROM gl_accounts c WHERE c.parent_id = a.id) AND ${NOT_PARTY_CONTROL}`, [id]))[0] ?? null;
  }
  costCenters(em?: EntityManager): Promise<J[]> { return this.m(em).query(`SELECT id, code, name, kind, project_id FROM cost_centers WHERE active ORDER BY kind <> 'admin', code`); }
  async costCenter(id: string, em?: EntityManager): Promise<J | null> { return (await this.m(em).query(`SELECT id, code, name, kind, project_id, active FROM cost_centers WHERE id = $1`, [id]))[0] ?? null; }
  async costCenterOfProject(projectId: string, em?: EntityManager): Promise<string | null> {
    return (await this.m(em).query(`SELECT id FROM cost_centers WHERE project_id = $1 AND active`, [projectId]))[0]?.id ?? null;
  }
  async centerOfKind(kind: string, em?: EntityManager): Promise<string | null> { return (await this.m(em).query(`SELECT id FROM cost_centers WHERE kind = $1 AND active ORDER BY created_at, code LIMIT 1`, [kind]))[0]?.id ?? null; }
  async projectExists(id: string, em?: EntityManager): Promise<boolean> {
    return (await this.m(em).query(`SELECT 1 FROM legacy_records WHERE collection = 'projects' AND id = $1 AND deleted_at IS NULL`, [id])).length > 0;
  }
  /** حد المرفق الإلزامي العام (نفس إعداد صفحة المصروفات) */
  async attachThreshold(em?: EntityManager): Promise<string> {
    const r = await this.m(em).query(`SELECT data->>'attachThreshold' AS t FROM legacy_records WHERE collection = 'docs' AND id = 'expenseSettings' AND deleted_at IS NULL`);
    return r[0]?.t || '0';
  }
  async approvalLimit(em?: EntityManager): Promise<string> {
    return (await this.m(em).query(`SELECT value FROM general_expense_settings WHERE key = 'approval_limit'`))[0]?.value ?? '0';
  }
  async setApprovalLimit(em: EntityManager, value: string, by: string): Promise<void> {
    await em.query(`INSERT INTO general_expense_settings (key, value, updated_by) VALUES ('approval_limit', $1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()`, [value, by]);
  }
  async addEvent(em: EntityManager, type: string, id: string, payload: J, by: string): Promise<void> {
    const [{ n }] = await em.query(`SELECT count(*)::int AS n FROM integration_events WHERE aggregate_type = 'general-expense' AND aggregate_id = $1`, [id]);
    await em.query(`INSERT INTO integration_events (event_type, aggregate_type, aggregate_id, idempotency_key, payload, created_by) VALUES ($1, 'general-expense', $2, $3, $4::jsonb, $5) ON CONFLICT (idempotency_key) DO NOTHING`,
      [type, id, `${type}:${id}:${n + 1}`, JSON.stringify(payload), by]);
  }
  /** معرّفات الحسابات بمفاتيحها (للمعاينة) */
  async accountsByKey(em?: EntityManager): Promise<J[]> { return this.m(em).query(`SELECT id, code, name, system_key FROM gl_accounts WHERE system_key IS NOT NULL`); }
  async accountsByIds(ids: string[], em?: EntityManager): Promise<J[]> { return ids.length ? this.m(em).query(`SELECT id, code, name FROM gl_accounts WHERE id = ANY($1)`, [ids]) : []; }
}
