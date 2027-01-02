import { adminToken, bearer, createTestApp, newUser, sync, TestApp } from './app';

/**
 * برنامج شغّال زي الحقيقي للاختبارات: الأرصدة الافتتاحية مترحّلة بتاريخ 1/1/2026، وكل القوالب معتمدة، وكل مستند بيترحّل مع حفظه.
 * `settled()` بيثبت إن شاشة المطابقة فرقها صفر بعد أي عملية. بيانات صناعية بس.
 */
export type J = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
export const G = '/api/v1/gl', P = `${G}/posting`, D = '/api/v1/dues';
export const up = (collection: string, id: string, set: J) => ({ collection, id, op: 'upsert', baseRev: 0, set: { id, ...set } });
export const attended = (id: string, kind: 'worker' | 'supervisor' | 'driver', personId: string, date: string, dayWage: number) =>
  up('workerAttendance', id, { personKind: kind, personType: kind, personId, workerId: kind === 'worker' ? personId : '', date, status: 'present', days: 1, dayWage, deduction: 0, notes: '' });

export interface OpeningLine { account: string; debit?: string; credit?: string; party?: [string, string] }
export interface LiveLedger {
  t: TestApp; admin: string; acc: { id: string; token: string }; fm: { id: string; token: string }; cash: string; bank: string; account: Record<string, string>;
  get(path: string, tok?: string): Promise<{ status: number; body: J }>;
  post(path: string, body?: J, tok?: string): Promise<{ status: number; body: J }>;
  /** سطور قيد المستند المرحَّل: [الحساب، مدين، دائن، الطرف] */
  entry(type: string, sourceId: string): Promise<[string, number, number, string][]>;
  /** رصيد حساب (مدين − دائن)، ولطرف واحد لو اتحدد */
  balance(code: string, party?: string): Promise<number>;
  available(treasuryId: string): Promise<number>;
  /** المطابقة: كل طرف فرقه المش مفسّر صفر، والأستاذ متوازن. بترجّع الأطراف اللي فيها فرق */
  settled(asOf?: string): Promise<void>;
  accrue(month: string): Promise<void>;
  /** قيد يدوي متوازن مترحّل: المحاسب بيعمله، والمدير المالي بيعتمده ويرحّله (محتاج مسار اعتماد «gl-journal») */
  journal(date: string, description: string, lines: OpeningLine[]): Promise<string>;
  /** القيد العكسي بتاعه، بنفس الدورة */
  undo(journalId: string, date: string): Promise<string>;
  sheet(month: string): Promise<J>;
  row(month: string, id: string): Promise<J>;
  /** تاريخ النهاردة بتوقيت القاهرة — القيود العكسية بتنزل بيه */
  today(): string;
  close(): Promise<void>;
}

/** `opening`: سطور إضافية في القيد الافتتاحي، أو دالة بتجهّز أطرافها الأول (مقاول باطن بيتسجّل من شاشته) */
export async function liveLedger(records: J[], opening: OpeningLine[] | ((post: LiveLedger['post']) => Promise<OpeningLine[]>) = []): Promise<LiveLedger> {
  const t = await createTestApp(), admin = await adminToken(t);
  const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(new Date());
  let k = 0;
  const shape = (r: { status: number; body: J }) => ({ status: r.status, body: r.body });
  const get = async (path: string, tok = admin) => shape(await t.http().get(path).set(bearer(tok)));
  const post = async (path: string, body: J = {}, tok = admin) => shape(await t.http().post(path).set(bearer(tok)).set('Idempotency-Key', `live-key-${++k}`).send(body));
  const saved = await sync(t, admin, { changes: records });
  expect([saved.status, saved.body.message]).toEqual([200, undefined]);
  const acc = await newUser(t, admin, 'live_acc', 'glAccountant'), fm = await newUser(t, admin, 'live_fm', 'financeManager');
  await post(`${G}/accounts/load-template`);
  await post(`${G}/expense-items/sync`);
  await post(`${G}/cost-centers/sync-projects`);
  // القيد العكسي بتاريخ يوم الإلغاء، فسنة اليوم لازم تبقى مفتوحة
  for (const year of new Set([2026, Number(today().slice(0, 4))])) expect((await post(`${G}/fiscal-years`, { year })).status).toBe(201);
  await post('/api/v1/approvals/config/document-types', { code: 'gl-opening', name: 'الأرصدة الافتتاحية', module: 'gl.journals' });
  await post('/api/v1/approvals/config/workflows', { documentType: 'gl-opening', levels: [{ mode: 'ANY', approvers: [{ type: 'USER', ref: fm.id }] }] });
  const account = Object.fromEntries((await get(`${G}/accounts`)).body.rows.map((r: J) => [r.code, r.id])) as Record<string, string>;
  const cash = (await post(`${G}/treasuries`, { code: 'CASH-1', name: 'الخزنة الرئيسية', kind: 'cash', accountId: account['1211'] })).body.id as string;
  const bank = (await post(`${G}/treasuries`, { code: 'BANK-1', name: 'البنك الأهلي', kind: 'bank', accountId: account['1213'], bankName: 'البنك الأهلي', accountNo: '1' })).body.id as string;

  const O = `${G}/opening`, lines: OpeningLine[] = [{ account: '1211', debit: '100000' }, { account: '1213', debit: '100000' }, ...(Array.isArray(opening) ? opening : await opening(post))];
  const net = lines.reduce((s, l) => s + Number(l.debit ?? 0) - Number(l.credit ?? 0), 0);
  const set = (await post(O, { asOf: '2026-01-01' }, acc.token)).body;
  const put = await t.http().put(`${O}/${set.id}/lines`).set(bearer(acc.token)).send({ rev: (await get(`${O}/${set.id}`, acc.token)).body.rev,
    lines: [...lines, { account: '3151', ...(net >= 0 ? { credit: String(net) } : { debit: String(-net) }) } as OpeningLine].map((l) => ({ accountCode: l.account, debit: l.debit ?? '0', credit: l.credit ?? '0', partyType: l.party?.[0], partyRef: l.party?.[1] })) });
  expect([put.status, put.body.message]).toEqual([200, undefined]);
  const sent = (await post(`${O}/${set.id}/submit`, { rev: put.body.rev, acceptDifferences: true, reason: 'أرصدة تجريبية' }, acc.token)).body;
  await post(`/api/v1/approvals/requests/${sent.approvalRequestId}/approve`, {}, fm.token);
  expect((await post(`${O}/${set.id}/post`, { rev: (await get(`${O}/${set.id}`, acc.token)).body.rev }, fm.token)).body.status).toBe('posted');

  const LINES = `FROM gl_journal_lines l JOIN gl_journals j ON j.id = l.journal_id JOIN gl_accounts a ON a.id = l.account_id WHERE j.status = 'posted'`;
  const JOURNALS = `${G}/journals`;
  const postJournal = async (made: { status: number; body: J }) => {
    expect([made.status, made.body.message]).toEqual([201, undefined]);
    const at = `${JOURNALS}/${made.body.id}`, sent = await post(`${at}/submit`, { rev: made.body.rev }, acc.token);
    expect((await post(`/api/v1/approvals/requests/${sent.body.approvalRequestId}/approve`, {}, fm.token)).status).toBe(200);
    const done = await post(`${at}/post`, { rev: (await get(at)).body.rev }, fm.token);
    expect([done.status, done.body.status]).toEqual([201, 'posted']);
    return made.body.id as string;
  };
  const sheet = async (month: string) => { const r = await get(`${D}/month?month=${month}`); expect([r.status, r.body.message]).toEqual([200, undefined]); return r.body; };
  return {
    t, admin, acc, fm, cash, bank, account, get, post, sheet, today,
    entry: async (type, sourceId) => (await t.ds.query(`SELECT a.code, l.debit::float AS d, l.credit::float AS c, coalesce(l.party_id, '') AS p ${LINES} AND j.source_type = $1 AND j.source_id = $2 ORDER BY l.line_no`, [type, sourceId])).map((x: J) => [x.code, x.d, x.c, x.p]),
    balance: async (code, party) => Number((await t.ds.query(`SELECT coalesce(sum(l.debit - l.credit), 0)::numeric(20,2)::text AS b ${LINES} AND a.code = $1 AND ($2::text IS NULL OR l.party_id = $2)`, [code, party ?? null]))[0].b),
    available: async (id) => Number((await get(`${G}/treasuries/options`)).body.rows.find((x: J) => x.id === id).available),
    settled: async (asOf = today()) => {
      const r = (await get(`${P}/reconciliation?asOf=${asOf}`, acc.token)).body;
      const off = (s?: J) => ((s?.rows ?? []) as J[]).filter((x) => x.unexplained !== '0.00').map((x) => [x.partyType, x.name, x.subledger, x.ledger, x.unposted, x.unexplained]);
      expect([off(r.suppliers), off(r.people), off(r.customers), off(r.subcontractors), r.reconciled]).toEqual([[], [], [], [], true]);
      const [{ d }] = await t.ds.query(`SELECT coalesce(sum(l.debit - l.credit), 0)::numeric(20,6)::text AS d ${LINES}`);
      expect(d).toBe('0.000000');
    },
    accrue: async (month) => { const r = await post(`${P}/accruals/approve`, { month }, fm.token); expect([r.status, r.body.message]).toEqual([200, undefined]); },
    row: async (month, id) => (await sheet(month)).rows.find((r: J) => r.id === id),
    journal: async (date, description, lines) => postJournal(await post(JOURNALS, { date, description, lines: lines.map((l) => ({ accountId: account[l.account], debit: l.debit ?? '0', credit: l.credit ?? '0', partyType: l.party?.[0], partyId: l.party?.[1] })) }, acc.token)),
    undo: async (id, date) => postJournal(await post(`${JOURNALS}/${id}/reverse`, { date, reason: 'اتسجّل غلط' }, acc.token)),
    close: () => t.close(),
  };
}
