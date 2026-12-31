import { ForbiddenException, Injectable } from '@nestjs/common';
import type { AuthUser } from '../auth/auth.types';
import { hasPagePermission } from '../authz/effective-permissions';
import { cairoTodayIso } from '../parties/parties.service';
import { Money } from '../common/money';
import { employeeRow, equipmentRow, isOpened, laborRow, supervisorStatement } from '../dues/dues-rules';
import { statementF05 } from '../supplier-payments/payment-rules';
import { DUES_COLLECTIONS, sharedDuesCtx } from './accruals';
import type { J } from './gl-rules';
import { AssetPayablesService, OPENING_PAYABLE_DATE } from './asset-payables.service';
import { bucketOf, fifo, summarize, type Bucket } from './open-items-rules';
import { OpenItemsRepository, Rec } from './open-items.repository';
import { SubledgerService, SubledgerType } from './subledger.service';

export type Side = 'receivable' | 'payable';
export interface Action { type: string; [k: string]: string | null }
interface Doc { kind: string; kindLabel: string; partyId: string; partyName: string; projectId: string | null; ref: string; date: string; dueDate: string | null; amount: string; action: Action; pending?: string; available?: string; parts?: { date: string; amount: string }[] }
export interface OpenPart { bucket: Bucket; overdue: boolean; date: string; amount: string }
/** parts: الشخص سطر واحد بإجمالي رصيده، وجواه أعمار الرصيد ده (الأقدم الأول) */
export interface OpenRow extends Omit<Doc, 'parts'> { age: number; bucket: Bucket; overdue: boolean; parts?: OpenPart[] }

const LABELS: Record<string, string> = { certificate: 'مستخلص عميل', supply: 'مستخلص توريد', revenue: 'فاتورة إيراد', bounced: 'شيك مرتد', supplier: 'فاتورة مورد', opening: 'رصيد افتتاحي', sub: 'مستخلص مقاول باطن',
  expense: 'مصروف آجل', asset: 'شراء أصل ثابت', worker: 'مستحقات عامل', driver: 'مستحقات سواق', supervisor: 'مستحقات مشرف', employee: 'مرتب موظف', equipment: 'إيجار معدة' };
/** تقارير المحاسبة بتشوف كل الذمم؛ وغيرها كل واحد بيشوف الجزء اللي صفحته عنده */
const RECEIVABLE_PAGES = ['gl.reports', 'clients.collections', 'clients.accounts'];
const PAYABLE_PAGES = { suppliers: ['ledger.payments', 'ledger.suppliers'], subs: ['subcontractors.home'], expenses: ['expenses'], assets: ['gl.assets'], dues: ['workerDues'] };
export const OPEN_ITEMS_PAGES = [...RECEIVABLE_PAGES, ...Object.values(PAYABLE_PAGES).flat()];
type PayablePart = keyof typeof PAYABLE_PAGES;
const s = (v: unknown) => (v == null ? '' : String(v));

/**
 * الذمم الموحّدة: قراءة وتجميع من نفس أرصدة الأقسام (من غير دفتر موازي).
 * «لينا»: مستخلصات العملاء والتوريد وفواتير الإيراد الآجلة. «علينا»: الموردين ومقاولي الباطن والمصاريف الآجلة والتزامات شراء الأصول والمستحقات.
 * الدفعات اللي على الحساب (من غير مستند) بتقفل الأقدم الأول.
 */
@Injectable()
export class OpenItemsService {
  constructor(private readonly repo: OpenItemsRepository, private readonly subledger: SubledgerService, private readonly assetPayables: AssetPayablesService) {}

  async summary(u: AuthUser, side: Side, asOfQ?: string) {
    const can = (pages: string[]) => pages.some((p) => hasPagePermission(u.permissions, p, 'view')), all = can(['gl.reports']);
    const parts = new Set((Object.keys(PAYABLE_PAGES) as PayablePart[]).filter((k) => all || can(PAYABLE_PAGES[k])));
    if (side === 'receivable' ? !can(RECEIVABLE_PAGES) : !parts.size) throw new ForbiddenException({ statusCode: 403, code: 'FORBIDDEN', message: '🔒 ماعندكش صلاحية على الذمم دي' });
    const asOf = asOfQ || cairoTodayIso(), upTo = asOfQ || '9999-12-31';
    const { docs, held, advances } = side === 'receivable' ? { ...(await this.receivable(upTo)), advances: [] } : await this.payable(parts, upTo, asOfQ);
    const scoped = u.role !== 'admin' && u.projectScope;
    const inScope = (p: string | null) => !scoped || (!!p && u.projectScope!.includes(p));
    const rows: OpenRow[] = docs.filter((d) => inScope(d.projectId)).map(({ parts: list, ...d }) => {
      const row = { ...d, ...bucketOf(asOf, d.date, d.dueDate) };
      if (!list) return row;
      const aged = list.map((p) => { const { bucket, overdue } = bucketOf(asOf, p.date, null); return { bucket, overdue, date: p.date, amount: p.amount }; });
      return { ...row, overdue: aged.some((p) => p.overdue), parts: aged };
    }).sort((a, b) => b.age - a.age || a.partyName.localeCompare(b.partyName, 'ar'));
    // الإجماليات بالأعمار من أجزاء الرصيد نفسها، مش من سطر الشخص
    const lines = rows.flatMap((r) => r.parts ?? [r]);
    const heldRows = held.filter((h) => inScope(h.projectId));
    const ahead = scoped ? [] : advances;
    return { side, asOf, rows, totals: summarize(lines), overdue: summarize(lines.filter((r) => r.overdue)).total, held: heldRows, heldTotal: Money.sum(heldRows.map((h) => h.amount)).toFixed(),
      advances: { total: Money.sum(ahead).toFixed(), count: ahead.length } };
  }

  private async names(collection: string): Promise<Map<string, string>> { return new Map((await this.repo.rows(collection)).map((r) => [r.id, s(r.data.name)])); }

  /** الرصيد الافتتاحي اللي مالوش مستند (بطاقة العميل، أو الافتتاحي المرحَّل ناقص المستندات القديمة): المستحق والمحتجز لكل طرف */
  private async openings(type: SubledgerType, upTo: string) {
    const [dueKey, heldKey] = type === 'customer' ? ['ar.control', 'ar.retention'] : ['ap.subcontractors', 'ap.retention'];
    const all = await this.subledger.positions(type, upTo);
    const of = (key: string) => all.map((p) => ({ partyId: p.partyId, partyName: p.name, projectId: null as string | null, amount: p.keys.get(key)?.opening ?? Money.zero() }))
      .filter((p) => p.amount.cmp('0') > 0).map((p) => ({ ...p, amount: p.amount.toFixed() }));
    return { due: of(dueKey), held: of(heldKey) };
  }

  private async receivable(upTo: string) {
    const [rows, free, retention, customers, openings] = await Promise.all([this.repo.receivables(upTo), this.repo.freeCollections(upTo), this.repo.clientRetention(upTo), this.names('clients.customers'), this.openings('customer', upTo)]);
    const nameOf = (id: string) => customers.get(id) || id;
    const byParty = new Map<string, Doc[]>();
    for (const r of rows) {
      const id = s(r.party_id), kind = s(r.kind);
      const action: Action = { type: 'client-collection', customerId: id, certificateId: kind === 'certificate' ? s(r.doc_id) : null, revenueInvoiceId: kind === 'revenue' ? s(r.doc_id) : null };
      (byParty.get(id) ?? byParty.set(id, []).get(id)!).push({ kind, kindLabel: LABELS[kind], partyId: id, partyName: nameOf(id), projectId: (r.project_id as string | null) ?? null, ref: s(r.code),
        date: s(r.date), dueDate: (r.due_date as string | null) ?? null, amount: s(r.amount), action });
    }
    for (const o of openings.due) (byParty.get(o.partyId) ?? byParty.set(o.partyId, []).get(o.partyId)!).push({ kind: 'opening', kindLabel: LABELS.opening, partyId: o.partyId, partyName: o.partyName, projectId: null, ref: '—', date: '1900-01-01', dueDate: null,
      amount: o.amount, action: { type: 'client-collection', customerId: o.partyId, certificateId: null, revenueInvoiceId: null } });
    const credit = new Map(free.map((f) => [f.party_id, f.amount]));
    const docs = [...byParty].flatMap(([id, list]) => fifo(list, credit.get(id) ?? '0').rows);
    return { docs, held: [...retention.map((h) => ({ partyId: s(h.party_id), partyName: nameOf(s(h.party_id)), projectId: (h.project_id as string | null) ?? null, amount: Money.of(s(h.amount)).toFixed() })), ...openings.held] };
  }

  private async payable(parts: Set<PayablePart>, upTo: string, asOf?: string) {
    const [suppliers, subs, expenses, assets] = await Promise.all([parts.has('suppliers') ? this.suppliers(upTo) : [], parts.has('subs') ? this.subcontractors(upTo) : { docs: [], held: [] }, parts.has('expenses') ? this.repo.creditExpenses(upTo) : [], parts.has('assets') ? this.assetPayables.open(upTo) : []]);
    const exp: Doc[] = expenses.map((r) => ({ kind: 'expense', kindLabel: LABELS.expense, partyId: s(r.doc_id), partyName: s(r.party_name) || s(r.description), projectId: (r.project_id as string | null) ?? null,
      ref: s(r.code), date: s(r.date), dueDate: (r.due_date as string | null) ?? null, amount: Money.of(s(r.amount)).toFixed(), action: { type: 'expense-payment', expenseId: s(r.doc_id), rev: s(r.rev) } }));
    // التزام شراء الأصل (2216) باسم المورد والأصل؛ السداد المنتظر الاعتماد مش مخصوم من المتبقي وبيظهر جنبه
    const ast: Doc[] = assets.map((a) => ({ kind: 'asset', kindLabel: a.assetId ? LABELS.asset : 'شراء أصول — رصيد افتتاحي', partyId: a.supplierId, partyName: a.supplierName, projectId: a.projectId, ref: a.assetId ? `${a.assetCode} ${a.assetName}` : '—', date: a.assetId ? a.date : OPENING_PAYABLE_DATE,
      dueDate: null, amount: a.remaining, pending: a.pending, available: a.available, action: { type: 'asset-payment', assetId: a.assetId, supplierId: a.assetId ? null : a.supplierId } }));
    const people = parts.has('dues') ? await this.dues(asOf) : { docs: [], advances: [] };
    return { docs: [...suppliers, ...subs.docs, ...exp, ...ast, ...people.docs], held: subs.held, advances: people.advances };
  }

  /** المورد: الإجمالي = رصيد كشف الحساب (F-05) بالظبط؛ المدفوع على فاتورة بيقفلها، والباقي (على الحساب ومرتجعات) الأقدم الأول */
  private async suppliers(upTo: string): Promise<Doc[]> {
    const [sups, invs, pays] = await Promise.all([this.repo.rows('ledger.suppliers'), this.repo.rows('ledger.invoices'), this.repo.rows('ledger.payments')]);
    const of = (list: Rec[]) => { const m = new Map<string, J[]>(); for (const r of list) { const x: J = { ...r.data, id: r.id }; if (s(x.date) > upTo) continue; const k = s(r.data.supplierId); (m.get(k) ?? m.set(k, []).get(k)!).push(x); } return m; };
    const inv = of(invs), pay = of(pays);
    return sups.flatMap((sp) => {
      const invoices = inv.get(sp.id) ?? [], payments = pay.get(sp.id) ?? [];
      const closing = Money.of(statementF05({ ...sp.data, id: sp.id }, invoices, payments, '', upTo).closing);
      if (closing.cmp('0') <= 0) return [];
      const base = { partyId: sp.id, partyName: s(sp.data.name) || sp.id, kind: 'supplier', kindLabel: LABELS.supplier };
      const docs: Doc[] = invoices.filter((i) => !i.isReturn && !i.cancelled).map((i) => {
        // الشيك المرتد لحد التاريخ ده مش سداد: الفاتورة رجعت مفتوحة
        const linked = payments.filter((p) => p.invoiceId === i.id && p.direction === 'pay' && !(p.chequeBounced && s(p.chequeBounced) <= upTo)).map((p) => Money.of(String(p.amount || 0)));
        const returns = invoices.filter((r) => r.isReturn && r.linkedInvoiceId === i.id).map((r) => Money.of(String(r.netInvoice || 0)));
        const open = Money.of(String(i.netInvoice ?? i.totalInvoice ?? 0)).minus(Money.sum([...linked, ...returns].map((x) => x.toFixed())));
        return { ...base, projectId: null as string | null, ref: s(i.invoiceNo) || i.id, date: s(i.date), dueDate: s(i.dueDate) || null, amount: open.toFixed(), action: { type: 'supplier-payment', supplierId: sp.id, invoiceId: s(i.id) } };
      }).filter((d) => Money.of(d.amount).cmp('0') > 0);
      const opening = Money.of(String(sp.data.openingBalance || 0));
      if (opening.cmp('0') > 0) docs.push({ ...base, kind: 'opening', kindLabel: LABELS.opening, projectId: null, ref: '—', date: '1900-01-01', dueDate: null, amount: opening.toFixed(), action: { type: 'supplier-payment', supplierId: sp.id, invoiceId: null } });
      const gross = Money.sum(docs.map((d) => d.amount));
      // فرق موجب بين كشف الحساب ومجموع المفتوح (تحصيل من المورد مثلاً) بيتعرض سطر لوحده
      if (closing.cmp(gross.toFixed()) > 0) docs.push({ ...base, projectId: null, ref: 'تسويات', date: docs[0]?.date ?? '1900-01-01', dueDate: null, amount: closing.minus(gross).toFixed(), action: { type: 'supplier-payment', supplierId: sp.id, invoiceId: null } });
      return fifo(docs, gross.cmp(closing.toFixed()) > 0 ? gross.minus(closing).toFixed() : '0').rows;
    });
  }

  private async subcontractors(upTo: string) {
    const [certs, settled, parties, openings] = await Promise.all([this.repo.subCertificates(upTo), this.repo.subSettled(upTo), this.repo.subcontractors(), this.openings('subcontractor', upTo)]);
    const name = new Map(parties.map((p) => [p.id, p.name])), done = new Map(settled.map((x) => [x.party_id, x]));
    const opening = new Map(openings.due.map((o) => [o.partyId, o.amount])), openingHeld = new Map(openings.held.map((o) => [o.partyId, o.amount]));
    const ids = [...new Set([...certs.map((c) => s(c.party_id)), ...opening.keys(), ...openingHeld.keys()])];
    const docs: Doc[] = [], held: { partyId: string; partyName: string; projectId: string | null; amount: string }[] = [];
    for (const id of ids) {
      const mine = certs.filter((c) => s(c.party_id) === id);
      const list: Doc[] = mine.map((c) => ({ kind: 'sub', kindLabel: LABELS.sub, partyId: id, partyName: name.get(id) ?? id, projectId: (c.project_id as string | null) ?? null, ref: s(c.code),
        date: s(c.date), dueDate: null, amount: s(c.payable), action: { type: 'sub-payment', subcontractorId: id, projectId: (c.project_id as string | null) ?? null } }));
      if (opening.has(id)) list.push({ kind: 'opening', kindLabel: LABELS.opening, partyId: id, partyName: name.get(id) ?? id, projectId: null, ref: '—', date: '1900-01-01', dueDate: null, amount: opening.get(id)!,
        action: { type: 'sub-payment', subcontractorId: id, projectId: null } });
      docs.push(...fifo(list, done.get(id)?.paid ?? '0').rows);
      const retention = Money.sum(mine.map((c) => s(c.retention))).plus(openingHeld.get(id) ?? '0').minus(done.get(id)?.returned ?? '0');
      if (retention.cmp('0') > 0) held.push({ partyId: id, partyName: name.get(id) ?? id, projectId: null, amount: retention.toFixed() });
    }
    return { docs, held };
  }

  /**
   * المستحقات: رصيد كل شخص من نفس محرك شاشة المستحقات، سطر واحد لكل شخص. العمر: اللي استحق قبل 30/60/90 يوم ولسه ماتدفعش
   * (المدفوع بيقفل الأقدم الأول)، فرصيد الشخص الواحد ممكن يتقسم على أكتر من شريحة (parts). اللي واخد أكتر من حقه بيتجمع لوحده في advances.
   */
  private async dues(asOf?: string): Promise<{ docs: Doc[]; advances: string[] }> {
    const [rows, settings, opening] = await Promise.all([Promise.all(DUES_COLLECTIONS.map(async (n) => [n, await this.repo.rows(n)] as const)).then((x) => Object.fromEntries(x)), this.repo.settingsDoc(), this.repo.personOpening()]);
    const c = sharedDuesCtx(rows, settings, opening);
    const today = asOf || cairoTodayIso();
    const back = (days: number) => new Date(Date.parse(today) - days * 86_400_000).toISOString().slice(0, 10);
    const docs: Doc[] = [], advances: string[] = [];
    for (const kind of ['worker', 'driver', 'supervisor', 'employee', 'equipment'] as const) {
      for (const p of c.people[kind]) {
        const figures = (to?: string) => {
          // رصيد أول المدة عمره من تاريخ القطع: قبله مابيتعدّش (السجلات القديمة مغطّاة بيه)
          if (to && isOpened(c, undefined, asOf) && !isOpened(c, undefined, to)) return { earned: Money.zero(), bal: Money.zero() };
          if (kind === 'supervisor') { const st = supervisorStatement(c, p, undefined, to, true); return { earned: Money.of(st.ownDue).plus(st.ownOpening), bal: Money.of(st.ownBal) }; }
          const r = kind === 'employee' ? employeeRow(c, p, undefined, to) : kind === 'equipment' ? equipmentRow(c, p, undefined, to) : laborRow(c, kind, p, undefined, to);
          return { earned: Money.of(String(r.baseDue)).plus(String(r.extras)).plus(String(r.opening ?? '0')), bal: Money.of(String(r.bal)) };
        };
        const now = figures(asOf);
        if (now.bal.isNegative()) advances.push(now.bal.abs().toFixed());
        if (now.bal.cmp('0') <= 0) continue;
        const settled = now.earned.minus(now.bal);
        const parts: { date: string; amount: string }[] = [];
        let placed = Money.zero();
        // من الأقدم للأحدث: اللي استحق لحد التاريخ ده ناقص المسدَّد
        for (const days of [91, 61, 31, 0]) {
          const at = days ? back(days) : today;
          let open = days ? figures(at).earned.minus(settled) : now.bal;
          if (open.cmp(now.bal.toFixed()) > 0) open = now.bal;
          const part = open.minus(placed);
          if (part.cmp('0') <= 0) continue;
          placed = placed.plus(part);
          parts.push({ date: at, amount: part.toFixed() });
        }
        docs.push({ kind, kindLabel: LABELS[kind], partyId: p.id, partyName: s(p.name || p.typeLabel || p.code), projectId: null, ref: s(p.code) || '—', date: parts[0].date, dueDate: null, amount: now.bal.toFixed(), parts, action: { type: 'dues', personType: kind, personId: p.id } });
      }
    }
    return { docs, advances };
  }
}
