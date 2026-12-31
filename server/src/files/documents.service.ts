import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { Request } from 'express';
import { DataSource } from 'typeorm';
import { AuditService } from '../audit/audit.service';
import type { AuthUser } from '../auth/auth.types';
import { Thresholds, thresholdsOf } from '../common/alert-periods';
import { hasPagePermission } from '../authz/effective-permissions';
import { sharedRows } from '../common/coalesce';
import { arBase } from '../common/collate';
import { normAr, smartMatch } from '../common/smart-search';
import { DocPrefix, documentPrefix } from './doc-prefix';
import { DocumentOwners, OwnerRow } from './document-owners';
import { FolderSource } from './folder-source';
import {
  ArchiveOverviewDto, DocumentDto, DocumentListDto, DocumentListQueryDto, DocumentTrashDto, DocumentVersionDto, ExpirySummaryDto, FolderDetailDto, FolderDto, FolderListDto, FolderListQueryDto, FolderSubDto, FolderTargetDto, HubBoardDto, TrashQueryDto,
  UpdateDocumentDto,
} from './documents.dto';
import { daysLeft, ExpiryFilter, ExpiryState, expiryState, inExpiryFilter } from './expiry';
import { FolderKind, HUB_BOARD, KIND_COLLECTION, KIND_PAGES, PARTY_SUBS, partySubOf, PREFIX_LABEL, SAFETY_FOLDERS, SECTIONS, sourceLabel } from './folder-rules';

interface Row {
  id: string; version_of: string | null; doc_no: string | null; version: number; filename: string; kind: string; size_bytes: string; doc_title: string | null; doc_type: string | null;
  issue_date: string | null; expiry_date: string | null; doc_date: string; owner_collection: string; owner_id: string; created_at: Date; deleted_at: Date | null; deleted_by: string | null;
}
export interface ExpiringDoc { id: string; root: string; docNo: string | null; prefix: DocPrefix; title: string; owner: string; source: string; expiryDate: string; state: ExpiryState; daysLeft: number }
interface Doc { r: Row; o: OwnerRow }
const COLS = `id, version_of, doc_no, version, filename, kind, size_bytes, doc_title, doc_type, to_char(issue_date, 'YYYY-MM-DD') AS issue_date,
  to_char(expiry_date, 'YYYY-MM-DD') AS expiry_date, to_char(coalesce(issue_date, (created_at AT TIME ZONE 'Africa/Cairo')::date), 'YYYY-MM-DD') AS doc_date,
  owner_collection, owner_id, created_at, deleted_at, deleted_by`;
const LATEST = `content IS NOT NULL AND superseded_at IS NULL AND owner_collection IS NOT NULL`;
const CURRENT = `deleted_at IS NULL AND ${LATEST}`;
const TRASHED = `deleted_at IS NOT NULL AND ${LATEST}`;
const notFound = (message = 'المستند غير موجود') => new NotFoundException({ statusCode: 404, code: 'NOT_FOUND', message });
const denied = () => new ForbiddenException({ statusCode: 403, code: 'FORBIDDEN', message: 'ليس لديك صلاحية' });
const s = (v: unknown) => (v == null ? '' : String(v).trim());
const ownerKey = (c: string, id: string) => `${c}|${id}`;

/** السجل المركزي: قايمة ومجلدات فوق المرفقات، وكل مستند بيظهر بس لو المستخدم يقدر يقرا سجله الأصلي. */
@Injectable()
export class DocumentsService {
  constructor(@InjectDataSource() private readonly ds: DataSource, private readonly owners: DocumentOwners, private readonly source: FolderSource, private readonly audit: AuditService) {}

  /** تحميل السجلات المالكة مرة واحدة لكل مجموعة */
  private async loadOwners(user: AuthUser, rows: Row[]): Promise<Map<string, OwnerRow>> {
    const by = new Map<string, Set<string>>();
    for (const r of rows) by.set(r.owner_collection, (by.get(r.owner_collection) ?? new Set()).add(r.owner_id));
    const out = new Map<string, OwnerRow>();
    for (const [c, ids] of by) for (const [id, o] of await this.owners.load(user, c, [...ids])) out.set(ownerKey(c, id), o);
    return out;
  }
  /** المستندات اللي المستخدم يقدر يفتحها (الأحدث رفعًا الأول) */
  private async visible(user: AuthUser, where: string, params: unknown[] = []): Promise<Doc[]> {
    const rows: Row[] = await this.ds.query(`SELECT ${COLS} FROM attachments WHERE ${where} ORDER BY created_at DESC, id`, params);
    const owners = await this.loadOwners(user, rows);
    const docs: Doc[] = [];
    for (const r of rows) {
      const o = owners.get(ownerKey(r.owner_collection, r.owner_id));
      if (o && this.owners.allows(user, r.owner_collection, o, 'read')) docs.push({ r, o });
    }
    return docs;
  }
  private prefixOf(r: Row): DocPrefix { return (r.doc_no?.split('-')[0] ?? documentPrefix(r.owner_collection)) as DocPrefix; }
  private inSection(d: Doc, id: string): boolean {
    const sec = SECTIONS.find((x) => x.id === id)!;
    return this.prefixOf(d.r) === sec.prefix || d.o.folders.some((f) => (sec.kinds as readonly string[]).includes(f.split(':')[0]));
  }
  private subOf(d: Doc, kind: FolderKind): string {
    if (kind === 'project') return this.prefixOf(d.r);
    if (kind === 'safety') return d.o.sub;
    if (kind === 'subcontractor') return d.o.sub || 'papers';
    return kind === 'company' ? '' : partySubOf(kind, d.r.owner_collection);
  }
  private matches(d: Doc, q: string): boolean {
    const blob = [d.r.doc_no, d.r.doc_title, d.r.doc_type, d.r.filename, d.o.name, sourceLabel(d.r.owner_collection)].filter(Boolean).join(' ');
    return smartMatch(blob, q) || normAr(blob).includes(normAr(q));
  }

  private async periods(): Promise<Thresholds> { return thresholdsOf((await this.ds.query(`SELECT data FROM docs WHERE key = 'settings'`))[0]?.data); }
  private async today(): Promise<string> { return (await this.ds.query(`SELECT to_char(now() AT TIME ZONE 'Africa/Cairo', 'YYYY-MM-DD') AS d`))[0].d; }

  private async toDtos(user: AuthUser, docs: Doc[]): Promise<DocumentDto[]> {
    const [today, per] = await Promise.all([this.today(), this.periods()]);
    const pairs = [...new Map(docs.map((d) => [ownerKey(d.r.owner_collection, d.r.owner_id), d.r])).values()];
    const locked: { c: string; o: string; locked: boolean }[] = pairs.length
      ? await this.ds.query(`SELECT c, o, attachment_locked(c, o) AS locked FROM unnest($1::text[], $2::text[]) AS x(c, o)`, [pairs.map((p) => p.owner_collection), pairs.map((p) => p.owner_id)]) : [];
    const lock = new Map(locked.map((x) => [ownerKey(x.c, x.o), x.locked]));
    const users = [...new Set(docs.map((d) => d.r.deleted_by).filter(Boolean))];
    const names = new Map<string, string>(users.length ? (await this.ds.query(`SELECT id::text AS id, name FROM users WHERE id::text = ANY($1)`, [users])).map((u: { id: string; name: string }) => [u.id, u.name]) : []);
    return docs.map(({ r, o }) => {
      const isLocked = lock.get(ownerKey(r.owner_collection, r.owner_id)) ?? true;
      return {
        id: r.id, docNo: r.doc_no, prefix: this.prefixOf(r), version: r.version, filename: r.filename, kind: r.kind, size: Number(r.size_bytes),
        title: r.doc_title, docType: r.doc_type, issueDate: r.issue_date, expiryDate: r.expiry_date, expiry: expiryState(r.expiry_date, today, per), daysLeft: r.expiry_date ? daysLeft(r.expiry_date, today) : null, date: r.doc_date,
        collection: r.owner_collection, recordId: r.owner_id, source: sourceLabel(r.owner_collection), owner: o.name, projectIds: o.projects, folders: o.folders, protected: isLocked,
        can: { edit: this.owners.allows(user, r.owner_collection, o, 'write'), trash: (!isLocked || !!r.deleted_at) && this.owners.allows(user, r.owner_collection, o, 'delete') },
        createdAt: new Date(r.created_at).toISOString(), deletedAt: r.deleted_at ? new Date(r.deleted_at).toISOString() : null, deletedBy: r.deleted_by ? names.get(r.deleted_by) ?? null : null,
      };
    });
  }

  async list(user: AuthUser, q: DocumentListQueryDto): Promise<DocumentListDto> {
    const where = [CURRENT], params: unknown[] = [];
    const add = (sql: (n: number) => string, v: unknown) => { params.push(v); where.push(sql(params.length)); };
    if (q.prefix) add((n) => `doc_no LIKE $${n}`, `${q.prefix}-%`);
    if (q.collection) add((n) => `owner_collection = $${n}`, q.collection);
    if (q.recordId) add((n) => `owner_id = $${n}`, q.recordId);
    if (q.from) add((n) => `coalesce(issue_date, (created_at AT TIME ZONE 'Africa/Cairo')::date) >= $${n}::text::date`, this.day(q.from));
    if (q.to) add((n) => `coalesce(issue_date, (created_at AT TIME ZONE 'Africa/Cairo')::date) <= $${n}::text::date`, this.day(q.to));
    let docs = q.expiry ? await this.expiringDocs(user, await this.today(), await this.periods(), q.expiry as ExpiryFilter, where, params) : await this.visible(user, where.join(' AND '), params);
    if (q.section) docs = docs.filter((d) => this.inSection(d, q.section!));
    if (q.projectId) docs = docs.filter((d) => d.o.projects.includes(q.projectId!));
    if (q.folder) docs = docs.filter((d) => d.o.folders.includes(q.folder!));
    if (q.folder && q.sub) docs = docs.filter((d) => this.subOf(d, q.folder!.split(':')[0] as FolderKind) === q.sub);
    if (q.q?.trim()) docs = docs.filter((d) => this.matches(d, q.q!.trim()));
    const docTypes = [...new Set(docs.map((d) => s(d.r.doc_type)).filter(Boolean))].sort(arBase);
    if (q.docType) docs = docs.filter((d) => s(d.r.doc_type) === q.docType!.trim());
    const page = q.page ?? 1, pageSize = q.pageSize ?? 50;
    return { total: docs.length, page, pageSize, docTypes, items: await this.toDtos(user, docs.slice((page - 1) * pageSize, page * pageSize)) };
  }
  private day(d: string): string {
    if (new Date(`${d}T00:00:00Z`).toISOString().slice(0, 10) !== d) throw new BadRequestException({ statusCode: 400, code: 'BAD_DATE', message: 'تاريخ غير صحيح' });
    return d;
  }

  // ---------------- الصلاحية (تاريخ الانتهاء) ----------------
  /** المستندات المنتهية والقريبة اللي المستخدم يقدر يفتحها، الأقرب انتهاءً الأول. ورق السجل الملغي أو الشخص اللي ساب الشغل مايتجددش، فمالوش تنبيه */
  private async expiringDocs(user: AuthUser, today: string, per: Thresholds, filter: ExpiryFilter, where: string[] = [CURRENT], params: unknown[] = []): Promise<Doc[]> {
    const docs = await this.visible(user, [...where, `expiry_date <= $${params.length + 1}::text::date + ${per.archiveLaterDays}`].join(' AND '), [...params, today]);
    return docs.filter((d) => !this.owners.retired(d.o) && inExpiryFilter(expiryState(d.r.expiry_date, today, per), filter)).sort((a, b) => a.r.expiry_date!.localeCompare(b.r.expiry_date!));
  }
  async expirySummary(user: AuthUser): Promise<ExpirySummaryDto> {
    const [today, per] = await Promise.all([this.today(), this.periods()]), docs = await this.expiringDocs(user, today, per, 'all');
    const count = (xs: Doc[]) => { const n = (f: ExpiryFilter) => xs.filter((d) => inExpiryFilter(expiryState(d.r.expiry_date, today, per), f)).length; return { expired: n('expired'), soon: n('soon'), later: n('later') }; };
    const sections = SECTIONS.map(({ id }) => ({ id, xs: docs.filter((d) => this.inSection(d, id)) })).filter((x) => x.xs.length);
    return { today, soonDays: per.archiveSoonDays, laterDays: per.archiveLaterDays, ...count(docs), sections: sections.map(({ id, xs }) => ({ id, ...count(xs) })) };
  }
  /** لمركز التنبيهات والجرس: نفس القايمة ونفس الصلاحية */
  async expiring(user: AuthUser, today: string): Promise<ExpiringDoc[]> {
    const per = await this.periods();
    return (await this.expiringDocs(user, today, per, 'all')).map(({ r, o }) => ({
      id: r.id, root: r.version_of ?? r.id, docNo: r.doc_no, prefix: this.prefixOf(r), title: r.doc_title || r.doc_type || r.filename, owner: o.name, source: sourceLabel(r.owner_collection), expiryDate: r.expiry_date!, state: expiryState(r.expiry_date, today, per)!, daysLeft: daysLeft(r.expiry_date!, today),
    }));
  }

  // ---------------- الأقسام والمجلدات ----------------
  private canKind(user: AuthUser, kind: FolderKind) { return KIND_PAGES[kind].some((p) => hasPagePermission(user.permissions, p, 'view')); }

  /** لوحة الأرشيف: الأقسام المتاحة للمستخدم بعدد المستندات اللي يقدر يفتحها فعلاً */
  async overview(user: AuthUser): Promise<ArchiveOverviewDto> {
    const docs = await this.visible(user, CURRENT);
    const mine = SECTIONS.filter((x) => x.kinds.some((k) => this.canKind(user, k)));
    return { sections: mine.map((x) => ({ id: x.id, prefix: x.prefix, docs: docs.filter((d) => this.inSection(d, x.id)).length })), total: docs.length, trash: (await this.trashed(user)).length };
  }

  /** لوحة مجلدات يدوية للي يقدر يعدّل فيها */
  private hubOf(user: AuthUser, kind: FolderKind): HubBoardDto | null {
    const b = HUB_BOARD[kind];
    return b && hasPagePermission(user.permissions, `${b.hub}.archive`, 'edit') && user.permissions.editData ? b : null;
  }

  async folders(user: AuthUser, q: FolderListQueryDto): Promise<FolderListDto> {
    const kind = q.kind as FolderKind;
    if (!this.canKind(user, kind)) throw denied();
    const [list, docs] = await Promise.all([this.source.entities(user, kind), this.visible(user, CURRENT)]);
    const stats = new Map<string, { docs: number; last: string }>();
    for (const d of docs) for (const f of d.o.folders) {
      const x = stats.get(f) ?? { docs: 0, last: '' };
      stats.set(f, { docs: x.docs + 1, last: d.r.doc_date > x.last ? d.r.doc_date : x.last });
    }
    const needle = q.q?.trim() ?? '', old = await this.source.oldFiles(user, kind, list);
    const items: FolderDto[] = list.filter((f) => !needle || smartMatch(`${f.name} ${f.code}`, needle) || normAr(`${f.name} ${f.code}`).includes(normAr(needle)))
      .map((f) => ({ ...f, docs: stats.get(f.key)?.docs ?? 0, lastDate: stats.get(f.key)?.last ?? null, oldFiles: old.get(f.key)?.length ?? 0 }));
    return { kind, items, create: this.hubOf(user, kind) };
  }

  async folder(user: AuthUser, key: string): Promise<FolderDetailDto> {
    const kind = key.split(':')[0] as FolderKind, id = key.slice(kind.length + 1);
    if (!this.canKind(user, kind)) throw denied();
    const f = (await this.source.entities(user, kind)).find((x) => x.key === key);
    if (!f) throw notFound('المجلد غير موجود');
    const docs = (await this.visible(user, CURRENT)).filter((d) => d.o.folders.includes(key));
    const count = (sub: string) => docs.filter((d) => this.subOf(d, kind) === sub).length;
    let subs: FolderSubDto[] = [], targets: FolderTargetDto[] = [];
    const target = (collection: string, recordId: string | null, label: string, sub = '', autoKey: string | null = null) => targets.push({ collection, recordId, label, sub, autoKey });
    if (kind === 'company') target('company.docs', id, f.name);
    else if (kind === 'project') {
      target('projects', id, 'مستندات المشروع', 'PRJ');
      subs = (Object.keys(PREFIX_LABEL) as DocPrefix[]).map((p) => ({ id: p, label: PREFIX_LABEL[p], docs: count(p) })).filter((x) => x.docs > 0);
    } else if (kind === 'safety') {
      subs = SAFETY_FOLDERS.map((x) => ({ id: x.id, label: x.label, docs: count(x.id) }));
      SAFETY_FOLDERS.forEach((x) => target('safety.docs', `${id}:${x.id}`, x.label, x.id));
    } else if (kind === 'subcontractor') {
      const contracts: { id: string; code: string; title: string; project_id: string; status: string }[] = await this.ds.query(
        `SELECT id::text AS id, code, title, project_id, status FROM subcontractor_contracts WHERE subcontractor_id::text = $1 ORDER BY contract_date DESC, code`, [id]);
      const projects = new Map((await sharedRows(this.ds, 'projects')).map((p) => [p.id, s((p.data as Record<string, unknown>).name) || p.id]));
      const mine = contracts.filter((c) => user.role === 'admin' || !user.projectScope || user.projectScope.includes(c.project_id));
      subs = [{ id: 'papers', label: 'أوراق المقاول', docs: count('papers') }, ...(count('payments') ? [{ id: 'payments', label: 'الدفعات', docs: count('payments') }] : []), ...[...new Set(mine.map((c) => c.project_id))].map((p) => ({ id: p, label: projects.get(p) ?? p, docs: count(p) }))];
      target('subcontractors', id, 'أوراق المقاول', 'papers');
      mine.filter((c) => c.status !== 'ملغي').forEach((c) => target('subcontractor-contracts', c.id, `عقد ${c.code} — ${projects.get(c.project_id) ?? c.project_id}`, c.project_id));
    } else if (HUB_BOARD[kind]) target(`${HUB_BOARD[kind]!.hub}.archiveFolders`, id, f.name);
    else {
      subs = (PARTY_SUBS[kind] ?? []).map((x) => ({ ...x, docs: count(x.id) })).filter((x) => x.docs > 0 || x.id === 'papers');
      if (kind === 'warehouse' || kind === 'item') {
        const autoKey = `${kind === 'item' ? 'item' : 'loc'}:${id}`;
        const rec = (await sharedRows(this.ds, 'warehouses.archiveFolders')).find((r) => (r.data as Record<string, unknown>).autoKey === autoKey);
        target('warehouses.archiveFolders', rec?.id ?? null, subs[0].label, 'papers', autoKey);
      } else target(KIND_COLLECTION[kind]!, id, subs[0].label, 'papers');
      if (kind === 'customer') for (const d of await this.source.customerDocs(id)) target(d.collection, d.id, d.label, d.collection);
    }
    const hub = this.hubOf(user, kind);
    return { key: f.key, name: f.name, code: f.code, kind, docs: docs.length, subs, targets: await this.uploadable(user, targets), oldFiles: (await this.source.oldFiles(user, kind, [f])).get(key) ?? [], manage: hub && { hub: hub.hub, id } };
  }
  /** أماكن الرفع اللي صلاحية السجل نفسه بتسمح بيها (كل مجموعة بتتحمّل مرة واحدة) */
  private async uploadable(user: AuthUser, targets: FolderTargetDto[]): Promise<FolderTargetDto[]> {
    const rows = new Map<string, Map<string, OwnerRow>>();
    for (const c of new Set(targets.map((t) => t.collection))) rows.set(c, await this.owners.load(user, c, targets.flatMap((t) => (t.collection === c && t.recordId ? [t.recordId] : []))));
    return targets.filter((t) => (t.recordId ? this.owners.allows(user, t.collection, rows.get(t.collection)!.get(t.recordId), 'write') : hasPagePermission(user.permissions, 'warehouses.archive', 'edit') && user.permissions.editData));
  }

  // ---------------- مستند واحد ----------------
  private async one(user: AuthUser, id: string, where = CURRENT): Promise<Doc> {
    const [d] = await this.visible(user, `id = $1 AND ${where}`, [id]);
    if (!d) throw notFound();
    return d;
  }

  async versions(user: AuthUser, id: string): Promise<DocumentVersionDto[]> {
    await this.one(user, id);
    const rows: { id: string; version: number; filename: string; kind: string; size_bytes: string; created_at: Date; by: string | null; superseded_at: Date | null }[] = await this.ds.query(
      `SELECT a.id, a.version, a.filename, a.kind, a.size_bytes, a.created_at, u.name AS by, a.superseded_at FROM attachments a LEFT JOIN users u ON u.id = a.created_by
       WHERE coalesce(a.version_of, a.id) = (SELECT coalesce(version_of, id) FROM attachments WHERE id = $1) AND a.deleted_at IS NULL AND a.content IS NOT NULL ORDER BY a.version DESC`, [id]);
    return rows.map((r) => ({ id: r.id, version: r.version, filename: r.filename, kind: r.kind, size: Number(r.size_bytes), createdAt: new Date(r.created_at).toISOString(), createdBy: r.by, current: !r.superseded_at }));
  }

  async update(user: AuthUser, id: string, dto: UpdateDocumentDto, req: Request): Promise<DocumentDto> {
    const d = await this.one(user, id), r = d.r;
    await this.owners.assert(user, r.owner_collection, r.owner_id, 'write');

    const text = (v: string | null | undefined, old: string | null) => (v === undefined ? old : v?.trim() || null);
    const next = {
      title: text(dto.title, r.doc_title), docType: text(dto.docType, r.doc_type),
      issueDate: dto.issueDate === undefined ? r.issue_date : dto.issueDate, expiryDate: dto.expiryDate === undefined ? r.expiry_date : dto.expiryDate,
    };
    for (const x of [next.issueDate, next.expiryDate]) if (x) this.day(x);
    if (next.issueDate && next.expiryDate && next.expiryDate < next.issueDate) throw new BadRequestException({ statusCode: 400, code: 'EXPIRY_BEFORE_ISSUE', message: 'تاريخ الانتهاء قبل تاريخ الإصدار' });

    await this.ds.query(`UPDATE attachments SET doc_title = $2, doc_type = $3, issue_date = $4, expiry_date = $5 WHERE id = $1`, [id, next.title, next.docType, next.issueDate, next.expiryDate]);
    await this.audit.record({ action: 'document.update', userId: user.id, username: user.username, entity: r.owner_collection, entityId: r.owner_id, details: { attachmentId: id, docNo: r.doc_no, ...next }, req });
    return (await this.toDtos(user, [await this.one(user, id)]))[0];
  }

  // ---------------- السلة (نقل واسترجاع بس: مفيش حذف نهائي) ----------------
  /** اللي في السلة وصلاحية المستخدم تسمح له يرجّعه */
  private async trashed(user: AuthUser): Promise<Doc[]> {
    return (await this.visible(user, TRASHED)).filter((d) => this.owners.allows(user, d.r.owner_collection, d.o, 'delete'));
  }
  async trash(user: AuthUser, q: TrashQueryDto): Promise<DocumentTrashDto> {
    let docs = await this.trashed(user);
    if (q.q?.trim()) docs = docs.filter((d) => this.matches(d, q.q!.trim()));
    docs.sort((a, b) => new Date(b.r.deleted_at!).getTime() - new Date(a.r.deleted_at!).getTime());
    return { total: docs.length, items: await this.toDtos(user, docs) };
  }
  /** المستند بكل إصداراته للسلة. مستند السجل المحاسبي المعتمد أو المرحَّل ممنوع (409)، وقاعدة البيانات بترفضه كمان */
  async moveToTrash(user: AuthUser, id: string, req: Request): Promise<{ id: string; docNo: string | null; trashed: true }> {
    const { r } = await this.one(user, id);
    await this.owners.assert(user, r.owner_collection, r.owner_id, 'delete');
    await this.ds.transaction(async (em) => {
      const [cur] = await em.query(`SELECT coalesce(version_of, id) AS root FROM attachments WHERE id = $1 AND ${CURRENT} FOR UPDATE`, [id]);
      if (!cur) throw new ConflictException({ statusCode: 409, code: 'CONFLICT', message: 'المستند اتغيّر من حد تاني — حدّث الصفحة' });
      const [{ locked }] = await em.query(`SELECT attachment_locked($1, $2) AS locked`, [r.owner_collection, r.owner_id]);
      if (locked) throw new ConflictException({ statusCode: 409, code: 'PROTECTED', message: 'المستند مربوط بسجل محمي (معتمد أو مرحَّل) — ممنوع نقله للسلة. ارفع إصدار أحدث بنفس الرقم' });
      await em.query(`UPDATE attachments SET deleted_at = now(), deleted_by = $2 WHERE coalesce(version_of, id) = $1 AND deleted_at IS NULL`, [cur.root, user.id]);
    });
    await this.audit.record({ action: 'document.trash', userId: user.id, username: user.username, entity: r.owner_collection, entityId: r.owner_id, details: { attachmentId: id, docNo: r.doc_no, filename: r.filename }, req });
    return { id, docNo: r.doc_no, trashed: true };
  }
  async restore(user: AuthUser, id: string, req: Request): Promise<{ id: string; docNo: string | null; restored: true }> {
    const { r } = await this.one(user, id, TRASHED);
    await this.owners.assert(user, r.owner_collection, r.owner_id, 'delete');
    await this.ds.query(`UPDATE attachments SET deleted_at = NULL, deleted_by = NULL WHERE coalesce(version_of, id) = (SELECT coalesce(version_of, id) FROM attachments WHERE id = $1)`, [id]);
    await this.audit.record({ action: 'document.restore', userId: user.id, username: user.username, entity: r.owner_collection, entityId: r.owner_id, details: { attachmentId: id, docNo: r.doc_no, filename: r.filename }, req });
    return { id, docNo: r.doc_no, restored: true };
  }
}
