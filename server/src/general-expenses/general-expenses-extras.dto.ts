import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsIn, IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min, MinLength, ValidateNested } from 'class-validator';
import { IsMoneyString } from '../common/money.validators';
import { CODES, GxBaseDto } from './general-expenses.dto';
import { PAY_METHOD_CODES } from './general-expenses-rules';

export class GxBudgetQuery {
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(2000) @Max(2100) year?: number;
}
export class GxBudgetDto {
  @ApiProperty() @IsString() @MaxLength(80) accountId: string;
  @ApiProperty() @IsInt() @Min(2000) @Max(2100) year: number;
  @ApiProperty({ description: 'ميزانية البند السنوية. 0 = مفيش ميزانية' }) @IsMoneyString() amount: string;
}
export class GxRecurringDto {
  @ApiProperty() @IsString() @MinLength(2) @MaxLength(120) name: string;
  @ApiProperty() @IsString() @MaxLength(80) accountId: string;
  @ApiProperty() @IsString() @MinLength(1) @MaxLength(300) description: string;
  @ApiProperty({ description: 'المبلغ الشهري (نص عشري موجب)' }) @IsMoneyString() amount: string;
  @ApiProperty({ description: 'يوم الشهر 1–28' }) @IsInt() @Min(1) @Max(28) dayOfMonth: number;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(80) projectId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(80) costCenterId?: string;
  @ApiProperty({ enum: PAY_METHOD_CODES }) @IsIn(PAY_METHOD_CODES) payMethod: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(80) creditAccountId?: string;
  @ApiPropertyOptional({ description: 'اسم الطرف — إلزامي للدفع الآجل' }) @IsOptional() @IsString() @MaxLength(200) partyName?: string;
}
const CODES_DOC = { description: 'بدايات أكواد حسابات البنود مفصولة بفاصلة (مثلاً 6 = المصروفات بس)' };
export class GxRecurringQuery {
  @ApiPropertyOptional(CODES_DOC) @IsOptional() @Matches(CODES) codes?: string;
}
export class GxRecurringActiveDto {
  @ApiProperty() @IsBoolean() active: boolean;
}
export class GxRecurringGenerateDto {
  @ApiProperty({ example: '2027-03' }) @Matches(/^\d{4}-(0[1-9]|1[0-2])$/) month: string;
  @ApiPropertyOptional({ description: 'متكرر واحد بس (الافتراضي كل الشغّالة)' }) @IsOptional() @IsString() @MaxLength(80) recurringId?: string;
  @ApiPropertyOptional(CODES_DOC) @IsOptional() @Matches(CODES) codes?: string;
}
export class GxBatchDto {
  @ApiProperty({ type: [GxBaseDto], description: 'لحد 50 مسودة مرة واحدة — كلها أو ولا واحدة' }) @IsArray() @ArrayMinSize(1) @ArrayMaxSize(50) @ValidateNested({ each: true }) @Type(() => GxBaseDto) items: GxBaseDto[];
}
