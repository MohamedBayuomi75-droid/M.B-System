import { ConflictException, Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { Request } from 'express';
import { promises as fs } from 'node:fs';
import type { Readable } from 'node:stream';
import { DataSource } from 'typeorm';
import { AuditService } from '../audit/audit.service';
import type { AuthUser } from '../auth/auth.types';
import { backupProblemLabel, evaluateBackupStatus } from '../notifications/backup-alert.service';
import { NumberingService } from '../numbering/numbering.service';
import { SERVER_VERSION } from '../version';
import { BackupCounts, backupLines, backupStream } from './backup-file';
import { NUMBER_SERIES, seriesOf } from './numbering-catalog';

type J = Record<string, unknown>;
const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : null);
const text = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);

/** «حالة النظام والنسخ الاحتياطي»: قراية بس، ومعاها النسخة اليدوية لمدير النظام */
@Injectable()
export class SystemService {
  private readonly log = new Logger('System');
  private running = false;
  constructor(@InjectDataSource() private readonly ds: DataSource, private readonly audit: AuditService, private readonly numbering: NumberingService) {}

  async status(u: AuthUser) {
    const [backup, constants, numbering] = await Promise.all([this.backupStatus(), this.constants(), this.numberingTable()]);
    return { version: SERVER_VERSION, canBackup: u.role === 'admin', backup, constants, numbering };
  }

  /** حالة النسخ التلقائي من ملف حاوية النسخ (للقراية بس)، وآخر نسخة يدوية من سجل التدقيق */
  private async backupStatus() {
    const file = process.env.BACKUP_STATUS_FILE || '';
    const [last] = await this.ds.query(`SELECT at, username, details FROM audit_log WHERE action = 'backup.download' ORDER BY id DESC LIMIT 1`);
    const manual = last ? { at: iso(last.at), by: last.username as string | null, rows: Number(last.details?.rows ?? 0) } : null;
    if (!file) return { automatic: false, state: null, checkedAt: null, problems: [], lastFull: null, lastRestoreTest: null, manual };
    let raw: string | null = null;
    try { raw = await fs.readFile(file, 'utf8'); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') raw = '{'; }
    const h = evaluateBackupStatus(raw, new Date(), Number(process.env.BACKUP_ALERT_STALE_MINUTES || 120));
    let j: J = {}; try { j = JSON.parse(raw ?? '{}'); } catch { /* مش مفهوم: الحالة فوق بتقول كده */ }
    const stamp = text(j.lastFull)?.match(/(\d{4})-?(\d{2})-?(\d{2})[T_-]?(\d{2})?-?:?(\d{2})?/);
    return {
      automatic: true, state: h.state, checkedAt: h.checkedAt, problems: h.problems.map((p) => { const [c, v] = p.split('='); return v ? `${backupProblemLabel(c)}: ${v}` : backupProblemLabel(c); }),
      lastFull: text(j.lastFullAt) ?? (stamp ? `${stamp[1]}-${stamp[2]}-${stamp[3]}T${stamp[4] ?? '00'}:${stamp[5] ?? '00'}:00Z` : null), lastRestoreTest: text(j.lastRestoreTest), manual,
    };
  }

  /** ثوابت مقروءة من مكانها الأصلي (الحسابات)، من غير نسخة تانية هنا */
  private async constants() {
    const [[opening], [year]] = await Promise.all([
      this.ds.query(`SELECT to_char(min(as_of), 'YYYY-MM-DD') AS as_of FROM gl_opening_sets WHERE status = 'posted'`),
      this.ds.query(`SELECT y.year, to_char(y.start_date, 'YYYY-MM-DD') AS start, to_char(y.end_date, 'YYYY-MM-DD') AS "end", count(*) FILTER (WHERE p.status = 'closed')::int AS closed, count(p.id)::int AS periods,
          (now() AT TIME ZONE 'Africa/Cairo')::date BETWEEN y.start_date AND y.end_date AS current
        FROM fiscal_years y LEFT JOIN fiscal_periods p ON p.year = y.year GROUP BY y.year, y.start_date, y.end_date
        ORDER BY (now() AT TIME ZONE 'Africa/Cairo')::date BETWEEN y.start_date AND y.end_date DESC, y.year DESC LIMIT 1`),
    ]);
    return { openingDate: opening?.as_of ?? null, fiscalYear: year ? { year: Number(year.year), start: year.start, end: year.end, closedPeriods: year.closed, periods: year.periods, current: year.current } : null, currency: 'ج.م' };
  }

  private async numberingTable() {
    const [counters, docs]: [{ scope: string; last: string }[], { key: string; data: J }[]] = await Promise.all([
      this.ds.query(`SELECT scope, last_value::text AS last FROM document_counters ORDER BY scope`),
      this.ds.query(`SELECT key, data FROM docs WHERE key = ANY($1)`, [[...new Set(NUMBER_SERIES.flatMap((s) => (s.setting ? [s.setting.doc] : [])))]]),
    ]);
    const used = new Map<number, { scope: string; year: string | null; last: number }[]>();
    const other: { scope: string; last: number }[] = [];
    for (const c of counters) {
      const at = seriesOf(c.scope);
      if (at) used.set(at.index, [...(used.get(at.index) ?? []), { scope: c.scope, year: at.year, last: Number(c.last) }]);
      else other.push({ scope: c.scope, last: Number(c.last) });
    }
    return {
      series: NUMBER_SERIES.map(({ scope: _s, setting, ...x }, i) => {
        const prefix = setting ? text(docs.find((d) => d.key === setting.doc)?.data?.[setting.key]) ?? setting.fallback : null;
        const swap = (v: string) => (prefix && setting ? prefix + v.slice(setting.fallback.length) : v);
        return { ...x, pattern: swap(x.pattern), example: swap(x.example), counters: (used.get(i) ?? []).sort((a, b) => String(b.year).localeCompare(String(a.year))) };
      }),
      other,
    };
  }

  /** فحص الفجوات لكل العدّادات مرة واحدة */
  async numberingAudit() {
    const scopes: { scope: string }[] = await this.ds.query(`SELECT scope FROM document_counters ORDER BY scope`);
    const rows = [];
    for (const { scope } of scopes) { const r = await this.numbering.audit(scope), at = seriesOf(scope); rows.push({ ...r, label: at ? NUMBER_SERIES[at.index].label : scope, year: at?.year ?? null }); }
    return { checked: rows.length, gaps: rows.reduce((a, r) => a + r.missing.length, 0), rows };
  }

  /** نسخة كاملة (القاعدة بالمرفقات) بتنزل مشفّرة. واحدة بس في نفس الوقت، وبتتسجّل بعد ما آخر سطر يخرج */
  async backup(u: AuthUser, password: string, req: Request): Promise<{ name: string; stream: Readable }> {
    if (this.running) throw new ConflictException({ statusCode: 409, code: 'BACKUP_RUNNING', message: 'فيه نسخة بتتعمل دلوقتي — استنى لما تخلص' });
    this.running = true;
    const at = new Date(), counts: BackupCounts = { tables: 0, rows: 0 }, qr = this.ds.createQueryRunner();
    const entry = { userId: u.id, username: u.username, entity: 'backup', req };
    try { await qr.connect(); } catch (e) { this.running = false; throw e; }
    const stream = backupStream(backupLines(qr, { createdAt: at.toISOString(), server: SERVER_VERSION }, counts), password);
    let ok = false, closed = false;
    const finish = async (error?: Error) => {
      if (closed) return; closed = true;
      // القفل بعد ما اللقطة ترجع: المولّد بيعمل ROLLBACK في الآخر
      await qr.release().catch(() => undefined); this.running = false;
      if (error) this.log.error(`النسخة اليدوية فشلت: ${error.message}`);
      await this.audit.record({ ...entry, action: ok ? 'backup.download' : 'backup.failed', details: ok ? { ...counts } : { reason: error ? 'error' : 'aborted' } }).catch(() => undefined);
    };
    stream.on('end', () => { ok = true; });
    stream.on('error', (e) => void finish(e));
    stream.on('close', () => setImmediate(() => void finish()));
    return { name: `M.B-System-${at.toISOString().slice(0, 16).replace(/[T:]/g, '-')}.mbbak`, stream };
  }
}
