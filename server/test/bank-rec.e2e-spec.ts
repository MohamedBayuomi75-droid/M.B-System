import { adminToken, bearer, createTestApp, newUser, TestApp } from './app';

/** المطابقة البنكية المحفوظة: التعليم والفك ورصيد الكشف، من غير ما القيود تتلمس. بيانات اختبار وهمية بس. */
describe('saved bank reconciliation', () => {
  let t: TestApp, admin: string, viewer: string, none: string, bank = '', cash = '', k = 0;
  const G = '/api/v1/gl', lines: string[] = [];
  const post = (path: string, body: Record<string, unknown> = {}, tok = admin) => t.http().post(path).set(bearer(tok)).set('Idempotency-Key', `br-key-${++k}`).send(body);
  const rec = (q = '', tok = admin) => t.http().get(`${G}/bank-rec/${bank}${q}`).set(bearer(tok));
  const books = () => t.ds.query(`SELECT j.id, j.status, j.total::text, l.id::text AS line, l.debit::text, l.credit::text FROM gl_journals j JOIN gl_journal_lines l ON l.journal_id = j.id ORDER BY l.id`);
  const audits = (action: string) => t.ds.query(`SELECT username, entity_id, details FROM audit_log WHERE action = $1 ORDER BY id`, [action]);

  beforeAll(async () => {
    t = await createTestApp(); admin = await adminToken(t);
    viewer = (await newUser(t, admin, 'br_viewer', 'custom', { pages: ['gl.treasury', 'gl.statements'].map((page) => ({ page, view: true, add: false, edit: false, delete: false })) })).token;
    none = (await newUser(t, admin, 'br_none', 'custom', { pages: [] })).token;
    await post(`${G}/accounts/load-template`); await post(`${G}/fiscal-years`, { year: 2027 });
    const acc: Record<string, string> = {};
    for (const r of (await t.http().get(`${G}/accounts`).set(bearer(admin))).body.rows) acc[r.code] = r.id;
    for (const [id, date, amount, status] of [['br-1', '2027-01-05', 1000, 'posted'], ['br-2', '2027-01-20', 250, 'posted'], ['br-3', '2027-02-02', 70, 'draft']] as const) {
      await t.ds.query(`INSERT INTO gl_journals (id, date, status, source, total, created_by, description) VALUES ($1, $2, 'draft', 'manual', $3, gen_random_uuid(), 'حركة اختبار')`, [id, date, amount]);
      const ins = await t.ds.query(`INSERT INTO gl_journal_lines (journal_id, line_no, account_id, debit, credit) VALUES ($1, 1, $2, $4, 0), ($1, 2, $3, 0, $4) RETURNING id::text`, [id, acc['1213'], acc['3111'], amount]);
      lines.push(ins[0].id, ins[1].id);
      if (status === 'posted') await t.ds.query(`UPDATE gl_journals SET status = 'posted', number = $2, posted_by = gen_random_uuid(), posted_at = now() WHERE id = $1`, [id, id.toUpperCase()]);
    }
    bank = (await post(`${G}/treasuries`, { code: 'BR-B', name: 'بنك المطابقة', kind: 'bank', accountId: acc['1213'] }).expect(201)).body.id;
    cash = (await post(`${G}/treasuries`, { code: 'BR-C', name: 'خزنة', kind: 'cash', accountId: acc['1211'] })).body.id;
  });
  afterAll(async () => t?.close());

  it('permission comes before validation on every endpoint', async () => {
    expect((await rec('?from=bad', none)).status).toBe(403);
    for (const tok of [none, viewer]) for (const p of ['match', 'unmatch', 'balance']) expect((await post(`${G}/bank-rec/${bank}/${p}`, { junk: 1 }, tok)).status).toBe(403);
    expect((await rec('', viewer).expect(200)).body).toMatchObject({ canEdit: false, canLines: true });
  });

  it('matching keeps who and when, changes nothing in the journals, and can be undone with its history kept', async () => {
    const before = await books(), ledger = (await t.http().get(`${G}/reports/trial-balance`).set(bearer(admin))).body;
    let r = (await rec('?to=2027-12-31').expect(200)).body;
    expect(r.rows.map((x: { lineId: string; matched: boolean }) => [x.lineId, x.matched])).toEqual([[lines[0], false], [lines[2], false]]); // المسودة مش ظاهرة
    expect(r.closing).toBe('1250.000000');
    expect((await post(`${G}/bank-rec/${bank}/match`, { lineIds: [lines[0], lines[0]] }).expect(200)).body).toEqual({ changed: 1 });
    expect((await post(`${G}/bank-rec/${bank}/match`, { lineIds: [lines[0]] }).expect(200)).body).toEqual({ changed: 0 }); // التكرار مابيغيّرش التاريخ ولا الصاحب
    r = (await rec().expect(200)).body;
    expect(r.rows[0]).toMatchObject({ matched: true, matchedBy: expect.any(String), matchedAt: expect.any(String) }); expect(r.rows[0].matchedBy).not.toBe('');
    expect((await post(`${G}/bank-rec/${bank}/unmatch`, { lineIds: [lines[0]], reason: 'اتعلّم بالغلط' }).expect(200)).body).toEqual({ changed: 1 });
    expect((await rec()).body.rows[0]).toMatchObject({ matched: false, matchedAt: null });
    await post(`${G}/bank-rec/${bank}/match`, { lineIds: [lines[0]] }).expect(200);
    expect((await t.ds.query(`SELECT count(*)::int AS n, count(unmatched_at)::int AS closed FROM bank_line_matches`))[0]).toEqual({ n: 2, closed: 1 });
    expect((await audits('bank-rec.match')).length).toBe(2);
    expect((await audits('bank-rec.unmatch'))[0]).toMatchObject({ entity_id: bank, details: { lines: [lines[0]], reason: 'اتعلّم بالغلط' } });
    expect(await books()).toEqual(before);
    expect((await t.http().get(`${G}/reports/trial-balance`).set(bearer(admin))).body).toEqual(ledger);
  });

  it('rejects lines that are not posted lines of this bank, all or nothing', async () => {
    for (const bad of [lines[1], lines[4], '999999999']) expect((await post(`${G}/bank-rec/${bank}/match`, { lineIds: [lines[2], bad] })).body.code).toBe('NOT_BANK_LINE');
    expect((await rec()).body.rows[1].matched).toBe(false);
    for (const lineIds of [[], ['x'], undefined]) expect((await post(`${G}/bank-rec/${bank}/match`, { lineIds })).status).toBe(400);
    expect((await t.http().get(`${G}/bank-rec/${cash}`).set(bearer(admin))).body.code).toBe('NOT_BANK');
    expect((await t.http().get(`${G}/bank-rec/nope`).set(bearer(admin))).status).toBe(404);
  });

  it('two people matching the same line at once leave one open match', async () => {
    await Promise.all([1, 2, 3, 4].map(() => post(`${G}/bank-rec/${bank}/match`, { lineIds: [lines[2]] }).expect(200)));
    expect((await t.ds.query(`SELECT count(*)::int AS n FROM bank_line_matches WHERE line_id = $1`, [lines[2]]))[0].n).toBe(1);
  });

  it('the statement balance is kept per day with 6 decimals; a correction is a new record', async () => {
    const save = (date: string, balance: unknown) => post(`${G}/bank-rec/${bank}/balance`, { date, balance });
    expect((await save('2027-01-31', '1250.5').expect(200)).body).toMatchObject({ date: '2027-01-31', balance: '1250.500000' });
    await save('2027-01-31', '1250.500').expect(200); // نفس الرقم: مفيش سجل جديد
    await save('2027-01-31', '-20').expect(200); await save('2027-02-28', '90').expect(200);
    const r = (await rec('?to=2027-01-31').expect(200)).body;
    expect([r.balance.balance, r.latest.date, r.latest.balance]).toEqual(['-20.000000', '2027-02-28', '90.000000']);
    expect((await rec('?to=2027-01-15').expect(200)).body.balance).toBeNull();
    expect((await audits('bank-rec.balance')).map((a: { details: { before: string; after: string } }) => [a.details.before, a.details.after])).toEqual([[null, '1250.500000'], ['1250.500000', '-20.000000'], [null, '90.000000']]);
    for (const [d, b] of [['2027-02-31', '1'], ['2027-01-31', 1], ['2027-01-31', '1.1234567'], ['x', '1']]) expect((await save(d as string, b)).status).toBe(400);
  });
});
