import { BadRequestException, ConflictException, Controller, Delete, ForbiddenException, Get, Injectable, Module, NotFoundException, Param, Patch, Post, Query, Body } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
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

/**
 * D3 — أرشيف المخازن وأرشيف الحسابات (من نسخة سطح المكتب 1.3.96 «محرك الأرشيف الموحّد»): لوحات ← مجلدات ← ملفات.
 * - **مفيش جداول جديدة:** المجلد سجل في مجموعة `<hub>.archiveFolders`، والسلة `<hub>.archiveTrash`، والملفات في جدول المرفقات
 *   الموجود (مفتاحه المجموعة + معرّف المجلد) بإصداراته وفحص ملفاته.
 * - **المجلدات التلقائية** (المخازن: كل مخزن وكل صنف): بتظهر من بيانات النظام نفسها، والسجل بيتعمل أول ما تتفتح/يتضاف لها ملف (autoKey).
 * - **السلة:** حذف المجلد = نقله للسلة (السجل بيفضل متخزّن بكل بياناته، والملفات بتفضل محفوظة في جدول المرفقات) والاسترجاع
 *   بيرجّعه بنفس المعرّف فملفاته ترجع معاه. **مفيش حذف نهائي** من هنا (خط أحمر: مفيش حذف دائم للسجلات التاريخية).
 * - الصلاحيات: `warehouses.archive` / `accounts.archive` (عرض/تعديل). الكتابة بالـ rev في معاملة واحدة وبتتسجّل في المراجعة.
 */
type J = Record<string, unknown>;
type Row = { id: string; rev: number; data: J };
const uid = () => `id_${Date.now().toString(36)}${randomBytes(4).toString('hex').slice(0, 7)}`;
const s = (v: unknown) => (v == null ? '' : String(v));
const nf = (m: string) => new NotFoundException({ statusCode: 404, code: 'NOT_FOUND', message: m });
const deny = () => new ForbiddenException({ statusCode: 403, code: 'FORBIDDEN', message: 'ليس لديك صلاحية' });

interface Board { id: string; label: string; icon: string; auto?: boolean }
interface Hub { page: string; title: string; sub: string; boards: Board[] }
export const HUBS: Readonly<Record<string, Hub>> = {
  warehouses: {
    page: 'warehouses.archive', title: 'أرشيف المخازن', sub: 'مستندات المخازن والأصناف والحركات — أرفق ملفات داخل مجلد كل مخزن أو صنف، أو أنشئ مجلدات يدوية',
    boards: [{ id: 'loc', label: 'المخازن والمواقع', icon: '🏬', auto: true }, { id: 'item', label: 'الأصناف', icon: '📦', auto: true },
      { id: 'moves', label: 'حركات وفواتير المخازن', icon: '🔄' }, { id: 'docs', label: 'مستندات عامة', icon: '🗂️' }],
  },
  accounts: {
    page: 'accounts.archive', title: 'أرشيف الحسابات', sub: 'مستندات الحسابات — أنشئ مجلدات داخل كل لوحة وأرفق الملفات',
    boards: [{ id: 'exp', label: 'المصروفات والتكاليف', icon: '🧮' }, { id: 'rev', label: 'الإيرادات والتحصيلات', icon: '💰' },
      { id: 'tax', label: 'الضرائب والإقرارات', icon: '🏛️' }, { id: 'docs', label: 'مستندات عامة', icon: '🗂️' }],
  },
};

export class CreateFolderDto {
  @ApiProperty() @IsString() @MaxLength(60) board: string;
  @ApiPropertyOptional({ description: 'اسم المجلد اليدوي (مطلوب لو مفيش autoKey)' }) @IsOptional() @IsString() @MaxLength(200) name?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(60) code?: string;
  @ApiPropertyOptional({ description: 'مجلد تلقائي: loc:<id> أو item:<id> (المخازن بس)' }) @IsOptional() @IsString() @MaxLength(120) autoKey?: string;
}
export class RenameFolderDto {
  @ApiProperty() @IsString() @MinLength(1) @MaxLength(200) name: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(60) code?: string;
}
export class FolderQuery {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) q?: string;
}

@Injectable()
export class ArchiveHubService {
  constructor(@InjectDataSource() private readonly ds: DataSource, private readonly data: DataService) {}

  /** 403 قبل 404: اسم الأرشيف غير المعروف مايتكشفش لمستخدم مالوش صلاحية تعديل أي أرشيف */
  private hub(u: AuthUser, h: string): Hub {
    const x = HUBS[h];
    if (!x) { if (!Object.values(HUBS).some((y) => hasPagePermission(u.permissions, y.page, 'edit'))) throw deny(); throw nf('أرشيف غير معروف'); }
    return x;
  }
  private assert(u: AuthUser, hub: Hub, a: 'view' | 'edit') { if (!hasPagePermission(u.permissions, hub.page, a)) throw deny(); }
  private fc = (h: string) => `${h}.archiveFolders`;
  private tc = (h: string) => `${h}.archiveTrash`;
  private rows(c: string): Promise<Row[]> { return sharedRows(this.ds, c) as Promise<Row[]>; }

  /** عدد الملفات الحالية (آخر إصدار) لكل مجلد */
  private async counts(h: string): Promise<Map<string, number>> {
    const rs: { owner_id: string; n: string }[] = await this.ds.query(
      `SELECT owner_id, COUNT(*) AS n FROM attachments WHERE owner_collection = $1 AND deleted_at IS NULL AND content IS NOT NULL AND superseded_at IS NULL GROUP BY owner_id`, [this.fc(h)]);
    return new Map(rs.map((r) => [r.owner_id, Number(r.n)]));
  }
  /** المجلدات التلقائية للوحة (المخازن بس): من بيانات النظام نفسها، بدون إنشاء سجل */
  private async autoList(h: string, board: string): Promise<{ autoKey: string; name: string; code: string }[]> {
    if (h !== 'warehouses') return [];
    const coll = board === 'loc' ? 'warehouses.locations' : board === 'item' ? 'warehouses.items' : '';
    if (!coll) return [];
    return (await this.rows(coll)).map((r) => ({ autoKey: `${board}:${r.id}`, name: s(r.data.name) || r.id, code: s(r.data.code) || (board === 'loc' ? r.id : '') }));
  }
  private async folders(h: string, board: string) {
    const [recs, counts, autos] = await Promise.all([this.rows(this.fc(h)), this.counts(h), this.autoList(h, board)]);
    const mine = recs.filter((r) => r.data.board === board);
    const out: { key: string; id: string; name: string; code: string; auto: boolean; autoKey: string; files: number }[] = [];
    for (const a of autos) {
      const rec = mine.find((r) => r.data.autoKey === a.autoKey);
      out.push({ key: rec ? rec.id : `auto:${a.autoKey}`, id: rec ? rec.id : '', name: a.name, code: a.code, auto: true, autoKey: a.autoKey, files: rec ? counts.get(rec.id) || 0 : 0 });
    }
    for (const r of mine.filter((x) => !x.data.autoKey)) out.push({ key: r.id, id: r.id, name: s(r.data.name), code: s(r.data.code), auto: false, autoKey: '', files: counts.get(r.id) || 0 });
    return out.sort((a, b) => arBase(a.name, b.name));
  }
  private audit(action: string, details: string): RecordChangeDto {
    return { collection: 'auditLog', id: uid(), op: 'upsert', baseRev: 0, set: { action, details, at: new Date().toISOString() } } as RecordChangeDto;
  }
  private conflict() { return new ConflictException({ statusCode: 409, code: 'CONFLICT', message: 'اتعدّل من حد تاني — حدّث الصفحة' }); }

  async overview(u: AuthUser, h: string) {
    const hub = this.hub(u, h); this.assert(u, hub, 'view');
    const boards = await Promise.all(hub.boards.map(async (b) => {
      const fl = await this.folders(h, b.id);
      return { ...b, folders: fl.length, files: fl.reduce((n, f) => n + f.files, 0) };
    }));
    const trash = (await this.rows(this.tc(h))).length;
    return { hub: h, title: hub.title, sub: hub.sub, boards, trash, can: { edit: hasPagePermission(u.permissions, hub.page, 'edit') } };
  }
  async list(u: AuthUser, h: string, board: string, q?: string) {
    const hub = this.hub(u, h); this.assert(u, hub, 'view');
    const b = hub.boards.find((x) => x.id === board); if (!b) throw nf('لوحة غير معروفة');
    const needle = s(q).trim().toLowerCase();
    const list = (await this.folders(h, board)).filter((f) => !needle || `${f.name} ${f.code}`.toLowerCase().includes(needle));
    return { hub: h, board: b, collection: this.fc(h), folders: list, can: { edit: hasPagePermission(u.permissions, hub.page, 'edit') } };
  }
  async folder(u: AuthUser, h: string, id: string) {
    const hub = this.hub(u, h); this.assert(u, hub, 'view');
    const r = (await this.rows(this.fc(h))).find((x) => x.id === id); if (!r) throw nf('المجلد غير موجود');
    const files = (await this.counts(h)).get(id) || 0;
    return { id, rev: r.rev, board: s(r.data.board), name: s(r.data.name), code: s(r.data.code), auto: !!r.data.autoKey, collection: this.fc(h), files,
      can: { edit: hasPagePermission(u.permissions, hub.page, 'edit') } };
  }
  /** إنشاء مجلد يدوي، أو تفعيل مجلد تلقائي (idempotent بالـ autoKey) */
  async create(u: AuthUser, h: string, dto: CreateFolderDto) {
    const hub = this.hub(u, h); this.assert(u, hub, 'edit');
    const b = hub.boards.find((x) => x.id === dto.board); if (!b) throw nf('لوحة غير معروفة');
    const existing = await this.rows(this.fc(h));
    let name = s(dto.name).trim(), code = s(dto.code).trim(), autoKey = '';
    if (dto.autoKey) {
      if (!b.auto) throw new BadRequestException({ statusCode: 400, code: 'NOT_AUTO_BOARD', message: 'اللوحة دي مفيهاش مجلدات تلقائية' });
      const a = (await this.autoList(h, dto.board)).find((x) => x.autoKey === dto.autoKey);
      if (!a) throw nf('العنصر غير موجود');
      const hit = existing.find((r) => r.data.autoKey === a.autoKey);
      if (hit) return this.folder(u, h, hit.id);
      name = a.name; code = a.code; autoKey = a.autoKey;
    }
    if (!name) throw new BadRequestException({ statusCode: 400, code: 'NAME_REQUIRED', message: 'اسم المجلد مطلوب' });
    if (!autoKey && existing.some((r) => r.data.board === dto.board && !r.data.autoKey && s(r.data.name).trim().toLowerCase() === name.toLowerCase()))
      throw new ConflictException({ statusCode: 409, code: 'DUPLICATE_NAME', message: 'في مجلد بنفس الاسم في اللوحة دي' });
    const id = uid();
    const res = await this.data.sync(u, { changes: [
      { collection: this.fc(h), id, op: 'upsert', baseRev: 0, set: { id, board: dto.board, name, code, autoKey, createdAt: new Date().toISOString(), createdBy: u.username } } as RecordChangeDto,
      this.audit(`${hub.title}: إنشاء مجلد`, name),
    ] });
    if (res.conflicts?.length) throw this.conflict();
    return this.folder(u, h, id);
  }
  async rename(u: AuthUser, h: string, id: string, dto: RenameFolderDto) {
    const hub = this.hub(u, h); this.assert(u, hub, 'edit');
    const r = (await this.rows(this.fc(h))).find((x) => x.id === id); if (!r) throw nf('المجلد غير موجود');
    if (r.data.autoKey) throw new BadRequestException({ statusCode: 400, code: 'AUTO_FOLDER', message: 'المجلد التلقائي اسمه من بيانات النظام' });
    const name = dto.name.trim();
    if (!name) throw new BadRequestException({ statusCode: 400, code: 'NAME_REQUIRED', message: 'اسم المجلد مطلوب' });
    const res = await this.data.sync(u, { changes: [
      { collection: this.fc(h), id, op: 'upsert', baseRev: r.rev, set: { name, code: s(dto.code).trim() } } as RecordChangeDto,
      this.audit(`${hub.title}: تعديل مجلد`, `${s(r.data.name)} ← ${name}`),
    ] });
    if (res.conflicts?.length) throw this.conflict();
    return this.folder(u, h, id);
  }

  // ---------------- السلة (استرجاع بس) ----------------
  /** نقل المجلد للسلة: لقطة كاملة من السجل، والملفات بتفضل محفوظة بمعرّف المجلد */
  async trashFolder(u: AuthUser, h: string, id: string) {
    const hub = this.hub(u, h); this.assert(u, hub, 'edit');
    const r = (await this.rows(this.fc(h))).find((x) => x.id === id); if (!r) throw nf('المجلد غير موجود');
    const tid = uid();
    const files = (await this.counts(h)).get(id) || 0;
    const res = await this.data.sync(u, { changes: [
      { collection: this.tc(h), id: tid, op: 'upsert', baseRev: 0, set: { id: tid, folderId: id, entity: { ...r.data, id }, name: s(r.data.name), board: s(r.data.board), files, deletedAt: new Date().toISOString(), deletedBy: u.username } } as RecordChangeDto,
      { collection: this.fc(h), id, op: 'delete', baseRev: r.rev } as RecordChangeDto,
      this.audit(`${hub.title}: نقل مجلد للسلة`, s(r.data.name)),
    ] });
    if (res.conflicts?.length) throw this.conflict();
    return { id, trashed: true, trashId: tid, name: s(r.data.name), files };
  }
  async trash(u: AuthUser, h: string) {
    const hub = this.hub(u, h); this.assert(u, hub, 'view');
    const list = (await this.rows(this.tc(h))).map((r) => r.data).sort((a, b) => s(b.deletedAt).localeCompare(s(a.deletedAt)));
    return { total: list.length, list: list.map((t) => ({ id: s(t.id), name: s(t.name), board: s(t.board), boardLabel: hub.boards.find((b) => b.id === t.board)?.label || '', files: Number(t.files) || 0, deletedAt: s(t.deletedAt), deletedBy: s(t.deletedBy) })),
      can: { edit: hasPagePermission(u.permissions, hub.page, 'edit') } };
  }
  async restore(u: AuthUser, h: string, trashId: string) {
    const hub = this.hub(u, h); this.assert(u, hub, 'edit');
    const t = (await this.rows(this.tc(h))).find((x) => x.id === trashId); if (!t) throw nf('العنصر مش موجود في السلة');
    const ent = (t.data.entity || {}) as J; const fid = s(t.data.folderId);
    const cur = (await this.rows(this.fc(h))).find((x) => x.id === fid);
    if (cur) throw new ConflictException({ statusCode: 409, code: 'ALREADY_EXISTS', message: 'المجلد موجود بالفعل' });
    if (!ent.autoKey && (await this.rows(this.fc(h))).some((r) => r.data.board === ent.board && !r.data.autoKey && s(r.data.name).trim().toLowerCase() === s(ent.name).trim().toLowerCase()))
      throw new ConflictException({ statusCode: 409, code: 'DUPLICATE_NAME', message: 'في مجلد بنفس الاسم دلوقتي — غيّر اسمه الأول' });
    const res = await this.data.sync(u, { changes: [
      { collection: this.fc(h), id: fid, op: 'upsert', baseRev: 0, set: ent } as RecordChangeDto,
      { collection: this.tc(h), id: trashId, op: 'delete', baseRev: t.rev } as RecordChangeDto,
      this.audit(`${hub.title}: استرجاع مجلد من السلة`, s(t.data.name)),
    ] });
    if (res.conflicts?.length) throw this.conflict();
    return { id: fid, restored: true, name: s(t.data.name) };
  }
}

@ApiTags('v1 archive-hub')
@ApiBearerAuth()
@Controller('v1/archive-hub')
export class ArchiveHubController {
  constructor(private readonly svc: ArchiveHubService) {}
  @Get(':hub') @ApiOperation({ summary: 'أرشيف المخازن/الحسابات: اللوحات بعدد المجلدات والملفات وعدد السلة' })
  overview(@CurrentUser() u: AuthUser, @Param('hub') hub: string) { return this.svc.overview(u, hub); }
  @Get(':hub/trash') @ApiOperation({ summary: 'سلة الأرشيف (استرجاع بس)' })
  trash(@CurrentUser() u: AuthUser, @Param('hub') hub: string) { return this.svc.trash(u, hub); }
  @Post(':hub/trash/:id/restore') @ApiOperation({ summary: 'استرجاع مجلد من السلة (صلاحية التعديل)' })
  restore(@CurrentUser() u: AuthUser, @Param('hub') hub: string, @Param('id') id: string) { return this.svc.restore(u, hub, id); }
  @Get(':hub/boards/:board') @ApiOperation({ summary: 'مجلدات لوحة (بحث بالاسم أو الكود)' })
  list(@CurrentUser() u: AuthUser, @Param('hub') hub: string, @Param('board') board: string, @Query() q: FolderQuery) { return this.svc.list(u, hub, board, q.q); }
  @Post(':hub/folders') @ApiOperation({ summary: 'إنشاء مجلد يدوي أو تفعيل مجلد تلقائي' })
  create(@CurrentUser() u: AuthUser, @Param('hub') hub: string, @Body() dto: CreateFolderDto) { return this.svc.create(u, hub, dto); }
  @Get(':hub/folders/:id') @ApiOperation({ summary: 'مجلد (الملفات من /api/attachments بنفس المجموعة والمعرّف)' })
  folder(@CurrentUser() u: AuthUser, @Param('hub') hub: string, @Param('id') id: string) { return this.svc.folder(u, hub, id); }
  @Patch(':hub/folders/:id') @ApiOperation({ summary: 'إعادة تسمية مجلد يدوي' })
  rename(@CurrentUser() u: AuthUser, @Param('hub') hub: string, @Param('id') id: string, @Body() dto: RenameFolderDto) { return this.svc.rename(u, hub, id, dto); }
  @Delete(':hub/folders/:id') @ApiOperation({ summary: 'نقل المجلد للسلة (مش حذف: ملفاته محفوظة وبيترجّع)' })
  trashFolder(@CurrentUser() u: AuthUser, @Param('hub') hub: string, @Param('id') id: string) { return this.svc.trashFolder(u, hub, id); }
}

@Module({ imports: [DataModule], controllers: [ArchiveHubController], providers: [ArchiveHubService] })
export class ArchiveHubModule {}
