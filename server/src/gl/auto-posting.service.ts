import { BadRequestException, ConflictException, ForbiddenException, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { AuthUser } from '../auth/auth.types';
import { hasPagePermission } from '../authz/effective-permissions';
import { Money } from '../common/money';
import { TransactionRunner } from '../common/transaction';
import { NumberingService } from '../numbering/numbering.service';
import { cairoTodayIso } from '../parties/parties.service';
import { beforeOpening, insideOpening } from '../data/opening-lock';
import { monthEnd } from './accruals';
import type { Tx } from './funds.repository';
import { FundsService } from './funds.service';
import type { J } from './gl-rules';
import { JournalsRepository } from './journals.repository';
import { dbMessage } from './journals.service';
import { templateOf } from './posting-templates';
import { PostingRepository } from './posting.repository';
import { PostingService } from './posting.service';

const bad = (message: string, code = 'VALIDATION') => new BadRequestException({ statusCode: 400, code, message });
const conflict = (message: string, code: string) => new ConflictException({ statusCode: 409, code, message });
const FOREVER: [string, string] = ['0001-01-01', '9999-12-31'];
const MONTHLY = ['labor-accrual', 'equipment-accrual', 'expense-prepaid'] as const;
const isDate = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(d)) && new Date(d).toISOString().slice(0, 10) === d;
interface Entry { docType: string; version: number; sourceId: string; date: string; description: string; total: Money; lines: J[] }

/**
 * الترحيل التلقائي (الدفعة 4): اعتماد المستند بيرحّل قيده، وإلغاؤه بيرحّل عكسه — **جوه معاملة المستند نفسها**، فيا الاتنين يا ولا واحد.
 *  - بيرحّل بس اللي قالبه معتمد بنسخته الحالية. مستند واحد = قيد واحد (القاعدة بتمنع التاني).
 *  - الفترة المقفولة بتوقف العملية كلها برسالة. واللي مالوش أثر أو ناقص (أو قبل الافتتاحي، أو من غير سنة مالية) بيتسجّل عادي ويفضل ظاهر في «قوالب الترحيل» كمستند متخطّى.
 *  - العكس = نفس سطور القيد المرحَّل بالظبط مقلوبة، بتاريخ يوم الإلغاء.
 */
@Injectable()
export class AutoPostingService {
  constructor(private readonly repo: PostingRepository, private readonly journals: JournalsRepository, private readonly posting: PostingService, private readonly numbering: NumberingService,
    private readonly funds: FundsService, private readonly tx: TransactionRunner) {}

  async post(em: Tx, docType: string, docId: string, u: AuthUser): Promise<string | null> {
    return (await this.postMany(em, [{ docType, docId }], u))[0] ?? null;
  }
  /** أرقام القيود اللي اترحّلت (المتخطّي مش فيها) */
  async postMany(em: Tx, items: readonly { docType: string; docId: string }[], u: AuthUser): Promise<string[]> {
    const live = await this.approved(em, items.map((i) => i.docType));
    const todo = items.filter((i) => live.has(i.docType));
    if (!todo.length) return [];
    const docs: { docType: string; id: string; data: J }[] = [];
    for (const i of todo) for (const d of await this.posting.docsOf(i.docType, ...FOREVER, em, i.docId)) docs.push({ docType: i.docType, id: d.id, data: d.data });
    return this.postEntries(em, (await this.build(em, docs)).entries, u);
  }

  /** بعد ترحيل الافتتاحي: مفيش مستند جديد أو متعدّل بتاريخ قبل تاريخ القطع */
  async assertAfterOpening(em: Tx | undefined, date: string): Promise<void> {
    const od = await this.repo.openingDate(em);
    if (od && date < od) throw beforeOpening(od);
  }
  /** المستند الساري اللي قبل تاريخ القطع محسوب في الافتتاحي — إلغاؤه بيكسر المطابقة */
  async assertNotInOpening(em: Tx, date: string): Promise<void> {
    const od = await this.repo.openingDate(em);
    if (od && date < od) throw insideOpening(od);
  }

  /** قبل الاعتماد النهائي: لو قيد المستند هيقع في فترة مقفولة، الاعتماد نفسه مايتمّش */
  async assertPeriodOpen(em: Tx, docType: string, date: string): Promise<void> {
    await this.assertAfterOpening(em, date);
    if (!(await this.approved(em, [docType])).has(docType)) return;
    if ((await this.repo.periodStatus(date, em)) === 'closed') throw this.closed(date);
  }

  /** الشيك اللي له إشعار (اتحصّل / اتصرف / ارتد) مايتلغيش مستنده قبل الإشعار — غير كده الأثر بيتعكس مرتين */
  async assertNoChequeNotice(em: Tx, sourceType: string, sourceId: string): Promise<void> {
    if (await this.repo.hasChequeNotice(sourceType, sourceId, em)) throw conflict('الشيك له إشعار تحصيل أو صرف أو ارتداد مسجّل — الغِ الإشعار الأول من صفحة الشيكات', 'HAS_SETTLEMENT');
  }

  /** عكس قيد المستند الملغي. مالوش قيد، أو اتعكس قبل كده ← مفيش حاجة تتعمل */
  async reverse(em: Tx, docType: string, docId: string, u: AuthUser, reason: string): Promise<string | null> {
    const j = await this.repo.sourceJournal(docType, docId, em);
    if (!j) return null;
    if (j.status !== 'posted') throw conflict('للمستند قيد في دفعة ترحيل لسه مفتوحة — الغِ دفعة الترحيل الأول', 'HAS_JOURNAL');
    const done = await this.repo.reversalStatus(j.id, docType, docId, em);
    if (done === 'posted') return null;
    if (done) throw conflict('للمستند قيد عكسي لسه ما اترحّلش — رحّله أو الغِه الأول', 'HAS_JOURNAL');
    const today = cairoTodayIso(), date = today > j.date ? today : j.date;
    const per = await this.repo.periodStatus(date, em);
    if (per === 'closed') throw this.closed(date);
    if (!per) throw bad(`مفيش سنة مالية فيها ${date} — افتح السنة المالية الأول عشان القيد العكسي يترحّل`, 'NO_PERIOD');
    const lines: J[] = (await this.repo.journalLines(j.id, em)).map((l) => ({ ...l, debit: l.credit, credit: l.debit, description: `عكس: ${l.description}` }));
    // الفلوس اللي دخلت خزنة واتصرفت مابترجعش منها
    const out = new Map<string, Money>();
    for (const l of lines) out.set(l.account_id, (out.get(l.account_id) ?? Money.zero()).plus(l.credit).minus(l.debit));
    for (const id of await this.funds.cashAccounts([...out.keys()], em)) if (out.get(id)!.cmp('0') > 0) await this.funds.assertFunds(em, id, out.get(id)!, true);
    const id = randomUUID();
    await this.repo.insertJournal(em, { id, date, description: `عكس ${j.number}: ${j.description}${reason ? ` — ${reason}` : ''}`, total: j.total, created_by: u.id, source: 'auto', source_type: `${docType}-reversal`, source_id: docId, reversal_of: j.id }, lines);
    const number = await this.finish(em, id, date, j.total, u, { sourceType: `${docType}-reversal`, sourceId: docId, reversalOf: j.id });
    await this.journals.update(em, j.id, { reversed_by: id });
    return number;
  }

  // ---------- الاستحقاق الشهري: مالوش مستند بيتعتمد، فاعتماد الشهر هو اللي بيرحّله
  /** اللي هيترحّل لو الشهر اتعتمد (قراءة بس) */
  async accrualPreview(u: AuthUser, month: string) {
    if (!hasPagePermission(u.permissions, 'gl.periods', 'view')) throw this.forbidden();
    const { types, ended, entries, skipped } = await this.month(month);
    return { month, ended, types: types.map((t) => {
      const mine = entries.filter((e) => e.docType === t.docType);
      return { ...t, count: mine.length, total: Money.sum(mine.map((e) => e.total)).toFixed() };
    }), count: entries.length, total: Money.sum(entries.map((e) => e.total)).toFixed(), skipped };
  }
  async approveAccruals(u: AuthUser, month: string) {
    if (!hasPagePermission(u.permissions, 'gl.periods', 'edit')) throw this.forbidden();
    const numbers = await this.tx.run(async (em) => {
      await this.repo.lockAccruals(em);
      const m = await this.month(month, em);
      if (!m.ended) throw bad('الشهر لسه ماخلصش — الاستحقاق بيتعتمد بعد آخر يوم فيه', 'MONTH_OPEN');
      if (!m.types.some((t) => t.approved)) throw bad('قوالب الاستحقاق مش معتمدة — اعتمدها من «قوالب الترحيل» في الإعدادات الأول', 'TEMPLATE_NOT_APPROVED');
      if (!m.entries.length) throw bad(m.skipped.length ? `مفيش استحقاقات تترحّل — ${m.skipped[0].reason}` : 'استحقاقات الشهر ده مترحّلة بالفعل أو مفيش استحقاقات', 'NOTHING_TO_POST');
      return this.postEntries(em, m.entries, u);
    });
    return { month, journals: numbers.length, numbers };
  }
  private async month(month: string, em?: Tx) {
    const from = `${month}-01`;
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw bad('الشهر غير صالح');
    const to = monthEnd(month), live = await this.approved(em, MONTHLY);
    const types = MONTHLY.map((docType) => ({ docType, label: templateOf(docType)!.label, approved: live.has(docType) }));
    await this.posting.assertAccrualStart(month, em);
    const docs: { docType: string; id: string; data: J }[] = [];
    for (const t of types) if (t.approved) for (const d of await this.posting.docsOf(t.docType, from, to, em)) docs.push({ docType: t.docType, id: d.id, data: d.data });
    return { types, ended: to < cairoTodayIso(), ...(await this.build(em, docs)) };
  }

  // ----------
  private forbidden() { return new ForbiddenException({ statusCode: 403, code: 'FORBIDDEN', message: '🔒 ماعندكش صلاحية' }); }
  private closed(date: string) { return bad(`الفترة المالية لتاريخ ${date} مقفولة — افتحها أو اختار تاريخ في فترة مفتوحة`, 'PERIOD_CLOSED'); }
  /** أنواع المستندات اللي قالبها الحالي معتمد */
  private async approved(em: Tx | undefined, docTypes: readonly string[]): Promise<Set<string>> {
    const wanted = [...new Set(docTypes)].map((d) => templateOf(d)).filter((t) => !!t);
    const rows = wanted.length ? await this.repo.approvedVersions(wanted.map((t) => t.docType), em) : [];
    return new Set(wanted.filter((t) => rows.some((r) => r.doc_type === t.docType && r.version === t.version)).map((t) => t.docType));
  }
  private async build(em: Tx | undefined, docs: { docType: string; id: string; data: J }[]): Promise<{ entries: Entry[]; skipped: { id: string; reason: string }[] }> {
    const od = docs.length ? await this.repo.openingDate(em) : null;
    const mine = docs.filter((d) => isDate(String(d.data.date ?? '')) && !(od && String(d.data.date) < od));
    if (!mine.length) return { entries: [], skipped: [] };
    const { ctx, resolve } = await this.posting.context(em, mine.flatMap((d) => [d.data.supplierInvoiceId, d.data.linkedInvoiceId]).filter(Boolean).map(String));
    const periods = new Map<string, string | null>(), entries: Entry[] = [], skipped: { id: string; reason: string }[] = [];
    for (const d of mine) {
      const t = templateOf(d.docType)!, r = t.build(d.data, ctx);
      const x = 'skip' in r ? r : resolve(r);
      if ('skip' in x) { skipped.push({ id: d.id, reason: x.skip }); continue; }
      if (!periods.has(x.date)) periods.set(x.date, await this.repo.periodStatus(x.date, em));
      const per = periods.get(x.date);
      if (per === 'closed') throw this.closed(x.date);
      if (!per) { skipped.push({ id: d.id, reason: `مفيش سنة مالية فيها ${x.date}` }); continue; }
      entries.push({ docType: d.docType, version: t.version, sourceId: d.id, ...x });
    }
    return { entries, skipped };
  }
  private async postEntries(em: Tx, entries: readonly Entry[], u: AuthUser): Promise<string[]> {
    const numbers: string[] = [];
    for (const e of entries) {
      const id = randomUUID();
      await this.repo.insertJournal(em, { id, date: e.date, description: e.description, total: e.total.toFixed(), created_by: u.id, source: 'auto', source_type: e.docType, source_id: e.sourceId, template_version: e.version }, e.lines);
      numbers.push(await this.finish(em, id, e.date, e.total.toFixed(), u, { sourceType: e.docType, sourceId: e.sourceId, reversalOf: null }));
    }
    return numbers;
  }
  private async finish(em: Tx, id: string, date: string, total: string, u: AuthUser, extra: J): Promise<string> {
    const year = date.slice(0, 4);
    const number = `JV-${year}-${String(await this.numbering.issue(em, `gl.journal.${year}`, 'gl-journal', id, u.id)).padStart(5, '0')}`;
    try { await this.repo.postJournal(em, id, number, u.id); } catch (e) { const m = dbMessage(e); if (m) throw bad(m, 'GL_INVARIANT'); throw e; }
    await this.journals.addEvent(em, 'gl-journal.posted', id, { id, number, date, total: Money.of(total).toFixed(2), auto: true, ...extra }, u.id);
    return number;
  }
}
