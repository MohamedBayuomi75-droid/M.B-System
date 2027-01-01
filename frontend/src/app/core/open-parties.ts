import { DocLink, docLink } from './doc-links';
import { personKind } from './dues-month';
import { amountOf, exact, rounded } from './pay-check';
import { searchKey } from './search-key';

/** «علينا» و«لنا»: السيرفر بيرجّع المستندات المفتوحة بفئاتها (gl/open-items)، والجدول بيعرضها سطر واحد لكل جهة أو مستند مستند */
export interface OpenAction {
  type: string; customerId?: string; certificateId?: string | null; revenueInvoiceId?: string | null; method?: string; supplierId?: string; invoiceId?: string | null; paymentId?: string | null;
  subcontractorId?: string; projectId?: string | null; expenseId?: string; assetId?: string | null; personType?: string; personId?: string;
}
export interface OpenDoc {
  /** الفئة: نفس شرايح الشاشة */ group: string; kind: string; kindLabel: string; partyId: string; partyName: string; partyCode: string; projectId?: string | null; /** للفلتر: معرّف المشروع، أو اسمه لو مش متسجّل */ project: string | null; ref: string; date: string; amount: string; age: number; bucket: string; action: OpenAction;
  /** محتجز ضمان أعمال: جوه الإجمالي، ومش مستحق دلوقتي */ held?: boolean;
  /** رصيد سلفة الشخص كله؛ وamount الزيادة عن مستحقاته بس */ advance?: string;
  /** سداد مسجّل وبانتظار الاعتماد (شراء الأصول)، والباقي ناقصه */ pending?: string; available?: string;
  /** الشخص مستند واحد برصيده كله، وأعمار الرصيد هنا (الأقدم الأول) */ parts?: { bucket: string; amount: string }[];
}
/** الجهة من غير مستنداتها. type: مين هي وفلوسها في أنهي ناحية؛ label: مورد، موظف، عميل… */
export interface PartyHead { key: string; id: string; type: string; label: string; name: string; code: string }
export interface OpenParty extends PartyHead { docs: OpenDoc[] }
/** total = المستحق + المحتجز، والأعمار للمستحق بس */
export interface Totals { total: string; due: string; held: string; d30: string; d60: string; d90: string; over: string }

export const BUCKETS = [{ id: 'd30', label: '0-30 يوم' }, { id: 'd60', label: '31-60 يوم' }, { id: 'd90', label: '61-90 يوم' }, { id: 'over', label: 'أكتر من 90 يوم' }] as const;
/** فئات كل ناحية بترتيب الشرايح، برقم حسابها في الأستاذ. بتظهر كلها حتى لو فاضية */
export const GROUPS: Record<'payable' | 'receivable', readonly { id: string; label: string }[]> = {
  payable: [{ id: 'suppliers', label: 'الموردون (2211)' }, { id: 'subs', label: 'مقاولو الباطن (2212، 2213)' }, { id: 'assets', label: 'أصول ثابتة آجلة (2216)' }, { id: 'expenses', label: 'مصروفات وتكاليف آجلة' }, { id: 'people', label: 'الأفراد والمعدات المؤجرة' }, { id: 'clientAdvances', label: 'دفعات مقدمة من العملاء (2241)' }],
  receivable: [{ id: 'clients', label: 'العملاء — مستخلصات وفواتير توريد' }, { id: 'retention', label: 'محتجزات وتأمينات عند العملاء' }, { id: 'advances', label: 'سُلف العاملين المفتوحة (1241، 1242)' }, { id: 'prepaid', label: 'دفعات مقدمة لموردين ومقاولين' }],
};
const HELD = 'محتجز ضمان أعمال';

/** المحتجز بييجي من السيرفر في قايمة لوحده */
export const docsOf = (d: { rows: readonly OpenDoc[]; held: readonly OpenDoc[] }): OpenDoc[] => [...d.rows, ...d.held.map((h) => ({ ...h, held: true }))];
/** الرصيد الافتتاحي اللي مالوش مستند: تاريخه مش معروف */
export const undated = (d: OpenDoc) => d.date === '1900-01-01';

export function partyOf(d: OpenDoc): PartyHead {
  const a = d.action, of = (type: string, label: string, id = d.partyId): PartyHead => ({ key: `${type}:${id}`, id, type, label, name: d.partyName, code: d.partyCode });
  switch (a.type) {
    case 'dues': case 'dues-refund': return { ...of(a.type === 'dues' ? 'people' : 'advance', personKind(a.personType ?? ''), a.personId ?? ''), key: `${a.personType}:${a.personId}` };
    case 'supplier-payment': return of('supplier', 'مورد');
    case 'supplier-refund': return of('supplierBack', 'مورد');
    case 'sub-payment': case 'sub-retention': return of('sub', 'مقاول باطن');
    case 'sub-refund': return of('subBack', 'مقاول باطن');
    case 'asset-payment': return of('asset', 'مورد أصل ثابت');
    // كل مصروف آجل مستند لوحده، والجهة بتتعرف باسمها
    case 'expense-payment': return of('expense', 'مصروف آجل', d.partyName);
    case 'client-credit': return of('credit', 'عميل');
    default: return of('client', 'عميل');
  }
}
/** كسر أقل من نص قرش في رصيد شخص مش مستحق حاجة، واللي سلفته أقل من مستحقاته مش مدين */
const counted = (d: OpenDoc) => !d.parts || rounded(d.amount) > 0n;
/** بترتيب السيرفر (الأقدم الأول) */
export function partiesOf(docs: readonly OpenDoc[]): OpenParty[] {
  const out = new Map<string, OpenParty>();
  for (const d of docs) {
    if (!counted(d)) continue;
    const p = partyOf(d), had = out.get(p.key);
    if (had) had.docs.push(d); else out.set(p.key, { ...p, docs: [d] });
  }
  return [...out.values()];
}

/** due: المستحق بكل أعماره، وheld: المحتجز، وفاضي: الاتنين */
const pieces = (d: OpenDoc, bucket: string): { bucket: string; amount: string }[] => {
  if (d.held) return !bucket || bucket === 'held' ? [{ bucket: 'held', amount: d.amount }] : [];
  return bucket === 'held' ? [] : (d.parts ?? [d]).filter((p) => !bucket || bucket === 'due' || p.bucket === bucket);
};
const docsIn = (p: OpenParty, bucket: string) => p.docs.filter((d) => pieces(d, bucket).length);
/** المفتوح للجهة كله، أو جزء واحد منه: شريحة عمر، أو المستحق، أو المحتجز */
export const inBucket = (p: OpenParty, bucket = ''): bigint => p.docs.flatMap((d) => pieces(d, bucket)).reduce((a, x) => a + amountOf(x.amount), 0n);
export function totalsOf(ps: readonly OpenParty[]): Totals {
  const sum = (bucket = '') => exact(ps.reduce((a, p) => a + inBucket(p, bucket), 0n));
  return { total: sum(), due: sum('due'), held: sum('held'), d30: sum('d30'), d60: sum('d60'), d90: sum('d90'), over: sum('over') };
}

/** واحد، اتنين، من 3 لـ 10 (وبعد كده بيرجع للمفرد) */
type Noun = readonly [string, string, string];
const INVOICE: Noun = ['فاتورة', 'فاتورتين', 'فواتير'], CERT: Noun = ['مستخلص', 'مستخلصين', 'مستخلصات'], AHEAD: Noun = ['دفعة مقدمة', 'دفعتين مقدمتين', 'دفعات مقدمة'], DOC: Noun = ['مستند', 'مستندين', 'مستندات'];
const NOUNS: Record<string, Noun> = { supplier: INVOICE, revenue: INVOICE, certificate: CERT, supply: CERT, sub: CERT, retention: CERT, prepaid: AHEAD, 'client-advance': AHEAD, expense: ['مصروف', 'مصروفين', 'مصروفات'], asset: ['أصل', 'أصلين', 'أصول'], bounced: ['شيك', 'شيكين', 'شيكات'] };
const few = (n: number) => n >= 3 && n <= 10;
export const countText = (n: number, noun: Noun): string => (n === 2 ? noun[1] : `${n} ${few(n) ? noun[2] : noun[0]}`);
const docName = (d: OpenDoc) => (d.advance !== undefined ? (amountOf(d.advance) > 0n ? 'سلفة مفتوحة' : 'صرف زيادة عن مستحقه') : d.parts ? 'باقي مستحقاته' : d.kind === 'opening' ? 'رصيد افتتاحي' : d.ref === '—' ? d.kindLabel : d.ref);
/** عمود «المفتوح»: اسم المستند لو واحد، وعددهم لو أكتر. المستخلص اللي عليه مستحق ومحتجز مستند واحد */
export function openText(p: OpenParty, bucket = ''): string {
  const all = docsIn(p, bucket), due = all.filter((d) => !d.held), docs = [...due, ...all.filter((d) => d.held && !due.some((x) => docName(x) === docName(d)))], n = docs.length;
  if (n === 1) return docName(docs[0]);
  const nouns = new Set(docs.map((d) => NOUNS[d.kind] ?? DOC)), noun = nouns.size === 1 ? [...nouns][0] : DOC;
  return countText(n, noun);
}
export const days = (n: number): string => `${n} ${few(n) ? 'أيام' : 'يوم'}`;
const range = (bucket: string) => BUCKETS.find((b) => b.id === bucket)?.label ?? '';
/** عمود «أقدم مبلغ»: عمر أقدم مستحق (والمحتجز لو مفيش غيره)، وللشخص شريحة أقدم جزء من رصيده */
export function ageText(p: OpenParty, bucket = ''): string {
  const all = docsIn(p, bucket), due = all.filter((d) => !d.held), oldest = (due.length ? due : all).reduce((a, d) => (d.age > a.age ? d : a));
  if (oldest.parts) return range(pieces(oldest, bucket)[0].bucket);
  return undated(oldest) ? 'رصيد افتتاحي' : days(oldest.age);
}

/** المستند نفسه في صفحته، والدفعة المقدمة في سجل المدفوعات */
export function openLink(d: OpenDoc): DocLink | null {
  const a = d.action, sub = a.subcontractorId, of = (sourceType: string, sourceId?: string | null) => (sourceId ? docLink({ sourceType, sourceId, lines: sub ? [{ partyType: 'subcontractor', partyId: sub }] : [] }) : null);
  if (a.type === 'supplier-refund') return of('supplier-payment', a.paymentId);
  if (a.type === 'sub-refund') return of('subcontractor-payment', a.paymentId);
  return of('supplier-invoice', a.invoiceId) ?? of(sub ? 'subcontractor-certificate' : 'client-certificate', a.certificateId) ?? of('revenue-invoice', a.revenueInvoiceId) ?? of('expense-item', a.expenseId) ?? of('asset-acquisition', a.assetId);
}

/** سطر لكل مستند، والشخص بأعمار رصيده (من غير تاريخ: رصيده مش مستند واحد) */
export interface OpenLine { doc: OpenDoc; party: PartyHead; kind: string; ref: string; date: string; age: string; amount: string }
export const linesOf = (docs: readonly OpenDoc[], bucket = ''): OpenLine[] => docs.filter(counted).flatMap((d) => {
  const party = partyOf(d), plain = !d.parts && !undated(d);
  return pieces(d, bucket).map((x) => ({ doc: d, party, kind: d.held ? HELD : d.kindLabel, ref: docName(d), date: plain ? d.date : '', age: d.parts ? range(x.bucket) : plain ? days(d.age) : '', amount: x.amount }));
});

/** سلفة شخص: رصيدها، واللي مستحقاته هتغطّيه منها، والباقي عليه فوق مستحقاته */
export interface Lent { doc: OpenDoc; party: PartyHead; advance: bigint; deduct: bigint; left: bigint }
export const lentOf = (docs: readonly OpenDoc[]): Lent[] => docs.flatMap((d) => {
  const advance = rounded(d.advance ?? '0'), left = rounded(d.amount);
  return d.advance === undefined || (advance <= 0n && left <= 0n) ? [] : [{ doc: d, party: partyOf(d), advance, left, deduct: advance > left ? advance - left : 0n }];
});

const has = (q: string, ...texts: string[]) => { const k = searchKey(q); return !k || searchKey(texts.join(' ')).includes(k); };
/** بحث باسم الجهة أو كودها أو رقم أي مستند مفتوح */
export const findParty = (p: OpenParty, q: string): boolean => has(q, p.name, p.code, ...p.docs.map((d) => d.ref));
/** في التفصيل: رقم المستند بيجيب سطره بس، واسم الجهة أو كودها كل سطورها */
export const findLine = (l: { party: PartyHead; ref: string }, q: string): boolean => has(q, l.party.name, l.party.code) || has(q, l.ref);
