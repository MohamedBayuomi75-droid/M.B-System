import { adminToken, createTestApp, sync, TestApp } from './app';
import { cutoverModule } from '../src/cutover/module-cutover';
import { COSTS, MODULES, PROJECTS } from '../src/cutover/parties-cutover';
import { FinalReconcileDb, finalReconcileDb } from '../src/cutover/final-reconcile';
import { readOnlyDataSource } from '../src/cli/final-reconcile';

/** 12.8 (د-6) — جزء القاعدة في المطابقة النهائية: قراءة بس، وأعداد وبصمات بس، والمقارنة بتقرير قديم بتمسك أي فرق. كل البيانات مصطنعة. */
describe('12.8 final reconciliation (database part)', () => {
  let t: TestApp;
  let admin: string;
  let before: FinalReconcileDb;
  const up = (collection: string, id: string, set: Record<string, unknown>, baseRev = 0) => ({ collection, id, op: 'upsert', baseRev, set: { id, ...set } });

  beforeAll(async () => {
    t = await createTestApp();
    admin = await adminToken(t);
    const r = await sync(t, admin, { changes: [
      up('projects', 'fp1', { name: 'مشروع مطابقة 1', code: 'FR-1', status: 'active' }),
      up('projects', 'fp2', { name: 'مشروع مطابقة 2', code: 'FR-2', status: 'active' }),
      up('costs', 'fc1', { personKind: 'worker', personId: 'w1', date: '2026-03-03', amount: 130, item: 'خامات', projectId: 'fp1' }),
      up('workers', 'fw1', { name: 'عامل مطابقة', projectId: 'fp1' }),
    ] });
    expect(r.status).toBe(200);
  });
  afterAll(async () => t?.close());

  it('before cutover: every module, counts and fingerprints only, attachments clean', async () => {
    before = await finalReconcileDb(t.ds);
    expect(before.ok).toBe(true);
    expect(before.modules.map((m) => m.module)).toEqual(Object.keys(MODULES));
    expect(before.modules.every((m) => m.cutover === 0)).toBe(true);
    const costs = before.modules.find((m) => m.module === 'costs')!.collections[0];
    expect([costs.source, costs.count]).toEqual(['records', 1]);
    expect(before.legacy.byCollection).toMatchObject({ projects: 2, costs: 1, workers: 1 });
    expect(before.attachments.ok).toBe(true);
    // مفيش أي قيمة من البيانات في التقرير
    const text = JSON.stringify(before);
    for (const v of ['مشروع مطابقة', 'عامل مطابقة', 'خامات', 'FR-1']) expect(text).not.toContain(v);
  });

  it('after cutover the same report matches the one before (table vs records)', async () => {
    await cutoverModule(t.ds, COSTS, 'test', 'execute');
    await cutoverModule(t.ds, PROJECTS, 'test', 'execute');
    const after = await finalReconcileDb(t.ds, { expect: before });
    expect(after.modules.find((m) => m.module === 'costs')!.cutover).toBe(1);
    expect(after.modules.find((m) => m.module === 'costs')!.collections[0].source).toBe('table');
    expect(after.compare!.mismatches).toEqual([]);
    expect(after.compare!.matched).toBeGreaterThan(20);
    expect(after.ok).toBe(true);
  });

  it('any change is caught: an edited record, a new record, a deleted record', async () => {
    const revs = (await t.ds.query(`SELECT id, row_version FROM costs WHERE id = 'fc1'`))[0];
    expect((await sync(t, admin, { changes: [up('costs', 'fc1', { amount: 131 }, Number(revs.row_version)), up('workers', 'fw2', { name: 'عامل جديد' })] })).status).toBe(200);
    const r = await finalReconcileDb(t.ds, { expect: before });
    expect(r.ok).toBe(false);
    const what = r.compare!.mismatches.map((m) => m.what);
    expect(what).toEqual(expect.arrayContaining(['costs: البصمة', 'workers: العدد', 'workers: البصمة', 'الشكل القديم workers: العدد']));
    expect(what).not.toContain('costs: العدد');
    expect(r.compare!.mismatches.find((m) => m.what === 'workers: العدد')).toMatchObject({ expected: '1', actual: '2' });
  });

  it('the CLI connection is read-only: the database refuses any write', async () => {
    const ro = readOnlyDataSource({ ...process.env, DATABASE_URL: t.dbUrl });
    await ro.initialize();
    try {
      await expect(ro.query(`UPDATE costs SET amount = 1`)).rejects.toThrow(/read-only/);
      await expect(ro.query(`CREATE TABLE fr_x (x int)`)).rejects.toThrow(/read-only/);
      const r = await finalReconcileDb(ro);
      expect(r.modules).toHaveLength(Object.keys(MODULES).length);
    } finally { await ro.destroy(); }
  });
});

/** الأداة الكاملة (tools/ops/final-reconcile.js) على سيرفر شغّال: القاعدة + المؤشرات + المحاسبة في تقرير واحد برّه المستودع */
describe('12.8 final reconciliation (whole tool)', () => {
  let t: TestApp;
  let token: string;
  const { mkdtempSync, rmSync, readFileSync, existsSync, readdirSync } = require('node:fs') as typeof import('node:fs');
  const { join, resolve } = require('node:path') as typeof import('node:path');
  const { tmpdir } = require('node:os') as typeof import('node:os');
  const { spawn } = require('node:child_process') as typeof import('node:child_process');
  const TOOL = resolve(__dirname, '../../tools/ops/final-reconcile.js');
  let dir: string;
  // async: السيرفر في نفس العملية، فلازم الـ event loop يفضل شغّال وقت ما الأداة بتكلّمه
  const runTool = (args: string[], env: Record<string, string> = {}) => new Promise<{ status: number | null; stdout: string; stderr: string }>((res) => {
    const c = spawn(process.execPath, [TOOL, ...args], { env: { ...process.env, DATABASE_URL: t.dbUrl, MB_URL: t.url!, MB_TOKEN: token, ...env } });
    let stdout = '', stderr = '';
    c.stdout.on('data', (d) => (stdout += d)); c.stderr.on('data', (d) => (stderr += d));
    c.on('close', (status) => res({ status, stdout, stderr }));
  });

  beforeAll(async () => {
    t = await createTestApp({}, { listen: true });
    token = await adminToken(t);
    expect((await sync(t, token, { changes: [{ collection: 'projects', id: 'tp1', op: 'upsert', baseRev: 0, set: { id: 'tp1', name: 'مشروع الأداة', code: 'TL-1', status: 'active' } }] })).status).toBe(200);
    dir = mkdtempSync(join(tmpdir(), 'final-reconcile-'));
  });
  afterAll(async () => { rmSync(dir, { recursive: true, force: true }); await t?.close(); });

  it('writes one report with every part, a sign-off block, and no data values', async () => {
    const out = join(dir, 'run1');
    const r = await runTool([out]);
    expect(existsSync(join(out, 'FINAL_RECONCILIATION.md'))).toBe(true);
    expect(readdirSync(out).sort()).toEqual(['FINAL_RECONCILIATION.md', 'db.json', 'gl.md', 'kpi.md']);
    const md = readFileSync(join(out, 'FINAL_RECONCILIATION.md'), 'utf8');
    expect(md).toContain('## التوقيع');
    expect(md).toMatch(/✅ \| القاعدة/);
    expect(md).toMatch(/✅ \| المؤشرات/);
    expect(md).toMatch(/✅ \| المحاسبة .*الميزان متوازن/);
    expect(md).not.toContain('مشروع الأداة');
    expect(r.status).toBe(0);
  });

  it('--expect against the first run matches; a change makes it fail with the difference listed', async () => {
    const first = join(dir, 'run1', 'db.json');
    let r = await runTool([join(dir, 'run2'), '--expect', first, '--skip-api']);
    expect(r.status).toBe(0);
    expect(readFileSync(join(dir, 'run2', 'FINAL_RECONCILIATION.md'), 'utf8')).toMatch(/\d+ متطابق، 0 فرق/);
    expect((await sync(t, token, { changes: [{ collection: 'projects', id: 'tp2', op: 'upsert', baseRev: 0, set: { id: 'tp2', name: 'تاني', status: 'active' } }] })).status).toBe(200);
    r = await runTool([join(dir, 'run3'), '--expect', first, '--skip-api']);
    expect(r.status).toBe(1);
    expect(readFileSync(join(dir, 'run3', 'FINAL_RECONCILIATION.md'), 'utf8')).toMatch(/\| projects: العدد \| 1 \| 2 \|/);
  });

  it('refuses: inside the repository, a non-empty folder, a production machine', async () => {
    let r = await runTool([resolve(__dirname, '../../tmp-final-reconcile')]);
    expect([r.status, r.stderr]).toEqual([2, expect.stringContaining('ممنوع يتكتب جوه المستودع')]);
    r = await runTool([join(dir, 'run1')]);
    expect([r.status, r.stderr]).toEqual([2, expect.stringContaining('مش فاضي')]);
    r = await runTool([join(dir, 'run4')], { ERP_PRODUCTION: '1' });
    expect([r.status, r.stderr]).toEqual([2, expect.stringContaining('متعلّم إنتاج')]);
    expect(existsSync(join(dir, 'run4'))).toBe(false);
  });
});
