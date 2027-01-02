import { Injectable } from '@nestjs/common';
import type { AuthUser } from '../auth/auth.types';
import { dayBefore, dmy } from '../common/date-only';
import { Money } from '../common/money';
import { PERSON_ACCOUNT_KEYS } from '../common/person-opening';
import { AccountsDifferencesRepository } from './accounts-differences.repository';
import { AccountsHomeService } from './accounts-home.service';
import { AssetPayablesService } from './asset-payables.service';
import { OpenItemsService } from './open-items.service';
import { positionCard } from './position.service';
import { MissingEntry, MissingLine, PostingService } from './posting.service';
import { SUBLEDGER_KEYS, SubledgerService } from './subledger.service';

/** كروت صفحة المحاسبة الأربعة */
const CARDS = ['cash', 'receivable', 'payable', 'month'] as const;
type Card = (typeof CARDS)[number];
type Cells = Record<Card, Money>;
/** أسباب الفرق بترتيب ظهورها */
const REASONS = ['documents', 'accruals', 'opening', 'manual', 'accounts', 'offset', 'later', 'rest'] as const;
type Reason = (typeof REASONS)[number];
/** الحسابات اللي «الذمم والمدفوعات» بتقراها باسم الطرف؛ والمصروف الآجل على حساب التزامه */
const PARTY_KEYS = new Set([...SUBLEDGER_KEYS.customer, ...SUBLEDGER_KEYS.subcontractor, ...PERSON_ACCOUNT_KEYS, 'ap.control', 'ap.assets']);
const ON_EXPENSE = new Set(['expense-item', 'expense-payment', 'cheque-settlement']);

/** الحساب بيظهر في أي كارت، وإشارة (مدين − دائن) عليه: «علينا» والنتيجة بالعكس */
function cardOf(code: string): { card: Card; debit: 1 | -1 } | null {
  if (/^[456]/.test(code)) return { card: 'month', debit: -1 };
  const at = positionCard(code);
  if (!at || at.key === 'cheques') return null;
  return at.side === 'cash' || at.side === 'receivable' ? { card: at.side, debit: 1 } : at.side === 'payable' ? { card: 'payable', debit: -1 } : null;
}
const zero = (): Cells => ({ cash: Money.zero(), receivable: Money.zero(), payable: Money.zero(), month: Money.zero() });
const least = (a: Money, b: Money) => (a.cmp(b) < 0 ? a : b);
/** «4 عملاء»، «12 عميل» */
const count = (n: number, one: string, many: string) => (n >= 3 && n <= 10 ? `${n} ${many}` : `${n} ${one}`);

/**
 * ليه كروت المحاسبة (من القيود المرحّلة) غير «الذمم والمدفوعات» (من المستندات): كل سبب بمبلغه تحت كارته، بحيث رقم الكارت + الأسباب = رقم الذمم.
 * والنقدية ونتيجة الشهر بيبقوا الرقم بعد ما اللي ناقص يترحّل. اللي مالوش سبب معروف بيتكتب «باقي» وما بيستخباش.
 */
@Injectable()
export class AccountsDifferencesService {
  constructor(private readonly repo: AccountsDifferencesRepository, private readonly home: AccountsHomeService, private readonly openItems: OpenItemsService, private readonly posting: PostingService,
    private readonly subledger: SubledgerService, private readonly assets: AssetPayablesService) {}

  async summary(u: AuthUser) {
    const numbers = await this.home.numbers(u), page = await this.openItems.totals(u);
    const ledger: Cells = { cash: Money.of(numbers.cash), receivable: Money.of(numbers.receivable), payable: Money.of(numbers.payable), month: Money.of(numbers.month.net) };
    const text = (c: Cells) => Object.fromEntries(CARDS.map((k) => [k, c[k].toFixed()])) as Record<Card, string>;
    if (!page) return { asOf: null, month: null, ledger: text(ledger), rows: [], total: text(ledger) };

    const { asOf } = page, sums = new Map<Reason, Cells>(), notes = new Map<Reason, string>();
    const add = (reason: Reason, card: Card, amount: Money) => { const c = sums.get(reason) ?? sums.set(reason, zero()).get(reason)!; c[card] = c[card].plus(amount); };
    const od = await this.posting.openingDate(), before = od && od <= asOf ? dayBefore(od) : null;
    const [accounts, missing, balances, credit] = await Promise.all([this.repo.accounts(), this.posting.missingEntries(asOf), this.repo.balances(asOf), this.repo.creditAccounts(before)]);
    const byId = new Map(accounts.map((a) => [a.id, a])), owedOn = new Map(credit.map((c) => [c.account_id, Money.of(c.open)]));

    // ---------- قيود لسه مش في الدفتر
    const inMonth = (date: string) => date >= numbers.month.from && date <= numbers.month.to, sameMonth = (date: string) => date.slice(0, 7) === numbers.month.to.slice(0, 7);
    /** أثر القيد لو اترحّل: النقدية أياً كان تاريخه، والنتيجة لو في الشهر، و«لنا وعلينا» لو المستند في «الذمم». false = مالوش أثر على الكروت */
    const effect = (reason: Reason, e: MissingEntry, month: boolean) => {
      let seen = !!e.problem;
      for (const l of e.lines) {
        const a = byId.get(l.accountId), at = a && cardOf(a.code);
        const counted = at && (at.card === 'cash' || (at.card === 'month' ? month : e.date <= asOf && this.onPage(a, l, e.docType, owedOn)));
        if (!counted || l.net.isZero()) continue;
        add(reason, at.card, at.debit === 1 ? l.net : l.net.neg());
        seen = true;
      }
      return seen;
    };
    const kinds = new Map<string, number>(), months = new Set<string>();
    for (const e of missing.documents) if (effect('documents', e, inMonth(e.date))) kinds.set(e.label, (kinds.get(e.label) ?? 0) + 1);
    for (const e of missing.monthly) if (effect('accruals', e, sameMonth(e.date))) months.add(e.date.slice(0, 7));
    notes.set('documents', [...kinds].map(([label, n]) => `${label}: ${n}`).join('، '));
    const [first, last] = [[...months].sort()[0], [...months].sort().at(-1)];
    if (first) notes.set('accruals', first === last ? `شهر ${monthOf(first)}` : `من شهر ${monthOf(first)} لشهر ${monthOf(last!)}`);

    // ---------- من قبل تاريخ القطع ومش في القيد الافتتاحي
    const [customers, subs, suppliers, assets] = await Promise.all([this.subledger.positions('customer', asOf), this.subledger.positions('subcontractor', asOf), this.posting.suppliersOutsideOpening(asOf), this.assets.outsideOpening(asOf)]);
    const parties = { customer: 0, supplier: 0, subcontractor: 0, asset: 0 };
    for (const [type, list] of [['customer', customers], ['subcontractor', subs]] as const) for (const p of list) {
      let some = false;
      for (const [key, x] of p.keys) {
        const v = x.card.plus(x.before);
        if (v.isZero()) continue;
        some = true;
        if (type === 'customer' && key !== 'ar.advances') add('opening', 'receivable', v); else add('opening', 'payable', type === 'customer' ? v.neg() : v);
      }
      if (some) parties[type] += 1;
    }
    for (const [type, map] of [['supplier', suppliers], ['asset', assets]] as const) for (const v of map.values()) if (!v.isZero()) { add('opening', 'payable', v); parties[type] += 1; }

    // ---------- الدفتر نفسه: بعد الشهر، والقيود اليدوية، واللي مالوش مكان في «الذمم»
    const names = new Map<string, Money>(), others = new Map<string, { code: string; name: string; net: Money; opening: Money; manual: Money }>();
    for (const b of balances) {
      const at = cardOf(b.code);
      if (!at || at.card === 'cash') continue;
      const out = (reason: Reason, net: string | Money) => add(reason, at.card, at.debit === 1 ? Money.of(net).neg() : Money.of(net));
      out('later', b.later);
      if (b.party && PARTY_KEYS.has(b.system_key ?? '')) { out('manual', b.manual); continue; }
      const o = others.get(b.account_id) ?? others.set(b.account_id, { code: b.code, name: b.name, net: Money.zero(), opening: Money.zero(), manual: Money.zero() }).get(b.account_id)!;
      o.net = o.net.plus(b.upto).minus(b.expense); o.opening = o.opening.plus(b.opening); o.manual = o.manual.plus(b.manual);
    }
    let expenses = false;
    for (const [id, o] of others) {
      let net = o.net;
      const owed = owedOn.get(id), at = cardOf(o.code)!;
      if (owed) { // التزام مصروفات آجلة: اللي في الافتتاحي منه مكانه المصروفات القديمة نفسها
        const held = least(o.opening.neg().max0(), owed);
        add('manual', 'payable', o.manual);
        net = net.minus(o.manual).plus(held);
        owedOn.set(id, owed.minus(held));
      }
      if (net.isZero()) continue;
      add('accounts', at.card, at.debit === 1 ? net.neg() : net);
      names.set(o.name, net.abs());
    }
    for (const left of owedOn.values()) if (!left.isZero()) { add('opening', 'payable', left); expenses = true; }
    notes.set('accounts', [...names].sort((a, b) => b[1].cmp(a[1])).map(([name]) => name).join('، '));
    notes.set('opening', [parties.customer && count(parties.customer, 'عميل', 'عملاء'), parties.supplier && count(parties.supplier, 'مورد', 'موردين'), parties.subcontractor && count(parties.subcontractor, 'مقاول باطن', 'مقاولي باطن'),
      parties.asset && count(parties.asset, 'مورد أصول', 'موردين أصول'), expenses && 'مصروفات آجلة'].filter(Boolean).join('، '));

    // ---------- الصافي، والباقي
    add('offset', 'receivable', page.moved); add('offset', 'payable', page.moved);
    const plus = (card: Card) => [...sums.values()].reduce((t, c) => t.plus(c[card]), ledger[card]);
    const total: Cells = { cash: plus('cash'), receivable: page.receivable, payable: page.payable, month: plus('month') };
    const rest = { receivable: total.receivable.minus(plus('receivable')), payable: total.payable.minus(plus('payable')) };
    // نفس المبلغ في الناحيتين = صافي طرف ليه وعليه، مش فرق
    const reason: Reason = rest.receivable.eq(rest.payable) ? 'offset' : 'rest';
    add(reason, 'receivable', rest.receivable); add(reason, 'payable', rest.payable);

    const blocked = missing.documents.filter((e) => e.problem).length;
    const LABELS: Record<Reason, { label: string; note: string; path: string | null }> = {
      documents: { label: 'مستندات معتمدة من غير قيد', note: notes.get('documents')!, path: '/accounting/posting' },
      accruals: { label: 'أجور ومرتبات وإيجارات لسه ماتعتمدش استحقاقها', note: notes.get('accruals') ?? '', path: '/accounting/periods' },
      opening: { label: before ? `أرصدة من قبل ${dmy(od!)} مش في القيد الافتتاحي` : 'أرصدة افتتاحية لسه ماترحّلتش', note: notes.get('opening')!, path: '/accounting/reconciliation' },
      manual: { label: 'قيود يدوية على حسابات الأطراف', note: 'مالهاش مستند في البرنامج', path: '/accounting/reconciliation' },
      accounts: { label: 'حسابات مالهاش مكان في «الذمم والمدفوعات»', note: notes.get('accounts')!, path: null },
      offset: { label: 'صافي كل طرف في ناحية واحدة', note: 'في «الذمم والمدفوعات»: عميل دافع مقدم بيظهر في «علينا»، ومورد واخد مقدم في «لنا»، واللي ليه وعليه بيظهر صافيه بس', path: null },
      later: { label: `قيود بتاريخ بعد ${dmy(asOf)}`, note: `«الذمم والمدفوعات» لحد آخر شهر ${page.label}`, path: null },
      rest: { label: 'باقي من غير سبب معروف', note: blocked ? `${blocked} مستند قيده ناقصه بيان، أو مستند اتعدّل بعد ترحيله` : 'مستند اتعدّل بعد ترحيله أو طرف محذوف', path: '/accounting/reconciliation' },
    };
    const rows = REASONS.flatMap((key) => { const c = sums.get(key); return c && CARDS.some((k) => !c[k].round(2).isZero()) ? [{ key, ...LABELS[key], ...text(c) }] : []; });
    return { asOf, month: page.label, ledger: text(ledger), rows, total: text(total) };
  }

  /** السطر ده كان هيبان في «الذمم»: حساب طرف بطرفه، أو حساب التزام مصروف آجل */
  private onPage(a: { id: string; system_key: string | null }, l: MissingLine, docType: string, credit: ReadonlyMap<string, Money>): boolean {
    return (l.party && PARTY_KEYS.has(a.system_key ?? '')) || (ON_EXPENSE.has(docType) && credit.has(a.id));
  }
}
const monthOf = (ym: string) => `${Number(ym.slice(5))}/${ym.slice(0, 4)}`;
