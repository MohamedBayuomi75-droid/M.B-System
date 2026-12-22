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
    expect([name('5'), name('52'), name('6'), name('62')]).toEqual(['تكاليف المشروعات', 'تكاليف المشروعات غير المباشرة', 'المصروفات', 'المناقصات والتسويق']);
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
});
