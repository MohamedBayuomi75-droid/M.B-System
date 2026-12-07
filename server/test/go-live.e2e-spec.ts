import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { adminToken, createTestApp, sync, TestApp } from './app';

/**
 * 13.4 (DEC-0155): سكربت يوم التشغيل على قاعدة مؤقتة ببيانات مصطنعة — التسلسل، والوقوف عند أي فرق (ق-4)،
 * والرجوع قبل الفتح، ورفض الرجوع بعد الفتح. أمر النقل الحقيقي (server/dist/cli/cutover.js) بيتنادى للـ 13 موديول.
 */
const TOOL = resolve(__dirname, '../../tools/ops/go-live.js');
const CUTOVER = `${process.execPath} ${resolve(__dirname, '../dist/cli/cutover.js')}`;
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { countCollections, diffCounts, sameReconcile, ORDER } = require(TOOL);

jest.setTimeout(600_000);

describe('13.4 go-live script', () => {
  let t: TestApp;
  let admin: string;
  let dir: string;
  let state: string;
  const up = (collection: string, id: string, set: Record<string, unknown>, baseRev = 0) => ({ collection, id, op: 'upsert', baseRev, set: { id, ...set } });
  const DESKTOP = {
    projects: [{ id: 'gp1', name: 'مشروع تشغيل 1', code: 'GL-1', status: 'active' }, { id: 'gp2', name: 'مشروع تشغيل 2', code: 'GL-2', status: 'active' }],
    workers: [{ id: 'gw1', name: 'عامل تشغيل', projectId: 'gp1' }],
    costs: [{ id: 'gc1', personKind: 'worker', personId: 'gw1', date: '2026-03-03', amount: 130, item: 'خامات', projectId: 'gp1' }],
  };
  const run = (argv: string[]) => new Promise<{ code: number | null; out: string }>((res) => {
    const c = spawn(process.execPath, [TOOL, ...argv, '--state', state, '--cutover', CUTOVER], { env: { ...process.env, MB_URL: t.url!, MB_TOKEN: admin } });
    let out = '';
    c.stdout.on('data', (d) => { out += d; }); c.stderr.on('data', (d) => { out += d; });
    c.on('close', (code) => res({ code, out }));
  });
  const file = (name: string, body: string) => { const p = join(dir, name); writeFileSync(p, body); return p; };
  const st = () => JSON.parse(readFileSync(join(state, 'go-live-state.json'), 'utf8'));
  const cutRows = async () => Number((await t.ds.query(`SELECT count(*) c FROM module_cutover`))[0].c);
  let tracker: string;
  let backup: string[];

  beforeAll(async () => {
    t = await createTestApp({ REQUIRE_2FA_ROLES: 'financeManager' }, { listen: true });
    admin = await adminToken(t);
    const changes = Object.entries(DESKTOP).flatMap(([c, rows]) => rows.map((r) => up(c, r.id, r)));
    expect((await sync(t, admin, { changes })).status).toBe(200);
    dir = mkdtempSync(join(tmpdir(), 'golive-'));
    state = join(dir, 'state');
    const gates = (s: string) => ['G-5', 'G-6', 'G-8'].map((g) => `| ${g} | بند | أداة | المستخدم | ${s} | |`).join('\n');
    file('tracker-open.md', `# x\n${gates('⏳')}\n`);
    tracker = file('tracker.md', `# x\n${gates('✅')}\n`);
    const log = file('backup-log.jsonl', `${JSON.stringify({ at: '2026-12-10T01:00:00Z', kind: 'base', status: 'ok' })}\n${JSON.stringify({ at: '2026-12-10T01:30:00Z', kind: 'restore-test', status: 'ok' })}\n`);
    backup = ['--backup-log', log, '--confirm-backup', '2026-12-10T01:00:00Z', '--by', 'go-live-test'];
  });
  afterAll(async () => { rmSync(dir, { recursive: true, force: true }); await t?.close(); });

  it('helpers: counting the desktop file by the server catalog, diffs, reconcile comparison', () => {
    const cat = { projects: 'collection', workers: 'collection', users: 'collection', settings: 'doc', 'ledger.suppliers': 'collection' };
    expect(countCollections({ projects: [{ id: 1 }, { id: '1' }, { id: 2 }, { x: 1 }], users: [{ id: 'u' }], ledger: { suppliers: [{ id: 's' }] }, settings: {} }, cat))
      .toEqual({ projects: 2, workers: 0, 'ledger.suppliers': 1 });
    expect(diffCounts({ a: 1, b: 2 }, { a: 1, b: 3, c: 1 })).toEqual([{ collection: 'b', desktop: 2, database: 3 }, { collection: 'c', desktop: 0, database: 1 }]);
    const r = (src: string, content = 'x') => ({ collections: [{ collection: 'c', source: src, count: 1, content, order: 'o' }], others: { count: 2, content: 'y' } });
    expect(sameReconcile(r('records'), r('table'))).toBe(true);
    expect(sameReconcile(r('records'), r('table', 'z'))).toBe(false);
    expect(ORDER).toHaveLength(13);
  });

  it('refuses a state folder inside the repo and an unknown stage; each stage needs the one before', async () => {
    const inRepo = await new Promise<number | null>((res) => spawn(process.execPath, [TOOL, 'status', '--state', resolve(__dirname, '../tmp-golive')]).on('close', res));
    expect(inRepo).toBe(2);
    expect((await run(['launch'])).code).toBe(2);
    const b = await run(['baseline', '--desktop', file('d.json', JSON.stringify(DESKTOP))]);
    expect(b.code).toBe(1);
    expect(b.out).toContain('شغّل check الأول');
  });

  it('check: gates G-5/G-6/G-8 must be closed in the tracker, and 2FA must be mandatory', async () => {
    const r = await run(['check', '--skip-preflight', '--tracker', join(dir, 'tracker-open.md')]);
    expect(r.code).toBe(1);
    expect(r.out).toContain('❌ G-5');
    expect(r.out).toContain('2FA إجباري لـ: financeManager');
    const ok = await run(['check', '--skip-preflight', '--tracker', tracker]);
    expect(ok.out).toContain('✅ G-8');
    expect(ok.code).toBe(0);
    expect((await run(['check', '--tracker', tracker])).code).toBe(2); // من غير --preflight-env
  });

  it('baseline: desktop file vs database counts — a difference stops it (ق-4)', async () => {
    const extra = { ...DESKTOP, workers: [...DESKTOP.workers, { id: 'gw-missing', name: 'مش مرفوع' }] };
    const bad = await run(['baseline', '--desktop', file('desktop-bad.json', JSON.stringify(extra))]);
    expect(bad.code).toBe(1);
    expect(bad.out).toContain('❌ workers: الملف 2 · القاعدة 1');
    expect((await run(['dry-run'])).out).toContain('شغّل baseline الأول');
    const ok = await run(['baseline', '--desktop', file('desktop.json', JSON.stringify(DESKTOP))]);
    expect(ok.out).toContain('✅ ملف ↔ قاعدة');
    expect(ok.code).toBe(0);
    expect(st().desktopCounts).toMatchObject({ projects: 2, workers: 1, costs: 1 });
  });

  it('dry-run: all 13 modules twice, same result, nothing saved', async () => {
    const r = await run(['dry-run']);
    expect(r.code).toBe(0);
    for (const m of ORDER) expect(r.out).toContain(`✅ ${m}`);
    expect(await cutRows()).toBe(0);
  });

  it('execute: any change after the baseline stops at the first module (its check covers every other collection too); rollback before open', async () => {
    expect((await run(['execute'])).code).toBe(2); // بوابة النسخة
    const [{ rev }] = await t.ds.query(`SELECT rev FROM records WHERE collection = 'workers' AND id = 'gw1'`);
    expect((await sync(t, admin, { changes: [up('workers', 'gw1', { name: 'عامل اتعدّل بعد R0' }, Number(rev))] })).status).toBe(200);
    const r = await run(['execute', ...backup]);
    expect(r.code).toBe(1);
    expect(r.out).toContain('فرق في مطابقة parties');
    expect(r.out).not.toContain('warehouses');
    expect(st().executed).toEqual(['parties']);
    expect(await cutRows()).toBeGreaterThan(0);
    // الرجوع (قبل الفتح): واللي اتنقل لسه مختلف عن R0 بسبب التعديل
    const rb = await run(['rollback', ...backup]);
    expect(rb.out).toContain('↩ parties');
    expect(rb.out).toContain('ماعدا: parties');
    expect(rb.code).toBe(1);
    expect(st().executed).toEqual([]);
    expect(await cutRows()).toBe(0);
  });

  it('full run: baseline → dry-run → execute (13 in order) → verify → open; after open rollback and execute are refused', async () => {
    const b = await run(['baseline', '--desktop', join(dir, 'desktop.json')]);
    expect(b.out).toContain('✅ R0');
    expect(b.code).toBe(0);
    expect((await run(['dry-run'])).code).toBe(0);
    expect((await run(['open', '--by', 'x', '--yes'])).out).toContain('شغّل verify الأول');
    const e = await run(['execute', ...backup]);
    expect(e.code).toBe(0);
    expect(st().executed).toEqual(ORDER);
    const order = ORDER.map((m: string) => e.out.indexOf(`✅ ${m}`));
    expect(order.every((i: number, k: number) => i > 0 && (k === 0 || i > order[k - 1]))).toBe(true);
    expect((await run(['execute', ...backup])).out).toContain('↷ parties: اتنقل قبل كده');

    const v = await run(['verify']);
    expect(v.code).toBe(0);
    expect(v.out).toContain('✅ التحقق');
    const noYes = await run(['open', '--by', 'go-live-test']);
    expect(noYes.code).toBe(1);
    expect(noYes.out).toContain('--yes');
    const o = await run(['open', '--by', 'go-live-test', '--yes']);
    expect(o.code).toBe(0);
    expect(st().openedAt).toBeTruthy();

    for (const stage of [['rollback', ...backup], ['execute', ...backup], ['baseline', '--desktop', join(dir, 'desktop.json')], ['check', '--skip-preflight', '--tracker', tracker]]) {
      const r = await run(stage);
      expect(r.code).toBe(1);
      expect(r.out).toContain('DEC-0155');
    }
    expect(await cutRows()).toBeGreaterThan(0); // مااتلمسش

    // التقارير: أعداد وبصمات بس، مفيش قيم من البيانات
    const all = ['go-live-state.json', 'go-live-log.jsonl', 'GO_LIVE_SUMMARY.md', 'R0.json', 'R1.json'].map((f) => { expect(existsSync(join(state, f))).toBe(true); return readFileSync(join(state, f), 'utf8'); }).join('\n');
    for (const v2 of ['مشروع تشغيل', 'عامل تشغيل', 'خامات', 'GL-1']) expect(all).not.toContain(v2);
    expect(all).toContain('| open | ✅ |');
  });
});
