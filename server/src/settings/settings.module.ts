import { BadRequestException, Body, ConflictException, Controller, Delete, Get, HttpCode, Injectable, Module, NotFoundException, Param, Post, Put, Res } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsDefined, IsEmail, IsIn, IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min, MinLength, ValidateIf, ValidateNested } from 'class-validator';
import type { Response } from 'express';
import { DataSource } from 'typeorm';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser, Public, RequirePerms } from '../authz/decorators';
import { hasPagePermission } from '../authz/effective-permissions';
import { thresholdsOf } from '../common/alert-periods';
import { dmy } from '../common/date-only';
import { IsMoneyString } from '../common/money.validators';
import { defaultFuelPrice, defaultLeaveDays, excludeFridays, historyOf, idleAt, idlePercentOf, retirementAge, SALARY_MODES, SalaryMode, salaryModeAt, withChange, workDaysAt } from '../common/work-rules';
import { DataModule } from '../data/data.module';
import { DataService } from '../data/data.service';
import { EQUIPMENT_REQUIRED_DOCS } from '../equipment/equipment-rules';
import { daysLeft, expiryState } from '../files/expiry';
import { cairoTodayIso } from '../parties/parties.service';
import { requiredDocs } from '../workers/worker-rules';
import { parseLogoPng, pngToIco } from './brand-logo';

/** حقول «بيانات الشركة» في مستند الإعدادات — نفس أسماء الواجهة القديمة (pages-backup.js، btnSaveSettings) */
export const COMPANY_FIELDS = ['companyName', 'companyChairman', 'companyManager', 'companyEmail', 'companyPhone', 'companyTaxId', 'companyAddress', 'companyNameEn', 'companyCommercialRegister', 'companyPrintFooter'] as const;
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
  @ApiPropertyOptional({ description: 'الاسم الإنجليزي (بيظهر تحت الاسم العربي في الطباعة)' }) @IsOptional() @IsString() @MaxLength(200) companyNameEn?: string;
  @ApiPropertyOptional({ description: 'رقم السجل التجاري' }) @IsOptional() @IsString() @MaxLength(50) companyCommercialRegister?: string;
  @ApiPropertyOptional({ description: 'سطر آخر الصفحة المطبوعة' }) @IsOptional() @IsString() @MaxLength(500) companyPrintFooter?: string;
  @ApiProperty({ description: 'نسخة مستند الإعدادات اللي اتقرت (للتعارض)' }) @IsInt() @Min(0) rev: number;
}

/** قواعد بتغيّر مبالغ محسوبة: بتاريخ سريان */
export const DATED_KEYS = ['workDaysPerMonth', 'employeeSalaryMode', 'equipmentIdlePercent'] as const;
/** قواعد بتسري فورًا (مابتغيّرش مبالغ اتحسبت) */
const INSTANT_KEYS = ['defaultLeaveDays', 'leaveExcludeFridays', 'retirementAge', 'defaultFuelPrice'] as const;
/** قواعد بتدخل في حساب فلوس: التغيير بتاريخ سريان (أول شهر)، والشهور اللي قبله مابتتغيّرش */
export class WorkRulesDto {
  @ApiProperty({ description: 'نسخة مستند الإعدادات اللي اتقرت (للتعارض)' }) @IsInt() @Min(0) rev: number;
  @ApiPropertyOptional({ example: '2027-02-01', description: 'تاريخ السريان: أول يوم في شهر، بعد آخر فترة مقفولة وآخر شهر مستحقات مرحّل. مطلوب مع القواعد اللي بتغيّر فلوس (أيام العمل، خصم الغياب، نسبة التوقف)' }) @ValidateIf((o) => DATED_KEYS.some((k) => o[k] !== undefined) || o.from !== undefined) @Matches(/^\d{4}-(0[1-9]|1[0-2])-01$/, { message: 'تاريخ السريان لازم يكون أول يوم في شهر' }) from?: string;
  @ApiPropertyOptional({ minimum: 1, maximum: 31, description: 'بيدخل في حساب المستحقات والرواتب (أجر اليوم = الشهري ÷ أيام العمل)' })
  @IsOptional() @IsInt({ message: 'أيام العمل رقم صحيح' }) @Min(1) @Max(31) workDaysPerMonth?: number;
  @ApiPropertyOptional({ enum: SALARY_MODES, description: 'المرتب الشهري: ثابت، أو بيتخصم منه أيام الغياب (الشهري ÷ أيام العمل)' }) @IsOptional() @IsIn(SALARY_MODES, { message: 'طريقة حساب الغياب مش معروفة' }) employeeSalaryMode?: SalaryMode;
  @ApiPropertyOptional({ minimum: 0, maximum: 100, description: 'تكلفة يوم توقف المعدة كنسبة من يوميتها' }) @IsOptional() @IsInt({ message: 'نسبة التوقف رقم صحيح' }) @Min(0) @Max(100) equipmentIdlePercent?: number;
  @ApiPropertyOptional({ minimum: 1, maximum: 365, description: 'رصيد الإجازات السنوي للي مالوش رصيد خاص في ملفه (بيسري فورًا)' }) @IsOptional() @IsInt({ message: 'رصيد الإجازات رقم صحيح' }) @Min(1) @Max(365) defaultLeaveDays?: number;
  @ApiPropertyOptional({ description: 'أيام الجمعة مابتتحسبش من الإجازة (بيسري فورًا على الإجازات الجديدة)' }) @IsOptional() @IsBoolean() leaveExcludeFridays?: boolean;
  @ApiPropertyOptional({ minimum: 40, maximum: 80 }) @IsOptional() @IsInt({ message: 'سن المعاش رقم صحيح' }) @Min(40) @Max(80) retirementAge?: number;
  @ApiPropertyOptional({ example: '15.75', description: 'سعر لتر الوقود الافتراضي في يومية المعدة الجديدة. فاضي = مفيش سعر افتراضي' }) @IsOptional() @ValidateIf((o) => o.defaultFuelPrice !== '') @IsMoneyString() defaultFuelPrice?: string;
}

export class RequiredDocDto {
  @ApiPropertyOptional({ description: 'فاضي = جديد (بيتعمله كود)' }) @IsOptional() @IsString() @MaxLength(60) code?: string;
  @ApiProperty() @IsString() @MinLength(1) @MaxLength(120) label: string;
}
/** نسخة القايمتين اللي الشاشة قرتهم: لو حد عدّل نفس النوع بعدها الحفظ بيترفض (409) */
export class RequiredDocsRevDto {
  @ApiProperty() @IsInt() @Min(0) byKind: number;
  @ApiProperty() @IsInt() @Min(0) empty: number;
}
export class RequiredDocsResetDto {
  @ApiProperty({ type: RequiredDocsRevDto }) @IsDefined({ message: 'نسخة القايمة (rev) مطلوبة' }) @ValidateNested() @Type(() => RequiredDocsRevDto) rev: RequiredDocsRevDto;
}
export class RequiredDocsDto extends RequiredDocsResetDto {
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

  /** بيانات الشركة اللي بتتطبع على المستندات الرسمية (لأي مستخدم مسجّل دخول). الفاضي مابيتبعتش */
  async printIdentity() {
    const { data } = await this.doc('settings');
    return Object.fromEntries(COMPANY_FIELDS.map((k) => [k, data[k] == null ? '' : String(data[k]).trim()]).filter(([, v]) => v)) as Partial<Record<(typeof COMPANY_FIELDS)[number], string>>;
  }

  /** ورق السجل التجاري والبطاقة الضريبية من أرشيف الشركة (قراية بس، من غير تخزين مكرر): آخر مستند في كل مجلد وحالته */
  async companyPapers(u: AuthUser) {
    if (!hasPagePermission(u.permissions, 'company.docs', 'view')) return { allowed: false, papers: [] };
    const rows: { folder: string; id: string; doc_no: string | null; title: string; expiry: string | null }[] = await this.ds.query(`SELECT DISTINCT ON (owner_id) owner_id AS folder, id, doc_no, coalesce(doc_title, doc_type, filename) AS title, to_char(expiry_date, 'YYYY-MM-DD') AS expiry
      FROM attachments WHERE owner_collection = 'company.docs' AND owner_id = ANY($1) AND deleted_at IS NULL AND superseded_at IS NULL ORDER BY owner_id, expiry_date DESC NULLS LAST, created_at DESC`, [['register', 'tax-card']]);
    const { data } = await this.doc('settings'), per = thresholdsOf(data), today = cairoTodayIso();
    return { allowed: true, papers: ['register', 'tax-card'].map((folder) => {
      const r = rows.find((x) => x.folder === folder);
      return { folder, docNo: r?.doc_no ?? null, title: r?.title ?? null, expiryDate: r?.expiry ?? null, daysLeft: r?.expiry ? daysLeft(r.expiry, today) : null,
        status: !r ? 'missing' : !r.expiry ? 'no-date' : expiryState(r.expiry, today, per) ?? 'valid' };
    }) };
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
    out.workDaysPerMonth = workDaysAt(data, cairoTodayIso());
    return out;
  }

  async saveCompany(u: AuthUser, dto: CompanySettingsDto) {
    const cur = await this.doc('settings');
    if (cur.rev !== dto.rev) throw new ConflictException({ statusCode: 409, code: 'CONFLICT', message: 'الإعدادات اتعدّلت من مستخدم تاني — حدّث الصفحة' });
    const set: Record<string, unknown> = {};
    for (const k of COMPANY_FIELDS) if (dto[k] !== undefined) set[k] = dto[k]!.trim();
    const changed = Object.entries(set).filter(([k, v]) => cur.data[k] !== v);
    if (changed.length) {
      const r = await this.data.sync(u, { docs: [{ key: 'settings', baseRev: cur.rev, op: 'patch', set: Object.fromEntries(changed) }] }, { trusted: true });
      if (r.docConflicts.length) throw new ConflictException({ statusCode: 409, code: 'CONFLICT', message: 'الإعدادات اتعدّلت من مستخدم تاني — حدّث الصفحة' });
    }
    return this.company();
  }

  /** أقدم تاريخ سريان مسموح: بعد آخر فترة مقفولة، وبعد آخر شهر مستحقات اترحّل، ومش قبل الأرصدة الافتتاحية */
  private async earliestChange(): Promise<{ from: string | null; reason: string }> {
    const [r] = await this.ds.query(`SELECT
      (SELECT to_char(max(end_date) + 1, 'YYYY-MM-DD') FROM fiscal_periods WHERE status = 'closed') AS closed,
      (SELECT to_char((max(right(j.source_id, 7)) || '-01')::date + interval '1 month', 'YYYY-MM-DD') FROM gl_journals j WHERE j.source_type IN ('labor-accrual', 'equipment-accrual') AND j.status = 'posted' AND j.source_id ~ '\\d{4}-\\d{2}$'
        AND NOT EXISTS (SELECT 1 FROM gl_journals v WHERE v.reversal_of = j.id AND v.status = 'posted')) AS posted,
      (SELECT to_char(min(as_of), 'YYYY-MM-DD') FROM gl_opening_sets WHERE status = 'posted') AS opening`);
    const all = ([[r.closed, 'فيه فترات محاسبية مقفولة'], [r.posted, 'فيه مستحقات اترحّلت للحسابات'], [r.opening, 'الأرصدة الافتتاحية اترحّلت']] as [string | null, string][]).filter((x) => x[0]).sort((a, b) => String(b[0]).localeCompare(String(a[0])));
    return { from: (all[0]?.[0] as string) ?? null, reason: all[0]?.[1] ?? '' };
  }

  async workRules() {
    const [{ data, rev }, min] = await Promise.all([this.doc('settings'), this.earliestChange()]);
    const today = cairoTodayIso(), [y, m] = today.split('-').map(Number);
    const next = m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`;
    return {
      rev, today, minFrom: min.from, minReason: min.reason, suggestedFrom: min.from && min.from > next ? min.from : next,
      workDaysPerMonth: { current: workDaysAt(data, today), base: workDaysAt({ workDaysPerMonth: data.workDaysPerMonth }, today), history: historyOf(data, 'workDaysPerMonth') },
      employeeSalaryMode: { current: salaryModeAt(data, today), base: salaryModeAt({ employeeSalaryMode: data.employeeSalaryMode }, today), history: historyOf(data, 'employeeSalaryMode') },
      equipmentIdlePercent: { current: idleAt(idlePercentOf(data), today), base: idleAt(idlePercentOf({ equipmentIdlePercent: data.equipmentIdlePercent }), today), history: historyOf(data, 'equipmentIdlePercent') },
      defaultLeaveDays: defaultLeaveDays(data), leaveExcludeFridays: excludeFridays(data), retirementAge: retirementAge(data), defaultFuelPrice: defaultFuelPrice(data),
    };
  }

  async saveWorkRules(u: AuthUser, dto: WorkRulesDto) {
    const [cur, min] = await Promise.all([this.doc('settings'), this.earliestChange()]);
    if (cur.rev !== dto.rev) throw new ConflictException({ statusCode: 409, code: 'CONFLICT', message: 'الإعدادات اتعدّلت من مستخدم تاني — حدّث الصفحة' });
    const dated = DATED_KEYS.filter((k) => dto[k] !== undefined);
    if (dated.length && min.from && dto.from! < min.from) throw new BadRequestException({ statusCode: 400, code: 'EFFECTIVE_DATE_LOCKED', message: `تاريخ السريان لازم يكون ${dmy(min.from)} أو بعده — ${min.reason}` });
    const set: Record<string, unknown> = {};
    const at = { workDaysPerMonth: workDaysAt(cur.data, dto.from), employeeSalaryMode: salaryModeAt(cur.data, dto.from), equipmentIdlePercent: idleAt(idlePercentOf(cur.data), dto.from) };
    for (const k of dated) if (at[k] !== dto[k]) set[`${k}History`] = withChange(cur.data, k, dto.from!, dto[k]);
    const now = { defaultLeaveDays: defaultLeaveDays(cur.data), leaveExcludeFridays: excludeFridays(cur.data), retirementAge: retirementAge(cur.data), defaultFuelPrice: defaultFuelPrice(cur.data) };
    for (const k of INSTANT_KEYS) if (dto[k] !== undefined && now[k] !== dto[k]) set[k] = dto[k];
    if (Object.keys(set).length) {
      const r = await this.data.sync(u, { docs: [{ key: 'settings', baseRev: cur.rev, op: 'patch', set }] }, { trusted: true });
      if (r.docConflicts.length) throw new ConflictException({ statusCode: 409, code: 'CONFLICT', message: 'الإعدادات اتعدّلت من مستخدم تاني — حدّث الصفحة' });
    }
    return this.workRules();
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
  async saveRequiredDocs(u: AuthUser, kindKey: string, docs: { code?: string; label: string }[], rev: RequiredDocsRevDto) {
    const kind = this.kind(kindKey);
    const seen = new Set<string>();
    const list = docs.map((d, i) => ({ code: (d.code || '').trim() || `c_${Date.now().toString(36)}${i}`, label: d.label.trim() })).filter((d) => {
      if (!d.label || seen.has(d.label)) return false;
      seen.add(d.label); return true;
    });
    await this.writeKind(u, kind, list, list.length === 0, rev);
    return this.requiredDocs();
  }

  async resetRequiredDocs(u: AuthUser, kindKey: string, rev: RequiredDocsRevDto) {
    const kind = this.kind(kindKey);
    await this.writeKind(u, kind, DEFAULTS(kind), false, rev);
    return this.requiredDocs();
  }

  /** `rev` = النسخة اللي الشاشة قرتها: تعديل نوع تاني بيتدمج، وتعديل نفس النوع بعدها = 409 ومفيش حاجة بتتحفظ */
  private async writeKind(u: AuthUser, kind: DocKind, list: { code: string; label: string }[], empty: boolean, rev: RequiredDocsRevDto) {
    const emp = await this.doc('requiredDocsEmpty');
    const docs: { key: string; baseRev: number; op: 'patch'; set?: Record<string, unknown>; unset?: string[] }[] = [{ key: 'requiredDocsByKind', baseRev: rev.byKind, op: 'patch', set: { [kind]: list } }];
    if (empty) docs.push({ key: 'requiredDocsEmpty', baseRev: rev.empty, op: 'patch', set: { [kind]: true } });
    else if (emp.data[kind] !== undefined) docs.push({ key: 'requiredDocsEmpty', baseRev: rev.empty, op: 'patch', unset: [kind] });
    const stale = () => new ConflictException({ statusCode: 409, code: 'CONFLICT', message: 'قايمة الأوراق دي اتعدّلت من مستخدم تاني — حدّث الصفحة وراجعها قبل ما تحفظ' });
    if (docs.some((d) => d.baseRev < 0)) throw stale();
    // التعارض بيلغي الحفظ كله: القايمة وعلامة «مفيش أوراق» بيتحفظوا مع بعض أو مايتحفظوش
    await this.data.sync(u, { docs }, { trusted: true, docsAllOrNothing: stale });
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
  @Get('company') @ApiOperation({ summary: 'بيانات الشركة (وأيام العمل السارية النهارده للعرض)' })
  company() { return this.svc.company(); }
  @Put('company') @ApiOperation({ summary: 'حفظ بيانات الشركة (rev للتعارض)' })
  saveCompany(@CurrentUser() u: AuthUser, @Body() dto: CompanySettingsDto) { return this.svc.saveCompany(u, dto); }
  @Get('company-papers') @ApiOperation({ summary: 'حالة ورق السجل التجاري والبطاقة الضريبية في أرشيف الشركة (لمن له صلاحية أوراق الشركة)' })
  companyPapers(@CurrentUser() u: AuthUser) { return this.svc.companyPapers(u); }
  @Get('work-rules') @ApiOperation({ summary: 'قواعد العمل السارية وتغييراتها بتاريخ السريان، وأقدم تاريخ مسموح' })
  workRules() { return this.svc.workRules(); }
  @Put('work-rules') @ApiOperation({ summary: 'تغيير قاعدة عمل من تاريخ سريان. الشهور اللي قبله والفترات المقفولة والمستحقات المرحّلة مابتتغيّرش' })
  saveWorkRules(@CurrentUser() u: AuthUser, @Body() dto: WorkRulesDto) { return this.svc.saveWorkRules(u, dto); }
  @Put('logo') @HttpCode(200) @ApiOperation({ summary: 'رفع لوجو الشركة (PNG 256×256 base64). بيظهر في الترويسة وصفحة الدخول والطباعة والأيقونة' })
  saveLogo(@CurrentUser() u: AuthUser, @Body() dto: LogoDto) { return this.svc.saveLogo(u, dto.png); }
  @Delete('logo') @ApiOperation({ summary: 'رجوع للوجو الأصلي' })
  resetLogo(@CurrentUser() u: AuthUser) { return this.svc.resetLogo(u); }
  @Get('required-docs') @ApiOperation({ summary: 'الأوراق المطلوبة لكل نوع (موظف، عامل، مشرف، سائق، معدة، مستقيل)' })
  requiredDocs() { return this.svc.requiredDocs(); }
  @Put('required-docs/:kind') @ApiOperation({ summary: 'حفظ قايمة نوع كاملة. القايمة الفاضية = مفيش أوراق مطلوبة' })
  saveRequiredDocs(@CurrentUser() u: AuthUser, @Param('kind') kind: string, @Body() dto: RequiredDocsDto) { return this.svc.saveRequiredDocs(u, kind, dto.docs, dto.rev); }
  @Post('required-docs/:kind/reset') @HttpCode(200) @ApiOperation({ summary: 'استعادة القايمة الافتراضية للنوع' })
  resetRequiredDocs(@CurrentUser() u: AuthUser, @Param('kind') kind: string, @Body() dto: RequiredDocsResetDto) { return this.svc.resetRequiredDocs(u, kind, dto.rev); }
}

/** اسم الشركة لأي مستخدم مسجّل دخول (بيظهر جنب اسم النظام). مفيش بيانات تانية هنا */
@ApiTags('v1 settings')
@ApiBearerAuth()
@Controller('v1/brand')
export class BrandController {
  constructor(private readonly svc: SettingsService) {}
  @Get() @ApiOperation({ summary: 'اسم الشركة لعرضه في ترويسة البرنامج (أي مستخدم مسجّل دخول)' })
  brand() { return this.svc.brand(); }

  @Get('print') @ApiOperation({ summary: 'بيانات الشركة لترويسة وتذييل المستندات المطبوعة (أي مستخدم مسجّل دخول). الحقول الفاضية مابترجعش' })
  print() { return this.svc.printIdentity(); }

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

