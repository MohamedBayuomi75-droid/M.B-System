import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import type { AuthUser } from '../auth/auth.types';
import { hasPagePermission } from '../authz/effective-permissions';
import { cairoTodayIso } from '../parties/parties.service';
import { Money } from '../common/money';
import { employeeEarned, lastMonth, monthAhead, monthLabel, monthSheet, openAdvance, paidUpTo } from '../dues/dues-month';
import { Ctx, employeeRow, equipmentRow, isOpened, laborRow, PKind, supervisorStatement } from '../dues/dues-rules';
import { toInt } from '../dailies/dailies-rules';
import { supplierDue, supplierPrepaid } from '../supplier-payments/supplier-due';
import { DUES_COLLECTIONS, monthEnd, sharedDuesCtx } from './accruals';
import type { J } from './gl-rules';
import { AssetPayablesService } from './asset-payables.service';
import { bucketOf, cover, settle, summarize, UNDATED, type Bucket } from './open-items-rules';
import { OpenItemsRepository, Paid, Rec } from './open-items.repository';
import { PartyPositions, positionBalance, SubledgerService } from './subledger.service';

export type Side = 'receivable' | 'payable';
/** فئات كل ناحية بترتيب شرايحها في الشاشة */
const GROUPS = { receivable: ['clients', 'retention', 'advances', 'prepaid'], payable: ['suppliers', 'subs', 'assets', 'expenses', 'people', 'clientAdvances'] } as const;
export type OpenGroup = (typeof GROUPS)[Side][number];
/** كل قسم: صفحاته، والفئات اللي بتطلع منه في الناحيتين. تقارير المحاسبة بتشوف الكل، وغيرها كل واحد بيشوف قسمه بس */
const SOURCES: Record<'clients' | 'suppliers' | 'subs' | 'assets' | 'expenses' | 'people', { pages: string[]; groups: OpenGroup[] }> = {
  clients: { pages: ['clients.collections', 'clients.accounts'], groups: ['clients', 'retention', 'clientAdvances'] },
  suppliers: { pages: ['ledger.payments', 'ledger.suppliers'], groups: ['suppliers', 'prepaid'] },
  subs: { pages: ['subcontractors.home'], groups: ['subs', 'prepaid'] },
  assets: { pages: ['gl.assets'], groups: ['assets'] },
  expenses: { pages: ['expenses'], groups: ['expenses'] },
  people: { pages: ['workerDues'], groups: ['people', 'advances'] },
};
type Source = keyof typeof SOURCES;
const sourcesOf = (u: AuthUser): Source[] => {
  const can = (pages: string[]) => pages.some((p) => hasPagePermission(u.permissions, p, 'view')), all = can(['gl.reports']);
  return (Object.keys(SOURCES) as Source[]).filter((x) => all || can(SOURCES[x].pages));
};
/** الفئات اللي المستخدم بيشوفها في الناحية دي، ومن غير ولا فئة الناحية كلها ممنوعة */
export function sideGroups(u: AuthUser, side: Side): OpenGroup[] {
  const sources = sourcesOf(u), groups = GROUPS[side].filter((g) => sources.some((x) => SOURCES[x].groups.includes(g)));
  if (!groups.length) throw new ForbiddenException({ statusCode: 403, code: 'FORBIDDEN', message: '🔒 ماعندكش صلاحية على الذمم دي' });
  return groups;
}
export const OPEN_ITEMS_PAGES = ['gl.reports', ...new Set(Object.values(SOURCES).flatMap((x) => x.pages))];

export interface Action { type: string; [k: string]: string | null }
interface Doc {
  group: OpenGroup; kind: string; kindLabel: string; partyId: string; partyName: string; partyCode: string; ref: string; date: string; dueDate: string | null; amount: string; action: Action;
  /** مشروع المستند نفسه: عليه نطاق مشروعات المستخدم */ projectId: string | null;
  /** للفلتر بس، لو المشروع مكتوب باسمه (فاتورة المورد وملف الشخص) */ project?: string;
  /** محتجز ضمان أعمال: جوه الإجمالي، بس مش مستحق دلوقتي */ held?: boolean;
  /** رصيد سلفة الشخص كله؛ و`amount` الزيادة عن مستحقاته بس */ advance?: string;
  /** المبلغ اللي الناحيتين زادوا بيه عن حسابات الدفتر، لأن الطرف بيظهر بصافيه في ناحية واحدة (بالسالب = قلّوا): رصيد مقلوب، أو سلفة متخصومة من المستحق */ moved?: string;
  pending?: string; available?: string; parts?: { date: string; amount: string }[];
}
export interface OpenPart { bucket: Bucket; overdue: boolean; date: string; amount: string }
/** parts: الشخص سطر واحد بإجمالي رصيده، وجواه أعمار الرصيد ده (الأقدم الأول) */
export interface OpenRow extends Omit<Doc, 'parts' | 'held' | 'project' | 'moved'> { project: string | null; age: number; bucket: Bucket; overdue: boolean; parts?: OpenPart[] }

const LABELS: Record<string, string> = { certificate: 'مستخلص عميل', supply: 'مستخلص توريد', revenue: 'فاتورة إيراد', bounced: 'شيك مرتد', supplier: 'فاتورة مورد', opening: 'رصيد افتتاحي', other: 'تسويات', sub: 'مستخلص مقاول باطن',
  expense: 'مصروف آجل', asset: 'شراء أصل ثابت', worker: 'مستحقات عامل', driver: 'مستحقات سواق', supervisor: 'مستحقات مشرف', employee: 'مرتب موظف', equipment: 'إيجار معدة', retention: 'محتجز ضمان أعمال',
  prepaid: 'دفعة مقدمة', materials: 'خامات زيادة عن المستحق', 'client-advance': 'دفعة مقدمة من عميل', 'client-credit': 'زيادة على الحساب', 'advance-missing': 'دفعة مقدمة متخصومة من غير تحصيل' };
const LENT: Record<PKind, string> = { worker: 'سلفة عامل', driver: 'سلفة سواق', supervisor: 'سلفة مشرف', employee: 'سلفة موظف', equipment: 'زيادة لمعدة مؤجرة' };
/** asOf: آخر يوم في الشهر، وكل الأرقام لحد عنده · ageAt: الأعمار بتقف عند النهارده لو الشهر لسه ماخلصش */
interface At { asOf: string; upTo: string; ageAt: string; end?: string; month?: string; last?: string }
const s = (v: unknown) => (v == null ? '' : String(v));
const by = <T>(rows: T[], key: (r: T) => string) => { const m = new Map<string, T[]>(); for (const r of rows) (m.get(key(r)) ?? m.set(key(r), []).get(key(r))!).push(r); return m; };
const project = (r: J) => (r.project_id as string | null) ?? null;

/**
 * الذمم الموحّدة: قراءة وتجميع من نفس أرصدة الأقسام (من غير دفتر موازي)، وكل جهة ليها رقم واحد صافي، فمجموع الناحيتين = أرصدة الأستاذ:
 * العملاء 1221 والمحتجز 1223 والمقدم منهم 2241، والموردين 2211، والمقاولين 2212 و2213، والأصول 2216، والمصروف الآجل، والأشخاص 222x بعد سلفهم 1241 و1242.
 * اللي رصيده مقلوب (مورد أو مقاول أو شخص واخد زيادة، أو عميل دافع مقدم) بيظهر في الناحية التانية.
 */
@Injectable()
export class OpenItemsService {
  constructor(private readonly repo: OpenItemsRepository, private readonly subledger: SubledgerService, private readonly assetPayables: AssetPayablesService) {}

  async summary(u: AuthUser, side: Side, q: { asOf?: string; month?: string } = {}) {
    const groups = sideGroups(u, side), at = await this.at(q), { docs, projects } = await this.docs(u, sourcesOf(u).filter((x) => groups.some((g) => SOURCES[x].groups.includes(g))), at);
    const mine = docs.filter((d) => groups.includes(d.group)), used = new Set<string>();
    const aged = ({ held: _held, moved: _moved, parts: list, ...d }: Doc): OpenRow => {
      const named = d.project ?? d.projectId, key = named ? projects.key(named) : null, row = { ...d, project: key, ...bucketOf(at.ageAt, d.date, d.dueDate) };
      if (key) used.add(key);
      if (!list) return row;
      const parts = list.map((p) => { const { bucket, overdue } = bucketOf(at.ageAt, p.date, null); return { bucket, overdue, date: p.date, amount: p.amount }; });
      return { ...row, overdue: parts.some((p) => p.overdue), parts };
    };
    const order = (a: OpenRow, b: OpenRow) => b.age - a.age || a.partyName.localeCompare(b.partyName, 'ar');
    const rows = mine.filter((d) => !d.held).map(aged).sort(order), held = mine.filter((d) => d.held).map(aged).sort(order);
    // الإجماليات بالأعمار من أجزاء الرصيد نفسها، مش من سطر الشخص
    const lines = rows.flatMap((r) => r.parts ?? [r]);
    return { side, asOf: at.asOf, ...(at.month ? { month: at.month, last: at.last, label: monthLabel(at.month), ageAt: at.ageAt } : {}), groups, rows, totals: summarize(lines), overdue: summarize(lines.filter((r) => r.overdue)).total,
      held, heldTotal: Money.sum(held.map((h) => h.amount)).toFixed(), projects: [...used].map((id) => ({ id, name: projects.name(id) })).sort((a, b) => a.name.localeCompare(b.name, 'ar')) };
  }

  /** شريط المركز: إجمالي لينا وعلينا لحد آخر الشهر (المحتجز جوه الإجمالي ومكتوب لوحده)، والصافي للي بيشوف كل الأقسام وكل المشروعات بس */
  async standing(u: AuthUser, q: { month?: string } = {}) {
    const sources = sourcesOf(u), at = await this.at({ month: q.month || 'last' }), { docs } = await this.docs(u, sources, at);
    const total = (list: Doc[]) => Money.sum(list.map((d) => d.amount));
    const side = (x: Side) => { const groups = GROUPS[x] as readonly OpenGroup[], mine = docs.filter((d) => groups.includes(d.group)); return sources.some((k) => SOURCES[k].groups.some((g) => groups.includes(g))) ? { all: total(mine), held: total(mine.filter((d) => d.held)) } : null; };
    const show = (x: ReturnType<typeof side>) => x && { total: x.all.toFixed(), held: x.held.toFixed() }, ours = side('receivable'), owed = side('payable');
    const whole = sources.length === Object.keys(SOURCES).length && !this.scoped(u);
    return { month: at.month, last: at.last, label: monthLabel(at.month!), asOf: at.asOf, receivable: show(ours), payable: show(owed), net: whole ? ours!.all.minus(owed!.all).toFixed() : null };
  }

  /** نفس إجمالي الناحيتين في الشريط، للمقارنة بالدفتر (`moved`: شوف Doc). null للي بيشوف جزء من المشروعات أو الأقسام */
  async totals(u: AuthUser): Promise<{ asOf: string; label: string; receivable: Money; payable: Money; moved: Money } | null> {
    if (this.scoped(u) || sourcesOf(u).length !== Object.keys(SOURCES).length) return null;
    const at = await this.at({ month: 'last' }), { docs } = await this.docs(u, sourcesOf(u), at);
    const side = (x: Side) => Money.sum(docs.filter((d) => (GROUPS[x] as readonly OpenGroup[]).includes(d.group)).map((d) => d.amount));
    return { asOf: at.asOf, label: monthLabel(at.month!), receivable: side('receivable'), payable: side('payable'), moved: Money.sum(docs.map((d) => d.moved ?? '0')) };
  }

  private scoped(u: AuthUser) { return u.role !== 'admin' && !!u.projectScope; }

  private async at(q: { asOf?: string; month?: string }): Promise<At> {
    const today = cairoTodayIso();
    if (!q.month) { const end = q.asOf || undefined, asOf = end ?? today; return { asOf, upTo: end ?? '9999-12-31', ageAt: asOf, end }; }
    const last = lastMonth({ opening: await this.repo.personOpening() }, today), month = q.month === 'last' ? last : q.month, ahead = monthAhead(month, last);
    if (ahead) throw new BadRequestException({ statusCode: 400, code: 'MONTH_AHEAD', message: ahead });
    const end = monthEnd(month);
    return { asOf: end, upTo: end, ageAt: end < today ? end : today, end, month, last };
  }

  /** مستندات الأقسام دي في نطاق المستخدم، والمشروع بمعرّفه سواء مكتوب بيه أو باسمه */
  private async docs(u: AuthUser, sources: Source[], at: At) {
    const [lists, rows] = await Promise.all([Promise.all(sources.map((x) => this[x](at))), this.repo.rows('projects')]);
    const scoped = this.scoped(u), names = new Map(rows.map((r) => [r.id, s(r.data.name).trim()])), ids = new Map([...names].map(([id, name]) => [name, id]));
    return { docs: lists.flat().filter((d) => !scoped || (!!d.projectId && u.projectScope!.includes(d.projectId))),
      projects: { key: (v: string) => (names.has(v) ? v : ids.get(v.trim()) ?? v), name: (id: string) => names.get(id) || id } };
  }

  /** رصيد العميل أو المقاول على كل حساب (زي المطابقة بالظبط)، و`whole`: مبلغ منه مالوش مستند */
  private party(p: PartyPositions) {
    const at = (key: string) => { const x = p.keys.get(key); return { net: x ? positionBalance(x) : Money.zero(), opening: x?.opening ?? Money.zero() }; };
    const base = { partyId: p.partyId, partyName: p.name, partyCode: p.code, projectId: null as string | null, dueDate: null };
    const whole = (group: OpenGroup, kind: string, amount: Money, action: Action, ref = '—'): Doc[] => (amount.cmp('0') > 0 ? [{ ...base, group, kind, kindLabel: LABELS[kind], ref, date: UNDATED, amount: amount.toFixed(), action }] : []);
    return { at, base, whole };
  }

  /** العميل: المستخلصات والفواتير المفتوحة بعد التحصيل اللي على الحساب، والمحتجز عنده، واللي دافعه مقدم (بيتخصم من مستخلصاته، فمابيقفلش فاتورة) */
  private async clients({ upTo, ageAt }: At): Promise<Doc[]> {
    const [open, retention, free, positions] = await Promise.all([this.repo.receivables(upTo), this.repo.clientRetention(upTo), this.repo.freeCollections(upTo), this.subledger.positions('customer', upTo)]);
    const docsOf = by(open, (r) => s(r.party_id)), heldOf = by(retention, (r) => s(r.party_id)), freeOf = by(free, (r) => s(r.party_id));
    return positions.flatMap((p) => {
      const { at, base, whole } = this.party(p), id = p.partyId, due = at('ar.control'), held = at('ar.retention'), ahead = at('ar.advances').net;
      const collect = (more: Record<string, string | null> = {}): Action => ({ type: 'client-collection', customerId: id, certificateId: null, revenueInvoiceId: null, ...more }), none: Action = { type: 'client-credit', customerId: id };
      const docs = (docsOf.get(id) ?? []).map((r): Doc => { const kind = s(r.kind); return { ...base, group: 'clients', kind, kindLabel: LABELS[kind], projectId: project(r), ref: s(r.code), date: s(r.date), dueDate: (r.due_date as string | null) ?? null, amount: s(r.amount),
        action: collect({ certificateId: kind === 'certificate' ? s(r.doc_id) : null, revenueInvoiceId: kind === 'revenue' ? s(r.doc_id) : null }) }; });
      const held1 = (heldOf.get(id) ?? []).map((r): Doc => ({ ...base, group: 'retention', kind: 'retention', kindLabel: LABELS.retention, projectId: project(r), ref: s(r.code), date: s(r.date), amount: s(r.amount), action: { type: 'retention', customerId: id, certificateId: s(r.doc_id) } }));
      const mine = settle([...docs, ...whole('clients', 'opening', due.opening, collect())], due.net), kept = settle([...held1, ...whole('retention', 'opening', held.opening, { type: 'retention', customerId: id })], held.net);
      const paid = (kind: 'client-advance' | 'client-credit', amount: string): Doc[] => {
        const c = cover((freeOf.get(id) ?? []).filter((f) => f.ahead === (kind === 'client-advance')).map((f): Doc => ({ ...base, group: 'clientAdvances', kind, kindLabel: LABELS[kind], projectId: f.project_id, ref: f.code, date: f.date, amount: f.amount, action: none })), amount);
        return [...c.rows, ...whole('clientAdvances', 'opening', Money.of(c.rest), none)];
      };
      return [...mine.rows, ...whole('clients', 'other', Money.of(mine.rest), collect(), LABELS.other), ...[...kept.rows, ...whole('retention', 'other', Money.of(kept.rest), { type: 'retention', customerId: id }, LABELS.other)].map((d) => ({ ...d, held: true })),
        ...whole('clients', 'advance-missing', ahead, collect({ method: 'دفعة مقدمة' })).map((d) => ({ ...d, date: ageAt, moved: d.amount })), ...paid('client-advance', ahead.neg().max0().toFixed()), ...paid('client-credit', mine.credit).map((d) => ({ ...d, moved: d.amount }))];
    });
  }

  /** المورد: نفس قاعدة نافذة الدفع (supplier-due.ts) — الإجمالي = رصيد كشف الحساب (F-05) بالظبط، والسالب دفعة مقدمة */
  private async suppliers({ upTo }: At): Promise<Doc[]> {
    const [sups, invs, pays] = await Promise.all([this.repo.rows('ledger.suppliers'), this.repo.rows('ledger.invoices'), this.repo.rows('ledger.payments')]);
    const of = (list: Rec[]) => by(list.map((r): J => ({ ...r.data, id: r.id })), (r) => s(r.supplierId)), inv = of(invs), pay = of(pays);
    return sups.flatMap((sp) => {
      const invoices = inv.get(sp.id) ?? [], payments = pay.get(sp.id) ?? [], due = supplierDue({ ...sp.data, id: sp.id }, invoices, payments, upTo), at = new Map(invoices.map((i) => [s(i.id), s(i.project)]));
      const base = { partyId: sp.id, partyName: s(sp.data.name) || sp.id, partyCode: s(sp.data.code), projectId: null };
      const owed = due.docs.map((d): Doc => ({ ...base, group: 'suppliers', kind: d.kind, kindLabel: LABELS[d.kind], project: at.get(s(d.invoiceId)) || undefined, ref: d.ref, date: d.date, dueDate: d.dueDate, amount: d.amount, action: { type: 'supplier-payment', supplierId: sp.id, invoiceId: d.invoiceId } }));
      const ahead = supplierPrepaid(payments, due.net.neg().max0().toFixed(), upTo).map((d): Doc => ({ ...base, group: 'prepaid', kind: d.kind, kindLabel: LABELS[d.kind], ref: d.ref, date: d.date, dueDate: null, amount: d.amount, moved: d.amount, action: { type: 'supplier-refund', supplierId: sp.id, paymentId: d.paymentId } }));
      return [...owed, ...ahead];
    });
  }

  /** المقاول: المستحق للصرف والمحتجز كل مستخلص لوحده. الرصيد السالب (افتتاحي أو دفعة مقدمة أو خامات زيادة) لينا عنده */
  private async subs({ upTo }: At): Promise<Doc[]> {
    const [certs, payments, positions] = await Promise.all([this.repo.subCertificates(upTo), this.repo.subPayments(upTo), this.subledger.positions('subcontractor', upTo)]);
    const certsOf = by(certs, (c) => s(c.party_id)), paidOf = by<Paid>(payments, (p) => p.party_id);
    return positions.flatMap((p) => {
      const { at, base, whole } = this.party(p), id = p.partyId, due = at('ap.subcontractors'), held = at('ap.retention');
      const pay = (type: 'sub-payment' | 'sub-retention', projectId: string | null): Action => ({ type, subcontractorId: id, projectId }), back = (paymentId: string | null): Action => ({ type: 'sub-refund', subcontractorId: id, paymentId });
      const of = (amount: string, kind: 'sub' | 'retention') => (certsOf.get(id) ?? []).filter((c) => Money.of(s(c[amount])).cmp('0') > 0).map((c): Doc => ({ ...base, group: 'subs', kind, kindLabel: LABELS[kind], projectId: project(c), ref: s(c.code), date: s(c.date), amount: s(c[amount]), action: { ...pay(kind === 'sub' ? 'sub-payment' : 'sub-retention', project(c)), certificateId: s(c.doc_id) } }));
      const mine = settle([...of('payable', 'sub'), ...whole('subs', 'opening', due.opening, pay('sub-payment', null))], due.net), kept = settle([...of('retention', 'retention'), ...whole('subs', 'opening', held.opening, pay('sub-retention', null))], held.net);
      const ahead = cover((paidOf.get(id) ?? []).map((x): Doc => ({ ...base, group: 'prepaid', kind: 'prepaid', kindLabel: LABELS.prepaid, projectId: x.project_id, ref: x.code, date: x.date, amount: x.amount, action: back(x.id) })), mine.credit);
      return [...mine.rows, ...whole('subs', 'other', Money.of(mine.rest), pay('sub-payment', null), LABELS.other), ...[...kept.rows, ...whole('subs', 'other', Money.of(kept.rest), pay('sub-retention', null), LABELS.other)].map((d) => ({ ...d, held: true })),
        ...[...ahead.rows, ...whole('prepaid', due.opening.isNegative() ? 'opening' : 'materials', Money.of(ahead.rest), back(null))].map((d) => ({ ...d, moved: d.amount }))];
    });
  }

  /** التزام شراء الأصل (2216) باسم المورد والأصل؛ السداد المنتظر الاعتماد مش مخصوم من المتبقي وبيظهر جنبه */
  private async assets({ upTo }: At): Promise<Doc[]> {
    return (await this.assetPayables.open(upTo)).map((a) => ({ group: 'assets', kind: 'asset', kindLabel: a.assetId ? LABELS.asset : 'شراء أصول — رصيد افتتاحي', partyId: a.supplierId, partyName: a.supplierName, partyCode: '', projectId: a.projectId, ref: a.assetId ? `${a.assetCode} ${a.assetName}` : '—',
      date: a.assetId ? a.date : UNDATED, dueDate: null, amount: a.remaining, pending: a.pending, available: a.available, action: { type: 'asset-payment', assetId: a.assetId, supplierId: a.assetId ? null : a.supplierId } }));
  }

  private async expenses({ upTo }: At): Promise<Doc[]> {
    return (await this.repo.creditExpenses(upTo)).map((r) => ({ group: 'expenses', kind: 'expense', kindLabel: LABELS.expense, partyId: s(r.doc_id), partyName: s(r.party_name) || s(r.description), partyCode: '', projectId: project(r),
      ref: s(r.code), date: s(r.date), dueDate: (r.due_date as string | null) ?? null, amount: Money.of(s(r.amount)).toFixed(), action: { type: 'expense-payment', expenseId: s(r.doc_id), rev: s(r.rev) } }));
  }

  /**
   * المستحقات: رصيد كل شخص من نفس محرك شاشة المستحقات، سطر واحد لكل شخص. العمر: اللي استحق قبل 30/60/90 يوم ولسه ماتدفعش
   * (المدفوع بيقفل الأقدم الأول)، فرصيد الشخص الواحد ممكن يتقسم على أكتر من شريحة (parts).
   * مع اختيار شهر: الرصيد هو «الباقي» في كشف مستحقات الشهر نفسه (الصرف محسوب على شهره)، واللي بيتحسب هنا أعماره بس.
   * «لنا»: اللي عليه سلفة مفتوحة برصيدها، والمبلغ اللي بيتعدّ هو الزيادة عن مستحقاته بس (الباقي بيتخصم منها، ومخصوم فعلاً من «علينا»).
   */
  private async people({ ageAt, end, month, last }: At): Promise<Doc[]> {
    const [rows, settings, opening] = await Promise.all([Promise.all(DUES_COLLECTIONS.map(async (n) => [n, await this.repo.rows(n)] as const)).then((x) => Object.fromEntries(x)), this.repo.settingsDoc(), this.repo.personOpening()]);
    const c = sharedDuesCtx(rows, settings, opening);
    const sheet = month && new Map(monthSheet(c, month, last!).rows.map((r) => [`${r.kind}:${r.id}`, r.left]));
    const back = (days: number) => new Date(Date.parse(ageAt) - days * 86_400_000).toISOString().slice(0, 10);
    const docs: Doc[] = [];
    for (const kind of ['worker', 'driver', 'supervisor', 'employee', 'equipment'] as const) {
      for (const p of c.people[kind]) {
        const figures = (to?: string) => {
          // رصيد أول المدة عمره من تاريخ القطع: قبله مابيتعدّش (السجلات القديمة مغطّاة بيه)
          if (to && isOpened(c, undefined, end) && !isOpened(c, undefined, to)) return { earned: Money.zero(), bal: Money.zero() };
          if (kind === 'supervisor') { const st = supervisorStatement(c, p, undefined, to, true); return { earned: Money.of(st.ownDue).plus(st.ownOpening), bal: Money.of(st.ownBal) }; }
          // الموظف من غير افتتاحي: جدول المستحقات بيعدّله مرتب شهر واحد، والشهور هنا بأعمارها
          if (kind === 'employee' && month && !isOpened(c, undefined, to ?? end)) return { earned: employeeEarned(c, p, (to ?? end)!, month), bal: Money.zero() };
          const r = kind === 'employee' ? employeeRow(c, p, undefined, to) : kind === 'equipment' ? equipmentRow(c, p, undefined, to) : laborRow(c, kind, p, undefined, to);
          return { earned: Money.of(String(r.baseDue)).plus(String(r.extras)).plus(String(r.opening ?? '0')), bal: Money.of(String(r.bal)) };
        };
        const now = figures(end), bal = sheet ? Money.of(sheet.get(`${kind}:${p.id}`) ?? '0') : now.bal;
        const base = { kind, partyId: p.id, partyName: s(p.name || p.typeLabel || p.code), partyCode: s(p.code), projectId: null, project: s(p.project) || undefined, ref: s(p.code) || '—', dueDate: null };
        const lent = this.lent(c, kind, p, { ageAt, month: month ?? end?.slice(0, 7) }, bal.neg().max0());
        if (lent) {
          const due = bal.plus(lent.advance!); // المستحق له قبل خصم السلفة
          docs.push({ ...base, group: 'advances', kindLabel: LENT[kind], ...lent, moved: (due.cmp(lent.advance!) < 0 ? due : Money.of(lent.advance!)).neg().toFixed(), action: { type: 'dues-refund', personType: kind, personId: p.id } });
        }
        if (bal.cmp('0') <= 0) continue;
        const settled = now.earned.minus(bal);
        const parts: { date: string; amount: string }[] = [];
        let placed = Money.zero();
        // من الأقدم للأحدث: اللي استحق لحد التاريخ ده ناقص المسدَّد
        for (const days of [91, 61, 31, 0]) {
          const day = days ? back(days) : ageAt;
          let open = days ? figures(day).earned.minus(settled) : bal;
          if (open.cmp(bal) > 0) open = bal;
          const part = open.minus(placed);
          if (part.cmp('0') <= 0) continue;
          placed = placed.plus(part);
          parts.push({ date: day, amount: part.toFixed() });
        }
        docs.push({ ...base, group: 'people', kindLabel: LABELS[kind], date: parts[0].date, amount: bal.toFixed(), parts, action: { type: 'dues', personType: kind, personId: p.id } });
      }
    }
    return docs;
  }

  /** سلفة الشخص المفتوحة والزيادة عن مستحقاته، وعمرها من أحدث صرف (القديم اتخصم الأول). null لو لا دي ولا دي */
  private lent(c: Ctx, kind: PKind, p: J, at: { ageAt: string; month?: string }, over: Money): Pick<Doc, 'amount' | 'advance' | 'date' | 'parts'> | null {
    const advance = openAdvance(c, kind, p, at.month).max0();
    if (advance.isZero() && over.isZero()) return null;
    const paid = paidUpTo(c, kind, p, at.month).map((x) => ({ date: s(x.date), dueDate: null, amount: Money.of(String(toInt(x.amount))).toFixed(), ahead: !!x.isAdvance }));
    const from = (list: typeof paid, amount: string) => { const r = cover(list, amount); return [...(r.rest === Money.zero().toFixed() ? [] : [{ date: c.opening?.date ?? UNDATED, amount: r.rest }]), ...r.rows.reverse().map((x) => ({ date: x.date, amount: x.amount }))]; };
    const parts = from(paid, over.toFixed());
    return { amount: over.toFixed(), advance: advance.toFixed(), date: (parts[0] ?? from(paid.filter((x) => x.ahead), advance.toFixed())[0]).date, parts };
  }
}
