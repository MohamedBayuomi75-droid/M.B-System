import { adminToken, bearer, createTestApp, newUser, sync, TestApp } from './app';

/** مرحلة و — تقرير التكاليف من الأستاذ: كروت 511–515 من المرحّل بس، والتسوية، والاستثناءات، ودفتر المصادر */
describe('cost ledger report (branch 51 from the general ledger)', () => {
  let t: TestApp;
  let admin: string;
  let outsider: string;
  let k = 0;
  const G = '/api/v1/gl';
  const C = `${G}/cost-ledger`;
  const get = (path: string, tok = admin) => t.http().get(path).set(bearer(tok));
  const post = (path: string, body: Record<string, unknown> = {}) => t.http().post(path).set(bearer(admin)).set('Idempotency-Key', `cl-key-${++k}`).send(body);
  let acc: Record<string, string> = {}; let cc: Record<string, string> = {};

  /** قيد مرحّل: بيتدخل مسودة وبعدين يتحدّث (تريجر GL_INSERT_DRAFT_ONLY) */
  const journal = async (id: string, date: string, source: string | null, lines: [string, string | null, string, string][]) => {
    await t.ds.query(`INSERT INTO gl_journals (id, date, description, status, source, source_type, source_id, total, created_by) VALUES ($1, $2, $3, 'draft', 'manual', $4, $5, 0, gen_random_uuid())`, [id, date, `قيد ${id}`, source, source ? `src-${id}` : null]);
    let n = 0;
    for (const [a, c, d, cr] of lines) await t.ds.query(`INSERT INTO gl_journal_lines (journal_id, line_no, account_id, cost_center_id, debit, credit) VALUES ($1, $2, $3, $4, $5, $6)`, [id, ++n, acc[a], c ? cc[c] : null, d, cr]);
    await t.ds.query(`UPDATE gl_journals SET status = 'posted', number = $2, posted_by = gen_random_uuid(), posted_at = now(), total = (SELECT sum(debit) FROM gl_journal_lines WHERE journal_id = $1) WHERE id = $1`, [id, `JV-T-${id}`]);
  };

  beforeAll(async () => {
    t = await createTestApp();
    admin = await adminToken(t);
    outsider = (await newUser(t, admin, 'cl_out', 'warehouse')).token;
    expect((await sync(t, admin, { changes: [{ collection: 'projects', id: 'p1', op: 'upsert', baseRev: 0, set: { name: 'برج النيل', code: 'PRJ-001' } }] })).status).toBe(200);
    expect((await post(`${G}/accounts/load-template`)).status).toBe(201);
    expect((await post(`${G}/cost-centers/sync-projects`)).status).toBe(201);
    expect((await post(`${G}/fiscal-years`, { year: 2029 })).status).toBe(201);
    acc = Object.fromEntries((await t.ds.query(`SELECT code, id FROM gl_accounts`)).map((r: { code: string; id: string }) => [r.code, r.id]));
    const centers = await t.ds.query(`SELECT id, kind FROM cost_centers WHERE active`);
    cc = { project: centers.find((c: { kind: string }) => c.kind === 'project').id, admin: centers.find((c: { kind: string }) => c.kind === 'admin').id };
    await journal('cl1', '2029-02-10', 'expense-item', [['5151', 'project', '1000', '0'], ['1211', null, '0', '1000']]);
    await journal('cl2', '2029-02-11', null, [['5121', 'project', '2500.5', '0'], ['1211', null, '0', '2500.5']]);
    await journal('cl3', '2029-02-12', null, [['5131', 'admin', '300', '0'], ['1211', null, '0', '300']]);
    await journal('cl4', '2029-02-13', null, [['1211', null, '100', '0'], ['5151', 'project', '0', '100']]);
    await journal('cl5', '2029-03-05', null, [['6121', 'admin', '777', '0'], ['1211', null, '0', '777']]);
  });
  afterAll(async () => t?.close());

  it('403 first, then validation', async () => {
    expect((await get(`${C}/summary`, outsider)).status).toBe(403);
    expect((await get(`${C}/lines`, outsider)).status).toBe(403);
    expect((await get(`${C}/summary?from=bad`)).status).toBe(400);
    expect((await get(`${C}/lines?family=519`)).status).toBe(400);
    expect((await get(`${C}/lines?exception=x`)).status).toBe(400);
  });

  it('cards per family come from posted lines only and the branch reconciles three ways', async () => {
    const r = (await get(`${C}/summary?from=2029-02-01&to=2029-02-28`)).body;
    const card = (c: string) => r.cards.find((x: { code: string }) => x.code === c);
    expect(r.cards.map((c: { code: string }) => c.code)).toEqual(['511', '512', '513', '514', '515', '516', '517', '521']);
    expect([card('511').net, card('512').net, card('513').net, card('514').net, card('515').net]).toEqual(['0.000000', '2500.500000', '300.000000', '0.000000', '900.000000']);
    expect(card('515').accounts).toEqual([{ code: '5151', name: expect.any(String), net: '900.000000', lines: 2, journals: 2 }]);
    expect(r.total).toBe('3700.500000');
    expect(r.reconciliation).toMatchObject({ ledger: '3700.500000', byFamilies: '3700.500000', byCenters: '3700.500000', bySources: '3700.500000', balanced: true });
    expect(r.reconciliation.differences).toEqual({ families: '0.000000', centers: '0.000000', sources: '0.000000' });
    // 6121 (مصروف إداري) خارج مجموعة التكاليف
    expect((await get(`${C}/summary`)).body.total).toBe('3700.500000');
    expect(r.sources.map((s: { source: string; net: string }) => [s.source, s.net])).toEqual([['expense-item', '1000.000000'], ['manual', '2700.500000']]);
  });

  it('exceptions: unallocated cost centers and commitments stay out of the ledger totals', async () => {
    const r = (await get(`${C}/summary?from=2029-02-01&to=2029-02-28`)).body;
    expect(r.exceptions.unallocated).toEqual({ lines: 1, net: '300.000000' });
    expect(r.exceptions.noCenter).toEqual({ lines: 0, net: '0.000000' });
    expect(r.commitments).toMatchObject({ count: 0, sum: '0.000000' });
    const lines = (await get(`${C}/lines?from=2029-02-01&to=2029-02-28&exception=unallocated`)).body;
    expect([lines.total, lines.rows[0].journalNumber, lines.rows[0].accountCode, lines.rows[0].costCenterKind]).toEqual([1, 'JV-T-cl3', '5131', 'admin']);
  });

  it('source ledger: every line carries its journal number, filters by family and paginates', async () => {
    const all = (await get(`${C}/lines?from=2029-02-01&to=2029-02-28`)).body;
    expect(all.total).toBe(4);
    expect(all.rows.every((x: { journalNumber: string }) => x.journalNumber.startsWith('JV-T-'))).toBe(true);
    const f515 = (await get(`${C}/lines?from=2029-02-01&to=2029-02-28&family=515`)).body;
    expect([f515.total, f515.rows.map((x: { net: string }) => x.net).sort()]).toEqual([2, ['-100.000000', '1000.000000']]);
    const page = (await get(`${C}/lines?from=2029-02-01&to=2029-02-28&limit=3&offset=3`)).body;
    expect([page.rows.length, page.total]).toEqual([1, 4]);
    expect(f515.rows.find((x: { sourceType: string }) => x.sourceType === 'expense-item').sourceLabel).toBe('مصروف عام ببند');
  });
});
