import { mkdtempSync, rmSync, writeFileSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { adminToken, bearer, createTestApp, newUser, TestApp } from './app';
import { BackupAlertService, evaluateBackupStatus } from '../src/notifications/backup-alert.service';

/** D-0005 — إشعار داخلي للأدمن لما النسخ الاحتياطي يفشل (من status.json اللي بيكتبه check.sh). كل البيانات مصطنعة. */
describe('D-0005 backup failure alert', () => {
  const NOW = new Date('2026-12-06T10:00:00Z');
  const ago = (min: number) => new Date(NOW.getTime() - min * 60_000).toISOString().replace(/\.\d+Z$/, 'Z');
  const status = (s: 'ok' | 'alert', problems = '', atMin = 10) => JSON.stringify({ at: ago(atMin), status: s, lastFull: '20261206T013000Z.tar.gz', walSecondsSinceArchived: '60', problems });

  describe('evaluateBackupStatus', () => {
    it('ok, alert, missing, unreadable, stale', () => {
      expect(evaluateBackupStatus(status('ok'), NOW, 120)).toMatchObject({ state: 'ok', codes: [] });
      expect(evaluateBackupStatus(status('alert', ' offsite-failed; full-backup-age=30h;'), NOW, 120)).toMatchObject({ state: 'alert', codes: ['full-backup-age', 'offsite-failed'], problems: ['offsite-failed', 'full-backup-age=30h'] });
      expect(evaluateBackupStatus(null, NOW, 120)).toMatchObject({ state: 'alert', codes: ['status-missing'] });
      expect(evaluateBackupStatus('{"at":', NOW, 120).codes).toEqual(['status-unreadable']);
      expect(evaluateBackupStatus(JSON.stringify({ at: 'x', status: 'ok' }), NOW, 120).codes).toEqual(['status-unreadable']);
      expect(evaluateBackupStatus(JSON.stringify({ at: ago(1), status: 'weird' }), NOW, 120).codes).toEqual(['status-unreadable']);
      // الفحص بيشتغل كل ساعة: ساعتين بالظبط لسه تمام، وبعدها «وقف»
      expect(evaluateBackupStatus(status('ok', '', 120), NOW, 120).state).toBe('ok');
      expect(evaluateBackupStatus(status('ok', '', 185), NOW, 120)).toMatchObject({ state: 'alert', codes: ['check-stale'], problems: ['check-stale=3h'] });
      expect(evaluateBackupStatus(status('alert', ''), NOW, 120).codes).toEqual(['unknown']);
    });
  });

  describe('notifications', () => {
    let t: TestApp;
    let admin: string;
    let svc: BackupAlertService;
    let dir: string;
    let file: string;
    const ids: Record<string, string> = {};
    const at = (min: number) => new Date(NOW.getTime() + min * 60_000);
    const write = (s: string) => writeFileSync(file, s);
    const backupNotes = () => t.ds.query(`SELECT u.username, n.kind, n.title, n.body, n.entity_id AS fp FROM notifications n JOIN users u ON u.id = n.user_id WHERE n.entity = 'backup' ORDER BY n.id`);

    beforeAll(async () => {
      t = await createTestApp();
      admin = await adminToken(t);
      ids.admin2 = (await newUser(t, admin, 'admin2', 'admin')).id;
      ids.viewer = (await newUser(t, admin, 'viewer1', 'viewer')).id;
      ids.off = (await newUser(t, admin, 'admin-off', 'admin')).id;
      await t.ds.query(`UPDATE users SET active = false WHERE id = $1`, [ids.off]);
      svc = t.app.get(BackupAlertService);
      dir = mkdtempSync(join(tmpdir(), 'backup-alert-'));
      file = join(dir, 'status.json');
    });
    afterAll(async () => { rmSync(dir, { recursive: true, force: true }); await t?.close(); });

    it('disabled without BACKUP_STATUS_FILE (dev/test), no timer', () => {
      expect(svc.file).toBe('');
    });

    it('ok status sends nothing', async () => {
      write(status('ok'));
      expect(await svc.checkOnce({ file, now: NOW })).toMatchObject({ sent: null, health: { state: 'ok' } });
      expect(await backupNotes()).toEqual([]);
    });

    it('a failure notifies every active admin once (not viewers, not inactive admins), in Arabic, no repeats', async () => {
      write(status('alert', ' offsite-failed; full-backup-age=30h;'));
      const r = await svc.checkOnce({ file, now: at(15) });
      expect([r.sent, r.recipients]).toEqual(['alert', 2]);
      const n = await backupNotes();
      expect(n.map((x: { username: string }) => x.username).sort()).toEqual(['admin', 'admin2']);
      expect(n[0]).toMatchObject({ kind: 'backup.alert', title: 'مشكلة في النسخ الاحتياطي', fp: 'full-backup-age,offsite-failed' });
      expect(n[0].body).toContain('النقل للنسخة الخارجية فشل');
      expect(n[0].body).toContain('آخر نسخة كاملة قديمة (أكتر من 26 ساعة): 30h');
      // نفس المشكلة في الفحص اللي بعده: مفيش تكرار
      expect((await svc.checkOnce({ file, now: at(30) })).sent).toBeNull();
      expect(await backupNotes()).toHaveLength(2);
    });

    it('the admin sees it in their own notifications (bell)', async () => {
      const r = await t.http().get('/api/v1/notifications?unread=true').set(bearer(admin));
      expect(r.status).toBe(200);
      expect(r.body.items.some((x: { kind: string }) => x.kind === 'backup.alert')).toBe(true);
      const v = await newUser(t, admin, 'viewer2', 'viewer');
      const rv = await t.http().get('/api/v1/notifications').set(bearer(v.token));
      expect(rv.body.items.some((x: { kind: string }) => x.kind.startsWith('backup'))).toBe(false);
    });

    it('a different problem notifies again; same problem reminds after 24h', async () => {
      // الوقت الحقيقي هنا: الملف جديد، وعمر آخر إشعار بيتعدّل في القاعدة
      const fresh = (problems: string) => write(JSON.stringify({ at: new Date().toISOString(), status: 'alert', problems }));
      fresh(' offsite-failed;');
      expect((await svc.checkOnce({ file })).sent).toBe('alert');
      await t.ds.query(`UPDATE notifications SET created_at = now() - interval '23 hours' WHERE entity = 'backup'`);
      expect((await svc.checkOnce({ file })).sent).toBeNull();
      await t.ds.query(`UPDATE notifications SET created_at = now() - interval '25 hours' WHERE entity = 'backup'`);
      const r = await svc.checkOnce({ file });
      expect(r.sent).toBe('reminder');
      expect((await backupNotes()).slice(-1)[0].title).toBe('تذكير: مشكلة في النسخ الاحتياطي');
    });

    it('recovery is announced once', async () => {
      write(JSON.stringify({ at: new Date().toISOString(), status: 'ok', problems: '' }));
      const r = await svc.checkOnce({ file });
      expect([r.sent, r.recipients]).toEqual(['recovered', 2]);
      expect((await backupNotes()).slice(-1)[0]).toMatchObject({ kind: 'backup.ok', title: 'النسخ الاحتياطي رجع يشتغل تمام', fp: 'ok' });
      expect((await svc.checkOnce({ file })).sent).toBeNull();
    });

    it('a stopped check (old file) and a missing file both alert', async () => {
      write(JSON.stringify({ at: new Date(Date.now() - 3 * 3600_000).toISOString(), status: 'ok', problems: '' }));
      let r = await svc.checkOnce({ file });
      expect([r.sent, r.health.codes]).toEqual(['alert', ['check-stale']]);
      expect((await backupNotes()).slice(-1)[0].body).toContain('فحص النسخ وقف: 3h');
      unlinkSync(file);
      r = await svc.checkOnce({ file });
      expect([r.sent, r.health.codes]).toEqual(['alert', ['status-missing']]);
    });

    it('two servers checking at the same time send one notification', async () => {
      write(status('alert', ' dump-failed;', 1));
      const [a, b] = await Promise.all([svc.checkOnce({ file, now: NOW }), svc.checkOnce({ file, now: NOW })]);
      expect([a.sent, b.sent].filter(Boolean)).toEqual(['alert']);
    });

    it('no active admin: nothing sent, logged instead', async () => {
      await t.ds.query(`UPDATE users SET active = false WHERE role = 'admin'`);
      write(status('alert', ' base-failed;', 1));
      expect(await svc.checkOnce({ file, now: NOW })).toMatchObject({ sent: null, recipients: 0 });
      await t.ds.query(`UPDATE users SET active = true WHERE role = 'admin' AND id <> $1`, [ids.off]);
    });
  });
});
