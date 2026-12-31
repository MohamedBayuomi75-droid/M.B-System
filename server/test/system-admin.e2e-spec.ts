import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from 'pg';
import { DataSource } from 'typeorm';
import { buildDataSourceOptions } from '../src/database/typeorm-options';
import { adminToken, bearer, createTestApp, login, newUser, TestApp } from './app';
import { createTempDb } from './db';

/** المرحلة 2 من مراجعة الإعدادات: الجلسات، ومسارات الاعتماد، وحالة النظام، والنسخة اليدوية */
const { run: restore } = require('../../tools/ops/restore-backup-file.js') as { run: (o: Record<string, unknown>) => Promise<{ rows: number; tables: number }> };
type R = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const PW = 'ملف-النسخة-التجريبي-2027';
const plainPw = 'Data#User#2026';

describe('settings review: sessions, approval paths, system status and backup', () => {
  let t: TestApp, admin: string, dir: string;
  let boss: { id: string; token: string }, plain: { id: string; token: string };
  const get = (p: string, tok = admin) => t.http().get(p).set(bearer(tok));
  let n = 0;
  const post = (p: string, b: object = {}, tok = admin) => t.http().post(p).set(bearer(tok)).set('Idempotency-Key', `sy-test-key-${++n}`).send(b);
  const put = (p: string, b: object, tok = admin) => t.http().put(p).set(bearer(tok)).send(b);

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'mb-backup-'));
    t = await createTestApp();
    admin = await adminToken(t);
    boss = await newUser(t, admin, 'sy_boss', 'hr', { manageUsers: true });
    plain = await newUser(t, admin, 'sy_plain', 'viewer');
  });
  afterAll(async () => { await t.close(); rmSync(dir, { recursive: true, force: true }); });

  describe('sessions', () => {
    it('403 for whoever cannot manage users; the list marks my own session', async () => {
      expect((await get('/api/users/sessions', plain.token)).status).toBe(403);
      expect((await post('/api/users/sessions/not-a-uuid/revoke', {}, plain.token)).status).toBe(403);
      const rows = (await get('/api/users/sessions')).body as R[];
      expect(rows.filter((r) => r.current)).toHaveLength(1);
      expect(rows.find((r) => r.userId === plain.id)).toMatchObject({ username: 'sy_plain', canRevoke: true });
      expect(JSON.stringify(rows)).not.toMatch(/token/i);
    });
    it('ending one session stops it at once and leaves the other sessions of the user', async () => {
      const a = await login(t, 'sy_plain', plainPw), b = await login(t, 'sy_plain', plainPw);
      const mine = ((await get('/api/users/sessions')).body as R[]).filter((r) => r.userId === plain.id);
      const newest = mine[0];
      expect((await post(`/api/users/sessions/${newest.id}/revoke`)).status).toBe(204);
      expect([(await get('/api/me', a.token)).status, (await get('/api/me', b.token)).status]).toEqual([200, 401]);
      expect((await post(`/api/users/sessions/${newest.id}/revoke`)).status).toBe(404);
      const [log] = await t.ds.query(`SELECT details FROM audit_log WHERE action = 'users.session_revoke' ORDER BY id DESC LIMIT 1`);
      expect(log.details.target).toBe('sy_plain');
    });
    it('a delegated user manager cannot end the session of the system admin', async () => {
      const rows = (await get('/api/users/sessions', boss.token)).body as R[], top = rows.find((r) => r.role === 'admin')!;
      expect(top.canRevoke).toBe(false);
      expect((await post(`/api/users/sessions/${top.id}/revoke`, {}, boss.token)).status).toBe(403);
      expect((await get('/api/me')).status).toBe(200);
    });
    it('logging out of every device ends all my sessions, and only mine', async () => {
      const a = await login(t, 'sy_plain', plainPw), b = await login(t, 'sy_plain', plainPw);
      expect((await post('/api/auth/logout-all', {}, a.token)).status).toBe(204);
      expect([(await get('/api/me', a.token)).status, (await get('/api/me', b.token)).status, (await get('/api/me')).status]).toEqual([401, 401, 200]);
    });
    it('the users list says who has two-step verification on', async () => {
      expect(((await get('/api/users')).body as R[]).every((u) => u.twoFactorEnabled === false)).toBe(true);
    });
  });

  describe('approval paths', () => {
    const P = '/api/v1/approvals/config/paths';
    const levels = (...ids: string[]) => [{ mode: 'ANY', approvers: ids.map((ref) => ({ type: 'USER', ref })) }];
    it('403 before 400: reading needs user management, saving needs the system admin', async () => {
      const outsider = (await login(t, 'sy_plain', plainPw)).token;
      expect((await get(P, outsider)).status).toBe(403);
      expect((await put(`${P}/gl-journal`, { levels: 'x' }, boss.token)).status).toBe(403);
      expect((await post('/api/v1/approvals/config/workflows', {}, boss.token)).status).toBe(403);
      expect((await put(`${P}/gl-journal`, { levels: 'x' })).status).toBe(400);
      expect((await put(`${P}/no-such`, { levels: levels(boss.id) })).status).toBe(404);
    });
    it('shows the eight types, warns while a type has no path, and saves a new version', async () => {
      const before = (await get(P)).body as R;
      expect(before.paths.map((p: R) => p.code)).toHaveLength(8);
      expect(before.paths.every((p: R) => p.warnings[0].code === 'NO_PATH')).toBe(true);
      for (const p of before.paths as R[]) expect((await put(`${P}/${p.code}`, { levels: levels(boss.id, plain.id) })).status).toBe(200);
      const after = (await get(P)).body as R;
      expect(after.paths.every((p: R) => p.defined && p.workflows.length === 1 && p.warnings.length === 0)).toBe(true);
    });
    it('refuses an exception where separation of duties is mandatory, and flags it where it is allowed', async () => {
      const off = { levels: levels(boss.id, plain.id), allowSelfApproval: true, sodExceptionRef: 'قرار إدارة 1' };
      expect((await put(`${P}/gl-journal`, off)).body.code).toBe('SOD_MANDATORY');
      expect((await put(`${P}/person-change`, { ...off, sodExceptionRef: undefined })).body.code).toBe('SOD_EXCEPTION_REF_REQUIRED');
      expect((await put(`${P}/person-change`, off)).status).toBe(200);
      const p = ((await get(P)).body.paths as R[]).find((x) => x.code === 'person-change')!;
      expect(p.warnings.map((w: R) => w.code)).toEqual(['SOD_OFF']);
      expect((await put(`${P}/person-change`, { levels: levels(boss.id, plain.id) })).status).toBe(200);
    });
    it('reports the amounts left without a path, and a path with one approver', async () => {
      expect((await put(`${P}/client-certificate`, { amountTo: '1000', levels: levels(boss.id) })).status).toBe(200);
      const p = ((await get(P)).body.paths as R[]).find((x) => x.code === 'client-certificate')!;
      expect(p.warnings).toEqual([{ code: 'RANGE_GAP', from: '1000.000001', to: null }, { code: 'SINGLE_APPROVER' }]);
      expect((await put(`${P}/stock-adjustment`, { amountTo: '5', levels: levels(boss.id) })).body.code).toBe('NO_AMOUNT_RANGE');
    });
  });

  describe('system status', () => {
    it('403 without user management; constants come from accounting and numbering lists every counter', async () => {
      const outsider = (await login(t, 'sy_plain', plainPw)).token;
      expect((await get('/api/v1/system/status', outsider)).status).toBe(403);
      await post('/api/v1/gl/accounts/load-template');
      expect((await post('/api/v1/gl/fiscal-years', { year: 2027 })).status).toBe(201);
      await t.ds.query(`INSERT INTO docs (key, data) VALUES ('clients.settings', '{"customerPrefix":"ع-"}') ON CONFLICT (key) DO UPDATE SET data = EXCLUDED.data`);
      await t.ds.query(`INSERT INTO document_counters (scope, last_value) VALUES ('gl.journal.2027', 2), ('odd-one', 0)`);
      await t.ds.query(`INSERT INTO document_numbers (scope, number, document_type, document_id) VALUES ('gl.journal.2027', 1, 'gl-journal', 'x1')`);
      const s = (await get('/api/v1/system/status')).body as R;
      expect(s.constants).toMatchObject({ currency: 'ج.م', openingDate: null, fiscalYear: { year: 2027, periods: 12, closedPeriods: 0 } });
      expect(s.backup).toMatchObject({ automatic: false, manual: null });
      const series = (l: string) => s.numbering.series.find((x: R) => x.label === l);
      expect(series('العملاء').example).toBe('ع-0001');
      expect(series('القيود اليومية')).toMatchObject({ pattern: 'JV-YYYY-#####', gapless: true, counters: [{ year: '2027', last: 2 }] });
      expect(s.numbering.other).toEqual([{ scope: 'odd-one', last: 0 }]);
      expect((await get('/api/v1/system/numbering/audit')).body).toMatchObject({ gaps: 1, rows: expect.arrayContaining([expect.objectContaining({ label: 'القيود اليومية', missing: [2] })]) });
    });
    it('reads the automatic backup state from the status file only', async () => {
      const f = join(dir, 'status.json');
      writeFileSync(f, JSON.stringify({ at: new Date().toISOString(), status: 'ok', lastFull: '20261230T010000Z.tar.gz', lastRestoreTest: '2026-12-20T02:00:00Z', problems: '' }));
      process.env.BACKUP_STATUS_FILE = f;
      try {
        expect((await get('/api/v1/system/status')).body.backup).toMatchObject({ automatic: true, state: 'ok', lastFull: '2026-12-30T01:00:00Z', lastRestoreTest: '2026-12-20T02:00:00Z' });
        rmSync(f);
        expect((await get('/api/v1/system/status')).body.backup).toMatchObject({ state: 'alert', problems: ['ملف حالة النسخ مش موجود (حاوية النسخ شغالة؟)'] });
      } finally { delete process.env.BACKUP_STATUS_FILE; }
    });
  });

  describe('backup now', () => {
    const download = (tok = admin, body: object = { password: PW }) => post('/api/v1/system/backup', body, tok).buffer(true).parse((res, cb) => { const c: Buffer[] = []; res.on('data', (d: Buffer) => c.push(d)); res.on('end', () => cb(null, Buffer.concat(c))); });
    it('is for the system admin only, before the body is looked at', async () => {
      expect((await post('/api/v1/system/backup', {}, boss.token)).status).toBe(403);
      expect((await post('/api/v1/system/backup', { password: 'short' })).status).toBe(400);
    });
    it('downloads an encrypted copy that restores into a new database row for row', async () => {
      const bytes = Buffer.from([0, 1, 2, 10, 13, 34, 92, 255]);
      await t.ds.query(`INSERT INTO records (collection, id, data) VALUES ('projects', 'bk1', $1)`, [JSON.stringify({ name: 'مشروع "تجريبي"\\ سطر\nتاني', budget: '1234.567891' })]);
      await t.ds.query(`INSERT INTO attachments (id, owner_collection, owner_id, filename, mime, size_bytes, sha256, content) VALUES (gen_random_uuid(), 'projects', 'bk1', 'ملف.bin', 'application/octet-stream', $2, repeat('a', 64), $1)`, [bytes, bytes.length]);
      const r = await download();
      expect(r.status).toBe(200);
      expect(r.headers['content-disposition']).toMatch(/M\.B-System-\d{4}-\d{2}-\d{2}-\d{2}-\d{2}\.mbbak/);
      const body = r.body as Buffer, file = join(dir, 'a.mbbak');
      expect(body.includes(Buffer.from('sy_plain'))).toBe(false);
      writeFileSync(file, body);
      await new Promise((ok) => setTimeout(ok, 200));
      const [log] = await t.ds.query(`SELECT details, username FROM audit_log WHERE action = 'backup.download' ORDER BY id DESC LIMIT 1`);
      expect(JSON.stringify(log)).not.toContain(PW);
      expect((await get('/api/v1/system/status')).body.backup.manual).toMatchObject({ by: 'admin', rows: log.details.rows });

      const log0 = () => undefined;
      await expect(restore({ file, password: 'كلمة مرور غلط خالص', check: true, log: log0 })).rejects.toThrow('كلمة المرور غلط');
      writeFileSync(join(dir, 'cut.mbbak'), body.subarray(0, body.length - 40));
      await expect(restore({ file: join(dir, 'cut.mbbak'), password: PW, check: true, log: log0 })).rejects.toThrow('ناقص');
      await expect(restore({ file, password: PW, db: t.dbUrl, log: log0 })).rejects.toThrow('قاعدة جديدة');

      const target = await createTempDb();
      try {
        const ds = new DataSource({ ...buildDataSourceOptions({ DATABASE_URL: target.url } as never), migrationsRun: false } as never);
        await ds.initialize(); await ds.runMigrations(); await ds.destroy();
        const res = await restore({ file, password: PW, db: target.url, log: log0 });
        expect(res.rows).toBe(log.details.rows);
        const a = new Client({ connectionString: t.dbUrl }), b = new Client({ connectionString: target.url });
        await a.connect(); await b.connect();
        try {
          for (const tb of ['users', 'records', 'docs', 'attachments', 'approval_workflows', 'gl_accounts', 'fiscal_periods', 'document_numbers']) {
            const sum = `SELECT count(*)::int AS n, md5(coalesce(string_agg(x::text, '|' ORDER BY x::text), '')) AS h FROM ${tb} x`;
            expect([tb, (await b.query(sum)).rows[0]]).toEqual([tb, (await a.query(sum)).rows[0]]);
          }
          expect((await b.query('SELECT count(*)::int AS n FROM sessions')).rows[0].n).toBe(0);
          expect((await b.query('SELECT content FROM attachments')).rows[0].content.equals(bytes)).toBe(true);
          // العدّاد رجع لمكانه: السجل الجديد بياخد رقم بعد آخر رقم في النسخة
          await b.query(`INSERT INTO audit_log (action) VALUES ('after.restore')`);
        } finally { await a.end(); await b.end(); }
      } finally { await target.drop(); }
    }, 240_000);
  });
});
