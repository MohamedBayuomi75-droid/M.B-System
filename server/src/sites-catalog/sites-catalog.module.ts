import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, Injectable, Module, NotFoundException, Param, Patch, Post, Query } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { IsBoolean, IsIn, IsInt, IsOptional, IsString, Matches, MaxLength, Min } from 'class-validator';
import { randomBytes } from 'crypto';
import { DataSource } from 'typeorm';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser } from '../authz/decorators';
import { hasPagePermission } from '../authz/effective-permissions';
import { sharedRows } from '../common/coalesce';
import { lockedCode } from '../common/code-lock';
import { Idempotent } from '../common/idempotency';
import { IsMoneyString } from '../common/money.validators';
import { Money } from '../common/money';
import type { RecordChangeDto } from '../data/data.dto';
import { DataModule } from '../data/data.module';
import { DataService } from '../data/data.service';
import { ProjectsModule } from '../projects/projects.module';
import { ProjectsService } from '../projects/projects.service';

/**
 * D5 — المواقع (فرص/مواقع قبل المشروع) وكتالوج بنود المقايسة.
 * - **مفيش جداول جديدة ولا migrations:** سجلات في `sites` و`clients.boqCatalog`، والكتابة بـ DataService.sync (rev + مراجعة).
 * - المواقع: صفحتها `projects`. الحالة: new ← visited ← quoted، أو lost (بسبب)، وwon بالتحويل لمشروع بس. التحويل بيعدّي على
 *   `ProjectsService.create` (نفس قواعد المشروع: كود تلقائي، صلاحية «إضافة» على المشاريع، المراجعة) ومرة واحدة لكل موقع.
 *   مفيش حذف: الموقع الخسران بيفضل محفوظ.
 * - الكتالوج: صفحته `clients.boqs`. الكود ثابت بعد الإنشاء (D2) وفريد، والسعر مبلغ نصي بـ6 خانات (Money)، ومفيش حذف (تعطيل بس).
 *   السعر هنا «مقترح» بيتنسخ في بند المقايسة وقت الإضافة (مابيتغيرش بأثر رجعي لو الكتالوج اتعدّل).
 */
type J = Record<string, unknown>;
type Row = { id: string; rev: number; data: J };
const uid = () => `id_${Date.now().toString(36)}${randomBytes(4).toString('hex').slice(0, 7)}`;
const s = (v: unknown) => (v == null ? '' : String(v));
const bad = (code: string, message: string) => new BadRequestException({ statusCode: 400, code, message });
const deny = () => new ForbiddenException({ statusCode: 403, code: 'FORBIDDEN', message: 'ليس لديك صلاحية' });
const nf = (m: string) => new NotFoundException({ statusCode: 404, code: 'NOT_FOUND', message: m });
const conflict = () => new ConflictException({ statusCode: 409, code: 'CONFLICT', message: 'اتعدّل من حد تاني — حدّث الصفحة' });
export const SITES = 'sites', CATALOG = 'clients.boqCatalog';
export const SITE_STATUSES: Record<string, string> = { new: 'جديد', visited: 'اتعاين', quoted: 'اتسعّر', won: 'اتحوّل لمشروع', lost: 'خسران' };
const SETTABLE = ['new', 'visited', 'quoted', 'lost'];
const money = (v: unknown) => (v == null || v === '' ? '0.000000' : Money.of(String(v)).toFixed());

export class SiteDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(60) code?: string;
  @ApiProperty() @IsString() @MaxLength(200) name: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) address?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(80) customerId?: string;
  @ApiPropertyOptional({ example: '1500000' }) @IsOptional() @IsMoneyString() estValue?: string;
  @ApiPropertyOptional({ example: '2026-12-20' }) @IsOptional() @Matches(/^(\d{4}-\d{2}-\d{2})?$/) visitDate?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(4000) notes?: string;
}
export class UpdateSiteDto extends SiteDto { @ApiProperty() @IsInt() @Min(1) rev: number; }
export class SiteStatusDto {
  @ApiProperty() @IsInt() @Min(1) rev: number;
  @ApiProperty({ enum: SETTABLE }) @IsIn(SETTABLE) status: string;
  @ApiPropertyOptional({ description: 'إلزامي للخسران' }) @IsOptional() @IsString() @MaxLength(1000) reason?: string;
}
export class ConvertSiteDto { @ApiProperty() @IsInt() @Min(1) rev: number; }
export class CatalogItemDto {
  @ApiPropertyOptional({ description: 'فاضي = ITM- تلقائي' }) @IsOptional() @IsString() @MaxLength(100) code?: string;
  @ApiProperty() @IsString() @MaxLength(400) name: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(40) unit?: string;
  @ApiPropertyOptional({ example: '150.25' }) @IsOptional() @IsMoneyString() price?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(100) category?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(1000) notes?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() active?: boolean;
}
export class UpdateCatalogItemDto extends CatalogItemDto { @ApiProperty() @IsInt() @Min(1) rev: number; }
export class ListQuery {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) q?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(40) status?: string;
  @ApiPropertyOptional({ description: 'للكتالوج: 1 = الفعّال بس' }) @IsOptional() @IsString() @MaxLength(5) active?: string;
}
const norm = (v: unknown) => s(v).toLowerCase().replace(/[ً-ْـ]/g, '').replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').trim();

@Injectable()
export class SitesCatalogService {
  constructor(@InjectDataSource() private readonly ds: DataSource, private readonly data: DataService, private readonly projects: ProjectsService) {}
  private rows(c: string): Promise<Row[]> { return sharedRows(this.ds, c) as Promise<Row[]>; }
  private assert(u: AuthUser, page: string, a: 'view' | 'add' | 'edit') { if (!hasPagePermission(u.permissions, page, a)) throw deny(); }
  private audit(action: string, details: string): RecordChangeDto {
    return { collection: 'auditLog', id: uid(), op: 'upsert', baseRev: 0, set: { action, details, at: new Date().toISOString() } } as RecordChangeDto;
  }
  private nextCode(rows: Row[], prefix: string) {
    let max = 0; for (const r of rows) { const m = new RegExp(`^${prefix}-(\\d+)$`, 'i').exec(s(r.data.code)); if (m) max = Math.max(max, Number(m[1])); }
    return `${prefix}-${String(max + 1).padStart(4, '0')}`;
  }
  private async write(u: AuthUser, change: RecordChangeDto, auditAction: string, auditDetails: string) {
    const res = await this.data.sync(u, { changes: [change, this.audit(auditAction, auditDetails)] });
    if (res.conflicts?.length) throw conflict();
  }

  // ---------------- المواقع (صفحة projects) ----------------
  private siteOut(r: Row) { const d = r.data; return { id: r.id, rev: r.rev, code: s(d.code), name: s(d.name), address: s(d.address), customerId: s(d.customerId), customerName: s(d.customerName), estValue: money(d.estValue), visitDate: s(d.visitDate), status: s(d.status) || 'new', statusLabel: SITE_STATUSES[s(d.status) || 'new'] ?? s(d.status), lostReason: s(d.lostReason), notes: s(d.notes), projectId: s(d.projectId), projectCode: s(d.projectCode), createdAt: s(d.createdAt) }; }
  private async customerName(id?: string) {
    if (!id) return '';
    const c = (await this.rows('clients.customers')).find((x) => x.id === id);
    if (!c) throw bad('CUSTOMER_NOT_FOUND', 'العميل غير موجود');
    return s(c.data.name);
  }
  async listSites(u: AuthUser, q: ListQuery) {
    this.assert(u, 'projects', 'view');
    const needle = norm(q.q);
    const list = (await this.rows(SITES)).map((r) => this.siteOut(r))
      .filter((x) => (!q.status || x.status === q.status) && (!needle || norm(`${x.code} ${x.name} ${x.address} ${x.customerName}`).includes(needle)))
      .sort((a, b) => b.code.localeCompare(a.code, undefined, { numeric: true }));
    const counts: Record<string, number> = {}; for (const x of list) counts[x.status] = (counts[x.status] || 0) + 1;
    return { total: list.length, counts, statuses: SITE_STATUSES, list, can: { add: hasPagePermission(u.permissions, 'projects', 'add'), edit: hasPagePermission(u.permissions, 'projects', 'edit') } };
  }
  async getSite(u: AuthUser, id: string) {
    this.assert(u, 'projects', 'view');
    const r = (await this.rows(SITES)).find((x) => x.id === id); if (!r) throw nf('الموقع غير موجود');
    return this.siteOut(r);
  }
  async createSite(u: AuthUser, dto: SiteDto) {
    this.assert(u, 'projects', 'add');
    const name = dto.name.trim(); if (!name) throw bad('NAME_REQUIRED', 'اسم الموقع مطلوب');
    const all = await this.rows(SITES);
    if (all.some((r) => norm(r.data.name) === norm(name) && norm(r.data.address) === norm(dto.address))) throw new ConflictException({ statusCode: 409, code: 'DUPLICATE_SITE', message: 'الموقع ده متسجّل قبل كده بنفس الاسم والعنوان' });
    const code = dto.code?.trim() || this.nextCode(all, 'SITE');
    if (all.some((r) => norm(r.data.code) === norm(code))) throw new ConflictException({ statusCode: 409, code: 'DUPLICATE_CODE', message: 'الكود مستخدم' });
    const id = uid();
    await this.write(u, { collection: SITES, id, op: 'upsert', baseRev: 0, set: { id, code, name, address: s(dto.address).trim(), customerId: s(dto.customerId), customerName: await this.customerName(dto.customerId), estValue: money(dto.estValue), visitDate: s(dto.visitDate), status: 'new', notes: s(dto.notes).trim(), createdAt: new Date().toISOString(), createdBy: u.username } } as RecordChangeDto, 'مواقع: إضافة موقع', `${code} ${name}`);
    return this.getSite(u, id);
  }
  async updateSite(u: AuthUser, id: string, dto: UpdateSiteDto) {
    this.assert(u, 'projects', 'edit');
    const r = (await this.rows(SITES)).find((x) => x.id === id); if (!r) throw nf('الموقع غير موجود');
    if (r.rev !== dto.rev) throw conflict();
    const name = dto.name.trim(); if (!name) throw bad('NAME_REQUIRED', 'اسم الموقع مطلوب');
    const converted = s(r.data.status) === 'won';
    const set: J = converted
      ? { notes: s(dto.notes).trim() } // بعد التحويل: الملاحظات بس — باقي البيانات انتقلت للمشروع
      : { code: lockedCode(s(r.data.code), dto.code) ?? s(r.data.code), name, address: s(dto.address).trim(), customerId: s(dto.customerId), customerName: await this.customerName(dto.customerId), estValue: money(dto.estValue), visitDate: s(dto.visitDate), notes: s(dto.notes).trim() };
    await this.write(u, { collection: SITES, id, op: 'upsert', baseRev: r.rev, set } as RecordChangeDto, 'مواقع: تعديل موقع', `${s(r.data.code)} ${name}`);
    return this.getSite(u, id);
  }
  async setSiteStatus(u: AuthUser, id: string, dto: SiteStatusDto) {
    this.assert(u, 'projects', 'edit');
    const r = (await this.rows(SITES)).find((x) => x.id === id); if (!r) throw nf('الموقع غير موجود');
    if (r.rev !== dto.rev) throw conflict();
    if (s(r.data.status) === 'won') throw new ConflictException({ statusCode: 409, code: 'SITE_CONVERTED', message: 'الموقع اتحوّل لمشروع — الحالة بقت من المشروع' });
    const reason = s(dto.reason).trim();
    if (dto.status === 'lost' && !reason) throw bad('REASON_REQUIRED', 'سبب الخسارة مطلوب');
    await this.write(u, { collection: SITES, id, op: 'upsert', baseRev: r.rev, set: { status: dto.status, lostReason: dto.status === 'lost' ? reason : '' } } as RecordChangeDto, 'مواقع: تغيير حالة', `${s(r.data.code)} ← ${SITE_STATUSES[dto.status]}${reason ? ` (${reason})` : ''}`);
    return this.getSite(u, id);
  }
  /** تحويل موقع لمشروع: مرة واحدة. الصلاحية «تعديل» على المواقع + «إضافة» على المشاريع (جوه ProjectsService.create) */
  async convert(u: AuthUser, id: string, dto: ConvertSiteDto) {
    this.assert(u, 'projects', 'edit'); this.assert(u, 'projects', 'add');
    const r = (await this.rows(SITES)).find((x) => x.id === id); if (!r) throw nf('الموقع غير موجود');
    if (r.rev !== dto.rev) throw conflict();
    const st = s(r.data.status) || 'new';
    if (st === 'won' || s(r.data.projectId)) throw new ConflictException({ statusCode: 409, code: 'ALREADY_CONVERTED', message: 'الموقع اتحوّل لمشروع قبل كده' });
    if (st === 'lost') throw new ConflictException({ statusCode: 409, code: 'SITE_LOST', message: 'الموقع خسران — أعد فتحه (جديد) الأول' });
    if (!s(r.data.customerId)) throw bad('CUSTOMER_REQUIRED', 'اربط الموقع بعميل قبل التحويل لمشروع (المشروع مابيتعملش من غير عميل)');
    const value = money(r.data.estValue);
    const p = await this.projects.create(u, { name: s(r.data.name), customerId: s(r.data.customerId), value: Money.of(value).isZero() ? undefined : value, notes: `من الموقع ${s(r.data.code)}${s(r.data.address) ? ` — ${s(r.data.address)}` : ''}` } as never) as J;
    await this.write(u, { collection: SITES, id, op: 'upsert', baseRev: r.rev, set: { status: 'won', projectId: s(p.id), projectCode: s(p.code), convertedAt: new Date().toISOString(), convertedBy: u.username } } as RecordChangeDto, 'مواقع: تحويل لمشروع', `${s(r.data.code)} ← ${s(p.code)}`);
    return { site: await this.getSite(u, id), project: { id: s(p.id), code: s(p.code), name: s(p.name) } };
  }

  // ---------------- الكتالوج (صفحة clients.boqs) ----------------
  private itemOut(r: Row) { const d = r.data; return { id: r.id, rev: r.rev, code: s(d.code), name: s(d.name), unit: s(d.unit), price: money(d.price), category: s(d.category), notes: s(d.notes), active: d.active !== false }; }
  async listCatalog(u: AuthUser, q: ListQuery) {
    this.assert(u, 'clients.boqs', 'view');
    const needle = norm(q.q);
    const list = (await this.rows(CATALOG)).map((r) => this.itemOut(r))
      .filter((x) => (q.active !== '1' || x.active) && (!needle || norm(`${x.code} ${x.name} ${x.category}`).includes(needle)))
      .sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true }));
    return { total: list.length, list, can: { add: hasPagePermission(u.permissions, 'clients.boqs', 'add'), edit: hasPagePermission(u.permissions, 'clients.boqs', 'edit') } };
  }
  async createItem(u: AuthUser, dto: CatalogItemDto) {
    this.assert(u, 'clients.boqs', 'add');
    const name = dto.name.trim(); if (!name) throw bad('NAME_REQUIRED', 'اسم البند مطلوب');
    const all = await this.rows(CATALOG);
    const code = dto.code?.trim() || this.nextCode(all, 'ITM');
    if (all.some((r) => norm(r.data.code) === norm(code))) throw new ConflictException({ statusCode: 409, code: 'DUPLICATE_CODE', message: 'كود البند مستخدم' });
    const id = uid();
    await this.write(u, { collection: CATALOG, id, op: 'upsert', baseRev: 0, set: { id, code, name, unit: s(dto.unit).trim(), price: money(dto.price), category: s(dto.category).trim(), notes: s(dto.notes).trim(), active: dto.active !== false, createdAt: new Date().toISOString() } } as RecordChangeDto, 'كتالوج البنود: إضافة', `${code} ${name}`);
    return this.itemOut((await this.rows(CATALOG)).find((x) => x.id === id)!);
  }
  async updateItem(u: AuthUser, id: string, dto: UpdateCatalogItemDto) {
    this.assert(u, 'clients.boqs', 'edit');
    const r = (await this.rows(CATALOG)).find((x) => x.id === id); if (!r) throw nf('البند غير موجود');
    if (r.rev !== dto.rev) throw conflict();
    const name = dto.name.trim(); if (!name) throw bad('NAME_REQUIRED', 'اسم البند مطلوب');
    const code = lockedCode(s(r.data.code), dto.code) ?? s(r.data.code);
    await this.write(u, { collection: CATALOG, id, op: 'upsert', baseRev: r.rev, set: { code, name, unit: s(dto.unit).trim(), price: money(dto.price), category: s(dto.category).trim(), notes: s(dto.notes).trim(), active: dto.active !== false } } as RecordChangeDto, 'كتالوج البنود: تعديل', `${code} ${name}`);
    return this.itemOut((await this.rows(CATALOG)).find((x) => x.id === id)!);
  }
}

@ApiTags('v1 sites')
@ApiBearerAuth()
@Controller('v1/sites')
export class SitesController {
  constructor(private readonly svc: SitesCatalogService) {}
  @Get() @ApiOperation({ summary: 'المواقع (قبل المشروع) مع العدّادات والفلاتر' })
  list(@CurrentUser() u: AuthUser, @Query() q: ListQuery) { return this.svc.listSites(u, q); }
  @Get(':id') get(@CurrentUser() u: AuthUser, @Param('id') id: string) { return this.svc.getSite(u, id); }
  @Post() @Idempotent() @ApiOperation({ summary: 'إضافة موقع (الكود SITE- تلقائي)' })
  create(@CurrentUser() u: AuthUser, @Body() dto: SiteDto) { return this.svc.createSite(u, dto); }
  @Patch(':id') @Idempotent() @ApiOperation({ summary: 'تعديل موقع (الكود ثابت). بعد التحويل: الملاحظات بس' })
  update(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: UpdateSiteDto) { return this.svc.updateSite(u, id, dto); }
  @Post(':id/status') @Idempotent() @ApiOperation({ summary: 'تغيير الحالة (جديد/اتعاين/اتسعّر/خسران بسبب). «اتحوّل» بالتحويل بس' })
  status(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: SiteStatusDto) { return this.svc.setSiteStatus(u, id, dto); }
  @Post(':id/convert') @Idempotent() @ApiOperation({ summary: 'تحويل الموقع لمشروع (مرة واحدة) بنفس قواعد إنشاء المشروع' })
  convert(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: ConvertSiteDto) { return this.svc.convert(u, id, dto); }
}

@ApiTags('v1 boq-catalog')
@ApiBearerAuth()
@Controller('v1/boq-catalog')
export class BoqCatalogController {
  constructor(private readonly svc: SitesCatalogService) {}
  @Get() @ApiOperation({ summary: 'كتالوج بنود المقايسة (active=1 للفعّال بس)' })
  list(@CurrentUser() u: AuthUser, @Query() q: ListQuery) { return this.svc.listCatalog(u, q); }
  @Post() @Idempotent() @ApiOperation({ summary: 'إضافة بند للكتالوج (الكود ITM- تلقائي، والسعر مبلغ نصي)' })
  create(@CurrentUser() u: AuthUser, @Body() dto: CatalogItemDto) { return this.svc.createItem(u, dto); }
  @Patch(':id') @Idempotent() @ApiOperation({ summary: 'تعديل بند (الكود ثابت، والتعطيل بدل الحذف)' })
  update(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: UpdateCatalogItemDto) { return this.svc.updateItem(u, id, dto); }
}

@Module({ imports: [DataModule, ProjectsModule], controllers: [SitesController, BoqCatalogController], providers: [SitesCatalogService] })
export class SitesCatalogModule {}
