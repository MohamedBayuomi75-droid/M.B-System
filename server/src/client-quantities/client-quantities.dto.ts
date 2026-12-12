import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsOptional, IsString, IsUUID, Length, Matches, Min, ValidateNested } from 'class-validator';
import { IsMoneyString } from '../common/money.validators';
import { METHODS, SURVEY_STATUSES } from './client-quantities-rules';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
export class ItemDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(0, 100) code?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(0, 400) name?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(0, 40) unit?: string;
  @ApiPropertyOptional({ enum: METHODS }) @IsOptional() @IsIn(METHODS as unknown as string[]) method?: string;
  @ApiPropertyOptional({ example: '12.5' }) @IsOptional() @IsMoneyString() qty?: string;
  @ApiPropertyOptional({ example: '150.25' }) @IsOptional() @IsMoneyString() price?: string;
  @ApiPropertyOptional() @IsOptional() @IsMoneyString() length?: string;
  @ApiPropertyOptional() @IsOptional() @IsMoneyString() width?: string;
  @ApiPropertyOptional() @IsOptional() @IsMoneyString() height?: string;
  @ApiPropertyOptional() @IsOptional() @IsMoneyString() count?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(0, 1000) notes?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isHeader?: boolean;
}
class Common {
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(1, 200) projectId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(0, 4000) notes?: string;
  @ApiPropertyOptional({ type: [ItemDto] }) @IsOptional() @IsArray() @ArrayMaxSize(1000) @ValidateNested({ each: true }) @Type(() => ItemDto) items?: ItemDto[];
}
export class CreateBoqDto extends Common {
  @ApiProperty() @IsString() @Length(1, 200) customerId: string;
  @ApiProperty() @IsString() @Length(2, 300) title: string;
  @ApiPropertyOptional({ description: 'أعمال حصر مرتبطة (أكواد WS-)' }) @IsOptional() @IsArray() @IsString({ each: true }) surveyIds?: string[];
  @ApiPropertyOptional({ description: 'عقد العميل (اختياري). لو متحددش بيتربط تلقائياً بالعقد الساري الوحيد لنفس العميل والمشروع' }) @IsOptional() @IsUUID() contractId?: string;
}
export class UpdateBoqDto extends Common {
  @ApiPropertyOptional({ description: 'ربط يدوي بعقد (uuid)، أو "" لفك الربط' }) @IsOptional() @IsString() @Length(0, 40) contractId?: string;
  @ApiProperty() @IsInt() @Min(1) rev: number;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(2, 300) title?: string;
  @ApiPropertyOptional() @IsOptional() @IsArray() @IsString({ each: true }) surveyIds?: string[];
}
export class CreateSurveyDto extends Common {
  @ApiProperty() @IsString() @Length(1, 200) customerId: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(0, 200) workType?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(0, 300) location?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(0, 200) officer?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(0, 200) supervisor?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(DATE) execDate?: string;
}
export class UpdateSurveyDto extends Common {
  @ApiProperty() @IsInt() @Min(1) rev: number;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(0, 200) workType?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(0, 300) location?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(0, 200) officer?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(0, 200) supervisor?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(DATE) execDate?: string;
}
export class SurveyStatusDto {
  @ApiProperty() @IsInt() @Min(1) rev: number;
  @ApiProperty({ enum: SURVEY_STATUSES }) @IsIn(SURVEY_STATUSES as unknown as string[]) status: string;
  @ApiPropertyOptional({ description: 'إلزامي للإلغاء' }) @IsOptional() @IsString() @Length(3, 2000) reason?: string;
}
export class CancelDto {
  @ApiProperty() @IsInt() @Min(1) rev: number;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(1, 2000) reason?: string;
}
