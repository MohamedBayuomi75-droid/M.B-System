import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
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
