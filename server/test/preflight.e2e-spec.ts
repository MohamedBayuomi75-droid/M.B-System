import { execFileSync, spawn } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createTestApp, TestApp } from './app';

/** 13.1 (DEC-0155، H-2) — فحص الجاهزية قبل التشغيل: بيقرا بس، ومابيطبعش أي سر، وبيمسك الإعدادات الناقصة والشهادة الغلط والنسخ الواقفة والمنافذ المكشوفة. كل القيم مصطنعة. */
const TOOL = resolve(__dirname, '../../tools/ops/preflight.js');
const COMPOSE = resolve(__dirname, '../../docker/docker-compose.yml');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const pf = require(TOOL);

const SECRETS = {
  DB_PASSWORD: 'Owner-Synthetic-Pw-91x7Q2',
  DB_APP_PASSWORD: 'App-Synthetic-Pw-55k3Z8',
  JWT_SECRET: 'jwt-synthetic-secret-'.padEnd(52, 'q'),
  TOTP_ENC_KEY: 'ab'.repeat(32),
};

function run(args: string[], env: Record<string, string> = {}): Promise<{ code: number | null; out: string }> {
  return new Promise((res) => {
    const c = spawn(process.execPath, [TOOL, ...args], { env: { ...process.env, ...env } });
    let out = '';
    c.stdout.on('data', (d) => { out += d; });
    c.stderr.on('data', (d) => { out += d; });
    c.on('close', (code) => res({ code, out }));
  });
}

describe('13.1 preflight (production readiness check)', () => {
  let dir: string;
  let t: TestApp;
  let env: Record<string, string>;
  const envText = (e: Record<string, string>) => Object.entries(e).map(([k, v]) => `${k}=${v}`).join('\n');
  const writeStatus = (s: Record<string, unknown>) => writeFileSync(join(dir, 'backup/status/status.json'), JSON.stringify(s));

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'preflight-'));
    execFileSync('bash', [resolve(__dirname, '../../tools/ops/internal-ca.sh'), join(dir, 'certs'), 'erp.test.local', '127.0.0.1'], { stdio: 'ignore' });
    rmSync(join(dir, 'certs/ca/ca.key')); // زي ما الدليل بيقول: مفتاح السلطة مايفضلش على السيرفر
    mkdirSync(join(dir, 'backup/status'), { recursive: true });
    mkdirSync(join(dir, 'offsite'));
    writeFileSync(join(dir, 'backup.key'), 'k'.repeat(44));
    chmodSync(join(dir, 'backup.key'), 0o600);
    env = {
      NODE_ENV: 'production', ...SECRETS, SWAGGER_ENABLED: 'false', COOKIE_SECURE: 'true', ADMIN_INITIAL_PASSWORD: '',
      REQUIRE_2FA_ROLES: 'admin,financeManager', SERVER_NAME: 'erp.test.local', CERT_DIR: join(dir, 'certs'),
      BACKUP_DIR: join(dir, 'backup'), OFFSITE_DIR: join(dir, 'offsite'), BACKUP_KEY_FILE: join(dir, 'backup.key'),
    };
    t = await createTestApp({ SWAGGER_ENABLED: 'false' }, { listen: true });
  });
  afterAll(async () => { await t?.close(); rmSync(dir, { recursive: true, force: true }); });

  it('a correct setup passes end to end (settings, certificate, backups, compose, live server) and prints no secret', async () => {
    writeStatus({ at: new Date().toISOString(), status: 'ok', problems: '' });
    writeFileSync(join(dir, 'good.env'), envText(env));
    writeFileSync(join(dir, 'production'), '');
    const r = await run(['--env', join(dir, 'good.env'), '--compose', COMPOSE, '--base', t.url!, '--json', join(dir, 'out.json'), '--min-free', '0'], { PREFLIGHT_PRODUCTION_MARKER: join(dir, 'production') });
    // المساحة بتتفحص بحد مختلف: الجهاز هنا مش السيرفر
    expect(r.out).not.toContain('❌');
    expect(r.code).toBe(0);
    const j = JSON.parse(readFileSync(join(dir, 'out.json'), 'utf8'));
    expect(j.ok).toBe(true);
    // كل المجالات اتفحصت فعلًا
    for (const id of ['P1', 'S1', 'S2', 'S3', 'S4', 'S5', 'C2', 'C3', 'C4', 'B1', 'B4', 'B5', 'K2', 'K3', 'L1', 'L2', 'L3', 'L4', 'L5']) expect(j.checks.some((c: { id: string; status: string }) => c.id === id && c.status === 'ok')).toBe(true);
    for (const v of Object.values(SECRETS)) { expect(r.out).not.toContain(v); expect(JSON.stringify(j)).not.toContain(v); }
  });

  it('the shipped example settings are refused (placeholders, no TOTP_ENC_KEY, missing dirs)', async () => {
    const r = await run(['--env', resolve(__dirname, '../../docker/.env.example'), '--compose', COMPOSE], { PREFLIGHT_PRODUCTION_MARKER: join(dir, 'no-marker') });
    expect(r.code).toBe(1);
    for (const s of ['[S2]', '[S3]', '[S4]', '[C1]', '[B1]']) expect(r.out).toContain(`❌ ${s}`);
    // من غير علامة الإنتاج: تنبيه بس
    expect(r.out).toContain('⚠️ [P1]');
    // الإعداد الافتراضي الجديد (د-8) بيعدّي
    expect(r.out).toContain('✅ [S5]');
  });

  it('weak or reused secrets, 2FA roles, swagger and cookies are caught', () => {
    const bad = pf.checkEnv({ ...env, DB_APP_PASSWORD: env.DB_PASSWORD, JWT_SECRET: 'short', TOTP_ENC_KEY: 'xyz', REQUIRE_2FA_ROLES: 'admin', SWAGGER_ENABLED: 'true', COOKIE_SECURE: 'false', ADMIN_INITIAL_PASSWORD: 'Initial#1234' });
    const st = (id: string) => bad.filter((c: { id: string }) => c.id === id).map((c: { status: string }) => c.status);
    expect(st('S2')).toContain('fail');
    expect(bad.find((c: { msg: string }) => /لازم يختلفوا/.test(c.msg))).toBeTruthy();
    expect(st('S3')).toEqual(['fail']);
    expect(st('S4')).toEqual(['fail']);
    expect(bad.find((c: { id: string }) => c.id === 'S5').msg).toContain('financeManager');
    expect(st('S6')).toEqual(['fail', 'fail']);
    expect(st('S7')).toEqual(['warn']);
  });

  it('certificate: expired, about to expire, wrong name, CA key left on the server', () => {
    const later = new Date(Date.now() + 900 * 86400000);
    expect(pf.checkCert(env, later).find((c: { id: string }) => c.id === 'C2').status).toBe('fail');
    const soon = new Date(Date.now() + 815 * 86400000);
    expect(pf.checkCert(env, soon).find((c: { id: string }) => c.id === 'C2').status).toBe('warn');
    expect(pf.checkCert({ ...env, SERVER_NAME: 'other.local' }, new Date()).find((c: { id: string }) => c.id === 'C3').status).toBe('fail');
    writeFileSync(join(dir, 'certs/ca/ca.key'), 'x');
    expect(pf.checkCert(env, new Date()).find((c: { id: string }) => c.id === 'C5').status).toBe('warn');
    rmSync(join(dir, 'certs/ca/ca.key'));
  });

  it('backups: stopped check, alert status, readable key, offsite = backup dir', () => {
    writeStatus({ at: new Date(Date.now() - 3 * 3600000).toISOString(), status: 'ok', problems: '' });
    expect(pf.checkBackup(env, new Date()).find((c: { id: string }) => c.id === 'B5').status).toBe('fail');
    writeStatus({ at: new Date().toISOString(), status: 'alert', problems: ' no-offsite-backup;' });
    const b = pf.checkBackup(env, new Date()).find((c: { id: string }) => c.id === 'B5');
    expect([b.status, b.msg]).toEqual(['fail', expect.stringContaining('no-offsite-backup')]);
    chmodSync(join(dir, 'backup.key'), 0o644);
    expect(pf.checkBackup(env, new Date()).find((c: { id: string }) => c.id === 'B4').status).toBe('warn');
    chmodSync(join(dir, 'backup.key'), 0o600);
    expect(pf.checkBackup({ ...env, OFFSITE_DIR: env.BACKUP_DIR }, new Date()).some((c: { id: string; status: string }) => c.id === 'B2' && c.status === 'fail')).toBe(true);
    writeStatus({ at: new Date().toISOString(), status: 'ok', problems: '' });
    // المساحة: أقل من الحد = فشل، وأقل من الضعف = تنبيه (الحد بيتحسب من مساحة الجهاز الفعلية)
    const pct = pf.checkBackup(env, new Date(), 0).find((c: { id: string }) => c.id === 'B3');
    if (pct) {
      const free = Number(/(\d+)%/.exec(pct.msg)![1]);
      expect(pf.checkBackup(env, new Date(), free + 1).find((c: { id: string }) => c.id === 'B3').status).toBe('fail');
      expect(pf.checkBackup(env, new Date(), Math.max(1, Math.ceil((free + 1) / 2))).find((c: { id: string }) => c.id === 'B3').status).toBe('warn');
    }
  });

  it('compose: a published database or server port is refused', () => {
    const real = readFileSync(COMPOSE, 'utf8');
    expect(pf.checkCompose(real).every((c: { status: string }) => c.status === 'ok')).toBe(true);
    const exposed = real.replace('    # مفيش ports: القاعدة مش مكشوفة برّه شبكة Compose', '    ports:\n      - "5432:5432"');
    expect(exposed).not.toBe(real);
    expect(pf.checkCompose(exposed).find((c: { status: string }) => c.status === 'fail').msg).toContain('db');
    // من غير تدوير اللوجات: تنبيه
    const noLog = real.replace(/\n {4}logging: \*default-logging/g, '');
    expect(noLog).not.toBe(real);
    expect(pf.checkCompose(noLog).find((c: { id: string }) => c.id === 'K3')).toMatchObject({ status: 'warn' });
  });

  it('live checks: open swagger, clock skew and a dead server are caught', async () => {
    const skew = await pf.checkLive(t.url!, undefined, new Date(Date.now() + 10 * 60000));
    expect(skew.find((c: { id: string }) => c.id === 'L4').status).toBe('fail');
    const dead = await pf.checkLive('http://127.0.0.1:9', undefined, new Date());
    expect(dead.map((c: { id: string; status: string }) => [c.id, c.status])).toEqual([['L1', 'fail']]);
  });
});
