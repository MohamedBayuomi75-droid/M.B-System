import { Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { promises as fs } from 'fs';
import { DataSource } from 'typeorm';
import { NotificationsService } from './notifications.service';

/**
 * D-0005 (B-67): إشعار داخلي للأدمن لما النسخ الاحتياطي يفشل.
 * حاوية النسخ (docker/backup/check.sh، كل ساعة) بتكتب status.json، والسيرفر بيقراه **للقراية بس** من مجلد متركّب :ro
 * (BACKUP_STATUS_FILE). لو الحالة alert، أو الملف مش موجود، أو الفحص بقاله أكتر من BACKUP_ALERT_STALE_MINUTES ماشتغلش
 * → إشعار لكل أدمن نشط. ومن غير تكرار: نفس المشكلة مرة، وتذكير كل 24 ساعة لو لسه، وإشعار «رجعت تمام» بعد ما تتحل.
 * الإيميل في المرحلة 13 (محتاج SMTP الشركة).
 */
export interface BackupHealth { state: 'ok' | 'alert'; codes: string[]; problems: string[]; checkedAt: string | null }

const LABELS: Record<string, string> = {
  'no-full-backup': 'مفيش ولا نسخة كاملة',
  'full-backup-age': 'آخر نسخة كاملة قديمة (أكتر من 26 ساعة)',
  'db-unreachable': 'حاوية النسخ مش قادرة توصل للقاعدة',
  'wal-archive-failing': 'أرشفة WAL بتفشل',
  'base-failed': 'آخر نسخة كاملة فشلت',
  'dump-failed': 'آخر نسخة pg_dump فشلت',
  'offsite-failed': 'النقل للنسخة الخارجية فشل',
  'offsite-wal-failed': 'نقل WAL للنسخة الخارجية فشل',
  'offsite-unavailable': 'مجلد النسخة الخارجية مش متركّب',
  'no-offsite-backup': 'مفيش نسخة كاملة في النسخة الخارجية',
  'offsite-backup-age': 'النسخة الخارجية قديمة (أكتر من 26 ساعة)',
  'status-missing': 'ملف حالة النسخ مش موجود (حاوية النسخ شغالة؟)',
  'status-unreadable': 'ملف حالة النسخ مش مفهوم',
  'check-stale': 'فحص النسخ وقف',
};
export const backupProblemLabel = (code: string) => LABELS[code] ?? code;

/** تقييم محتوى status.json (أو null لو الملف مش موجود) في لحظة معيّنة — دالة نقية للاختبار */
export function evaluateBackupStatus(raw: string | null, now: Date, staleMinutes: number): BackupHealth {
  if (raw === null) return { state: 'alert', codes: ['status-missing'], problems: ['status-missing'], checkedAt: null };
  let j: { at?: unknown; status?: unknown; problems?: unknown };
  try { j = JSON.parse(raw); } catch { return { state: 'alert', codes: ['status-unreadable'], problems: ['status-unreadable'], checkedAt: null }; }
  const at = typeof j.at === 'string' ? new Date(j.at) : null;
  if (!at || Number.isNaN(at.getTime()) || (j.status !== 'ok' && j.status !== 'alert')) return { state: 'alert', codes: ['status-unreadable'], problems: ['status-unreadable'], checkedAt: null };
  const problems = j.status === 'alert' ? String(j.problems ?? '').split(';').map((s) => s.trim()).filter(Boolean) : [];
  if (j.status === 'alert' && !problems.length) problems.push('unknown');
  const ageMin = Math.floor((now.getTime() - at.getTime()) / 60000);
  if (ageMin > staleMinutes) problems.push(`check-stale=${Math.floor(ageMin / 60)}h`);
  const codes = [...new Set(problems.map((p) => p.split('=')[0]))].sort();
  return { state: codes.length ? 'alert' : 'ok', codes, problems, checkedAt: at.toISOString() };
}

const REMIND_MS = 24 * 3600_000;

@Injectable()
export class BackupAlertService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly log = new Logger('BackupAlert');
  private timer?: NodeJS.Timeout;
  private first?: NodeJS.Timeout;
  readonly file = process.env.BACKUP_STATUS_FILE || '';
  readonly staleMinutes = Number(process.env.BACKUP_ALERT_STALE_MINUTES || 120);
  readonly intervalMinutes = Number(process.env.BACKUP_ALERT_INTERVAL_MINUTES || 15);

  constructor(@InjectDataSource() private readonly ds: DataSource, private readonly notifications: NotificationsService) {}

  onApplicationBootstrap() {
    if (!this.file) { this.log.log('BACKUP_STATUS_FILE مش متحدد — إشعار فشل النسخ متوقف (عادي في التطوير)'); return; }
    const run = () => void this.checkOnce().catch((e) => this.log.error(`فحص حالة النسخ فشل: ${(e as Error).message}`));
    this.first = setTimeout(run, 30_000); this.first.unref();
    this.timer = setInterval(run, this.intervalMinutes * 60_000); this.timer.unref();
  }

  onModuleDestroy() { if (this.first) clearTimeout(this.first); if (this.timer) clearInterval(this.timer); }

  private async readStatus(file: string): Promise<string | null> {
    try { return await fs.readFile(file, 'utf8'); } catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null; throw e; }
  }

  /** فحص واحد: بيرجع الحالة واتبعت إشعار ولا لأ. `now` و`file` للاختبار */
  async checkOnce(opts: { now?: Date; file?: string } = {}): Promise<{ health: BackupHealth; sent: 'alert' | 'reminder' | 'recovered' | null; recipients: number }> {
    const file = opts.file ?? this.file;
    const now = opts.now ?? new Date();
    let raw: string | null;
    try { raw = await this.readStatus(file); } catch { raw = '{'; } // مش قادر يقرا (صلاحيات) = مش مفهوم
    const health = evaluateBackupStatus(raw, now, this.staleMinutes);
    if (health.state === 'alert') this.log.warn(`BACKUP ALERT: ${health.problems.join('; ')}`);
    const fp = health.state === 'ok' ? 'ok' : health.codes.join(',');
    return this.ds.transaction(async (em) => {
      // سيرفر واحد بس يبعت لو فيه أكتر من نسخة شغالة
      const [{ got }] = await em.query(`SELECT pg_try_advisory_xact_lock(hashtext('backup-alert')) AS got`);
      if (!got) return { health, sent: null, recipients: 0 };
      const [last] = await em.query(`SELECT kind, entity_id AS fp, created_at AS at FROM notifications WHERE entity = 'backup' ORDER BY created_at DESC, id DESC LIMIT 1`);
      let sent: 'alert' | 'reminder' | 'recovered' | null = null;
      if (health.state === 'ok') { if (last?.kind === 'backup.alert') sent = 'recovered'; }
      else if (!last || last.kind !== 'backup.alert' || last.fp !== fp) sent = 'alert';
      else if (now.getTime() - new Date(last.at).getTime() >= REMIND_MS) sent = 'reminder';
      if (!sent) return { health, sent, recipients: 0 };
      const admins: { id: string }[] = await em.query(`SELECT id FROM users WHERE role = 'admin' AND active ORDER BY username`);
      if (!admins.length) { this.log.error('مفيش أدمن نشط يستلم إشعار النسخ'); return { health, sent: null, recipients: 0 }; }
      const title = sent === 'recovered' ? 'النسخ الاحتياطي رجع يشتغل تمام' : `${sent === 'reminder' ? 'تذكير: ' : ''}مشكلة في النسخ الاحتياطي`;
      const body = sent === 'recovered'
        ? `آخر فحص: ${health.checkedAt}`
        : `${health.problems.map((p) => { const [c, v] = p.split('='); return v ? `${backupProblemLabel(c)}: ${v}` : backupProblemLabel(c); }).join(' · ')}${health.checkedAt ? ` — آخر فحص: ${health.checkedAt}` : ''}. راجع docs/OPERATIONS_SECURITY_BACKUP.md`;
      await this.notifications.notify(admins.map((a) => ({ userId: a.id, kind: sent === 'recovered' ? 'backup.ok' : 'backup.alert', title, body, entity: 'backup', entityId: fp })), em);
      return { health, sent, recipients: admins.length };
    });
  }
}
