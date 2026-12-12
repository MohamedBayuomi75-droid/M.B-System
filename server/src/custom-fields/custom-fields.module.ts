import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, Injectable, Module, NotFoundException, Param, Put } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min, ValidateNested } from 'class-validator';
import { randomUUID } from 'crypto';
import { DataSource } from 'typeorm';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser, RequirePerms } from '../authz/decorators';
import { hasPagePermission } from '../authz/effective-permissions';
import { DataModule } from '../data/data.module';
import { DataService } from '../data/data.service';

/**
 * «تعديلات مخصصة» (D6): تعريف خانات إضافية للعملاء والموردين من الإعدادات. القيم بتتخزّن في `extraFields` الموجودة
 * أصلاً (بالاسم) — مفيش تغيير في جداول ولا في أي حساب مالي. الخانة المعرّفة: الاسم والنوع ثابتين بعد الإنشاء
 * (تغييرهم يفقد ربط القيم القديمة)، ولا بتتمسح (بتتعطّل بس)، وأنواعها نص/رقم/تاريخ/قايمة. خانة الرقم نص مرقّم
 * للعرض والتقارير بس، ومابتدخلش أبدًا في أي حساب مالي.
 */
export const CF_ENTITIES = { customers: { page: 'clients.customers', label: 'العملاء' }, suppliers: { page: 'ledger.suppliers', label: 'الموردين' }, projects: { page: 'projects', label: 'المشاريع' }, employees: { page: 'employees', label: 'الموظفين' } } as const;
export type CfEntity = keyof typeof CF_ENTITIES;
const TYPES = ['text', 'number', 'date', 'list'] as const;
const MAX_FIELDS = 30;
export interface CfDef { id: string; label: string; type: (typeof TYPES)[number]; required: boolean; options: string[]; active: boolean }
const KEY = 'customFieldDefs';
const bad = (code: string, message: string) => new BadRequestException({ statusCode: 400, code, message });
const deny = () => new ForbiddenException({ statusCode: 403, code: 'FORBIDDEN', message: 'ليس لديك صلاحية' });
const latin = (s: string) => s.replace(/[٠-٩]/g, (c) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(c))).replace(/[۰-۹]/g, (c) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(c))).replace(/٫/g, '.');

export class CfFieldDto {
  @ApiProperty({ required: false }) @IsOptional() @IsString() @MaxLength(60) id?: string;
  @ApiProperty() @IsString() @MaxLength(60) label: string;
  @ApiProperty({ enum: TYPES }) @IsIn(TYPES as unknown as string[]) type: CfDef['type'];
  @ApiProperty() @IsBoolean() required: boolean;
  @ApiProperty({ type: [String] }) @IsArray() @ArrayMaxSize(50) @IsString({ each: true }) @MaxLength(60, { each: true }) options: string[];
  @ApiProperty() @IsBoolean() active: boolean;
}
export class CfSaveDto {
  @ApiProperty() @IsInt() @Min(0) @Max(2147483647) rev: number;
  @ApiProperty({ type: [CfFieldDto] }) @IsArray() @ArrayMaxSize(MAX_FIELDS) @ValidateNested({ each: true }) @Type(() => CfFieldDto) fields: CfFieldDto[];
}

@Injectable()
export class CustomFieldsService {
  constructor(@InjectDataSource() private readonly ds: DataSource, private readonly data: DataService) {}
  private async doc(): Promise<{ data: Record<string, CfDef[]>; rev: number }> {
    const [r] = await this.ds.query(`SELECT data, rev FROM docs WHERE key = $1`, [KEY]);
    return { data: r?.data && typeof r.data === 'object' && !Array.isArray(r.data) ? r.data : {}, rev: r?.rev ?? 0 };
  }
  async all() {
    const d = await this.doc();
    return { rev: d.rev, entities: Object.entries(CF_ENTITIES).map(([id, e]) => ({ id, label: e.label, fields: d.data[id] ?? [] })) };
  }
  async active(entity: CfEntity): Promise<CfDef[]> { return ((await this.doc()).data[entity] ?? []).filter((f) => f.active); }

  async save(u: AuthUser, entity: CfEntity, dto: CfSaveDto) {
    const cur = await this.doc();
    if (cur.rev !== dto.rev) throw new ConflictException({ statusCode: 409, code: 'CONFLICT', message: 'التعديلات المخصصة اتغيّرت من مستخدم تاني — حدّث الصفحة' });
    const before = cur.data[entity] ?? [], byId = new Map(before.map((f) => [f.id, f]));
    const seen = new Set<string>(), out: CfDef[] = [], used = new Set<string>();
    for (const f of dto.fields) {
      const label = f.label.trim();
      if (!label) throw bad('CF_LABEL_REQUIRED', 'اسم الخانة مطلوب');
      const lk = label.toLowerCase();
      if (seen.has(lk)) throw bad('CF_LABEL_DUPLICATE', `اسم الخانة «${label}» متكرر`);
      seen.add(lk);
      const options = [...new Set(f.options.map((o) => o.trim()).filter(Boolean))];
      if (f.type === 'list' && options.length < 2) throw bad('CF_OPTIONS', `قايمة «${label}» محتاجة اختيارين على الأقل`);
      const old = f.id ? byId.get(f.id) : undefined;
      if (f.id && !old) throw bad('CF_UNKNOWN_ID', 'خانة غير معروفة');
      if (old) {
        if (old.label !== label || old.type !== f.type) throw bad('CF_IMMUTABLE', `اسم ونوع «${old.label}» مايتغيرش بعد الإنشاء — عطّلها وأنشئ خانة جديدة`);
        used.add(old.id);
      }
      out.push({ id: old?.id ?? `cf-${randomUUID().slice(0, 8)}`, label, type: f.type, required: f.required && f.active, options: f.type === 'list' ? options : [], active: f.active });
    }
    for (const o of before) if (!used.has(o.id)) throw bad('CF_REMOVE_FORBIDDEN', `الخانة «${o.label}» ماتتمسحش — عطّلها بدل ما تمسحها`);
    const r = await this.data.sync(u, { docs: [{ key: KEY, baseRev: cur.rev, op: 'patch', set: { [entity]: out } }] }, { trusted: true });
    if (r.docConflicts.length) throw new ConflictException({ statusCode: 409, code: 'CONFLICT', message: 'التعديلات المخصصة اتغيّرت من مستخدم تاني — حدّث الصفحة' });
    return this.all();
  }

  /** تحقق قيم الخانات عند حفظ سجل: المطلوبة غير فاضية، والرقم/التاريخ/القايمة بصيغتها. الخانات المعطّلة والقيم القديمة ماتتلمسش */
  async validate(entity: CfEntity, extra: { label: string; value: string }[]) {
    const defs = await this.active(entity);
    if (!defs.length) return;
    const val = (label: string) => String(extra.find((x) => x.label.trim().toLowerCase() === label.toLowerCase())?.value ?? '').trim();
    for (const d of defs) {
      const v = val(d.label);
      if (!v) { if (d.required) throw bad('CF_REQUIRED', `الخانة «${d.label}» مطلوبة`); continue; }
      if (d.type === 'number' && !/^-?\d+(\.\d+)?$/.test(latin(v))) throw bad('CF_NUMBER', `«${d.label}» لازم يكون رقم`);
      if (d.type === 'date' && !(/^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)))) throw bad('CF_DATE', `«${d.label}» لازم يكون تاريخ (سنة-شهر-يوم)`);
      if (d.type === 'list' && !d.options.includes(v)) throw bad('CF_LIST', `قيمة «${d.label}» لازم تكون من القايمة`);
    }
  }
}

@ApiTags('v1 settings')
@ApiBearerAuth()
@Controller('v1/settings/custom-fields')
@RequirePerms({ flag: 'manageUsers' })
export class CustomFieldsAdminController {
  constructor(private readonly svc: CustomFieldsService) {}
  @Get() @ApiOperation({ summary: 'تعريفات الخانات المخصصة (كلها حتى المعطّلة) — لمدير النظام' })
  all() { return this.svc.all(); }
  @Put(':entity') @ApiOperation({ summary: 'حفظ خانات نوع كامل (rev للتعارض). الاسم والنوع ثابتين، والمسح ممنوع (تعطيل بس)' })
  save(@CurrentUser() u: AuthUser, @Param('entity') entity: string, @Body() dto: CfSaveDto) {
    if (!(entity in CF_ENTITIES)) throw new NotFoundException({ statusCode: 404, code: 'NOT_FOUND', message: 'نوع غير معروف' });
    return this.svc.save(u, entity as CfEntity, dto);
  }
}

@ApiTags('v1 custom-fields')
@ApiBearerAuth()
@Controller('v1/custom-fields')
export class CustomFieldsReadController {
  constructor(private readonly svc: CustomFieldsService) {}
  @Get(':entity') @ApiOperation({ summary: 'الخانات المخصصة الفعّالة لنوع (لمن يقرأ صفحته)' })
  async active(@CurrentUser() u: AuthUser, @Param('entity') entity: string) {
    const e = (CF_ENTITIES as Record<string, { page: string }>)[entity];
    if (!e) { if (!Object.values(CF_ENTITIES).some((x) => hasPagePermission(u.permissions, x.page, 'view'))) throw deny(); throw new NotFoundException({ statusCode: 404, code: 'NOT_FOUND', message: 'نوع غير معروف' }); }
    if (!hasPagePermission(u.permissions, e.page, 'view')) throw deny();
    return { entity, fields: await this.svc.active(entity as CfEntity) };
  }
}

@Module({ imports: [DataModule], controllers: [CustomFieldsAdminController, CustomFieldsReadController], providers: [CustomFieldsService], exports: [CustomFieldsService] })
export class CustomFieldsModule {}
