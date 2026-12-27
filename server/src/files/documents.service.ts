import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { Request } from 'express';
import { DataSource } from 'typeorm';
import { AuditService } from '../audit/audit.service';
import type { AuthUser } from '../auth/auth.types';
import { projectIdsOf } from '../data/policy';
import { AttachmentsService, CLIENT_DOC_OWNERS } from './attachments.service';
import { documentPrefix } from './doc-prefix';
import { DocumentDto, DocumentListDto, DocumentListQueryDto, UpdateDocumentDto } from './documents.dto';

interface Row {
  id: string; doc_no: string | null; version: number; filename: string; kind: string; size_bytes: string; doc_title: string | null; doc_type: string | null;
  issue_date: string | null; expiry_date: string | null; owner_collection: string; owner_id: string; created_at: Date;
}
const COLS = `id, doc_no, version, filename, kind, size_bytes, doc_title, doc_type, to_char(issue_date, 'YYYY-MM-DD') AS issue_date,
  to_char(expiry_date, 'YYYY-MM-DD') AS expiry_date, owner_collection, owner_id, created_at`;
const CURRENT = `deleted_at IS NULL AND content IS NOT NULL AND superseded_at IS NULL AND owner_collection IS NOT NULL`;
const notFound = () => new NotFoundException({ statusCode: 404, code: 'NOT_FOUND', message: 'المستند غير موجود' });

/** السجل المركزي: قايمة واحدة فوق المرفقات، وكل صف بيظهر بس لو المستخدم يقدر يقرا سجله الأصلي. */
@Injectable()
export class DocumentsService {
  constructor(@InjectDataSource() private readonly ds: DataSource, private readonly files: AttachmentsService, private readonly audit: AuditService) {}

  /** مشروعات كل سجل مالك، باستعلام واحد لكل مجموعة */
  private async projects(rows: Row[]): Promise<Map<string, string[]>> {
    const out = new Map<string, string[]>();
    const by = new Map<string, Set<string>>();
    for (const r of rows) by.set(r.owner_collection, (by.get(r.owner_collection) ?? new Set()).add(r.owner_id));
    for (const [c, set] of by) {
      const ids = [...set];
      const put = (id: string, p: string[]) => out.set(`${c}|${id}`, p.filter(Boolean));
      if (c === 'projects') ids.forEach((id) => put(id, [id]));
      else if (c === 'project-steps') ids.forEach((id) => put(id, [id.slice(0, id.lastIndexOf(':'))]));
      else if (CLIENT_DOC_OWNERS[c] || c === 'safety.items') {
        const table = c === 'safety.items' ? 'field_items' : CLIENT_DOC_OWNERS[c].table;
        const found: { id: string; project_id: string | null }[] = await this.ds.query(`SELECT id::text AS id, project_id::text AS project_id FROM ${table} WHERE id::text = ANY($1)`, [ids]);
        found.forEach((x) => put(x.id, [x.project_id ?? '']));
      } else {
        const found: { id: string; data: Record<string, unknown> }[] = await this.ds.query(`SELECT id, data FROM legacy_records WHERE collection = $1 AND id = ANY($2) AND deleted_at IS NULL`, [c, ids]);
        found.forEach((x) => put(x.id, projectIdsOf(c, x.data)));
      }
    }
    return out;
  }

  private toDto(r: Row, projectIds: string[]): DocumentDto {
    return {
      id: r.id, docNo: r.doc_no, prefix: r.doc_no?.split('-')[0] ?? documentPrefix(r.owner_collection), version: r.version, filename: r.filename, kind: r.kind,
      size: Number(r.size_bytes), title: r.doc_title, docType: r.doc_type, issueDate: r.issue_date, expiryDate: r.expiry_date,
      collection: r.owner_collection, recordId: r.owner_id, projectIds, createdAt: new Date(r.created_at).toISOString(),
    };
  }

  async list(user: AuthUser, q: DocumentListQueryDto): Promise<DocumentListDto> {
    const where = [CURRENT], params: unknown[] = [];
    const add = (sql: (n: number) => string, v: unknown) => { params.push(v); where.push(sql(params.length)); };
    if (q.prefix) add((n) => `doc_no LIKE $${n}`, `${q.prefix}-%`);
    if (q.collection) add((n) => `owner_collection = $${n}`, q.collection);
    if (q.recordId) add((n) => `owner_id = $${n}`, q.recordId);
    if (q.q?.trim()) add((n) => `concat_ws(' ', doc_no, doc_title, doc_type, filename) ILIKE $${n}`, `%${q.q.trim().replace(/[\\%_]/g, '\\$&')}%`);
    const rows: Row[] = await this.ds.query(`SELECT ${COLS} FROM attachments WHERE ${where.join(' AND ')} ORDER BY created_at DESC, id`, params);

    // الصلاحية مرة واحدة لكل سجل مالك
    const allowed = new Map<string, boolean>();
    for (const r of rows) {
      const k = `${r.owner_collection}|${r.owner_id}`;
      if (!allowed.has(k)) allowed.set(k, await this.files.readable(user, r.owner_collection, r.owner_id));
    }
    let visible = rows.filter((r) => allowed.get(`${r.owner_collection}|${r.owner_id}`));
    const projects = await this.projects(visible);
    const pids = (r: Row) => projects.get(`${r.owner_collection}|${r.owner_id}`) ?? [];
    if (q.projectId) visible = visible.filter((r) => pids(r).includes(q.projectId!));

    const page = q.page ?? 1, pageSize = q.pageSize ?? 50;
    return { total: visible.length, page, pageSize, items: visible.slice((page - 1) * pageSize, page * pageSize).map((r) => this.toDto(r, pids(r))) };
  }

  async update(user: AuthUser, id: string, dto: UpdateDocumentDto, req: Request): Promise<DocumentDto> {
    const [r]: Row[] = await this.ds.query(`SELECT ${COLS} FROM attachments WHERE id = $1 AND ${CURRENT}`, [id]);
    if (!r || !(await this.files.readable(user, r.owner_collection, r.owner_id))) throw notFound();
    await this.files.writable(user, r.owner_collection, r.owner_id);

    const text = (v: string | null | undefined, old: string | null) => (v === undefined ? old : v?.trim() || null);
    const next = {
      title: text(dto.title, r.doc_title), docType: text(dto.docType, r.doc_type),
      issueDate: dto.issueDate === undefined ? r.issue_date : dto.issueDate, expiryDate: dto.expiryDate === undefined ? r.expiry_date : dto.expiryDate,
    };
    for (const d of [next.issueDate, next.expiryDate]) {
      if (d && new Date(`${d}T00:00:00Z`).toISOString().slice(0, 10) !== d) throw new BadRequestException({ statusCode: 400, code: 'BAD_DATE', message: 'تاريخ غير صحيح' });
    }
    if (next.issueDate && next.expiryDate && next.expiryDate < next.issueDate) throw new BadRequestException({ statusCode: 400, code: 'EXPIRY_BEFORE_ISSUE', message: 'تاريخ الانتهاء قبل تاريخ الإصدار' });

    await this.ds.query(`UPDATE attachments SET doc_title = $2, doc_type = $3, issue_date = $4, expiry_date = $5 WHERE id = $1`, [id, next.title, next.docType, next.issueDate, next.expiryDate]);
    await this.audit.record({ action: 'document.update', userId: user.id, username: user.username, entity: r.owner_collection, entityId: r.owner_id, details: { attachmentId: id, docNo: r.doc_no, ...next }, req });
    const updated: Row = { ...r, doc_title: next.title, doc_type: next.docType, issue_date: next.issueDate, expiry_date: next.expiryDate };
    return this.toDto(updated, (await this.projects([updated])).get(`${r.owner_collection}|${r.owner_id}`) ?? []);
  }
}
