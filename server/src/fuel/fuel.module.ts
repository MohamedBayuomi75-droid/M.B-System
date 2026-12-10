import { BadRequestException, Body, CanActivate, ConflictException, Controller, Delete, ExecutionContext, ForbiddenException, Get, Injectable, Module, NotFoundException, Param, Post, Query, UseGuards } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { IsOptional, IsString, Matches, MaxLength, MinLength } from 'class-validator';
import { randomBytes } from 'crypto';
import { DataSource } from 'typeorm';
import type { AuthUser } from '../auth/auth.types';
import { hasPagePermission } from '../authz/effective-permissions';
import { CurrentUser } from '../authz/decorators';
import { sharedRows } from '../common/coalesce';
import { arBase } from '../common/collate';
import { IsMoneyString } from '../common/money.validators';
import type { RecordChangeDto } from '../data/data.dto';
import { DataModule } from '../data/data.module';
import { DataService } from '../data/data.service';
import { inProjectScope } from '../data/policy';
import { projectIdByName, refName } from '../hr-ops/hr-ops-rules';
import { cairoTodayIso } from '../parties/parties.service';
import { filterFuel, fuelCost, fuelTotals, J, toStored } from './fuel-rules';

/**
 * 13م.4د (DEC-0156): «صرف الوقود» (openFuelModal). مفيش جداول جديدة (ق-2): نفس سجلات `fuelLogs`، والكتابة من DataService.sync بالـ rev.
 * الحساب بـ Money (6 خانات HALF_UP) والمبالغ نصوص. الصلاحيات: صفحة المعدات أو السائقين (زي write بتاع fuelLogs)، ونطاق المشاريع.
 * المعرّف (projectId) بيتكتب لما اسم المشروع يطابق مشروع واحد، عشان النطاق والتكاليف يفضلوا صح.
 */
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const uid = () => `id_${Date.now().toString(36)}${randomBytes(4).toString('hex').slice(0, 7)}`;
const deny = (m = 'ليس لديك صلاحية') => new ForbiddenException({ statusCode: 403, code: 'FORBIDDEN', message: m });
const bad = (m: string) => new BadRequestException({ statusCode: 400, code: 'VALIDATION', message: m });
type Row = { id: string; rev: number; data: J };
const PAGES = ['equipment', 'drivers'] as const;

export class FuelQuery {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(80) equipmentId?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(DAY, { message: 'من: YYYY-MM-DD' }) from?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(DAY, { message: 'إلى: YYYY-MM-DD' }) to?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) q?: string;
}
export class CreateFuelDto {
  @ApiProperty() @IsString() @MinLength(1) @MaxLength(80) equipmentId: string;
  @ApiPropertyOptional() @IsOptional() @Matches(DAY, { message: 'التاريخ لازم YYYY-MM-DD' }) date?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) project?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(80) driverId?: string;
  @ApiProperty({ description: 'لترات (نص عشري)' }) @IsMoneyString() liters: string;
  @ApiPropertyOptional() @IsOptional() @IsMoneyString() hours?: string;
  @ApiPropertyOptional() @IsOptional() @IsMoneyString() pricePerLiter?: string;
  @ApiPropertyOptional({ description: 'لو فاضية بتتحسب لترات × سعر' }) @IsOptional() @IsMoneyString() cost?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(2000) notes?: string;
}

@Injectable()
export class FuelService {
  constructor(@InjectDataSource() private readonly ds: DataSource, private readonly data: DataService) {}
  private rows(c: string): Promise<Row[]> { return sharedRows(this.ds, c) as Promise<Row[]>; }
  private can(u: AuthUser, a: 'view' | 'add' | 'delete') { return PAGES.some((p) => hasPagePermission(u.permissions, p, a)); }
  private assert(u: AuthUser, a: 'view' | 'add' | 'delete') { if (!this.can(u, a)) throw deny(); }

  /** قايمة الوقود (renderEquipmentFuelTable) بالفلاتر، والإجماليات */
  async list(u: AuthUser, q: FuelQuery) {
    this.assert(u, 'view');
    const [logs, eq, drv] = await Promise.all([this.rows('fuelLogs'), this.rows('equipment'), this.rows('drivers')]);
    const eqMap = new Map(eq.map((r) => [r.id, r.data])); const drMap = new Map(drv.map((r) => [r.id, r.data]));
    const all = logs.filter((r) => inProjectScope(u, 'fuelLogs', { ...r.data, id: r.id })).map((r): J => ({ ...r.data, id: r.id }));
    const nameOf = (t: J) => refName('equipment', eqMap.get(t.equipmentId));
    const list = filterFuel(all, q, nameOf);
    return {
      today: cairoTodayIso(), totals: fuelTotals(list),
      list: list.map((t) => ({ id: t.id, date: t.date || '', equipmentId: t.equipmentId || '', equipmentName: nameOf(t) || '—', project: t.project || '', driverName: refName('driver', drMap.get(t.driverId)),
        liters: Number(t.liters) || 0, hours: Number(t.hours) || 0, pricePerLiter: Number(t.pricePerLiter) || 0, cost: Number(t.cost) || 0, notes: t.notes || '' })),
      can: { add: this.can(u, 'add'), delete: this.can(u, 'delete') },
    };
  }
  /** خيارات نافذة «صرف وقود»: المعدات (بسعر الوقود ومشروعها) والسائقين وأسماء المشاريع */
  async options(u: AuthUser) {
    this.assert(u, 'add');
    const [eq, drv, projects] = await Promise.all([this.rows('equipment'), this.rows('drivers'), this.rows('projects')]);
    return {
      today: cairoTodayIso(),
      equipment: eq.filter((r) => inProjectScope(u, 'equipment', { ...r.data, id: r.id })).map((r) => ({ id: r.id, name: refName('equipment', r.data), code: String(r.data.code || ''), fuelPrice: String(r.data.fuelPrice ?? ''), project: String(r.data.project || '') })).sort((a, b) => arBase(a.name, b.name)),
      drivers: drv.map((r) => ({ id: r.id, name: refName('driver', r.data), code: String(r.data.code || '') })).sort((a, b) => arBase(a.name, b.name)),
      projects: projects.filter((r) => inProjectScope(u, 'projects', { ...r.data, id: r.id })).map((r) => String(r.data.name || '').trim()).filter(Boolean).sort(arBase),
    };
  }
  /** btnSaveFl: سجل وقود جديد (اللترات > 0 والمعدة موجودة وفي النطاق) في معاملة واحدة بالـ rev */
  async create(u: AuthUser, dto: CreateFuelDto) {
    this.assert(u, 'add');
    if (!(Number(dto.liters) > 0)) throw bad('أدخل الكمية');
    const id = uid(); let rec: J = {};
    await this.data.sync(u, { changes: [] }, {
      before: async (qr) => {
        const em = qr.manager;
        const [eq, projects, drivers] = await Promise.all([sharedRows(this.ds, 'equipment', em), sharedRows(this.ds, 'projects', em), sharedRows(this.ds, 'drivers', em)]) as Row[][];
        const e = eq.find((x) => x.id === dto.equipmentId);
        if (!e || !inProjectScope(u, 'equipment', { ...e.data, id: e.id })) throw new NotFoundException({ statusCode: 404, code: 'NOT_FOUND', message: 'اختر المعدة' });
        if (dto.driverId && !drivers.some((d) => d.id === dto.driverId)) throw bad('السائق غير موجود');
        const project = String(dto.project || '').trim();
        const price = dto.pricePerLiter ?? '';
        const cost = fuelCost(dto.liters, price, dto.cost ?? '');
        rec = { id, equipmentId: dto.equipmentId, date: dto.date || cairoTodayIso(), project, projectId: projectIdByName(projects.map((p) => ({ ...p.data, id: p.id })), project),
          driverId: dto.driverId || '', liters: Number(dto.liters), hours: Number(dto.hours || 0), pricePerLiter: price ? Number(price) : 0, cost: toStored(cost), notes: String(dto.notes || '').trim() };
        if (!inProjectScope(u, 'fuelLogs', rec)) throw deny('🔒 المشروع برا نطاق مشاريعك');
        return [
          { collection: 'fuelLogs', id, op: 'upsert', baseRev: 0, set: rec } as RecordChangeDto,
          { collection: 'auditLog', id: uid(), op: 'upsert', baseRev: 0, set: { action: 'صرف وقود', details: `${refName('equipment', e.data)} — ${dto.liters} لتر`, at: new Date().toISOString() } } as RecordChangeDto,
        ];
      },
    });
    return rec;
  }
  async remove(u: AuthUser, id: string) {
    this.assert(u, 'delete');
    const r = (await this.rows('fuelLogs')).find((x) => x.id === id);
    if (!r || !inProjectScope(u, 'fuelLogs', { ...r.data, id })) throw new NotFoundException({ statusCode: 404, code: 'NOT_FOUND', message: 'سجل الوقود غير موجود' });
    const res = await this.data.sync(u, { changes: [{ collection: 'fuelLogs', id, op: 'delete', baseRev: r.rev } as RecordChangeDto] });
    if (res.conflicts?.length) throw new ConflictException({ statusCode: 409, code: 'CONFLICT', message: 'السجل اتعدّل من حد تاني — حدّث الصفحة' });
    return { id, deleted: true };
  }
}

/** الصلاحية قبل فحص الجسم (الـ guard بيشتغل قبل الـ pipe): من غير صلاحية إضافة = 403 مش 400 */
@Injectable()
export class FuelAddGuard implements CanActivate {
  canActivate(ctx: ExecutionContext): boolean {
    const u: AuthUser | undefined = ctx.switchToHttp().getRequest().user;
    if (!u || !PAGES.some((p) => hasPagePermission(u.permissions, p, 'add'))) throw deny();
    return true;
  }
}

@ApiTags('v1 fuel')
@ApiBearerAuth()
@Controller('v1')
export class FuelController {
  constructor(private readonly svc: FuelService) {}
  @Get('fuel') @ApiOperation({ summary: 'سجل صرف الوقود (الأحدث أولًا) بفلتر المعدة والفترة والبحث، مع الإجماليات' })
  list(@CurrentUser() u: AuthUser, @Query() q: FuelQuery) { return this.svc.list(u, q); }
  @Get('fuel/options') @ApiOperation({ summary: 'خيارات صرف الوقود: المعدات بسعر الوقود، والسائقين، والمشاريع' })
  options(@CurrentUser() u: AuthUser) { return this.svc.options(u); }
  @Post('fuel') @UseGuards(FuelAddGuard) @ApiOperation({ summary: 'صرف وقود جديد (التكلفة = لترات × سعر لو مش مكتوبة، بـ Money 6 خانات)' })
  create(@CurrentUser() u: AuthUser, @Body() dto: CreateFuelDto) { return this.svc.create(u, dto); }
  @Delete('fuel/:id') @ApiOperation({ summary: 'حذف سجل وقود' })
  remove(@CurrentUser() u: AuthUser, @Param('id') id: string) { return this.svc.remove(u, id); }
}

@Module({ imports: [DataModule], controllers: [FuelController], providers: [FuelService] })
export class FuelModule {}
