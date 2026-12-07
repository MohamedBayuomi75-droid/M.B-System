import { spawn } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { adminToken, bearer, createTestApp, login, newUser, sync, TestApp } from './app';

/** 13.3 (DEC-0155): أداة تجهيز الحسابات من قايمة — تجربة افتراضيًا، والتنفيذ بالـ API، وكلمات سر مؤقتة في ملف 600 برّه المستودع. كل البيانات مصطنعة. */
const TOOL = resolve(__dirname, '../../tools/ops/provision-users.js');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { parseCsv, plan, tempPassword } = require(TOOL) as {
  parseCsv: (s: string) => string[][];
  plan: (s: string, ctx: { roles: string[]; users: { username: string }[]; projects: { id: string; code?: string; name?: string }[] }) => any;
  tempPassword: () => string;
};

describe('13.3 provision-users tool', () => {
  let t: TestApp;
  let admin: string;
  let dir: string;
  const run = (argv: string[], env: Record<string, string> = {}) => new Promise<{ code: number | null; out: string }>((res) => {
    const c = spawn(process.execPath, [TOOL, ...argv], { env: { ...process.env, MB_URL: t.url!, MB_TOKEN: admin, ...env } });
    let out = '';
    c.stdout.on('data', (d) => { out += d; }); c.stderr.on('data', (d) => { out += d; });
    c.on('close', (code) => res({ code, out }));
  });
  const csv = (name: string, body: string) => { const p = join(dir, name); writeFileSync(p, body); return p; };
  const userCount = async () => Number((await t.ds.query(`SELECT count(*) c FROM "users"`))[0].c);

  beforeAll(async () => {
    t = await createTestApp({}, { listen: true });
    admin = await adminToken(t);
    const up = (id: string, set: Record<string, unknown>) => ({ collection: 'projects', id, op: 'upsert', baseRev: 0, set: { id, ...set } });
    expect((await sync(t, admin, { changes: [up('prov-p1', { name: 'مشروع تجربة أ', code: 'PV-001' }), up('prov-p2', { name: 'مشروع تجربة ب', code: 'PV-002' })] })).status).toBe(200);
    dir = mkdtempSync(join(tmpdir(), 'provision-'));
  });
  afterAll(async () => { rmSync(dir, { recursive: true, force: true }); await t?.close(); });

  it('CSV parsing and temp passwords', () => {
    expect(parseCsv('﻿a,b\r\n"x, y","q""z"\n\n,\n')).toEqual([['a', 'b'], ['x, y', 'q"z']]);
    const pws = new Set(Array.from({ length: 50 }, () => tempPassword()));
    expect(pws.size).toBe(50);
    for (const p of pws) { expect(p).toHaveLength(16); expect(p).toMatch(/[#@%+=!]/); expect(p).toMatch(/[2-9]/); expect(p).not.toMatch(/[O0Il1]/); }
  });

  it('plan: every bad row gets its reason; existing users are left alone (ق-3)', () => {
    const p = plan([
      'Username,Name,Role,Projects',
      'fm.one,مدير مالي,financeManager,',
      'pm.one,مدير مشروع,projectManager,PV-001|مشروع تجربة ب|PV-001',
      'Admin,موجود,admin,',
      'bad role,اسم,wizard,',
      'FM.ONE,مكرر,viewer,',
      'pm.two,بدون نطاق,projectManager,',
      'sq.one,نطاق غلط,safetyQuality,PV-999',
      'cu.one,مخصص,custom,',
      'hr.one,موارد,hr,PV-001',
    ].join('\n'), { roles: ['admin', 'viewer', 'hr', 'financeManager', 'projectManager', 'safetyQuality', 'custom'], users: [{ username: 'admin' }], projects: [{ id: 'prov-p1', code: 'PV-001', name: 'مشروع تجربة أ' }, { id: 'prov-p2', code: 'PV-002', name: 'مشروع تجربة ب' }] });
    const by = (u: string) => p.rows.find((r: { username: string }) => r.username === u);
    expect(by('fm.one')).toMatchObject({ status: 'create', projectScope: null });
    expect(by('pm.one')).toMatchObject({ status: 'create', projectScope: ['prov-p1', 'prov-p2'] });
    expect(by('Admin').status).toBe('exists');
    expect(by('bad role').reasons.join()).toMatch(/اسم المستخدم.*|دور مش موجود/);
    expect(by('bad role').reasons).toHaveLength(2);
    expect(by('FM.ONE').reasons[0]).toContain('مكرر مع السطر 2');
    expect(by('pm.two').reasons[0]).toContain('لازمه مشروع');
    expect(by('sq.one').reasons[0]).toContain('مشروع مش موجود: PV-999');
    expect(by('cu.one').reasons[0]).toContain('custom');
    expect(by('hr.one').reasons[0]).toContain('عمود projects');
    expect(p.totals).toEqual({ create: 2, exists: 1, error: 6 });
    expect(p.byRole).toEqual({ financeManager: { create: 1, exists: 0 }, projectManager: { create: 1, exists: 0 }, admin: { create: 0, exists: 1 } });
    expect(plan('name,role\nx,viewer', { roles: ['viewer'], users: [], projects: [] }).error).toContain('username');
  });

  it('refuses paths inside the repo, a missing --out, and a non-admin token', async () => {
    const ok = csv('ok.csv', 'username,name,role,projects\nprov.viewer,مشاهد,viewer,\n');
    expect((await run([resolve(__dirname, 'users.csv')])).code).toBe(2);
    expect((await run([ok, '--execute'])).code).toBe(2);
    expect((await run([ok, '--execute', '--out', resolve(__dirname, '../tmp-pw')])).code).toBe(2);
    const v = await newUser(t, admin, 'prov_hr', 'hr');
    const r = await run([ok], { MB_TOKEN: v.token });
    expect(r.code).toBe(2);
    expect(r.out).toContain('مش لمدير النظام');
    expect((await run([ok], { MB_TOKEN: 'bad' })).out).toContain('التوكن');
  });

  it('dry-run (default) saves nothing; --execute refuses while any row is wrong', async () => {
    const before = await userCount();
    const bad = csv('bad.csv', 'username,name,role,projects\nprov.a,أ,viewer,\nprov.b,ب,wizard,\n');
    const d = await run([bad]);
    expect(d.code).toBe(1);
    expect(d.out).toContain('تجربة');
    expect(d.out).toContain('دور مش موجود: wizard');
    const x = await run([bad, '--execute', '--out', join(dir, 'out-bad')]);
    expect(x.code).toBe(1);
    expect(x.out).toContain('مفيش تنفيذ');
    const good = await run([csv('good.csv', 'username,name,role,projects\nprov.a,أ,viewer,\n')]);
    expect(good.code).toBe(0);
    expect(good.out).toContain('هيتعمل 1');
    expect(await userCount()).toBe(before);
  });

  it('--execute creates the accounts via the API with forced password change, writes passwords only to a 600 file, and is safe to re-run', async () => {
    const list = csv('users.csv', [
      'username,name,role,projects',
      'prov.fm,مدير مالي تجريبي,financeManager,',
      'prov.pm,مدير مشروع تجريبي,projectManager,PV-002',
      'admin,الأدمن,admin,',
    ].join('\n'));
    const out = join(dir, 'secret');
    const r = await run([list, '--execute', '--out', out]);
    expect(r.code).toBe(0);
    expect(r.out).toContain('اتعمل 2، فشل 0');
    expect(r.out).toContain('امسح الملف');
    const files = readdirSync(out);
    expect(files).toHaveLength(1);
    const pwFile = join(out, files[0]);
    expect(statSync(pwFile).mode & 0o777).toBe(0o600);
    const rows = readFileSync(pwFile, 'utf8').replace(/^﻿/, '').trim().split('\n').slice(1).map((l) => l.split(',').map((c) => c.replace(/^"|"$/g, '')));
    expect(rows.map((x) => x[0])).toEqual(['prov.fm', 'prov.pm']);
    for (const [, , , pw] of rows) expect(r.out).not.toContain(pw); // ممنوع على الشاشة

    const users: any[] = await t.ds.query(`SELECT username, role, must_change_password m, project_scope s FROM "users" WHERE username LIKE 'prov.%' ORDER BY username`);
    expect(users).toEqual([
      { username: 'prov.fm', role: 'financeManager', m: true, s: null },
      { username: 'prov.pm', role: 'projectManager', m: true, s: ['prov-p2'] },
    ]);
    const audit: any[] = await t.ds.query(`SELECT details FROM "audit_log" WHERE "action" = 'users.create' AND details->>'username' LIKE 'prov.%'`);
    expect(audit).toHaveLength(2);
    // الدخول بالكلمة المؤقتة شغال، وبيتقفل لحد ما يغيّرها
    const fm = await login(t, 'prov.fm', rows[0][3]);
    expect(fm.res.status).toBe(200);
    expect(fm.res.body.user.mustChangePassword).toBe(true);
    const blocked = await t.http().get('/api/v1/projects').set(bearer(fm.token));
    expect([blocked.status, blocked.body.code]).toEqual([403, 'PASSWORD_CHANGE_REQUIRED']);

    // التشغيل التاني: كله «موجود»، ومفيش ملف جديد
    const again = await run([list, '--execute', '--out', out]);
    expect(again.code).toBe(0);
    expect(again.out).toContain('كله موجود');
    expect(readdirSync(out)).toHaveLength(1);
  });
});
