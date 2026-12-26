import { ChartGeminiReview1769700000000 } from '../src/migrations/1769700000000-ChartGeminiReview';
import { ChartReviewGaps1769800000000 } from '../src/migrations/1769800000000-ChartReviewGaps';
import { ChartRevenueLiabilities1769500000000 } from '../src/migrations/1769500000000-ChartRevenueLiabilities';
import { ChartCostsExpensesSplit1769400000000 } from '../src/migrations/1769400000000-ChartCostsExpensesSplit';
import { COA_TEMPLATE, TYPE_OF_ROOT } from '../src/gl/coa-template';
import { accountCodeError } from '../src/gl/gl-rules';
import { adminToken, bearer, createTestApp, TestApp } from './app';

/** فصل التكاليف (5) عن المصروفات (6) في دليل الحسابات */
describe('chart of accounts: costs (5) and expenses (6)', () => {
  let t: TestApp;
  let admin: string;
  const codeOf = async (name: string) => (await t.ds.query(`SELECT code FROM gl_accounts WHERE name = $1`, [name]))[0]?.code;

  beforeAll(async () => { t = await createTestApp(); admin = await adminToken(t); });
  afterAll(async () => t?.close());

  it('template: two separate roots, unique codes, every code valid under its parent', () => {
    expect([TYPE_OF_ROOT['5'], TYPE_OF_ROOT['6']]).toEqual(['expense', 'expense']);
    const codes = COA_TEMPLATE.map((r) => r.code);
    expect(new Set(codes).size).toBe(codes.length);
    for (const r of COA_TEMPLATE.filter((x) => x.code.length > 1)) {
      const parent = codes.filter((c) => r.code.startsWith(c) && c.length < r.code.length).sort((a, b) => b.length - a.length)[0];
      expect([r.code, accountCodeError(r.code, { code: parent, level: parent.length })]).toEqual([r.code, null]);
    }
    const name = (c: string) => COA_TEMPLATE.find((r) => r.code === c)?.name;
    expect([name('5'), name('52'), name('6'), name('62')]).toEqual(['تكاليف المشروعات والتشغيل', 'تكاليف المشروعات غير المباشرة', 'المصروفات', 'المناقصات والتسويق']);
    expect(COA_TEMPLATE.find((r) => r.key === 'expense.admin_salaries')!.code).toBe('6111');
    expect(codes.some((c) => c.startsWith('53') || c.startsWith('54'))).toBe(false);
  });

  it('migration moves an installed chart without losing accounts, and is safe to repeat', async () => {
    const old: [string, string, string | null][] = [['5', 'المصروفات والتكاليف', null], ['51', 'تكاليف المشروعات المباشرة', null], ['511', 'المواد', null], ['515', 'مصروفات مواقع أخرى', null],
      ['52', 'المصروفات العمومية والإدارية', null], ['521', 'الرواتب والأجور الإدارية', null], ['5211', 'رواتب الموظفين الإداريين', 'expense.admin_salaries'],
      ['522', 'مصروفات المكتب', null], ['5228', 'حساب ضافه المستخدم', null], ['53', 'الإهلاك والمخصصات', null], ['54', 'المصروفات التمويلية والأخرى', null]];
    const ids = new Map<string, { id: string; level: number }>();
    for (const [code, name, key] of old) {
      const p = [...ids.keys()].filter((c) => code.startsWith(c)).sort((a, b) => b.length - a.length)[0];
      const parent = p ? ids.get(p)! : null;
      const id = `old-${code}`, level = parent ? parent.level + 1 : 1;
      await t.ds.query(`INSERT INTO gl_accounts (id, code, name, parent_id, level, type, requires_cost_center, system_key, created_by) VALUES ($1,$2,$3,$4,$5,'expense',false,$6,gen_random_uuid())`, [id, code, name, parent?.id ?? null, level, key]);
      ids.set(code, { id, level });
    }
    const q = t.ds.createQueryRunner();
    try {
      await new ChartCostsExpensesSplit1769400000000().up(q);
      await new ChartCostsExpensesSplit1769400000000().up(q);
    } finally { await q.release(); }
    expect(await codeOf('تكاليف المشروعات')).toBe('5');
    expect(await codeOf('المصروفات')).toBe('6');
    expect((await t.ds.query(`SELECT code, system_key FROM gl_accounts WHERE id = 'old-5211'`))[0]).toEqual({ code: '6111', system_key: 'expense.admin_salaries' });
    expect(await codeOf('حساب ضافه المستخدم')).toBe('6128');
    expect((await t.ds.query(`SELECT p.code FROM gl_accounts a JOIN gl_accounts p ON p.id = a.parent_id WHERE a.id = 'old-52'`))[0].code).toBe('6');
    expect(await codeOf('رواتب المهندسين المشتركين')).toBe('5211');
    expect(await codeOf('خطابات الضمان')).toBeUndefined();
    expect(await codeOf('مصاريف خطابات الضمان')).toBe('5161');
    expect((await t.ds.query(`SELECT count(*)::int AS n FROM gl_accounts WHERE id LIKE 'old-%'`))[0].n).toBe(old.length);
    await t.ds.query(`DELETE FROM gl_accounts WHERE level = 4`);
    for (const level of [3, 2, 1]) await t.ds.query(`DELETE FROM gl_accounts WHERE level = $1`, [level]);
  });

  it('a fresh load gives the same tree', async () => {
    const res = await t.http().post('/api/v1/gl/accounts/load-template').set(bearer(admin)).set('Idempotency-Key', 'split-load-1').send({});
    expect([res.status, res.body.loaded]).toEqual([201, COA_TEMPLATE.length]);
  });

  it('costs and expenses are told apart in the chart, and the extra revenue and liability accounts exist', async () => {
    const rows = (await t.http().get('/api/v1/gl/accounts').set(bearer(admin))).body.rows as { code: string; type: string; typeLabel: string }[];
    const by = (c: string) => rows.find((r) => r.code === c)!;
    expect([by('5').typeLabel, by('5111').typeLabel, by('6').typeLabel, by('6121').typeLabel]).toEqual(['تكاليف', 'تكاليف', 'مصروفات', 'مصروفات']);
    expect(['4114', '4214', '4141', '2121', '2245', '2261', '2271', '1229'].map((c) => [c, by(c)?.type])).toEqual(
      [['4114', 'revenue'], ['4214', 'revenue'], ['4141', 'revenue'], ['2121', 'liability'], ['2245', 'liability'], ['2261', 'liability'], ['2271', 'liability'], ['1229', 'asset']]);
  });

  it('the second migration adds only what is missing, twice without harm', async () => {
    await t.ds.query(`DELETE FROM gl_accounts WHERE code IN ('414', '4141', '4142', '2245') AND level = 4`);
    await t.ds.query(`DELETE FROM gl_accounts WHERE code = '414'`);
    const count = async () => (await t.ds.query('SELECT count(*)::int AS n FROM gl_accounts'))[0].n as number;
    const before = await count();
    const q = t.ds.createQueryRunner();
    try {
      await new ChartRevenueLiabilities1769500000000().up(q);
      await new ChartRevenueLiabilities1769500000000().up(q);
    } finally { await q.release(); }
    expect(await count()).toBe(before + 4);
    expect(await count()).toBe(COA_TEMPLATE.length);
  });


  it('tender bond is an asset, supply cost has its own branch, and the new accounts exist', async () => {
    const load = async () => (await t.http().get('/api/v1/gl/accounts').set(bearer(admin))).body.rows as { id: string; code: string; type: string; active: boolean; systemKey: string | null }[];
    const by = async () => { const rows = await load(); return (c: string) => rows.find((r) => r.code === c)!; };
    let a = await by();
    expect(['1125', '1234', '1251', '5171', '6135', '6136', '6611'].map((c) => a(c)?.type)).toEqual(['asset', 'asset', 'asset', 'expense', 'expense', 'expense', 'expense']);
    expect([a('5171').systemKey, a('5135'), a('6212')]).toEqual(['cost.supply', undefined, undefined]);
    expect((a('1125') as unknown as { normalSide: string }).normalSide).toBe('credit');
    const ids = [a('1251').id, a('5171').id];
    // دليل قديم: الحسابين في مكانهم الأولاني
    await t.ds.query(`UPDATE gl_accounts SET code = '5135', parent_id = (SELECT id FROM gl_accounts WHERE code = '513') WHERE code = '5171'`);
    await t.ds.query(`UPDATE gl_accounts SET code = '6212', type = 'expense', requires_cost_center = true, parent_id = (SELECT id FROM gl_accounts WHERE code = '621') WHERE code = '1251'`);
    const q = t.ds.createQueryRunner();
    try {
      await new ChartGeminiReview1769700000000().up(q);
      await new ChartGeminiReview1769700000000().up(q);
    } finally { await q.release(); }
    a = await by();
    expect([a('1251').id, a('5171').id]).toEqual(ids);
    expect([a('1251').type, a('5135'), a('6212')]).toEqual(['asset', undefined, undefined]);
    expect((await load()).length).toBe(COA_TEMPLATE.length);
  });


  it('review gaps: missing accounts, expense names for provisions, single owner, rounding under other expenses', async () => {
    const load = async () => (await t.http().get('/api/v1/gl/accounts').set(bearer(admin))).body.rows as { id: string; code: string; name: string }[];
    let rows = await load();
    const a = (c: string) => rows.find((r) => r.code === c)!;
    expect(['6114', '6324', '2247', '2252', '6515'].every((c) => !!a(c))).toBe(true);
    expect([a('6413'), a('314').name, a('3141').name]).toEqual([undefined, 'جاري المالك', 'جاري المالك']);
    expect(['6321', '6322', '6323'].every((c) => a(c).name.startsWith('مصروف '))).toBe(true);
    const rounding = a('6515').id;
    await t.ds.query(`UPDATE gl_accounts SET code = '6413', parent_id = (SELECT id FROM gl_accounts WHERE code = '641') WHERE code = '6515'`);
    await t.ds.query(`UPDATE gl_accounts SET name = 'جاري الشركاء' WHERE code IN ('314', '3141')`);
    await t.ds.query(`UPDATE gl_accounts SET name = 'مخصص قضايا ومطالبات' WHERE code = '6322'`);
    const q = t.ds.createQueryRunner();
    try {
      await new ChartReviewGaps1769800000000().up(q);
      await new ChartReviewGaps1769800000000().up(q);
    } finally { await q.release(); }
    rows = await load();
    expect([a('6515').id, a('314').name, a('6322').name.startsWith('مصروف ')]).toEqual([rounding, 'جاري المالك', true]);
    expect(rows.length).toBe(COA_TEMPLATE.length);
  });

});
