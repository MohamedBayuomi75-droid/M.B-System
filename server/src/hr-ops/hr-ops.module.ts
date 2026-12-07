import { BadRequestException, Body, ConflictException, Controller, Delete, ForbiddenException, Get, Injectable, Module, NotFoundException, Param, Post, Query } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min, MinLength } from 'class-validator';
import { randomBytes } from 'crypto';
import { DataSource, EntityManager } from 'typeorm';
import type { AuthUser } from '../auth/auth.types';
import { hasPagePermission } from '../authz/effective-permissions';
import { CurrentUser } from '../authz/decorators';
import { arBase } from '../common/collate';
import { sharedRows } from '../common/coalesce';
import { toInt } from '../dailies/dailies-rules';
import type { RecordChangeDto } from '../data/data.dto';
import { DataModule } from '../data/data.module';
import { DataService } from '../data/data.service';
import { inProjectScope } from '../data/policy';
import { cairoTodayIso } from '../parties/parties.service';
import {
  filterTransfers, groupPerf, J, PERF_COLL, PERF_KINDS, PERF_SECTIONS, PerfKind, perfScore, projectIdByName, refName, TR_COLL, TR_KINDS, TrKind, trKindLabel,
} from './hr-ops-rules';

/**
 * 13م.4ب (DEC-0156 م-2): «حركة ونقل الموارد» و«تقييم الأداء» (pages-ops.js).
 * - **مفيش جداول جديدة (ق-2):** نفس السجلات `resourceTransfers` و`performanceReviews`، والكتابة من DataService.sync بالـ rev وفي سجل التغييرات.
 * - أمر النقل زي القديمة بيغيّر مشروع المورد نفسه (project + projectSince، والموظف project بس) في نفس المعاملة، وبيكتب «نقل مورد» في سجل المراجعة.
 *   زيادة: المعرّف (projectId / fromProjectId / toProjectId) بيتكتب لما الاسم يطابق مشروع واحد، عشان نطاق المشاريع والربط يفضلوا صح.
 * - الصلاحيات: صفحة `transfers` و`performance` (عرض/إضافة/حذف)، ونطاق المشاريع على أوامر النقل والموارد.
 */
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const uid = () => `id_${Date.now().toString(36)}${randomBytes(4).toString('hex').slice(0, 7)}`;
const deny = (m = 'ليس لديك صلاحية') => new ForbiddenException({ statusCode: 403, code: 'FORBIDDEN', message: m });
const bad = (m: string) => new BadRequestException({ statusCode: 400, code: 'VALIDATION', message: m });
type Row = { id: string; rev: number; data: J };

export class TransfersQuery {
  @ApiPropertyOptional({ enum: TR_KINDS }) @IsOptional() @IsIn(['', ...TR_KINDS]) kind?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) q?: string;
}
export class CreateTransferDto {
  @ApiProperty({ enum: TR_KINDS }) @IsIn(TR_KINDS) kind: TrKind;
  @ApiProperty() @IsString() @MinLength(1) @MaxLength(80) refId: string;
  @ApiPropertyOptional() @IsOptional() @Matches(DAY, { message: 'التاريخ لازم YYYY-MM-DD' }) date?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) fromProject?: string;
  @ApiProperty() @IsString() @MaxLength(200) toProject: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(80) driverId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) statusBefore?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) statusAfter?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) reason?: string;
}
export class CreatePerfReviewDto {
  @ApiProperty({ enum: PERF_KINDS }) @IsIn(PERF_KINDS) kind: PerfKind;
  @ApiProperty() @IsString() @MinLength(1) @MaxLength(80) personId: string;
  @ApiPropertyOptional() @IsOptional() @Matches(DAY, { message: 'التاريخ لازم YYYY-MM-DD' }) date?: string;
  @ApiProperty({ minimum: 0, maximum: 10 }) @Type(() => Number) @IsInt() @Min(0) @Max(10) commitment: number;
  @ApiProperty({ minimum: 0, maximum: 10 }) @Type(() => Number) @IsInt() @Min(0) @Max(10) attendanceScore: number;
  @ApiProperty({ minimum: 0, maximum: 10 }) @Type(() => Number) @IsInt() @Min(0) @Max(10) productivity: number;
  @ApiProperty({ minimum: 0, maximum: 10 }) @Type(() => Number) @IsInt() @Min(0) @Max(10) quality: number;
  @ApiProperty({ minimum: 0, maximum: 10 }) @Type(() => Number) @IsInt() @Min(0) @Max(10) managerScore: number;
  @ApiProperty({ minimum: 0 }) @Type(() => Number) @IsInt() @Min(0) @Max(999) violations: number;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(2000) notes?: string;
}

@Injectable()
export class HrOpsService {
  constructor(@InjectDataSource() private readonly ds: DataSource, private readonly data: DataService) {}

  private rows(c: string, em?: EntityManager): Promise<Row[]> { return sharedRows(this.ds, c, em) as Promise<Row[]>; }
  private assert(u: AuthUser, page: 'transfers' | 'performance', a: 'view' | 'add' | 'delete') {
    if (!hasPagePermission(u.permissions, page, a)) throw deny();
  }
  /** خريطة id → السجل لكل نوع */
  private async index(colls: string[], em?: EntityManager) {
    const out: Record<string, Map<string, Row>> = {};
    await Promise.all(colls.map(async (c) => { out[c] = new Map((await this.rows(c, em)).map((r) => [r.id, r])); }));
    return out;
  }
  private byName<T extends { name: string }>(xs: T[]) { return xs.sort((a, b) => arBase(a.name, b.name)); }
  private async del(u: AuthUser, coll: string, id: string, label: string) {
    const r = (await this.rows(coll)).find((x) => x.id === id);
    if (!r || !inProjectScope(u, coll, { ...r.data, id })) throw new NotFoundException({ statusCode: 404, code: 'NOT_FOUND', message: `${label} غير موجود` });
    const res = await this.data.sync(u, { changes: [{ collection: coll, id, op: 'delete', baseRev: r.rev } as RecordChangeDto] });
    if (res.conflicts?.length) throw new ConflictException({ statusCode: 409, code: 'CONFLICT', message: 'السجل اتعدّل من حد تاني — حدّث الصفحة' });
    return { id, deleted: true };
  }

  // ---------------- حركة ونقل الموارد ----------------

  /** renderTransfersPage: الأحدث أولًا، بفلتر النوع والبحث، وأسماء المورد والسائق */
  async transfers(u: AuthUser, q: TransfersQuery) {
    this.assert(u, 'transfers', 'view');
    const [rows, idx] = await Promise.all([this.rows('resourceTransfers'), this.index(Object.values(TR_COLL))]);
    const all = rows.filter((r) => inProjectScope(u, 'resourceTransfers', { ...r.data, id: r.id })).map((r): J => ({ ...r.data, id: r.id }));
    const nameOf = (t: J) => refName(t.kind, TR_COLL[t.kind as TrKind] ? idx[TR_COLL[t.kind as TrKind]].get(t.refId)?.data : undefined);
    const list = filterTransfers(all, q.kind || '', q.q || '', nameOf).map((t) => ({
      id: t.id, date: t.date || '', kind: t.kind || '', kindLabel: trKindLabel(t.kind), refId: t.refId || '', name: nameOf(t),
      fromProject: t.fromProject || '', toProject: t.toProject || '', driverId: t.driverId || '', driverName: refName('driver', idx.drivers.get(t.driverId)?.data),
      statusBefore: t.statusBefore || '', statusAfter: t.statusAfter || '', reason: t.reason || '',
    }));
    return { today: cairoTodayIso(), total: list.length, list, can: { add: hasPagePermission(u.permissions, 'transfers', 'add'), delete: hasPagePermission(u.permissions, 'transfers', 'delete') } };
  }
  /** خيارات نافذة «أمر نقل»: الموارد بكل نوع (في نطاق المستخدم) بمشروعها الحالي، والسائقين، وأسماء المشاريع */
  async transferOptions(u: AuthUser) {
    this.assert(u, 'transfers', 'add');
    const idx = await this.index([...Object.values(TR_COLL), 'projects']);
    const refs = Object.fromEntries(TR_KINDS.map((k) => [k, this.byName([...idx[TR_COLL[k]].values()]
      .filter((r) => inProjectScope(u, TR_COLL[k], { ...r.data, id: r.id }))
      .map((r) => ({ id: r.id, name: refName(k, r.data), code: String(r.data.code || ''), project: String(r.data.project || '') })))]));
    const projects = [...idx.projects.values()].filter((r) => inProjectScope(u, 'projects', { ...r.data, id: r.id })).map((r) => String(r.data.name || '').trim()).filter(Boolean).sort(arBase);
    return { today: cairoTodayIso(), refs, projects };
  }
  /** btnSaveTr: أمر النقل + مشروع المورد الجديد في نفس المعاملة (المورد اتعدّل من حد تاني = 409) + «نقل مورد» في سجل المراجعة */
  async createTransfer(u: AuthUser, dto: CreateTransferDto) {
    this.assert(u, 'transfers', 'add');
    const toProject = String(dto.toProject || '').trim();
    if (!toProject) throw bad('حدد المشروع الوجهة');
    const coll = TR_COLL[dto.kind];
    const id = uid();
    let rec: J = {};
    const res = await this.data.sync(u, { changes: [] }, {
      before: async (qr) => {
        const em = qr.manager;
        const [res0, projects] = await Promise.all([this.rows(coll, em), this.rows('projects', em)]);
        const r = res0.find((x) => x.id === dto.refId);
        if (!r || !inProjectScope(u, coll, { ...r.data, id: r.id })) throw new NotFoundException({ statusCode: 404, code: 'NOT_FOUND', message: 'اختر المورد' });
        if (dto.driverId && !(await this.rows('drivers', em)).some((d) => d.id === dto.driverId)) throw bad('السائق غير موجود');
        const date = dto.date || cairoTodayIso();
        const fromProject = String(dto.fromProject || '').trim() || String(r.data.project || '');
        const plist = projects.map((p) => ({ ...p.data, id: p.id }));
        rec = {
          id, kind: dto.kind, refId: dto.refId, date, fromProject, toProject, driverId: dto.driverId || '',
          statusBefore: String(dto.statusBefore || '').trim(), statusAfter: String(dto.statusAfter || '').trim(), reason: String(dto.reason || '').trim(),
          fromProjectId: projectIdByName(plist, fromProject), toProjectId: projectIdByName(plist, toProject),
        };
        if (!inProjectScope(u, 'resourceTransfers', rec)) throw deny('🔒 المشروعين برا نطاق مشاريعك');
        const set: J = { project: toProject, projectId: rec.toProjectId };
        if (dto.kind !== 'employee') set.projectSince = date;
        return [
          { collection: 'resourceTransfers', id, op: 'upsert', baseRev: 0, set: rec } as RecordChangeDto,
          { collection: coll, id: r.id, op: 'upsert', baseRev: r.rev, set } as RecordChangeDto,
          { collection: 'auditLog', id: uid(), op: 'upsert', baseRev: 0, set: { action: 'نقل مورد', details: `${trKindLabel(dto.kind)} → ${toProject}`, at: new Date().toISOString() } } as RecordChangeDto,
        ];
      },
      after: async (_qr, r) => {
        if (r.conflicts.length || r.applied.some((a) => a.collection === coll && a.overwrote?.length)) throw new ConflictException({ statusCode: 409, code: 'CONFLICT', message: 'المورد اتعدّل من حد تاني — حدّث الصفحة' });
      },
    });
    void res;
    return rec;
  }
  /** btn-del-tr: حذف أمر النقل بس (مشروع المورد زي ما هو — زي القديمة) */
  removeTransfer(u: AuthUser, id: string) { this.assert(u, 'transfers', 'delete'); return this.del(u, 'resourceTransfers', id, 'أمر النقل'); }

  // ---------------- تقييم الأداء ----------------

  /** renderPerformancePage: أربع أقسام بنفس الترتيب، والمجموع = البنود الخمسة − المخالفات */
  async performance(u: AuthUser) {
    this.assert(u, 'performance', 'view');
    const [rows, idx] = await Promise.all([this.rows('performanceReviews'), this.index(Object.values(PERF_COLL))]);
    const by = groupPerf(rows.map((r): J => ({ ...r.data, id: r.id })));
    const sections = PERF_SECTIONS.map((s) => ({
      kind: s.kind, title: s.title, stat: s.stat, count: by[s.kind].length,
      rows: by[s.kind].map((r) => {
        const k = (PERF_COLL[r.kind as PerfKind] ? r.kind : 'worker') as PerfKind;
        return {
          id: r.id, kind: r.kind || 'worker', date: r.date || '', personId: r.personId || '', name: refName(k, idx[PERF_COLL[k]].get(r.personId)?.data),
          commitment: toInt(r.commitment), attendanceScore: toInt(r.attendanceScore), productivity: toInt(r.productivity), quality: toInt(r.quality),
          managerScore: toInt(r.managerScore), violations: toInt(r.violations), score: perfScore(r), notes: r.notes || '',
        };
      }),
    }));
    return { today: cairoTodayIso(), sections, can: { add: hasPagePermission(u.permissions, 'performance', 'add'), delete: hasPagePermission(u.permissions, 'performance', 'delete') } };
  }
  /** خيارات نافذة «تقييم أداء»: الأشخاص بكل فئة */
  async performanceOptions(u: AuthUser) {
    this.assert(u, 'performance', 'add');
    const idx = await this.index(Object.values(PERF_COLL));
    return { today: cairoTodayIso(), people: Object.fromEntries(PERF_KINDS.map((k) => [k, this.byName([...idx[PERF_COLL[k]].values()].map((r) => ({ id: r.id, name: refName(k, r.data), code: String(r.data.code || '') })))])) };
  }
  /** btnSavePf */
  async createReview(u: AuthUser, dto: CreatePerfReviewDto) {
    this.assert(u, 'performance', 'add');
    if (!(await this.rows(PERF_COLL[dto.kind])).some((r) => r.id === dto.personId)) throw bad('اختر الشخص');
    const id = uid();
    const rec: J = {
      id, kind: dto.kind, personId: dto.personId, date: dto.date || cairoTodayIso(),
      commitment: toInt(dto.commitment), attendanceScore: toInt(dto.attendanceScore), productivity: toInt(dto.productivity), quality: toInt(dto.quality),
      violations: toInt(dto.violations), managerScore: toInt(dto.managerScore), notes: String(dto.notes || '').trim(),
    };
    await this.data.sync(u, { changes: [{ collection: 'performanceReviews', id, op: 'upsert', baseRev: 0, set: rec } as RecordChangeDto] });
    return { ...rec, score: perfScore(rec) };
  }
  removeReview(u: AuthUser, id: string) { this.assert(u, 'performance', 'delete'); return this.del(u, 'performanceReviews', id, 'التقييم'); }
}

@ApiTags('v1 hr-ops')
@ApiBearerAuth()
@Controller('v1')
export class HrOpsController {
  constructor(private readonly svc: HrOpsService) {}
  @Get('transfers') @ApiOperation({ summary: 'حركة ونقل الموارد: أوامر النقل (الأحدث أولًا) بفلتر النوع والبحث' })
  transfers(@CurrentUser() u: AuthUser, @Query() q: TransfersQuery) { return this.svc.transfers(u, q); }
  @Get('transfers/options') @ApiOperation({ summary: 'خيارات أمر النقل: الموارد بمشروعها، والسائقين، والمشاريع' })
  transferOptions(@CurrentUser() u: AuthUser) { return this.svc.transferOptions(u); }
  @Post('transfers') @ApiOperation({ summary: 'أمر نقل: بيسجّل الأمر وبيغيّر مشروع المورد في نفس المعاملة' })
  createTransfer(@CurrentUser() u: AuthUser, @Body() dto: CreateTransferDto) { return this.svc.createTransfer(u, dto); }
  @Delete('transfers/:id') @ApiOperation({ summary: 'حذف أمر نقل (مشروع المورد مابيرجعش، زي القديمة)' })
  removeTransfer(@CurrentUser() u: AuthUser, @Param('id') id: string) { return this.svc.removeTransfer(u, id); }
  @Get('performance') @ApiOperation({ summary: 'تقييم الأداء: أربع أقسام (موظفين، عمال، مشرفين، سائقين) بالمجموع' })
  performance(@CurrentUser() u: AuthUser) { return this.svc.performance(u); }
  @Get('performance/options') @ApiOperation({ summary: 'خيارات نافذة التقييم: الأشخاص بكل فئة' })
  performanceOptions(@CurrentUser() u: AuthUser) { return this.svc.performanceOptions(u); }
  @Post('performance') @ApiOperation({ summary: 'تقييم أداء جديد' })
  createReview(@CurrentUser() u: AuthUser, @Body() dto: CreatePerfReviewDto) { return this.svc.createReview(u, dto); }
  @Delete('performance/:id') @ApiOperation({ summary: 'حذف تقييم' })
  removeReview(@CurrentUser() u: AuthUser, @Param('id') id: string) { return this.svc.removeReview(u, id); }
}

@Module({ imports: [DataModule], controllers: [HrOpsController], providers: [HrOpsService] })
export class HrOpsModule {}
