import { BadRequestException, ForbiddenException, HttpException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { Request } from 'express';
import { DataSource } from 'typeorm';
import { AuditService } from '../audit/audit.service';
import { hasPagePermission } from '../authz/effective-permissions';
import type { AuthUser } from '../auth/auth.types';
import { COLLECTIONS_MAP } from '../data/collections-map.generated';
import { canRead, canWrite, inProjectScope } from '../data/policy';
import { NumberingService } from '../numbering/numbering.service';
import { AttachmentDto } from './attachments.dto';
import { docScope, documentPrefix, formatDocNo } from './doc-prefix';
import { DEFAULT_MAX_BYTES, inspectFile } from './file-inspector';

export const maxUploadBytes = () => Math.round(Number(process.env.ATTACH_MAX_MB || 25) * 1024 * 1024) || DEFAULT_MAX_BYTES;

interface Row { id: string; owner_collection: string; owner_id: string; filename: string; kind: string; mime: string; size_bytes: string; sha256: string; created_at: Date; version: number; version_of: string | null; superseded_at: Date | null; doc_no: string | null }
const toDto = (r: Row): AttachmentDto => ({ id: r.id, collection: r.owner_collection, recordId: r.owner_id, filename: r.filename, kind: r.kind, mime: r.mime, size: Number(r.size_bytes), sha256: r.sha256, createdAt: new Date(r.created_at).toISOString(), version: r.version ?? 1, versionOf: r.version_of ?? null, supersededAt: r.superseded_at ? new Date(r.superseded_at).toISOString() : null, docNo: r.doc_no ?? null });
/** مستندات العملاء الجديدة اللي تقبل مرفقات: اسم المجموعة (زي مسار الـ API) ← جدولها وصفحة صلاحيتها */
export const CLIENT_DOC_OWNERS: Record<string, { table: string; page: string; noArchive?: boolean }> = {
  'client-contracts': { table: 'client_contracts', page: 'clients.contracts' }, 'client-certificates': { table: 'client_certificates', page: 'clients.invoices' },
  'client-collections': { table: 'client_collections', page: 'clients.collections' }, 'client-guarantees': { table: 'client_guarantees', page: 'clients.guarantees' },
  'client-boqs': { table: 'client_boqs', page: 'clients.boqs' }, 'client-surveys': { table: 'client_surveys', page: 'clients.workSurveys' },
  'general-expenses': { table: 'general_expenses', page: 'expenses' },
  'fixed-assets': { table: 'fixed_assets', page: 'gl.assets', noArchive: true }, 'received-guarantees': { table: 'received_guarantees', page: 'clients.guarantees' },
};
/**
 * مستندات الأشخاص (بطاقات، عقود، جزاءات…) سرية: صلاحية «عرض» بتاعة الربط (مدير المشروع، السلامة) مش كفاية،
 * لازم تعديل صفحة الشخص أو صلاحية أرشيف الموارد البشرية.
 */
const PERSONNEL_OWNERS = new Set(['employees', 'supervisors', 'workers', 'drivers', 'personDocuments', 'resignedArchive', 'performanceReviews', 'leaves', 'employeePenalties', 'workerPenalties', 'payroll']);
const COLS = 'id, owner_collection, owner_id, filename, kind, mime, size_bytes, sha256, created_at, version, version_of, superseded_at, doc_no';

/**
 * المرفقات (الهيكل الأمني — المرحلة 2، S-5). الموديول الكامل وربطه بالواجهة في المرحلة 5.
 * الصلاحية دايمًا من السجل المالك: القراءة = قراءة المجموعة + نطاق المشروع؛ الرفع = تعديل المجموعة + نفس النطاق.
 */
@Injectable()
export class AttachmentsService {
  constructor(@InjectDataSource() private readonly ds: DataSource, private readonly audit: AuditService, private readonly numbering: NumberingService) {}

  /** هل المستخدم يقدر يقرا السجل المالك؟ (نفس فحص التنزيل — السجل المركزي بيفلتر بيه) */
  async readable(user: AuthUser, collection: string, recordId: string): Promise<boolean> {
    try {
      await this.ownerOrThrow(user, collection, recordId, 'read');
      return true;
    } catch (e) {
      if (e instanceof HttpException) return false;
      throw e;
    }
  }

  /** صلاحية تعديل السجل المالك (بيانات المستند الوصفية) */
  writable(user: AuthUser, collection: string, recordId: string): Promise<void> {
    return this.ownerOrThrow(user, collection, recordId, 'write');
  }

  /** السجل المالك لازم يكون موجود ومش محذوف وفي نطاق المستخدم — وإلا 404 (مانكشفش وجوده) */
  private async ownerOrThrow(user: AuthUser, collection: string, recordId: string, mode: 'read' | 'write') {
    // إثبات المهام: أطراف المهمة (المكلَّف ولو «عرض فقط»، واللي كلّف) والمدير
    if (collection === 'dailyTasks' || collection === 'followUps') {
      const [t] = await this.ds.query(`SELECT data FROM records WHERE collection = $1 AND id = $2 AND deleted_at IS NULL`, [collection, recordId]);
      const d = t?.data ?? {}, names = [user.name, user.username];
      const party = [d.byUserId, d.whoUserId, d.ownerUserId, d.assignedBy].includes(user.id) || names.includes(d.who) || names.includes(d.by);
      if (!(user.role === 'admin' || user.permissions.manageUsers || party)) throw new ForbiddenException({ statusCode: 403, code: 'FORBIDDEN', message: 'ليس لديك صلاحية على هذه البيانات' });
      if (!t) throw new NotFoundException({ statusCode: 404, code: 'NOT_FOUND', message: 'المهمة مش موجودة' });
      return;
    }
    if (collection === 'gl-journals') return this.journalOwner(user, recordId, mode);
    if (collection === 'project-steps') return this.projectStepOwner(user, recordId, mode);
    if (collection === 'stock.adjustments') return this.adjustmentOwner(user, recordId, mode);
    if (collection === 'safety.items') return this.fieldItemOwner(user, recordId, mode);
    if (CLIENT_DOC_OWNERS[collection]) return this.clientDocOwner(user, collection, recordId, mode);
    if (COLLECTIONS_MAP[collection] !== 'collection') throw new BadRequestException({ statusCode: 400, code: 'BAD_OWNER', message: 'مجموعة غير صالحة للمرفقات' });
    if (!canRead(user, collection)) throw new ForbiddenException({ statusCode: 403, code: 'FORBIDDEN', message: 'ليس لديك صلاحية على هذه البيانات' });
    if (mode === 'read' && PERSONNEL_OWNERS.has(collection) && !canWrite(user, collection, 'edit') && !hasPagePermission(user.permissions, 'archive', 'view')) throw new ForbiddenException({ statusCode: 403, code: 'FORBIDDEN', message: 'مستندات العاملين لأصحاب صلاحية التعديل أو أرشيف الموارد البشرية' });
    if (mode === 'write' && !canWrite(user, collection, 'edit')) throw new ForbiddenException({ statusCode: 403, code: 'FORBIDDEN', message: 'ليس لديك صلاحية تعديل هذه البيانات' });
    const [rec] = await this.ds.query(`SELECT data FROM legacy_records WHERE collection = $1 AND id = $2 AND deleted_at IS NULL`, [collection, recordId]);
    if (!rec) throw new NotFoundException({ statusCode: 404, code: 'NOT_FOUND', message: 'السجل غير موجود' });
    if (!inProjectScope(user, collection, rec.data)) throw new ForbiddenException({ statusCode: 403, code: 'OUT_OF_PROJECT_SCOPE', message: 'السجل خارج نطاق مشروعاتك' });
  }

  /** مرفقات القيد اليومي: القراءة لصاحب القيود أو تقارير المحاسبة، والإضافة لصاحب تعديل القيود على أي قيد مش ملغي (المرفق مابيغيّرش القيد المرحّل) */
  private async journalOwner(user: AuthUser, id: string, mode: 'read' | 'write') {
    const can = (page: string, action: 'view' | 'edit') => hasPagePermission(user.permissions, page, action);
    if (!(mode === 'write' ? can('gl.journals', 'edit') : can('gl.journals', 'view') || can('gl.reports', 'view'))) throw new ForbiddenException({ statusCode: 403, code: 'FORBIDDEN', message: 'ليس لديك صلاحية على هذه البيانات' });
    const [j] = await this.ds.query(`SELECT status FROM gl_journals WHERE id::text = $1`, [id]);
    if (!j) throw new NotFoundException({ statusCode: 404, code: 'NOT_FOUND', message: 'القيد غير موجود' });
    if (mode === 'write' && j.status === 'cancelled') throw new BadRequestException({ statusCode: 400, code: 'CANCELLED', message: 'القيد ملغي — مفيش إضافة مرفقات' });
  }

  /** مرفقات خطوة في مسار المشروع (المعرف projectId:stepKey): القراءة بصلاحية المشروعات في النطاق، والرفع بصلاحية تعديلها */
  private async projectStepOwner(user: AuthUser, recordId: string, mode: 'read' | 'write') {
    if (!hasPagePermission(user.permissions, 'projects', mode === 'write' ? 'edit' : 'view')) throw new ForbiddenException({ statusCode: 403, code: 'FORBIDDEN', message: 'ليس لديك صلاحية على هذه البيانات' });
    const i = recordId.lastIndexOf(':'), id = recordId.slice(0, i);
    const [rec] = i > 0 && i < recordId.length - 1 ? await this.ds.query(`SELECT data FROM legacy_records WHERE collection = 'projects' AND id = $1 AND deleted_at IS NULL`, [id]) : [];
    if (!rec || !inProjectScope(user, 'projects', { ...rec.data, id })) throw new NotFoundException({ statusCode: 404, code: 'NOT_FOUND', message: 'السجل غير موجود' });
  }

  /**
   * مرفقات مستندات العملاء الجديدة (13م.6ح، DEC-0156 م-4): عقد/مستخلص/تحصيل/ضمان/مقايسة/حصر. الإضافة لا تعدّل المستند نفسه (المعتمد يفضل ثابت)،
   * فبتتقبل على أي مستند مش ملغي بصلاحية «تعديل» صفحته؛ والقراءة بصلاحية عرض صفحته أو صفحة الأرشيف، وفي نطاق المشروع. ما عدا كده 404.
   */
  private async clientDocOwner(user: AuthUser, collection: string, id: string, mode: 'read' | 'write') {
    const o = CLIENT_DOC_OWNERS[collection];
    const [r] = /^[0-9a-f-]{36}$/i.test(id) ? await this.ds.query(`SELECT project_id, status FROM ${o.table} WHERE id::text = $1`, [id]) : [];
    const pages = user.permissions.pages;
    const all = user.permissions.manageUsers;
    const scoped = user.role === 'admin' || !user.projectScope || (!!r?.project_id && user.projectScope.includes(r.project_id));
    if (!r || !scoped || !(all || pages[o.page]?.view || (!o.noArchive && pages['clients.archive']?.view))) throw new NotFoundException({ statusCode: 404, code: 'NOT_FOUND', message: 'السجل غير موجود' });
    if (mode === 'write') {
      if (!all && !pages[o.page]?.edit) throw new ForbiddenException({ statusCode: 403, code: 'FORBIDDEN', message: 'ليس لديك صلاحية تعديل هذه البيانات' });
      if (r.status === 'ملغي') throw new BadRequestException({ statusCode: 400, code: 'CANCELLED', message: 'المستند ملغي — مفيش إضافة مرفقات' });
    }
  }

  /**
   * مرفقات بنود السلامة والجودة (9.1، DEC-0146): دليل الإغلاق والصور. القراءة بصلاحية عرض صفحة safety.items في نطاق المشروع،
   * والرفع بصلاحية التعديل وطول ما البند مش مقفول.
   */
  private async fieldItemOwner(user: AuthUser, id: string, mode: 'read' | 'write') {
    const [r] = await this.ds.query(`SELECT project_id, status FROM field_items WHERE id = $1 AND deleted_at IS NULL`, [id]);
    const p = user.permissions.pages['safety.items'];
    const scoped = user.role === 'admin' || !user.projectScope || (!!r?.project_id && user.projectScope.includes(r.project_id));
    if (!r || !p?.view || !scoped) throw new NotFoundException({ statusCode: 404, code: 'NOT_FOUND', message: 'السجل غير موجود' });
    if (mode === 'write' && (!p.edit || !user.permissions.editData)) throw new ForbiddenException({ statusCode: 403, code: 'FORBIDDEN', message: 'ليس لديك صلاحية تعديل هذه البيانات' });
    if (mode === 'write' && r.status === 'closed') throw new BadRequestException({ statusCode: 400, code: 'CLOSED', message: 'البند مقفول — افتحه الأول' });
  }

  /**
   * مرفقات التسوية المخزنية (B-51 §2.2 و§4: محضر الجرد/التلف والمستندات المؤيدة بتتحفظ).
   * القراءة: صاحب صفحة المخازن أو المدير أو المنشئ أو أي حد في مسار اعتمادها. الرفع: المنشئ وهي مسودة/مرتجعة بس.
   */
  private async adjustmentOwner(user: AuthUser, id: string, mode: 'read' | 'write') {
    const [a] = await this.ds.query(`SELECT created_by, status, approval_request_id FROM stock_adjustments WHERE id::text = $1`, [id]);
    if (!a) throw new NotFoundException({ statusCode: 404, code: 'NOT_FOUND', message: 'السجل غير موجود' });
    if (mode === 'write') {
      if (a.created_by !== user.id || !['draft', 'returned'].includes(a.status)) throw new ForbiddenException({ statusCode: 403, code: 'FORBIDDEN', message: 'المرفقات بيضيفها منشئ التسوية قبل الإرسال' });
      return;
    }
    const pages = user.permissions.pages;
    if (user.permissions.manageUsers || pages['warehouses.home']?.view || pages['warehouses.reports']?.view || a.created_by === user.id) return;
    const [inv] = a.approval_request_id ? await this.ds.query(
      `SELECT 1 FROM approval_request_steps s, jsonb_array_elements(s.approvers) x, jsonb_array_elements_text(x->'users') u WHERE s.request_id = $1 AND u = $2 LIMIT 1`, [a.approval_request_id, user.id]) : [];
    if (!inv) throw new NotFoundException({ statusCode: 404, code: 'NOT_FOUND', message: 'السجل غير موجود' });
  }

  async upload(user: AuthUser, collection: string, recordId: string, file: { buffer: Buffer; originalname: string } | undefined, req: Request, replaces?: string): Promise<AttachmentDto> {
    if (!file?.buffer) throw new BadRequestException({ statusCode: 400, code: 'NO_FILE', message: 'لم يتم إرسال ملف (الحقل file)' });
    await this.ownerOrThrow(user, collection, recordId, 'write');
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
      const [prev] = versionOf ? await em.query(`SELECT doc_no, doc_title, doc_type, issue_date, expiry_date FROM attachments WHERE id = $1`, [replaces]) : [];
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
      return { ...x, doc_no: docNo };
    });
    await this.audit.record({ action: 'attachment.upload', userId: user.id, username: user.username, entity: collection, entityId: recordId, details: { attachmentId: row.id, filename: r.filename, kind: r.kind, size: r.size, sha256: r.sha256, version: row.version, docNo: row.doc_no, replaces: replaces ?? null }, req });
    return toDto(row);
  }

  async list(user: AuthUser, collection: string, recordId: string, allVersions = false): Promise<AttachmentDto[]> {
    await this.ownerOrThrow(user, collection, recordId, 'read');
    const rows: Row[] = await this.ds.query(
      `SELECT ${COLS} FROM attachments
       WHERE owner_collection = $1 AND owner_id = $2 AND deleted_at IS NULL AND content IS NOT NULL AND (superseded_at IS NULL OR $3) ORDER BY created_at`, [collection, recordId, !!allVersions]);
    return rows.map(toDto);
  }

  async content(user: AuthUser, id: string, req: Request): Promise<{ meta: AttachmentDto; content: Buffer }> {
    const [row] = await this.ds.query(
      `SELECT ${COLS}, content FROM attachments
       WHERE id = $1 AND deleted_at IS NULL AND content IS NOT NULL`, [id]);
    if (!row) throw new NotFoundException({ statusCode: 404, code: 'NOT_FOUND', message: 'المرفق غير موجود' });
    await this.ownerOrThrow(user, row.owner_collection, row.owner_id, 'read');
    await this.audit.record({ action: 'attachment.download', userId: user.id, username: user.username, entity: row.owner_collection, entityId: row.owner_id, details: { attachmentId: row.id }, req });
    return { meta: toDto(row), content: row.content as Buffer };
  }
}
