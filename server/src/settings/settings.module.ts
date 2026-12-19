import { Body, ConflictException, Controller, Delete, Get, HttpCode, Injectable, Module, NotFoundException, Param, Post, Put, Res } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsEmail, IsInt, IsOptional, IsString, Max, MaxLength, Min, MinLength, ValidateIf, ValidateNested } from 'class-validator';
import type { Response } from 'express';
import { DataSource } from 'typeorm';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser, Public, RequirePerms } from '../authz/decorators';
import { DataModule } from '../data/data.module';
import { DataService } from '../data/data.service';
import { EQUIPMENT_REQUIRED_DOCS } from '../equipment/equipment-rules';
import { requiredDocs } from '../workers/worker-rules';
import { parseLogoPng, pngToIco } from './brand-logo';

/** حقول «بيانات الشركة» في مستند الإعدادات — نفس أسماء الواجهة القديمة (pages-backup.js، btnSaveSettings) */
export const COMPANY_FIELDS = ['companyName', 'companyChairman', 'companyManager', 'companyEmail', 'companyPhone', 'companyTaxId', 'companyAddress'] as const;
export const DOC_KINDS = ['employee', 'worker', 'supervisor', 'driver', 'equipment', 'resigned'] as const;
type DocKind = (typeof DOC_KINDS)[number];

export class CompanySettingsDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) companyName?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) companyChairman?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) companyManager?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) @ValidateIf((o) => !!o.companyEmail) @IsEmail({}, { message: 'إيميل الشركة مش صحيح' }) companyEmail?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(50) companyPhone?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(50) companyTaxId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) companyAddress?: string;
  @ApiPropertyOptional({ minimum: 1, maximum: 31, description: 'بيدخل في حساب المستحقات والرواتب (أجر اليوم = الشهري ÷ أيام العمل)' })
  @IsOptional() @IsInt({ message: 'أيام العمل رقم صحيح' }) @Min(1) @Max(31) workDaysPerMonth?: number;
  @ApiProperty({ description: 'نسخة مستند الإعدادات اللي اتقرت (للتعارض)' }) @IsInt() @Min(0) rev: number;
}

export class RequiredDocDto {
  @ApiPropertyOptional({ description: 'فاضي = جديد (بيتعمله كود)' }) @IsOptional() @IsString() @MaxLength(60) code?: string;
  @ApiProperty() @IsString() @MinLength(1) @MaxLength(120) label: string;
}
export class RequiredDocsDto {
  @ApiProperty({ type: [RequiredDocDto] }) @IsArray() @ArrayMaxSize(100) @ValidateNested({ each: true }) @Type(() => RequiredDocDto) docs: RequiredDocDto[];
}

const DEFAULTS = (kind: DocKind) => (kind === 'equipment' ? EQUIPMENT_REQUIRED_DOCS.map((d) => ({ code: d.code, label: d.label })) : requiredDocs({} as never, kind as never));

@Injectable()
export class SettingsService {
  constructor(@InjectDataSource() private readonly ds: DataSource, private readonly data: DataService) {}

  private async doc(key: string): Promise<{ data: Record<string, unknown>; rev: number }> {
    const [r] = await this.ds.query(`SELECT data, rev FROM docs WHERE key = $1`, [key]);
    return { data: r?.data && typeof r.data === 'object' && !Array.isArray(r.data) ? r.data : {}, rev: r?.rev ?? 0 };
  }

  /** اسم الشركة بس (لترويسة البرنامج) — باقي بيانات الشركة لمدير النظام */
  async brand() {
    const { data } = await this.doc('settings');
    return { companyName: data.companyName == null ? '' : String(data.companyName).trim() };
  }

  /** لوجو الشركة المخزّن (PNG 256×256) أو null لو مفيش — بيتخزن في مستند brandLogo (من غير جدول جديد) */
  async logo(): Promise<Buffer | null> {
    const { data } = await this.doc('brandLogo');
    return typeof data.png === 'string' && data.png ? Buffer.from(data.png, 'base64') : null;
  }

  async saveLogo(u: AuthUser, b64: unknown) {
    const png = parseLogoPng(b64);
    const cur = await this.doc('brandLogo');
    await this.writeLogo(u, { key: 'brandLogo', baseRev: cur.rev, op: 'patch', set: { png: png.toString('base64') } });
    return { ok: true };
  }

  async resetLogo(u: AuthUser) {
    const cur = await this.doc('brandLogo');
    if (cur.data.png !== undefined) await this.writeLogo(u, { key: 'brandLogo', baseRev: cur.rev, op: 'patch', unset: ['png'] });
    return { ok: true };
  }

  private async writeLogo(u: AuthUser, doc: { key: string; baseRev: number; op: 'patch'; set?: Record<string, unknown>; unset?: string[] }) {
    const r = await this.data.sync(u, { docs: [doc] }, { trusted: true });
    if (r.docConflicts.length) throw new ConflictException({ statusCode: 409, code: 'CONFLICT', message: 'اللوجو اتعدّل من مستخدم تاني — حاول تاني' });
  }

  async company() {
    const { data, rev } = await this.doc('settings');
    const out: Record<string, unknown> = { rev };
    for (const k of COMPANY_FIELDS) out[k] = data[k] == null ? '' : String(data[k]);
    out.workDaysPerMonth = Math.trunc(Number(data.workDaysPerMonth)) || 26; // نفس القديمة: toInt(...) || 26
    return out;
  }

  async saveCompany(u: AuthUser, dto: CompanySettingsDto) {
    const cur = await this.doc('settings');
    if (cur.rev !== dto.rev) throw new ConflictException({ statusCode: 409, code: 'CONFLICT', message: 'الإعدادات اتعدّلت من مستخدم تاني — حدّث الصفحة' });
    const set: Record<string, unknown> = {};
    for (const k of COMPANY_FIELDS) if (dto[k] !== undefined) set[k] = dto[k]!.trim();
    if (dto.workDaysPerMonth !== undefined) set.workDaysPerMonth = dto.workDaysPerMonth;
    const changed = Object.entries(set).filter(([k, v]) => cur.data[k] !== v);
    if (changed.length) {
      const r = await this.data.sync(u, { docs: [{ key: 'settings', baseRev: cur.rev, op: 'patch', set: Object.fromEntries(changed) }] }, { trusted: true });
      if (r.docConflicts.length) throw new ConflictException({ statusCode: 409, code: 'CONFLICT', message: 'الإعدادات اتعدّلت من مستخدم تاني — حدّث الصفحة' });
    }
    return this.company();
  }

  /** الأوراق المطلوبة لكل نوع (personRequiredDocsList / requiredDocs): المخصّصة، أو «فاضية عمدًا»، أو الافتراضي */
  async requiredDocs() {
    const [byKind, empty] = await Promise.all([this.doc('requiredDocsByKind'), this.doc('requiredDocsEmpty')]);
    const kinds: Record<string, { docs: { code: string; label: string }[]; source: 'custom' | 'empty' | 'default' }> = {};
    for (const k of DOC_KINDS) {
      const custom = byKind.data[k];
      if (Array.isArray(custom) && !custom.length && empty.data[k]) kinds[k] = { docs: [], source: 'empty' };
      else if (Array.isArray(custom) && custom.length) {
        kinds[k] = { docs: custom.map((d: Record<string, unknown>) => ({ code: String(d.code || d.id || ''), label: String(d.label || d.name || d.code || '') })).filter((d) => d.label), source: 'custom' };
      } else kinds[k] = { docs: DEFAULTS(k), source: 'default' };
    }
    return { kinds, rev: { byKind: byKind.rev, empty: empty.rev } };
  }

  private kind(k: string): DocKind {
    if (!(DOC_KINDS as readonly string[]).includes(k)) throw new NotFoundException({ statusCode: 404, code: 'NOT_FOUND', message: 'نوع غير معروف' });
    return k as DocKind;
  }

  /** نفس الواجهة القديمة: القايمة بتتحفظ كاملة للنوع، والقايمة الفاضية = «مفيش أوراق مطلوبة» (requiredDocsEmpty) مش رجوع للافتراضي */
  async saveRequiredDocs(u: AuthUser, kindKey: string, docs: { code?: string; label: string }[]) {
    const kind = this.kind(kindKey);
    const seen = new Set<string>();
    const list = docs.map((d, i) => ({ code: (d.code || '').trim() || `c_${Date.now().toString(36)}${i}`, label: d.label.trim() })).filter((d) => {
      if (!d.label || seen.has(d.label)) return false;
      seen.add(d.label); return true;
    });
    await this.writeKind(u, kind, list, list.length === 0);
    return this.requiredDocs();
  }

  async resetRequiredDocs(u: AuthUser, kindKey: string) {
    const kind = this.kind(kindKey);
    await this.writeKind(u, kind, DEFAULTS(kind), false);
    return this.requiredDocs();
  }

  private async writeKind(u: AuthUser, kind: DocKind, list: { code: string; label: string }[], empty: boolean) {
    const [byKind, emp] = await Promise.all([this.doc('requiredDocsByKind'), this.doc('requiredDocsEmpty')]);
    const docs: { key: string; baseRev: number; op: 'patch'; set?: Record<string, unknown>; unset?: string[] }[] = [{ key: 'requiredDocsByKind', baseRev: byKind.rev, op: 'patch', set: { [kind]: list } }];
    if (empty) docs.push({ key: 'requiredDocsEmpty', baseRev: emp.rev, op: 'patch', set: { [kind]: true } });
    else if (emp.data[kind] !== undefined) docs.push({ key: 'requiredDocsEmpty', baseRev: emp.rev, op: 'patch', unset: [kind] });
    const r = await this.data.sync(u, { docs }, { trusted: true });
    if (r.docConflicts.length) throw new ConflictException({ statusCode: 409, code: 'CONFLICT', message: 'الأوراق اتعدّلت من مستخدم تاني — حدّث الصفحة' });
  }
}

export class LogoDto {
  @ApiProperty({ description: 'لوجو الشركة: PNG مربع 256×256 بترميز base64 (الحد الأقصى 200 كيلوبايت)' }) @IsString() @MaxLength(300000) png!: string;
}

/** 13م.1 (DEC-0156): الإعدادات العامة — بيانات الشركة والأوراق المطلوبة. لمدير النظام بس (زي الواجهة القديمة، صفحة backup) */
@ApiTags('v1 settings')
@ApiBearerAuth()
@Controller('v1/settings')
@RequirePerms({ flag: 'manageUsers' })
export class SettingsController {
  constructor(private readonly svc: SettingsService) {}
  @Get('company') @ApiOperation({ summary: 'بيانات الشركة وأيام العمل الشهرية' })
  company() { return this.svc.company(); }
  @Put('company') @ApiOperation({ summary: 'حفظ بيانات الشركة (rev للتعارض). أيام العمل بتأثر في حساب المستحقات' })
  saveCompany(@CurrentUser() u: AuthUser, @Body() dto: CompanySettingsDto) { return this.svc.saveCompany(u, dto); }
  @Put('logo') @HttpCode(200) @ApiOperation({ summary: 'رفع لوجو الشركة (PNG 256×256 base64). بيظهر في الترويسة وصفحة الدخول والطباعة والأيقونة' })
  saveLogo(@CurrentUser() u: AuthUser, @Body() dto: LogoDto) { return this.svc.saveLogo(u, dto.png); }
  @Delete('logo') @ApiOperation({ summary: 'رجوع للوجو الأصلي' })
  resetLogo(@CurrentUser() u: AuthUser) { return this.svc.resetLogo(u); }
  @Get('required-docs') @ApiOperation({ summary: 'الأوراق المطلوبة لكل نوع (موظف، عامل، مشرف، سائق، معدة، مستقيل)' })
  requiredDocs() { return this.svc.requiredDocs(); }
  @Put('required-docs/:kind') @ApiOperation({ summary: 'حفظ قايمة نوع كاملة. القايمة الفاضية = مفيش أوراق مطلوبة' })
  saveRequiredDocs(@CurrentUser() u: AuthUser, @Param('kind') kind: string, @Body() dto: RequiredDocsDto) { return this.svc.saveRequiredDocs(u, kind, dto.docs); }
  @Post('required-docs/:kind/reset') @HttpCode(200) @ApiOperation({ summary: 'استعادة القايمة الافتراضية للنوع' })
  resetRequiredDocs(@CurrentUser() u: AuthUser, @Param('kind') kind: string) { return this.svc.resetRequiredDocs(u, kind); }
}

/** اسم الشركة لأي مستخدم مسجّل دخول (بيظهر جنب اسم النظام). مفيش بيانات تانية هنا */
@ApiTags('v1 settings')
@ApiBearerAuth()
@Controller('v1/brand')
export class BrandController {
  constructor(private readonly svc: SettingsService) {}
  @Get() @ApiOperation({ summary: 'اسم الشركة لعرضه في ترويسة البرنامج (أي مستخدم مسجّل دخول)' })
  brand() { return this.svc.brand(); }

  /** الصورة بس (من غير بيانات الشركة)، من غير تسجيل دخول عشان تظهر في صفحة الدخول. من غير لوجو مرفوع بنرجّع للأصلي */
  @Public() @Get('logo') @ApiOperation({ summary: 'لوجو الشركة (PNG). من غير لوجو مرفوع بيحوّل للوجو الأصلي' })
  async logo(@Res() res: Response) {
    const png = await this.svc.logo();
    if (!png) { res.redirect(302, '/app/logo.png'); return; }
    res.set({ 'Content-Type': 'image/png', 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' }).send(png);
  }

  @Public() @Get('icon.ico') @ApiOperation({ summary: 'أيقونة سطح المكتب (ICO) من لوجو الشركة. من غير لوجو بيحوّل للأيقونة الأصلية' })
  async icon(@Res() res: Response) {
    const png = await this.svc.logo();
    if (!png) { res.redirect(302, '/app/mb-system.ico'); return; }
    res.set({ 'Content-Type': 'image/x-icon', 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' }).send(pngToIco(png));
  }
}

@Module({ imports: [DataModule], controllers: [SettingsController, BrandController], providers: [SettingsService] })
export class SettingsModule {}

