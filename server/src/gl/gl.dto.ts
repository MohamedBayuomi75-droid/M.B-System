import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min, ValidateNested } from 'class-validator';
import { ACCOUNT_TYPES, COST_CENTER_KINDS } from './gl-rules';

export class CreateAccountDto {
  @ApiProperty({ description: 'أرقام بس، وبيبدأ بكود الأب' }) @IsString() @MaxLength(12) code: string;
  @ApiProperty() @IsString() @MaxLength(200) name: string;
  @ApiPropertyOptional({ description: 'فاضي = حساب رئيسي (المستوى الأول)' }) @IsOptional() @IsString() @MaxLength(80) parentId?: string;
  @ApiPropertyOptional({ enum: ACCOUNT_TYPES.map((t) => t.code), description: 'للحساب الرئيسي بس — الفروع بتورث النوع' }) @IsOptional() @IsIn(ACCOUNT_TYPES.map((t) => t.code)) type?: string;
  @ApiPropertyOptional({ description: 'مركز التكلفة إلزامي (افتراضي: الإيرادات والمصروفات)' }) @IsOptional() @IsBoolean() requiresCostCenter?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(1000) description?: string;
}
export class UpdateAccountDto {
  @ApiProperty() @IsInt() @Min(1) rev: number;
  @ApiPropertyOptional({ description: 'الكود بيتغيّر لو الحساب مالوش فروع بس' }) @IsOptional() @IsString() @MaxLength(12) code?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) name?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() requiresCostCenter?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() active?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(1000) description?: string;
}
export class CreateCostCenterDto {
  @ApiProperty() @IsString() @MaxLength(40) code: string;
  @ApiProperty() @IsString() @MaxLength(200) name: string;
  @ApiProperty({ enum: COST_CENTER_KINDS.map((k) => k.code) }) @IsIn(COST_CENTER_KINDS.map((k) => k.code)) kind: string;
  @ApiPropertyOptional({ description: 'للمراكز من نوع «مشروع»' }) @IsOptional() @IsString() @MaxLength(80) projectId?: string;
}
export class UpdateCostCenterDto {
  @ApiProperty() @IsInt() @Min(1) rev: number;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) name?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() active?: boolean;
}
export class CreateYearDto {
  @ApiProperty({ example: 2027 }) @IsInt() @Min(2000) @Max(2100) year: number;
}
export class PeriodActionDto {
  @ApiProperty() @IsInt() @Min(1) rev: number;
  @ApiPropertyOptional({ description: 'إلزامي في الفتح تاني' }) @IsOptional() @IsString() @MaxLength(2000) reason?: string;
}

// ---------------- 10.2 القيود اليومية
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const AMOUNT = /^\d{1,14}(\.\d{1,6})?$/;
export class JournalLineDto {
  @ApiProperty() @IsString() @MaxLength(80) accountId: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(80) costCenterId?: string;
  @ApiProperty({ example: '1500.00', description: 'نص عشري لحد 6 خانات — «0» لو السطر دائن' }) @IsString() @Matches(AMOUNT) debit: string;
  @ApiProperty({ example: '0' }) @IsString() @Matches(AMOUNT) credit: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) description?: string;
}
export class SaveJournalDto {
  @ApiProperty() @Matches(DATE) date: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(1000) description?: string;
  @ApiProperty({ type: [JournalLineDto] }) @IsArray() @ArrayMaxSize(200) @ValidateNested({ each: true }) @Type(() => JournalLineDto) lines: JournalLineDto[];
}
export class UpdateJournalDto extends SaveJournalDto {
  @ApiProperty() @IsInt() @Min(1) rev: number;
}
export class JournalActionDto {
  @ApiProperty() @IsInt() @Min(1) rev: number;
  @ApiPropertyOptional({ description: 'إلزامي في الإلغاء' }) @IsOptional() @IsString() @MaxLength(2000) reason?: string;
}
export class ReverseJournalDto {
  @ApiProperty({ description: 'تاريخ القيد العكسي (في فترة مفتوحة)' }) @Matches(DATE) date: string;
  @ApiProperty() @IsString() @MaxLength(2000) reason: string;
}
export class JournalsQuery {
  @ApiPropertyOptional() @IsOptional() @IsIn(['', 'draft', 'submitted', 'approved', 'posted', 'cancelled']) status?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(/^(\d{4}-\d{2}-\d{2})?$/) from?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(/^(\d{4}-\d{2}-\d{2})?$/) to?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(100) q?: string;
}
export class LedgerQuery {
  @ApiPropertyOptional() @IsOptional() @Matches(/^(\d{4}-\d{2}-\d{2})?$/) from?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(/^(\d{4}-\d{2}-\d{2})?$/) to?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(80) costCenterId?: string;
}

// ---------------- 10.3 الخزاين والبنوك
export class CreateTreasuryDto {
  @ApiProperty() @IsString() @MaxLength(40) code: string;
  @ApiProperty() @IsString() @MaxLength(200) name: string;
  @ApiProperty({ enum: ['cash', 'bank'] }) @IsIn(['cash', 'bank']) kind: string;
  @ApiProperty({ description: 'حساب تحليلي (أصول) مش مربوط بخزنة تانية' }) @IsString() @MaxLength(80) accountId: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) bankName?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(100) accountNo?: string;
}
export class UpdateTreasuryDto {
  @ApiProperty() @IsInt() @Min(1) rev: number;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) name?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) bankName?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(100) accountNo?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() active?: boolean;
}

// ---------------- 10.4 الترحيل من المستندات
export class GenerateBatchDto {
  @ApiProperty({ enum: ['supplier-invoice', 'supplier-return', 'supplier-payment', 'worker-payment', 'cost', 'labor-accrual', 'equipment-accrual'] }) @IsIn(['supplier-invoice', 'supplier-return', 'supplier-payment', 'worker-payment', 'cost', 'labor-accrual', 'equipment-accrual']) docType: string;
  @ApiProperty() @Matches(DATE) dateFrom: string;
  @ApiProperty() @Matches(DATE) dateTo: string;
}
export class BatchActionDto {
  @ApiProperty() @IsInt() @Min(1) rev: number;
  @ApiPropertyOptional({ description: 'إلزامي في الإلغاء' }) @IsOptional() @IsString() @MaxLength(2000) reason?: string;
}
export class ApproveTemplateDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(2000) note?: string;
}
export class ReconciliationQuery {
  @ApiPropertyOptional({ description: 'لحد تاريخ (افتراضي: النهاردة)' }) @IsOptional() @Matches(/^(\d{4}-\d{2}-\d{2})?$/) asOf?: string;
  @ApiPropertyOptional({ enum: ['', '1'], description: 'الأطراف اللي فيها فرق مش مفسّر بس' }) @IsOptional() @IsIn(['', '1']) onlyUnexplained?: string;
}
