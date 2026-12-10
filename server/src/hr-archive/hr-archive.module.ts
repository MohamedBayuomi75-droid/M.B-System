import { BadRequestException, ConflictException, Controller, Delete, ForbiddenException, Get, Injectable, Module, NotFoundException, Param, Post, Query } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { ApiBearerAuth, ApiOperation, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';
import { randomBytes } from 'crypto';
import { DataSource } from 'typeorm';
import type { AuthUser } from '../auth/auth.types';
import { hasPagePermission } from '../authz/effective-permissions';
import { CurrentUser } from '../authz/decorators';
import { sharedRows } from '../common/coalesce';
import { arBase } from '../common/collate';
import type { RecordChangeDto } from '../data/data.dto';
import { DataModule } from '../data/data.module';
import { DataService } from '../data/data.service';
import { inProjectScope } from '../data/policy';
import { departmentsForKind } from '../person-page/person-page-rules';
import { ARCH_KIND_IDS, ARCH_KINDS, archKind, archKindLabel, ArchKind, deptIdOf, docsOf, J, legacyFiles, matchFolder, mergeAttachments, trashEntry } from './hr-archive-rules';

/**
 * 13م.4د (DEC-0156 م-2، ق-1..ق-3): أرشيف الموارد البشرية وسلته (renderer/core/pages-archive.js).
 * - **مفيش جداول جديدة (ق-2):** المجلد = الكيان نفسه (مرفقاته القديمة + personDocuments) + جدول المرفقات الجديد (إصدارات)، والسلة هي `archiveTrash`.
 * - **السلة (ق-3):** «استرجاع» بصلاحية التعديل (بيرجّع المرفقات والمستندات، ولو الكيان اتحذف بيتعمل تاني من النسخة المحفوظة)،
 *   و«حذف نهائي» لمدير النظام بس وبيتسجّل في المراجعة. الحذف ناعم (السجل بيفضل في قاعدة البيانات).
 * - الصلاحيات: صفحة `archive` (عرض/تعديل)، ونطاق المشاريع على الكيانات. كل الكتابة بالـ rev في معاملة واحدة.
 */
const uid = () => `id_${Date.now().toString(36)}${randomBytes(4).toString('hex').slice(0, 7)}`;
const deny = (m = 'ليس لديك صلاحية') => new ForbiddenException({ statusCode: 403, code: 'FORBIDDEN', message: m });
const nf = (m: string) => new NotFoundException({ statusCode: 404, code: 'NOT_FOUND', message: m });
type Row = { id: string; rev: number; data: J };

export class ArchiveQuery {
  @ApiPropertyOptional({ enum: ARCH_KIND_IDS }) @IsOptional() @IsIn(ARCH_KIND_IDS) kind?: ArchKind;
  @ApiPropertyOptional({ description: 'معرّف القسم، أو __none__ لبدون قسم، أو فاضي للكل' }) @IsOptional() @IsString() @MaxLength(80) section?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) q?: string;
}

@Injectable()
export class HrArchiveService {
  constructor(@InjectDataSource() private readonly ds: DataSource, private readonly data: DataService) {}
  private rows(c: string): Promise<Row[]> { return sharedRows(this.ds, c) as Promise<Row[]>; }
  private assert(u: AuthUser, a: 'view' | 'edit') { if (!hasPagePermission(u.permissions, 'archive', a)) throw deny(); }
  private unscoped(u: AuthUser) { return u.role === 'admin' || !u.projectScope; }

  /** عدد المرفقات الجديدة (آخر إصدار) لكل (مجموعة، سجل) */
  private async newCounts(colls: string[]): Promise<Map<string, number>> {
    const rs: { owner_collection: string; owner_id: string; n: string }[] = await this.ds.query(
      `SELECT owner_collection, owner_id, COUNT(*) AS n FROM attachments WHERE deleted_at IS NULL AND content IS NOT NULL AND superseded_at IS NULL AND owner_collection = ANY($1) GROUP BY owner_collection, owner_id`, [colls]);
    return new Map(rs.map((r) => [`${r.owner_collection}::${r.owner_id}`, Number(r.n)]));
  }
  /** كل بيانات الأرشيف مرة واحدة (الكيانات في نطاق المستخدم) */
  private async load(u: AuthUser) {
    const colls = ARCH_KINDS.map((k) => k.coll);
    const [lists, docs, depts, trash, counts] = await Promise.all([
      Promise.all(colls.map((c) => this.rows(c))), this.rows('personDocuments'), this.rows('departments'), this.rows('archiveTrash'), this.newCounts(colls),
    ]);
    const byKind: Record<string, J[]> = {};
    ARCH_KINDS.forEach((k, i) => { byKind[k.id] = lists[i].filter((r) => inProjectScope(u, k.coll, { ...r.data, id: r.id })).map((r): J => ({ ...r.data, id: r.id, _rev: r.rev })); });
    const docList = docs.map((r): J => ({ ...r.data, id: r.id }));
    const files = (kind: ArchKind, e: J) => legacyFiles(e, docsOf(docList, kind, e.id)).length + (counts.get(`${archKind(kind)!.coll}::${e.id}`) || 0);
    return { byKind, docList, departments: depts.map((r): J => ({ ...r.data, id: r.id })), trash, files };
  }

  /** لوحات الأنواع بعدد المجلدات والمرفقات، وعدد السلة */
  async kinds(u: AuthUser) {
    this.assert(u, 'view');
    const L = await this.load(u);
    return {
      kinds: ARCH_KINDS.map((k) => ({ id: k.id, label: k.label, icon: k.icon, people: L.byKind[k.id].length, files: L.byKind[k.id].reduce((s, e) => s + L.files(k.id, e), 0) })),
      trash: this.visibleTrash(u, L.trash, L.byKind).length, can: { edit: hasPagePermission(u.permissions, 'archive', 'edit'), purge: u.role === 'admin' },
    };
  }
  /** أقسام النوع (الكل وبدون قسم وأقسام النظام) بعدد المجلدات والمرفقات. المشاريع من غير أقسام */
  async sections(u: AuthUser, kind: ArchKind) {
    this.assert(u, 'view');
    const k = archKind(kind); if (!k) throw nf('نوع غير معروف');
    const L = await this.load(u);
    const people = L.byKind[kind];
    const sum = (xs: J[]) => xs.reduce((s, e) => s + L.files(kind, e), 0);
    if (!k.plural) return { kind, label: k.label, noSections: true, all: { count: people.length, files: sum(people) }, none: { count: 0, files: 0 }, sections: [] };
    const none = people.filter((e) => !deptIdOf(e));
    const sections = departmentsForKind(L.departments, k.plural, people).map((d) => {
      const xs = people.filter((e) => deptIdOf(e) === String(d.id));
      return { id: String(d.id), name: String(d.name || 'قسم'), count: xs.length, files: sum(xs) };
    });
    return { kind, label: k.label, noSections: false, all: { count: people.length, files: sum(people) }, none: { count: none.length, files: sum(none) }, sections };
  }
  /** مجلدات القسم (renderArchivePeople): بالاسم، وبحث الاسم/الكود */
  async people(u: AuthUser, q: ArchiveQuery) {
    this.assert(u, 'view');
    const kind = q.kind || 'worker'; const k = archKind(kind)!;
    const L = await this.load(u);
    const sec = q.section || '';
    let list = L.byKind[kind];
    if (sec === '__none__') list = list.filter((e) => !deptIdOf(e)); else if (sec) list = list.filter((e) => deptIdOf(e) === sec);
    list = list.filter((e) => matchFolder(e, q.q || '')).sort((a, b) => arBase(String(a.name || ''), String(b.name || '')));
    const dn = new Map(L.departments.map((d) => [String(d.id), String(d.name || '')]));
    const secName = sec === '__none__' ? 'بدون قسم' : sec ? dn.get(sec) || sec : 'الكل';
    return { kind, label: k.label, collection: k.coll, sectionName: secName, folders: list.map((e) => ({ id: e.id, name: String(e.name || '—'), code: String(e.code || ''), dept: dn.get(deptIdOf(e)) || '', files: L.files(kind, e) })) };
  }
  /** مجلد واحد: بياناته وملفاته القديمة (المرفقات الجديدة بتتحمّل من /api/attachments بنفس المجموعة والسجل) */
  async folder(u: AuthUser, kind: ArchKind, id: string) {
    this.assert(u, 'view');
    const k = archKind(kind); if (!k) throw nf('نوع غير معروف');
    const L = await this.load(u);
    const e = L.byKind[kind].find((x) => x.id === id);
    if (!e) throw nf('المجلد غير موجود');
    return { kind, kindLabel: k.label, collection: k.coll, id, name: String(e.name || e.code || id), code: String(e.code || ''), legacy: legacyFiles(e, docsOf(L.docList, kind, id)).map(({ name, source, date }) => ({ name, source, date })),
      can: { edit: hasPagePermission(u.permissions, 'archive', 'edit') } };
  }

  // ---------------- السلة ----------------

  /** عناصر السلة اللي المستخدم يشوفها: الكل لغير المقيّد بمشاريع، وإلا اللي كيانها موجود وفي نطاقه */
  private visibleTrash(u: AuthUser, trash: Row[], byKind: Record<string, J[]>): Row[] {
    if (this.unscoped(u)) return trash;
    return trash.filter((t) => (byKind[t.data.kind] || []).some((e) => e.id === t.data.personId));
  }
  async trash(u: AuthUser) {
    this.assert(u, 'view');
    const L = await this.load(u);
    const list = this.visibleTrash(u, L.trash, L.byKind).map((r) => r.data).sort((a, b) => String(b.deletedAt || '').localeCompare(String(a.deletedAt || '')));
    return { total: list.length, list: list.map((t) => ({ id: t.id, kind: t.kind, kindLabel: archKindLabel(t.kind), code: t.code || '', name: t.name || '', sectionName: t.sectionName || '', files: (t.attachments || []).length, deletedAt: t.deletedAt || '' })),
      can: { edit: hasPagePermission(u.permissions, 'archive', 'edit'), purge: u.role === 'admin' } };
  }
  /** btn-arch-restore: بيرجّع المرفقات والمستندات للكيان (ولو الكيان محذوف بيتعمل من النسخة المحفوظة) ويشيل العنصر من السلة — معاملة واحدة */
  async restore(u: AuthUser, id: string) {
    this.assert(u, 'edit');
    let name = '';
    await this.data.sync(u, { changes: [] }, {
      before: async (qr) => {
        const em = qr.manager;
        const t = ((await sharedRows(this.ds, 'archiveTrash', em)) as Row[]).find((x) => x.id === id);
        const k = t && archKind(t.data.kind);
        if (!t || !k) throw nf('العنصر مش موجود في السلة');
        const ents = (await sharedRows(this.ds, k.coll, em)) as Row[];
        const ent = ents.find((x) => x.id === t.data.personId);
        if (ent && !inProjectScope(u, k.coll, { ...ent.data, id: ent.id })) throw deny('🔒 الكيان برا نطاق مشاريعك');
        if (!ent && !this.unscoped(u)) throw deny('🔒 الكيان برا نطاق مشاريعك');
        if (!ent && !(t.data.entity && k.plural)) throw new BadRequestException({ statusCode: 400, code: 'NO_COPY', message: 'تعذر الاسترجاع — مفيش نسخة من السجل' });
        name = String(t.data.name || '');
        const changes: RecordChangeDto[] = [];
        if (ent) changes.push({ collection: k.coll, id: ent.id, op: 'upsert', baseRev: ent.rev, set: { attachments: mergeAttachments(Array.isArray(ent.data.attachments) ? ent.data.attachments : [], t.data.attachments || []) } } as RecordChangeDto);
        else changes.push({ collection: k.coll, id: String(t.data.entity.id), op: 'upsert', baseRev: 0, set: { ...t.data.entity, attachments: mergeAttachments(Array.isArray(t.data.entity.attachments) ? t.data.entity.attachments : [], t.data.attachments || []) } } as RecordChangeDto);
        for (const d of (t.data.personDocuments || []) as J[]) if (d?.id) changes.push({ collection: 'personDocuments', id: String(d.id), op: 'upsert', baseRev: 0, set: d } as RecordChangeDto);
        changes.push({ collection: 'archiveTrash', id, op: 'delete', baseRev: t.rev } as RecordChangeDto);
        changes.push({ collection: 'auditLog', id: uid(), op: 'upsert', baseRev: 0, set: { action: 'استرجاع من سلة الأرشيف', details: name, at: new Date().toISOString() } } as RecordChangeDto);
        return changes;
      },
      after: async (_qr, r) => { if (r.conflicts.length) throw new ConflictException({ statusCode: 409, code: 'CONFLICT', message: 'اتعدّل من حد تاني — حدّث الصفحة' }); },
    });
    return { id, restored: true, name };
  }
  /** btn-arch-purge: حذف نهائي لمدير النظام بس، وبيتسجّل في المراجعة (حذف ناعم: السجل بيفضل في قاعدة البيانات) */
  async purge(u: AuthUser, id: string) {
    if (u.role !== 'admin') throw deny('الحذف النهائي لمدير النظام بس');
    const t = (await this.rows('archiveTrash')).find((x) => x.id === id);
    if (!t) throw nf('العنصر مش موجود في السلة');
    const res = await this.data.sync(u, { changes: [
      { collection: 'archiveTrash', id, op: 'delete', baseRev: t.rev } as RecordChangeDto,
      { collection: 'auditLog', id: uid(), op: 'upsert', baseRev: 0, set: { action: 'حذف نهائي من سلة الأرشيف', details: `${archKindLabel(t.data.kind)}: ${t.data.name || ''}`, at: new Date().toISOString() } } as RecordChangeDto,
    ] });
    if (res.conflicts?.length) throw new ConflictException({ statusCode: 409, code: 'CONFLICT', message: 'اتعدّل من حد تاني — حدّث الصفحة' });
    return { id, purged: true };
  }
}

@ApiTags('v1 hr-archive')
@ApiBearerAuth()
@Controller('v1/hr-archive')
export class HrArchiveController {
  constructor(private readonly svc: HrArchiveService) {}
  @Get() @ApiOperation({ summary: 'أرشيف الموارد البشرية: لوحات الأنواع بعدد المجلدات والمرفقات وعدد السلة' })
  kinds(@CurrentUser() u: AuthUser) { return this.svc.kinds(u); }
  @Get('sections') @ApiOperation({ summary: 'أقسام النوع بعدد المجلدات والمرفقات' })
  sections(@CurrentUser() u: AuthUser, @Query() q: ArchiveQuery) { return this.svc.sections(u, q.kind || 'worker'); }
  @Get('people') @ApiOperation({ summary: 'مجلدات القسم (بحث بالاسم أو الكود)' })
  people(@CurrentUser() u: AuthUser, @Query() q: ArchiveQuery) { return this.svc.people(u, q); }
  @Get('folder/:kind/:id') @ApiOperation({ summary: 'مجلد: ملفاته القديمة (والجديدة من /api/attachments)' })
  folder(@CurrentUser() u: AuthUser, @Param('kind') kind: string, @Param('id') id: string) {
    return this.svc.folder(u, kind as ArchKind, id);
  }
  @Get('trash') @ApiOperation({ summary: 'سلة الأرشيف' })
  trash(@CurrentUser() u: AuthUser) { return this.svc.trash(u); }
  @Post('trash/:id/restore') @ApiOperation({ summary: 'استرجاع من السلة (صلاحية التعديل)' })
  restore(@CurrentUser() u: AuthUser, @Param('id') id: string) { return this.svc.restore(u, id); }
  @Delete('trash/:id') @ApiOperation({ summary: 'حذف نهائي من السلة (مدير النظام بس، بيتسجّل في المراجعة)' })
  purge(@CurrentUser() u: AuthUser, @Param('id') id: string) { return this.svc.purge(u, id); }
}

@Module({ imports: [DataModule], controllers: [HrArchiveController], providers: [HrArchiveService] })
export class HrArchiveModule {}
