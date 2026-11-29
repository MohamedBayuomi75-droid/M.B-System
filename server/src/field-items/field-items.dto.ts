import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsInt, IsObject, IsOptional, IsString, Matches, MaxLength, Min } from 'class-validator';
import { EFFECTIVENESS, KINDS, PRIORITIES, STATUSES } from './field-item-rules';

const KIND_CODES = KINDS.map((k) => k.code);
const PRIORITY_CODES = PRIORITIES.map((k) => k.code);
const STATUS_CODES = STATUSES.map((k) => k.code);
const DATE = /^\d{4}-\d{2}-\d{2}$/;

export class FieldItemsQuery {
  @ApiPropertyOptional({ enum: KIND_CODES }) @IsOptional() @IsIn(KIND_CODES) kind?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(80) projectId?: string;
  @ApiPropertyOptional({ enum: STATUS_CODES }) @IsOptional() @IsIn(STATUS_CODES) status?: string;
  @ApiPropertyOptional({ enum: PRIORITY_CODES }) @IsOptional() @IsIn(PRIORITY_CODES) priority?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(80) ownerId?: string;
  @ApiPropertyOptional({ enum: ['', '1'] }) @IsOptional() @IsIn(['', '1']) overdue?: string;
  @ApiPropertyOptional({ enum: ['', '1'], description: 'المفتوح بس (أي حالة غير «مقفول»)' }) @IsOptional() @IsIn(['', '1']) openOnly?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(100) q?: string;
}
export class SaveFieldItemDto {
  @ApiProperty({ enum: KIND_CODES }) @IsIn(KIND_CODES) kind: string;
  @ApiProperty() @IsString() @MaxLength(80) projectId: string;
  @ApiProperty() @Matches(DATE) date: string;
  @ApiProperty() @IsString() @MaxLength(300) title: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(8000) description?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(80) ownerId?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(/^(\d{4}-\d{2}-\d{2})?$/) dueDate?: string;
  @ApiPropertyOptional({ enum: PRIORITY_CODES }) @IsOptional() @IsIn(PRIORITY_CODES) priority?: string;
  @ApiPropertyOptional({ description: 'تفاصيل النوع (9.2–9.5)' }) @IsOptional() @IsObject() details?: Record<string, unknown>;
  @ApiPropertyOptional({ description: 'المصدر (مثلًا إجراء تصحيحي من حادث)' }) @IsOptional() @IsIn(KIND_CODES) sourceKind?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(80) sourceId?: string;
}
export class UpdateFieldItemDto extends SaveFieldItemDto {
  @ApiProperty() @IsInt() @Min(1) rev: number;
}
export class TransitionDto {
  @ApiProperty({ enum: STATUS_CODES }) @IsIn(STATUS_CODES) to: string;
  @ApiProperty() @IsInt() @Min(1) rev: number;
  @ApiPropertyOptional({ description: 'ملاحظة — إلزامية في الرجوع والإغلاق' }) @IsOptional() @IsString() @MaxLength(4000) note?: string;
}
export class VerifyDto {
  @ApiProperty({ enum: EFFECTIVENESS.map((x) => x.code) }) @IsIn(EFFECTIVENESS.map((x) => x.code)) result: string;
  @ApiProperty() @IsInt() @Min(1) rev: number;
  @ApiProperty({ description: 'إزاي اتأكدت (إلزامية)' }) @IsString() @MaxLength(4000) note: string;
}
export class HandoverCheckQuery {
  @ApiProperty() @IsString() @MaxLength(80) projectId: string;
  @ApiProperty({ enum: ['prelim_hand', 'final_hand'], description: 'خطوة مسار المشروع' }) @IsIn(['prelim_hand', 'final_hand']) step: string;
}
export class FieldItemsReportQuery {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(80) projectId?: string;
  @ApiPropertyOptional({ description: 'من تاريخ (تاريخ البند)' }) @IsOptional() @Matches(/^(\d{4}-\d{2}-\d{2})?$/) from?: string;
  @ApiPropertyOptional({ description: 'لحد تاريخ' }) @IsOptional() @Matches(/^(\d{4}-\d{2}-\d{2})?$/) to?: string;
}
