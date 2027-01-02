import { adminToken, bearer, createTestApp, newUser, onOneConnection, sync, TestApp } from './app';

/** الدفعة 5: الأثر المحاسبي لخطابات الضمان الصادرة، والخطابات الواردة لصالحنا */
describe('guarantee letters: cash cover, bank fees, renewal, release, seizure, received letters', () => {
  let t: TestApp; let admin: string; let maker: string; let k = 0;
  const L = '/api/v1/gl', G = '/api/v1/client-guarantees', E = '/api/v1/guarantee-events', R = '/api/v1/received-guarantees';
  const post = (path: string, body: Record<string, unknown> = {}, tok = maker, key = `ge-key-${++k}`) => t.http().post(path).set(bearer(tok)).set('Idempotency-Key', key).send(body);
  const patch = (path: string, body: Record<string, unknown>, tok = maker) => t.http().patch(path).set(bearer(tok)).send(body);
  const get = async (path: string, tok = admin) => (await t.http().get(path).set(bearer(tok))).body;
  let acc: Record<string, string> = {}, bank = '', sub = '';
  const lines = async (id: string, type = 'guarantee-event') => (await t.ds.query(`SELECT a.code || '|' || l.debit::numeric(20,6) || '|' || l.credit::numeric(20,6) || '|' || coalesce(c.code, '') AS x FROM gl_journals j JOIN gl_journal_lines l ON l.journal_id = j.id
    JOIN gl_accounts a ON a.id = l.account_id LEFT JOIN cost_centers c ON c.id = l.cost_center_id WHERE j.source_type = $1 AND j.source_id = $2 ORDER BY l.line_no`, [type, id])).map((r: { x: string }) => r.x);
  const available = async () => (await get(`${L}/treasuries/options`)).rows.find((r: { id: string }) => r.id === bank).available as string;
  const body = (over: Record<string, unknown> = {}) => ({ customerId: 'c1', projectId: 'p1', type: 'ضمان حسن تنفيذ', amount: '10000', issueDate: '2027-01-10', expiryDate: '2027-12-31', letterNo: 'LG-1', issuer: 'بنك', coverPct: '25', commission: '150', treasuryId: bank, ...over });
  const act = (e: { id: string; rev: number }, verb: string, tok = admin, extra = {}) => post(`${E}/${e.id}/${verb}`, { rev: e.rev, ...extra }, tok);
  const letter = async (over: Record<string, unknown> = {}) => {
    const r = await post(G, body(over)); expect([r.status, r.body.message]).toEqual([201, undefined]);
    const a = await act(r.body.pendingEvent, 'approve'); expect([a.status, a.body.message]).toEqual([200, undefined]);
    return get(`${G}/${r.body.id}`);
  };

  beforeAll(async () => {
    t = await createTestApp(); admin = await adminToken(t);
    const up = (collection: string, id: string, set: Record<string, unknown>) => ({ collection, id, op: 'upsert', baseRev: 0, set });
    expect((await sync(t, admin, { changes: [up('projects', 'p1', { name: 'برج النيل', code: 'PRJ-001' }), up('clients.customers', 'c1', { name: 'هيئة' }), up('ledger.suppliers', 's1', { name: 'مورد' })] })).status).toBe(200);
    maker = (await newUser(t, admin, 'ge_maker', 'admin')).token;
    await post(`${L}/accounts/load-template`); await post(`${L}/expense-items/sync`); await post(`${L}/cost-centers/sync-projects`); await post(`${L}/fiscal-years`, { year: 2027 });
    acc = Object.fromEntries((await get(`${L}/accounts`)).rows.map((r: { code: string; id: string }) => [r.code, r.id]));
    await t.ds.query(`INSERT INTO gl_journals (id, date, status, source, total, created_by) VALUES ('ge-open', '2027-01-01', 'draft', 'manual', 20000, gen_random_uuid())`);
    await t.ds.query(`INSERT INTO gl_journal_lines (journal_id, line_no, account_id, debit, credit) VALUES ('ge-open', 1, $1, 20000, 0), ('ge-open', 2, $2, 0, 20000)`, [acc['1213'], acc['3111']]);
    await t.ds.query(`UPDATE gl_journals SET status = 'posted', number = 'GE-OPEN', posted_by = gen_random_uuid(), posted_at = now() WHERE id = 'ge-open'`);
    bank = (await post(`${L}/treasuries`, { name: 'البنك', kind: 'bank', accountId: acc['1213'], code: 'B1' })).body.id;
    expect((await post(`${L}/posting/templates/guarantee-event/approve`, { note: 'مراجعة' }, admin)).status).toBe(201);
    [{ id: sub }] = await t.ds.query(`INSERT INTO subcontractors (code, name, created_by) VALUES ('SC-T', 'مقاول باطن', gen_random_uuid()) RETURNING id`);
  });
  afterAll(async () => t?.close());

  it('403 before 400 and 404 on the new endpoints', async () => {
    const u = (await newUser(t, admin, 'ge_none', 'custom')).token, id = '00000000-0000-4000-8000-000000000001';
    for (const p of [R, `${R}/options`, `${R}/${id}`]) expect([p, (await t.http().get(p).set(bearer(u))).status]).toEqual([p, 403]);
    for (const p of [R, ...['renew', 'return', 'liquidate', 'cancel'].map((x) => `${R}/${id}/${x}`), ...['approve', 'reject', 'cancel'].map((x) => `${E}/${id}/${x}`)]) expect([p, (await post(p, {}, u)).status]).toEqual([p, 403]);
    expect((await patch(`${R}/${id}`, {}, u)).status).toBe(403);
  });

  let g1: { id: string; rev: number };
  it('issue: waits for someone else, then posts cover to 1245 and fees to 5161 on the project', async () => {
    const r = await post(G, body());
    expect([r.status, r.body.status, r.body.coverAmount, r.body.commission, r.body.coverHeld]).toEqual([201, 'بانتظار الاعتماد', '2500.000000', '150.000000', '0.000000']);
    const e = r.body.pendingEvent;
    expect((await act(e, 'approve', maker)).body.code).toBe('SEPARATION_OF_DUTIES');
    expect((await post(`${G}/${r.body.id}/release`, { rev: r.body.rev })).status).toBe(409);
    // التعديل قبل الاعتماد بيحرّك الحركة معاه
    const ed = await patch(`${G}/${r.body.id}`, { rev: r.body.rev, commission: '200' });
    expect([ed.status, ed.body.pendingEvent.commission]).toEqual([200, '200.000000']);
    expect((await act(e, 'approve')).status).toBe(409);
    expect((await act(ed.body.pendingEvent, 'approve')).status).toBe(200);
    const g = await get(`${G}/${r.body.id}`); g1 = g;
    expect([g.status, g.coverHeld, g.events[0].journal != null]).toEqual(['ساري', '2500.000000', true]);
    expect(await lines(e.id)).toEqual(['1245|2500.000000|0.000000|', '5161|200.000000|0.000000|PRJ-001', '1213|0.000000|2700.000000|']);
    expect(await available()).toBe('17300.000000');
    expect((await patch(`${G}/${g.id}`, { rev: g.rev, amount: '9000' })).body.code).toBe('POSTED');
    expect((await patch(`${G}/${g.id}`, { rev: g.rev, notes: 'ملاحظة', amount: '10000' })).status).toBe(200);
  });

  it('input rules: cover within the letter, treasury required, funds, no fees on opening covers', async () => {
    const code = async (over: Record<string, unknown>) => { const r = await post(G, body(over)); return [r.status, r.body.code]; };
    expect(await code({ coverPct: undefined, coverAmount: '10001' })).toEqual([400, 'COVER_TOO_BIG']);
    expect(await code({ treasuryId: undefined })).toEqual([400, 'TREASURY_REQUIRED']);
    expect(await code({ amount: '90000' })).toEqual([409, 'INSUFFICIENT_FUNDS']);
    expect(await code({ fund: 'opening' })).toEqual([400, 'OPENING_COMMISSION']);
    expect((await get(G)).items).toHaveLength(1);
  });

  it('renewal with a fee: the new date applies only after approval; cancelling restores the old date', async () => {
    let g = await get(`${G}/${g1.id}`);
    const r = await post(`${G}/${g.id}/renew`, { rev: g.rev, newExpiry: '2028-06-30', commission: '80', treasuryId: bank, date: '2027-03-01' });
    expect([r.status, r.body.expiryDate, r.body.pendingEvent.kind]).toEqual([200, '2027-12-31', 'renew']);
    expect((await post(`${G}/${g.id}/seize`, { rev: r.body.rev, note: 'سبب' })).body.code).toBe('PENDING_EVENT');
    await act(r.body.pendingEvent, 'approve');
    g = await get(`${G}/${g.id}`);
    expect([g.expiryDate, g.renewals.length]).toEqual(['2028-06-30', 1]);
    expect(await lines(r.body.pendingEvent.id)).toEqual(['5161|80.000000|0.000000|PRJ-001', '1213|0.000000|80.000000|']);
    const ev = g.events.find((e: { kind: string }) => e.kind === 'renew');
    expect((await post(`${G}/${g.id}/cancel`, { rev: g.rev, reason: 'إلغاء' })).body.code).toBe('HAS_EVENTS');
    expect((await act(ev, 'cancel', maker, { reason: 'خطأ' })).status).toBe(200);
    expect([(await get(`${G}/${g.id}`)).expiryDate, await available()]).toEqual(['2027-12-31', '17300.000000']);
  });

  it('release returns the cover to the bank; cancelling the release restores the letter', async () => {
    let g = await get(`${G}/${g1.id}`);
    const r = await post(`${G}/${g.id}/release`, { rev: g.rev, date: '2027-05-01', treasuryId: bank });
    expect([r.status, r.body.status]).toEqual([200, 'ساري']);
    await act(r.body.pendingEvent, 'approve');
    g = await get(`${G}/${g.id}`);
    expect([g.status, g.coverHeld, await available()]).toEqual(['محرَّر', '0.000000', '19800.000000']);
    expect(await lines(r.body.pendingEvent.id)).toEqual(['1213|2500.000000|0.000000|', '1245|0.000000|2500.000000|']);
    expect((await act(g.events.find((e: { kind: string }) => e.kind === 'release'), 'cancel', maker, { reason: 'خطأ' })).status).toBe(200);
    g = await get(`${G}/${g.id}`);
    expect([g.status, g.coverHeld, await available()]).toEqual(['ساري', '2500.000000', '17300.000000']);
  });

  it('seizure closes the cover and takes the extra from the bank as a penalty', async () => {
    const g = await get(`${G}/${g1.id}`);
    expect((await post(`${G}/${g.id}/seize`, { rev: g.rev, note: 'إخلال', extra: '7500.01', treasuryId: bank, date: '2027-06-01' })).body.code).toBe('BAD_AMOUNT');
    const r = await post(`${G}/${g.id}/seize`, { rev: g.rev, note: 'إخلال', extra: '500', treasuryId: bank, date: '2027-06-01' });
    expect(r.status).toBe(200);
    await act(r.body.pendingEvent, 'approve');
    expect((await get(`${G}/${g.id}`)).status).toBe('مصادَر');
    expect(await lines(r.body.pendingEvent.id)).toEqual(['6512|3000.000000|0.000000|PRJ-001', '1245|0.000000|2500.000000|', '1213|0.000000|500.000000|']);
  });

  it('tender deposit uses 1251 and 6124; cancelling the letter reverses its issue', async () => {
    const before = await available();
    const g = await letter({ type: 'ضمان ابتدائي (مناقصة)', projectId: undefined, tenderName: 'مناقصة كوبري', coverPct: '100', amount: '1000', commission: '20' });
    expect([g.tender, g.tenderName]).toEqual([true, 'مناقصة كوبري']);
    expect(await lines(g.events[0].id)).toEqual(['1251|1000.000000|0.000000|', '6124|20.000000|0.000000|ADM', '1213|0.000000|1020.000000|']);
    const c = await post(`${G}/${g.id}/cancel`, { rev: g.rev, reason: 'المناقصة اتلغت' });
    expect([c.status, c.body.status, await available()]).toEqual([200, 'ملغي', before]);
  });

  it('seizure to 5161 counts as project cost and matches the ledger', async () => {
    const g = await letter({ commission: '0', amount: '400', coverPct: '100' });
    const r = await post(`${G}/${g.id}/seize`, { rev: g.rev, note: 'إخلال', accountKey: 'cost.guarantee_fees', date: '2027-06-02' });
    await act(r.body.pendingEvent, 'approve');
    const p = (await get('/api/v1/project-cost/analysis?from=2027-01-01&to=2027-12-31')).rows.find((x: { id: string }) => x.id === 'p1');
    expect([p.cost, p.difference]).toEqual(['600.000000', '0.000000']);
  });

  it('rejecting the issue closes the letter; an opening cover needs no journal and can be released', async () => {
    const r = await post(G, body({ amount: '100' })), before = await available();
    expect((await act(r.body.pendingEvent, 'reject')).body.code).toBe('REASON_REQUIRED');
    await act(r.body.pendingEvent, 'reject', admin, { reason: 'شروط البنك' });
    expect([(await get(`${G}/${r.body.id}`)).status, await lines(r.body.pendingEvent.id)]).toEqual(['ملغي', []]);
    const o = await post(G, body({ issueDate: '2025-05-01', fund: 'opening', commission: undefined, treasuryId: undefined }));
    expect([o.status, o.body.status, o.body.coverHeld, o.body.pendingEvent]).toEqual([201, 'ساري', '2500.000000', null]);
    expect((await post(`${G}/${o.body.id}/cancel`, { rev: o.body.rev, reason: 'غلط' })).body.code).toBe('OPENING_COVER');
    expect(await available()).toBe(before);
  });

  it('received letters: tracking only, unless liquidated for us', async () => {
    const mk = (over: Record<string, unknown> = {}) => post(R, { partyType: 'subcontractor', partyId: sub, projectId: 'p1', type: 'ضمان دفعة مقدمة', letterNo: 'R-1', bank: 'بنك', amount: '3000', issueDate: '2027-01-05', expiryDate: '2027-12-01', ...over });
    const count = async () => (await t.ds.query(`SELECT count(*)::int AS n FROM gl_journals`))[0].n, before = await count();
    const r = await mk(); expect([r.status, r.body.partyName, r.body.status]).toEqual([201, 'مقاول باطن', 'ساري']);
    expect((await mk({ partyId: 'x' })).body.code).toBe('UNKNOWN_PARTY');
    expect((await mk({ expiryDate: '2026-01-01' })).body.code).toBe('BAD_DATES');
    const s = await mk({ partyType: 'supplier', partyId: 's1' }); expect(s.status).toBe(201);
    const n = await post(`${R}/${r.body.id}/renew`, { rev: r.body.rev, newExpiry: '2028-01-01' });
    expect([n.status, n.body.expiryDate]).toEqual([200, '2028-01-01']);
    expect((await post(`${R}/${s.body.id}/return`, { rev: s.body.rev, date: '2027-06-01' })).body.status).toBe('مردود');
    expect(await count()).toBe(before);
    expect((await post(`${R}/${r.body.id}/liquidate`, { rev: n.body.rev, amount: '3001', date: '2027-07-01', treasuryId: bank })).body.code).toBe('BAD_AMOUNT');
    const q = await post(`${R}/${r.body.id}/liquidate`, { rev: n.body.rev, amount: '3000', date: '2027-07-01', treasuryId: bank });
    expect([q.status, q.body.status]).toEqual([200, 'ساري']);
    const ok = await act(q.body.pendingEvent, 'approve'); expect([ok.status, ok.body.owner]).toEqual([200, 'received']);
    expect((await get(`${R}/${r.body.id}`)).status).toBe('مسيَّل');
    expect((await lines(q.body.pendingEvent.id)).map((x: string) => x.split('|').slice(0, 3).join('|'))).toEqual(['1213|3000.000000|0.000000', '4216|0.000000|3000.000000']);
    await t.ds.query(`UPDATE subcontractors SET active = false WHERE id = $1`, [sub]);
    expect((await mk()).body.code).toBe('PARTY_INACTIVE');
  });

  it('every step of our letters and of the received ones is saved on one connection', async () => {
    await t.ds.query(`UPDATE subcontractors SET active = true WHERE id = $1`, [sub]);
    await onOneConnection(t, async (_, ok) => {
      const read = (id: string, url = G) => ok(t.http().get(`${url}/${id}`).set(bearer(admin)));
      /** حركة على الخطاب واعتمادها، وبترجّع الخطاب بعدها */
      const step = async (g: { id: string; rev: number }, verb: string, more: Record<string, unknown>, url = G) => { const r = await ok(post(`${url}/${g.id}/${verb}`, { rev: g.rev, ...more })); if (r.pendingEvent) await ok(act(r.pendingEvent, 'approve')); return read(g.id, url); };
      // الصادر: إصدار وتعديل واعتماد، وتجديد، وتحرير وإلغاؤه، ومصادرة
      let g = await ok(post(G, body({ letterNo: 'LG-OC', amount: '400', commission: '1' })));
      g = await ok(patch(`${G}/${g.id}`, { rev: g.rev, commission: '2' })); await ok(act(g.pendingEvent, 'approve'));
      g = await step(await read(g.id), 'renew', { newExpiry: '2028-06-30', commission: '1', treasuryId: bank, date: '2027-03-01' });
      g = await step(g, 'release', { date: '2027-05-01', treasuryId: bank }); expect(g.status).toBe('محرَّر');
      await ok(act(g.events.find((e: { kind: string }) => e.kind === 'release'), 'cancel', maker, { reason: 'تجربة' }));
      g = await step(await read(g.id), 'seize', { note: 'إخلال', extra: '1', treasuryId: bank, date: '2027-06-01' }); expect(g.status).toBe('مصادَر');
      const no = await ok(post(G, body({ letterNo: 'LG-NO', amount: '400' }))); await ok(act(no.pendingEvent, 'reject', admin, { reason: 'تجربة' }));
      // الوارد: تسجيل وتعديل وتجديد وتسييل، ورد
      const letterIn = { partyType: 'subcontractor', partyId: sub, projectId: 'p1', type: 'ضمان دفعة مقدمة', letterNo: 'R-OC', bank: 'بنك', amount: '30', issueDate: '2027-01-05', expiryDate: '2027-12-01' };
      let r = await ok(post(R, letterIn)); r = await ok(patch(`${R}/${r.id}`, { rev: r.rev, projectId: 'p1' }));
      r = await step(r, 'renew', { newExpiry: '2028-01-01' }, R);
      r = await step(r, 'liquidate', { amount: '30', date: '2027-07-01', treasuryId: bank }, R); expect(r.status).toBe('مسيَّل');
      const back = await step(await ok(post(R, { ...letterIn, partyType: 'supplier', partyId: 's1' })), 'return', { date: '2027-06-01' }, R); expect(back.status).toBe('مردود');
    });
  });

  it('covers on the books equal the held covers, and the ledger is balanced', async () => {
    const [{ d, c, held }] = await t.ds.query(`SELECT sum(l.debit)::text AS d, sum(l.credit)::text AS c, sum(l.debit - l.credit) FILTER (WHERE a.code IN ('1245', '1251'))::text AS held FROM gl_journal_lines l JOIN gl_journals j ON j.id = l.journal_id JOIN gl_accounts a ON a.id = l.account_id WHERE j.status = 'posted'`);
    expect(d).toBe(c);
    expect(Number(held)).toBe(Number((await t.ds.query(`SELECT coalesce(sum(cover_held), 0) AS s FROM client_guarantees WHERE fund = 'treasury'`))[0].s));
  });
  it('ready-made roles: the accountant records, the finance manager approves, never their own; the accountant cannot approve', async () => {
    const accountant = (await newUser(t, admin, 'ge_acc', 'glAccountant')).token, manager = (await newUser(t, admin, 'ge_fm', 'financeManager')).token;
    const bal = await available();
    const r = await post(G, body({ letterNo: 'LG-R1', commission: '10', coverPct: '1' }), accountant); expect([r.status, r.body.message]).toEqual([201, undefined]);
    expect((await patch(`${G}/${r.body.id}`, { rev: r.body.rev, notes: 'تعديل المحاسب' }, accountant)).status).toBe(200);
    const e = (await get(`${G}/${r.body.id}`)).pendingEvent;
    expect([(await act(e, 'approve', accountant)).status, (await act(e, 'reject', accountant, { reason: 'سبب' })).status]).toEqual([403, 403]);
    const seen = (await get(`${G}/${r.body.id}`, manager)).pendingEvent; expect([seen.can.approve, seen.can.reject]).toEqual([true, true]);
    expect((await act(e, 'approve', manager)).status).toBe(200);
    expect(await lines(e.id)).toEqual(['1245|100.000000|0.000000|', '5161|10.000000|0.000000|PRJ-001', '1213|0.000000|110.000000|']);
    const own = await post(G, body({ letterNo: 'LG-R2', commission: '10', coverPct: '1' }), manager); expect(own.status).toBe(201);
    const mine = await act(own.body.pendingEvent, 'approve', manager); expect([mine.status, mine.body.code]).toEqual([403, 'SEPARATION_OF_DUTIES']);
    expect((await act(own.body.pendingEvent, 'reject', admin, { reason: 'تجربة' })).status).toBe(200);
    // تنظيف: الخطاب بيتلغي بقيد عكسي، فأرصدة باقي الاختبارات مابتتغيرش
    const g = await get(`${G}/${r.body.id}`); expect((await post(`${G}/${g.id}/cancel`, { rev: g.rev, reason: 'تجربة' }, admin)).status).toBeLessThan(300);
    expect(await available()).toBe(bal);
  });
});
