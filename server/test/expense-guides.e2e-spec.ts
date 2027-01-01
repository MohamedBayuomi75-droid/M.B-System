import { adminToken, bearer, createTestApp, newUser, sync, TestApp } from './app';

/**
 * بنود ليها شاشة تانية بتسجّلها وبترحّلها: مقفولة في المصروفات والتكاليف عشان نفس المبلغ ماينزلش الدفتر مرتين.
 * والآجل لازم يكون عليه اسم الطرف، وكل رقم جاي من الدفتر مصدره ظاهر.
 */
describe('expense items that another screen records', () => {
  let t: TestApp;
  let admin: string;
  let maker: string;
  let outsider: string;
  let k = 0;
  const E = '/api/v1/general-expenses', G = '/api/v1/gl';
  const post = (path: string, body: Record<string, unknown> = {}, tok = admin) => t.http().post(path).set(bearer(tok)).set('Idempotency-Key', `xg-key-${++k}`).send(body);
  const patch = (path: string, body: Record<string, unknown>, tok = admin) => t.http().patch(path).set(bearer(tok)).send(body);
  const get = (path: string, tok = admin) => t.http().get(path).set(bearer(tok));
  const sql = (q: string, p: unknown[] = []) => t.ds.query(q, p);
  let acc: Record<string, string> = {};
  const body = (over: Record<string, unknown> = {}) => ({ expenseDate: '2027-02-01', description: 'نقل ردم', accountId: acc['5151'], projectId: 'p1', payMethod: 'cash', docType: 'none', lines: [{ description: 'نقل ردم', quantity: '1', unitPrice: '100' }], ...over });
  const on = (code: string, over: Record<string, unknown> = {}) => body({ accountId: acc[code], projectId: code.startsWith('5') ? 'p1' : undefined, ...over });
  const mk = async (over: Record<string, unknown> = {}) => { const r = await post(E, body(over), maker); expect([r.status, r.body.message]).toEqual([201, undefined]); return r.body as { id: string; rev: number }; };
  /** البند المقفول ← الشاشة اللي بيتسجّل منها */
  const LOCKED: Record<string, string> = {
    '5111': '/warehouses', '5121': '/receivables', '5122': '/receivables', '5131': '/receivables', '5136': '/accounting/assets', '5141': '/subcontractor-certificates',
    '5156': '/warehouses', '5171': '/warehouses/supply', '6111': '/receivables', '6511': '/accounting/assets',
  };
  /** مفتوح بتنبيه: شاشة تانية بتنزّل عليه أو بتتحسب معاه */
  const NOTED: Record<string, string | null> = { '5112': '/supplier-invoices', '5132': '/fuel-logs', '5154': '/client-certificates', '5155': '/client-certificates', '5161': '/accounting/assets', '5164': '/receivables', '6112': null, '6124': null, '6412': '/receivables' };

  beforeAll(async () => {
    t = await createTestApp();
    admin = await adminToken(t);
    expect((await sync(t, admin, { changes: [{ collection: 'projects', id: 'p1', op: 'upsert', baseRev: 0, set: { name: 'برج النيل', code: 'PRJ-001' } }, { collection: 'projects', id: 'p2', op: 'upsert', baseRev: 0, set: { name: 'مدرسة الشروق', code: 'PRJ-002' } }] })).status).toBe(200);
    maker = (await newUser(t, admin, 'xg_maker', 'admin')).token;
    outsider = (await newUser(t, admin, 'xg_out', 'warehouse')).token;
    for (const u of ['accounts/load-template', 'expense-items/sync', 'cost-centers/sync-projects']) expect((await post(`${G}/${u}`)).status).toBe(201);
    for (const year of [2026, 2027]) expect((await post(`${G}/fiscal-years`, { year })).status).toBe(201);
    acc = Object.fromEntries((await sql(`SELECT code, id FROM gl_accounts`)).map((r: { code: string; id: string }) => [r.code, r.id]));
  });
  afterAll(async () => t?.close());

  it('the options say where each closed item is recorded, and warn on the open ones another screen also counts', async () => {
    type Item = { code: string; guide: { locked: boolean; screen: string | null; path: string | null; query?: Record<string, string>; pages?: string[]; note: string } | null };
    const items = (await get(`${E}/options`)).body.items as Item[], by = (c: string) => items.find((i) => i.code === c)!;
    for (const [code, path] of Object.entries(LOCKED)) {
      const g = by(code).guide!;
      expect([code, g.locked, g.path]).toEqual([code, true, path]);
      expect(g.note).toContain(`«${g.screen}»`);
    }
    for (const [code, path] of Object.entries(NOTED)) {
      const g = by(code).guide!;
      expect([code, g.locked, g.path, g.note.length > 20]).toEqual([code, false, path, true]);
    }
    // الصفحة الموحّدة بتتفتح على فئتها، وللي عنده صلاحية الفئة دي بس
    const at = (c: string) => { const { query, pages } = by(c).guide!; return { query, pages }; };
    for (const code of ['5121', '5122', '5131', '6111']) expect([code, at(code)]).toEqual([code, { query: { tab: 'payable', type: 'people' }, pages: ['workerDues'] }]);
    for (const code of ['5164', '6412']) expect([code, at(code)]).toEqual([code, { query: { tab: 'receivable', type: 'clients' }, pages: ['clients.collections'] }]);
    expect(at('5111')).toEqual({ query: undefined, pages: undefined });
    // الصيانة مالهاش شاشة تانية بتتسجّل منها، فمفيش تنبيه عليها
    for (const code of ['5151', '5133', '6121']) expect([code, by(code).guide]).toEqual([code, null]);
    expect(by('6311')).toBeUndefined(); // إهلاك الإدارة عمره ما كان بند إدخال
  });

  it('refuses a closed item in a draft, an edit, a batch and a monthly template, and names the right screen', async () => {
    for (const code of Object.keys(LOCKED)) {
      const r = await post(E, on(code), maker);
      expect([code, r.status, r.body.code]).toEqual([code, 400, 'AUTO_FED']);
    }
    const wages = (await post(E, on('5121'), maker)).body.message;
    expect(wages).toContain('«أجور العمال (اليوميات)»');
    expect(wages).toContain('«الذمم والمدفوعات (لنا وعلينا)»');
    expect((await post(E, on('5121'), outsider)).status).toBe(403); // الصلاحية قبل البند
    const d = await mk();
    const e = await patch(`${E}/${d.id}`, { ...on('5141'), rev: d.rev }, maker);
    expect([e.status, e.body.code]).toEqual([400, 'AUTO_FED']);
    const b = await post(`${E}/batch`, { items: [body(), on('5111')] }, maker);
    expect([b.status, b.body.code, b.body.row]).toEqual([400, 'AUTO_FED', 2]);
    const rec = { name: 'رواتب الإدارة', accountId: acc['6111'], description: 'رواتب', amount: '500', dayOfMonth: 1, payMethod: 'cash' };
    expect((await post(`${E}/recurring`, rec, maker)).body.code).toBe('AUTO_FED');
    // قالب قديم على بند اتقفل: مابيولّدش وبيقول السبب
    const old = (await post(`${E}/recurring`, { ...rec, accountId: acc['6121'] }, maker)).body;
    await sql(`UPDATE general_expense_recurring SET account_id = $2 WHERE id = $1`, [old.id, acc['6111']]);
    const g = (await post(`${E}/recurring/generate`, { month: '2027-03' }, maker)).body;
    expect([g.created, g.failed.map((x: { recurringId: string }) => x.recurringId), g.failed[0].reason]).toEqual([[], [old.id], expect.stringContaining('«الذمم والمدفوعات (لنا وعلينا)»')]);
  });

  it('the saved item setting cannot reopen a closed item, and the flag the old sync saved does not close an open one', async () => {
    const rows = (await get(`${G}/expense-items`)).body.rows as { code: string; accountId: string; rev: number; manualEntry: boolean }[], of = (c: string) => rows.find((r) => r.code === c)!;
    const reopen = await patch(`${G}/expense-items/${acc['5121']}`, { rev: of('5121').rev, manualEntry: true });
    expect([reopen.status, reopen.body.code]).toEqual([400, 'AUTO_FED']);
    await sql(`UPDATE gl_expense_items SET manual_entry = true WHERE account_id = $1`, [acc['5121']]);
    expect((await post(E, on('5121'), maker)).body.code).toBe('AUTO_FED');
    // المزامنة القديمة كانت بتحفظ «مقفول» على بنود مسموح فيها بتنبيه
    for (const code of ['5112', '5132', '5133', '5154', '6112', '6412']) {
      await sql(`UPDATE gl_expense_items SET manual_entry = false WHERE account_id = $1`, [acc[code]]);
      expect([code, (await post(E, on(code), maker)).status]).toEqual([code, 201]);
    }
    const now = (await get(`${G}/expense-items`)).body.rows as typeof rows;
    expect(['5121', '5112', '6112', '6121'].map((c) => now.find((r) => r.code === c)!.manualEntry)).toEqual([false, true, true, true]);
    const pointless = await patch(`${G}/expense-items/${acc['5132']}`, { rev: of('5132').rev, manualEntry: false });
    expect([pointless.status, pointless.body.message]).toEqual([400, expect.stringContaining('مفتوح دايمًا')]);
    // البند اللي المحاسب قفله بنفسه بيفضل مقفول، ومش ظاهر في القايمة
    expect((await patch(`${G}/expense-items/${acc['6129']}`, { rev: of('6129').rev, manualEntry: false })).status).toBe(200);
    const own = await post(E, on('6129'), maker);
    expect([own.status, own.body.code]).toEqual([400, 'ITEM_CLOSED']);
    expect((await get(`${E}/options`)).body.items.some((i: { code: string }) => i.code === '6129')).toBe(false);
  });

  it('a document that was already on a closed item is not sent or approved, but can be rejected and cancelled', async () => {
    const move = (id: string) => sql(`UPDATE general_expenses SET account_id = $2 WHERE id = $1`, [id, acc['5121']]);
    const draft = await mk();
    await move(draft.id);
    expect((await post(`${E}/${draft.id}/submit`, { rev: draft.rev }, maker)).body.code).toBe('AUTO_FED');
    const d = await mk(), sent = (await post(`${E}/${d.id}/submit`, { rev: d.rev }, maker)).body;
    await move(d.id);
    const ap = await post(`${E}/${d.id}/approve`, { rev: sent.rev });
    expect([ap.status, ap.body.code]).toEqual([400, 'AUTO_FED']);
    const back = await post(`${E}/${d.id}/reject`, { rev: sent.rev, reason: 'مكانه المستحقات' });
    expect([back.status, back.body.status]).toEqual([200, 'مرفوض']);
    expect((await post(`${E}/${d.id}/cancel`, { rev: back.body.rev, reason: 'مكانه المستحقات' }, maker)).status).toBe(200);
  });

  it('credit needs the name of the party it is owed to: draft, send and monthly template', async () => {
    const credit = { payMethod: 'credit', creditAccountId: acc['2242'] };
    for (const partyName of [undefined, '', '   ']) {
      const r = await post(E, body({ ...credit, partyName }), maker);
      expect([r.status, r.body.code]).toEqual([400, 'PARTY_REQUIRED']);
    }
    const ok = await post(E, body({ ...credit, partyName: ' مكتب السلام ' }), maker);
    expect([ok.status, ok.body.partyName]).toEqual([201, 'مكتب السلام']);
    expect((await post(E, body(), maker)).status).toBe(201); // النقدي زي الأول
    await sql(`UPDATE general_expenses SET party_name = '' WHERE id = $1`, [ok.body.id]);
    expect((await post(`${E}/${ok.body.id}/submit`, { rev: ok.body.rev }, maker)).body.code).toBe('PARTY_REQUIRED');
    const rec = { name: 'إيجار المخزن', accountId: acc['6121'], description: 'إيجار', amount: '500', dayOfMonth: 1, ...credit };
    expect((await post(`${E}/recurring`, rec, maker)).body.code).toBe('PARTY_REQUIRED');
    const saved = await post(`${E}/recurring`, { ...rec, partyName: 'مكتب السلام' }, maker);
    expect([saved.status, saved.body.partyName]).toEqual([201, 'مكتب السلام']);
  });

  it('suggests the party names used before, inside the projects the user may see', async () => {
    await mk({ partyName: 'ورشة النور' });
    await mk({ partyName: 'ورشة النور' });
    const names = (await get(`${E}/options`, maker)).body.people as string[];
    expect(names.filter((n) => n === 'ورشة النور')).toHaveLength(1);
    const pages = [{ page: 'expenses', view: true, add: true, edit: true, delete: false }];
    const other = (await newUser(t, admin, 'xg_p2', 'custom', { pages, projectScope: ['p2'] })).token;
    expect((await get(`${E}/options`, other)).body.people).not.toContain('ورشة النور');
  });

  it('splits the total by source: documents plus each posted source under its own name, and filters by one', async () => {
    const cc = (await get(`${E}/options`)).body.costCenters.find((c: { kind: string }) => c.kind === 'admin').id;
    const jr = async (id: string, code: string, amount: string, o: { source?: string; doc?: string; of?: string; voucher?: string } = {}) => {
      await sql(`INSERT INTO gl_journals (id, date, status, source, source_type, source_id, reversal_of, voucher_type, voucher_no, total, created_by, description) VALUES ($1, '2026-11-20', 'draft', 'manual', $2, $3, $4, $5, $6, $7, gen_random_uuid(), 'قيد')`,
        [id, o.source ?? null, o.source ? o.doc ?? `d-${id}` : null, o.of ?? null, o.voucher ?? null, o.voucher ? `CPV-${id}` : null, amount]);
      const [debit, credit] = o.of ? ['3111', code] : [code, '3111'];
      await sql(`INSERT INTO gl_journal_lines (journal_id, line_no, account_id, cost_center_id, debit, credit) VALUES ($1, 1, $2, $5, $4, 0), ($1, 2, $3, $5, 0, $4)`, [id, acc[debit], acc[credit], amount, cc]);
      await sql(`UPDATE gl_journals SET status = 'posted', number = upper($1), posted_by = gen_random_uuid(), posted_at = now() WHERE id = $1`, [id]);
    };
    await jr('pay1', '6111', '7000', { source: 'labor-accrual', doc: 'employee:emp1:2026-11' });
    await jr('pay2', '6111', '500', { source: 'labor-accrual' });
    await jr('pay2x', '6111', '500', { source: 'labor-accrual-reversal', of: 'pay2' }); // الإلغاء من الشاشة
    await jr('dep1', '6311', '1500.25', { source: 'asset-depreciation' });
    await jr('dep2', '6311', '200', { source: 'asset-depreciation' });
    await jr('dep2x', '6311', '200', { of: 'dep2' }); // عكس يدوي من شاشة القيود
    await jr('cpv1', '6124', '50', { voucher: 'PV' });
    await jr('tax1', '6611', '300');
    await mk({ ...on('6121'), expenseDate: '2026-11-25' });
    const Q = 'codes=6&from=2026-11-01&to=2026-11-30&ledger=1', all = (await get(`${E}?${Q}`)).body;
    expect(all.sources.map((s: { source: string; label: string; count: number; sum: string }) => [s.source, s.label, s.count, s.sum])).toEqual([
      ['docs', 'سندات المصروفات', 1, '100.000000'], ['labor-accrual', 'استحقاق أجور العمالة والموظفين', 3, '7000.000000'], ['asset-depreciation', 'إهلاك الأصول الشهري', 3, '1500.250000'],
      ['manual', 'قيد يدوي', 1, '300.000000'], ['voucher', 'سند صرف أو قبض', 1, '50.000000'],
    ]);
    expect(all.cards.sum).toBe('8950.250000');
    type Row = { ledger?: boolean; journal: { number: string } | null; source: string; sourceLabel: string; sourceId: string | null; journalId: string };
    const row = (n: string) => all.rows.find((r: Row) => r.journal?.number === n) as Row;
    expect(row('PAY1')).toMatchObject({ source: 'labor-accrual', sourceId: 'employee:emp1:2026-11', sourceLabel: 'استحقاق أجور العمالة والموظفين', journalId: 'pay1' });
    expect(['PAY2X', 'DEP2X', 'CPV1', 'TAX1'].map((n) => [row(n).source, row(n).sourceLabel])).toEqual([
      ['labor-accrual', 'عكس استحقاق أجور العمالة والموظفين'], ['asset-depreciation', 'عكس إهلاك الأصول الشهري'], ['voucher', 'سند صرف أو قبض'], ['manual', 'قيد يدوي'],
    ]);
    expect(row('DEP2X').sourceId).toBe('d-dep2'); // العكس اليدوي بيفتح مستند الأصل
    // الفلتر بمصدر واحد: الصفوف والإجمالي بتاعته، والتقسيم كله فاضل ظاهر
    const pay = (await get(`${E}?${Q}&source=labor-accrual`)).body;
    expect([pay.total, pay.cards.count, pay.cards.sum, pay.rows.map((r: Row) => r.journal?.number).sort(), pay.sources]).toEqual([3, 3, '7000.000000', ['PAY1', 'PAY2', 'PAY2X'], all.sources]);
    const docs = (await get(`${E}?${Q}&source=docs`)).body;
    expect([docs.total, docs.cards.sum, docs.rows.some((r: Row) => r.ledger)]).toEqual([1, '100.000000', false]);
    expect((await get(`${E}?${Q}&source=manual`)).body.rows.map((r: Row) => r.journal?.number)).toEqual(['TAX1']);
    expect((await get(`${E}?${Q}&source=x;drop`)).status).toBe(400);
    // من غير القيود مفيش تقسيم
    expect((await get(`${E}?codes=6&from=2026-11-01&to=2026-11-30`)).body.sources).toEqual([]);
  });
});
