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
import { documentRef, PostingService } from './posting.service';
import type { Skip } from './template-result';

const bad = (message: string, code = 'VALIDATION') => new BadRequestException({ statusCode: 400, code, message });
const conflict = (message: string, code: string) => new ConflictException({ statusCode: 409, code, message });
const FOREVER: [string, string] = ['0001-01-01', '9999-12-31'];
const MONTHLY = ['labor-accrual', 'equipment-accrual', 'expense-prepaid'] as const;
const isDate = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(d)) && new Date(d).toISOString().slice(0, 10) === d;
interface Entry { docType: string; version: number; sourceId: string; date: string; description: string; total: Money; lines: J[] }
interface Doc { docType: string; id: string; data: J }

/**
 * الترحيل التلقائي (الدفعة 4): اعتماد المستند بيرحّل قيده، وإلغاؤه بيرحّل عكسه — **جوه معاملة المستند نفسها**، فيا الاتنين يا ولا واحد.
 *  - كل القوالب شغّالة من غير اعتماد. مستند واحد = قيد واحد (القاعدة بتمنع التاني).
 *  - المستند المالي اللي قيده ناقصه حساب أو بيان، أو تاريخه في فترة مقفولة أو من غير سنة مالية: العملية كلها بتترفض بالسبب، فمايبقاش فيه مستند معتمد من غير قيد.
 *  - اللي مالوش أثر بطبيعته (استلام من غير فاتورة، تحويل بين المخازن، إضافة مستحقة أو خصم…) بيتسجّل عادي، وكمان اللي تاريخه قبل أول سنة مالية أو مغطّى بالافتتاحي.
 *  - العكس = نفس سطور القيد المرحَّل بالظبط مقلوبة، بتاريخ يوم الإلغاء.
 */
@Injectable()
export class AutoPostingService {
  constructor(private readonly repo: PostingRepository, private readonly journals: JournalsRepository, private readonly posting: PostingService, private readonly numbering: NumberingService,
    private readonly funds: FundsService, private readonly tx: TransactionRunner) {}

  async post(em: Tx, docType: string, docId: string, u: AuthUser): Promise<string | null> {
    return (await this.postMany(em, [{ docType, docId }], u))[0] ?? null;
  }
  /** أرقام القيود اللي اترحّلت (اللي مالوش أثر مش فيها) */
  async postMany(em: Tx, items: readonly { docType: string; docId: string }[], u: AuthUser): Promise<string[]> {
    const docs: Doc[] = [];
    for (const i of items) for (const d of await this.posting.docsOf(i.docType, ...FOREVER, em, i.docId)) docs.push({ docType: i.docType, id: d.id, data: d.data });
    return this.postEntries(em, (await this.build(em, docs, true)).entries, u);
  }
  /**
   * قيد المستند اللي بيتعتمد دلوقتي هيتعمل؟ للاعتماد اللي بيتقفل قبل الترحيل (المستخلصات)، ولبيع الخامات قبل ما البضاعة تخرج: لو القيد مش هيتعمل، الاعتماد نفسه بيترفض.
   * `known`: بيان المستند لسه ماعرفوش (تكلفة البيع بتتعرف وقت الصرف).
   */
  async assertPostable(em: Tx, docType: string, docId: string, known: J = {}): Promise<void> {
    for (const d of await this.posting.docsOf(docType, ...FOREVER, em, docId, true)) await this.assertEntry(em, docType, { ...d.data, ...known });
  }
  /** نفس الفحص لحركة لسه ماتكتبتش */
  async assertEntry(em: Tx, docType: string, data: J): Promise<void> {
    await this.assertAfterOpening(em, String(data.date));
    await this.build(em, [{ docType, id: '', data }], true);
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

  /** قبل تسجيل مستند أو اعتماده: قيده بالتاريخ ده هيلاقي فترة مالية مفتوحة */
  async assertPeriodOpen(em: Tx, date: string): Promise<void> {
    await this.assertAfterOpening(em, date);
    await this.periodOf(em, date);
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
    if (!per) throw this.noPeriod(date);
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
      if (!m.entries.length) throw bad(m.skipped.length ? `مفيش استحقاقات تترحّل — ${m.skipped[0].reason}` : 'استحقاقات الشهر ده مترحّلة بالفعل أو مفيش استحقاقات', 'NOTHING_TO_POST');
      return this.postEntries(em, m.entries, u);
    });
    return { month, journals: numbers.length, numbers };
  }
  private async month(month: string, em?: Tx) {
    const from = `${month}-01`;
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw bad('الشهر غير صالح');
    const to = monthEnd(month);
    const types = MONTHLY.map((docType) => ({ docType, label: templateOf(docType)!.label }));
    await this.posting.assertAccrualStart(month, em);
    const docs: Doc[] = [];
    for (const t of types) for (const d of await this.posting.docsOf(t.docType, from, to, em)) docs.push({ docType: t.docType, id: d.id, data: d.data });
    return { types, ended: to < cairoTodayIso(), ...(await this.build(em, docs, false)) };
  }

  // ----------
  private forbidden() { return new ForbiddenException({ statusCode: 403, code: 'FORBIDDEN', message: '🔒 ماعندكش صلاحية' }); }
  private closed(date: string) { return bad(`الفترة المالية لتاريخ ${date} مقفولة — افتحها أو اختار تاريخ في فترة مفتوحة`, 'PERIOD_CLOSED'); }
  private noPeriod(date: string) { return bad(`مفيش سنة مالية فيها ${date} — افتح سنة ${date.slice(0, 4)} من «الفترات المالية والإقفال» الأول، أو راجع التاريخ`, 'NO_PERIOD'); }
  /** القيد مش كامل: اسم المستند (ورقمه اللي المستخدم شايفه) والناقص بالظبط */
  private incomplete(d: Doc, why: string) {
    const ref = documentRef(d.data);
    return bad(`${templateOf(d.docType)!.label}${ref ? ` ${ref}` : ''}: العملية وقفت ومفيش حاجة اتسجّلت، لأن القيد ناقص — ${why}`, 'ENTRY_INCOMPLETE');
  }
  /** فيه فترة مفتوحة للتاريخ؟ المقفولة، واللي من غير سنة مالية بعد ما الحسابات بدأت = رفض. قبل أول سنة مالية = false (المستند القديم بيتسجّل من غير قيد) */
  private async periodOf(em: Tx | undefined, date: string): Promise<boolean> {
    const status = await this.repo.periodStatus(date, em);
    if (status === 'closed') throw this.closed(date);
    if (!status && (await this.repo.booksStarted(date, em))) throw this.noPeriod(date);
    return !!status;
  }
  /** قيود المستندات. `strict`: المستند اللي قيده ناقص بيوقف العملية كلها؛ من غيرها (استحقاقات الشهر) بيتكتب في المتخطّى بسببه والباقي بيكمل */
  private async build(em: Tx | undefined, docs: readonly Doc[], strict: boolean): Promise<{ entries: Entry[]; skipped: { id: string; reason: string }[] }> {
    const od = docs.length ? await this.repo.openingDate(em) : null;
    const mine = docs.filter((d) => isDate(String(d.data.date ?? '')) && !(od && String(d.data.date) < od));
    if (!mine.length) return { entries: [], skipped: [] };
    const { ctx, resolve } = await this.posting.context(em, mine.flatMap((d) => [d.data.supplierInvoiceId, d.data.linkedInvoiceId]).filter(Boolean).map(String));
    const periods = new Map<string, boolean>(), entries: Entry[] = [], skipped: { id: string; reason: string }[] = [];
    for (const d of mine) {
      const t = templateOf(d.docType)!, built = t.build(d.data, ctx), skip = (x: Skip) => skipped.push({ id: d.id, reason: x.skip });
      if ('skip' in built && !built.missing) { skip(built); continue; }
      const date = 'skip' in built ? String(d.data.date) : built.date;
      if (!periods.has(date)) periods.set(date, await this.periodOf(em, date));
      if (!periods.get(date)) { skip({ skip: `مفيش سنة مالية فيها ${date}` }); continue; }
      const x = 'skip' in built ? built : resolve(built);
      if (!('skip' in x)) { entries.push({ docType: d.docType, version: t.version, sourceId: d.id, ...x }); continue; }
      if (strict) throw this.incomplete(d, x.skip);
      skip(x);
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
