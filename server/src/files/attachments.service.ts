import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { Request } from 'express';
import { DataSource } from 'typeorm';
import { AuditService } from '../audit/audit.service';
import type { AuthUser } from '../auth/auth.types';
import { NumberingService } from '../numbering/numbering.service';
import { AttachmentDto } from './attachments.dto';
import { docScope, documentPrefix, formatDocNo } from './doc-prefix';
import { DocumentOwners } from './document-owners';
import { DEFAULT_MAX_BYTES, inspectFile } from './file-inspector';

export const maxUploadBytes = () => Math.round(Number(process.env.ATTACH_MAX_MB || 25) * 1024 * 1024) || DEFAULT_MAX_BYTES;

interface Row { id: string; owner_collection: string; owner_id: string; filename: string; kind: string; mime: string; size_bytes: string; sha256: string; created_at: Date; version: number; version_of: string | null; superseded_at: Date | null; doc_no: string | null; doc_title: string | null; doc_type: string | null; issue_date: string | null; expiry_date: string | null }
const toDto = (r: Row): AttachmentDto => ({ id: r.id, collection: r.owner_collection, recordId: r.owner_id, filename: r.filename, kind: r.kind, mime: r.mime, size: Number(r.size_bytes), sha256: r.sha256, createdAt: new Date(r.created_at).toISOString(), version: r.version ?? 1, versionOf: r.version_of ?? null, supersededAt: r.superseded_at ? new Date(r.superseded_at).toISOString() : null, docNo: r.doc_no ?? null,
  title: r.doc_title ?? null, docType: r.doc_type ?? null, issueDate: r.issue_date ?? null, expiryDate: r.expiry_date ?? null });
const COLS = 'id, owner_collection, owner_id, filename, kind, mime, size_bytes, sha256, created_at, version, version_of, superseded_at, doc_no, doc_title, doc_type, to_char(issue_date, \'YYYY-MM-DD\') AS issue_date, to_char(expiry_date, \'YYYY-MM-DD\') AS expiry_date';

/**
 * المرفقات (الهيكل الأمني — المرحلة 2، S-5). الموديول الكامل وربطه بالواجهة في المرحلة 5.
 * الصلاحية دايمًا من السجل المالك: القراءة = قراءة المجموعة + نطاق المشروع؛ الرفع = تعديل المجموعة + نفس النطاق.
 */
@Injectable()
export class AttachmentsService {
  constructor(@InjectDataSource() private readonly ds: DataSource, private readonly audit: AuditService, private readonly numbering: NumberingService, private readonly owners: DocumentOwners) {}

  async upload(user: AuthUser, collection: string, recordId: string, file: { buffer: Buffer; originalname: string } | undefined, req: Request, replaces?: string): Promise<AttachmentDto> {
    if (!file?.buffer) throw new BadRequestException({ statusCode: 400, code: 'NO_FILE', message: 'لم يتم إرسال ملف (الحقل file)' });
    await this.owners.assert(user, collection, recordId, 'write');
    // multer بيفك اسم الملف كـ latin1 — نرجّعه UTF-8 (أسماء عربية)
    const name = Buffer.from(file.originalname, 'latin1').toString('utf8');
    const r = inspectFile(file.buffer, name, maxUploadBytes());
    if (!r.ok) {
      await this.audit.record({ action: 'attachment.rejected', userId: user.id, username: user.username, entity: collection, entityId: recordId, details: { code: r.code, size: file.buffer.length }, req });
      throw new BadRequestException({ statusCode: 400, code: r.code, message: r.message });
    }
    // إصدار جديد (المرحلة 5): نفس السجل المالك، والقديم بيتعلّم «متبدّل» ومابيتمسحش
    const row = await this.ds.transaction(async (em) => {
      let versionOf: string | null = null, version = 1;
      if (replaces) {
        const [old] = await em.query(`SELECT id, owner_collection, owner_id, version_of, superseded_at FROM attachments WHERE id = $1 AND deleted_at IS NULL FOR UPDATE`, [replaces]);
        if (!old || old.owner_collection !== collection || old.owner_id !== recordId) throw new BadRequestException({ statusCode: 400, code: 'BAD_REPLACES', message: 'المرفق المطلوب استبداله مش تابع لنفس السجل' });
        if (old.superseded_at) throw new BadRequestException({ statusCode: 400, code: 'NOT_LATEST', message: 'ده مش آخر إصدار' });
        versionOf = old.version_of ?? old.id;
        const [{ v }] = await em.query(`SELECT max(version) + 1 AS v FROM attachments WHERE coalesce(version_of, id) = $1`, [versionOf]);
        version = Number(v);
        await em.query(`UPDATE attachments SET superseded_at = now() WHERE id = $1`, [replaces]);
      }
      const [x] = await em.query(
        `INSERT INTO attachments (owner_collection, owner_id, filename, mime, size_bytes, sha256, kind, content, created_by, version_of, version)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING ${COLS}`,
        [collection, recordId, r.filename, r.mime, r.size, r.sha256, r.kind, file.buffer, user.id, versionOf, version]);
      // الرقم: الإصدار الجديد بياخد رقم الأصل وبياناته، والمستند الجديد بيتصرف له رقم جوه نفس المعاملة (NO_GAPS)
      const [prev] = versionOf ? await em.query(`SELECT doc_no, doc_title, doc_type, to_char(issue_date, 'YYYY-MM-DD') AS issue_date, to_char(expiry_date, 'YYYY-MM-DD') AS expiry_date FROM attachments WHERE id = $1`, [replaces]) : [];
      let docNo: string | null = prev?.doc_no ?? null;
      if (!docNo) {
        const prefix = documentPrefix(collection);
        const [{ year }] = await em.query(`SELECT to_char(now() AT TIME ZONE 'Africa/Cairo', 'YYYY') AS year`);
        const root = versionOf ?? x.id;
        docNo = formatDocNo(prefix, year, await this.numbering.issue(em, docScope(prefix, year), 'archive', root, user.id));
        if (versionOf) await em.query(`UPDATE attachments SET doc_no = $2 WHERE (id = $1 OR version_of = $1) AND doc_no IS NULL`, [versionOf, docNo]);
      }
      await em.query(`UPDATE attachments SET doc_no = $2, doc_title = $3, doc_type = $4, issue_date = $5, expiry_date = $6 WHERE id = $1`,
        [x.id, docNo, prev?.doc_title ?? null, prev?.doc_type ?? null, prev?.issue_date ?? null, prev?.expiry_date ?? null]);
      return { ...x, ...prev, doc_no: docNo };
    });
    await this.audit.record({ action: 'attachment.upload', userId: user.id, username: user.username, entity: collection, entityId: recordId, details: { attachmentId: row.id, filename: r.filename, kind: r.kind, size: r.size, sha256: r.sha256, version: row.version, docNo: row.doc_no, replaces: replaces ?? null }, req });
    return toDto(row);
  }

  async list(user: AuthUser, collection: string, recordId: string, allVersions = false): Promise<AttachmentDto[]> {
    await this.owners.assert(user, collection, recordId, 'read');
    const rows: Row[] = await this.ds.query(
      `SELECT ${COLS} FROM attachments
       WHERE owner_collection = $1 AND owner_id = $2 AND deleted_at IS NULL AND content IS NOT NULL AND (superseded_at IS NULL OR $3) ORDER BY created_at`, [collection, recordId, !!allVersions]);
    return rows.map(toDto);
  }

  async content(user: AuthUser, id: string, req: Request, preview = false): Promise<{ meta: AttachmentDto; content: Buffer }> {
    const [row] = await this.ds.query(
      `SELECT ${COLS}, content FROM attachments
       WHERE id = $1 AND deleted_at IS NULL AND content IS NOT NULL`, [id]);
    if (!row) throw new NotFoundException({ statusCode: 404, code: 'NOT_FOUND', message: 'المرفق غير موجود' });
    await this.owners.assert(user, row.owner_collection, row.owner_id, 'read');
    await this.audit.record({ action: preview ? 'attachment.preview' : 'attachment.download', userId: user.id, username: user.username, entity: row.owner_collection, entityId: row.owner_id, details: { attachmentId: row.id }, req });
    return { meta: toDto(row), content: row.content as Buffer };
  }
}
