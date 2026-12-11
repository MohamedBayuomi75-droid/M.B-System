import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsInt, IsOptional, IsString, Length, Matches, Min } from 'class-validator';
import { IsMoneyString } from '../common/money.validators';
import { TYPES } from './client-guarantees-rules';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const PCT = /^(100(\.0{1,6})?|\d{1,2}(\.\d{1,6})?)$/;
export class CreateGuaranteeDto {
  @ApiProperty() @IsString() @Length(1, 100) customerId: string;
  @ApiPropertyOptional({ description: 'عقد العميل (اختياري) — المشروع بيتاخد منه' }) @IsOptional() @IsString() @Length(36, 36) contractId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(1, 100) projectId?: string;
  @ApiProperty({ enum: TYPES }) @IsIn([...TYPES]) type: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(0, 100) letterNo?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(0, 200) issuer?: string;
  @ApiProperty({ example: '50000' }) @IsMoneyString() amount: string;
  @ApiPropertyOptional() @IsOptional() @Matches(PCT) pct?: string;
  @ApiProperty() @Matches(DATE) issueDate: string;
  @ApiPropertyOptional() @IsOptional() @Matches(DATE) expiryDate?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(0, 4000) notes?: string;
}
export class UpdateGuaranteeDto {
  @ApiProperty() @IsInt() @Min(1) rev: number;
  @ApiPropertyOptional({ enum: TYPES }) @IsOptional() @IsIn([...TYPES]) type?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(0, 100) letterNo?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(0, 200) issuer?: string;
  @ApiPropertyOptional() @IsOptional() @IsMoneyString() amount?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(PCT) pct?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(DATE) issueDate?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(DATE) expiryDate?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(0, 4000) notes?: string;
}
export class RenewDto {
  @ApiProperty() @IsInt() @Min(1) rev: number;
  @ApiProperty({ description: 'تاريخ الانتهاء الجديد (لازم بعد الحالي)' }) @Matches(DATE) newExpiry: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(0, 100) letterNo?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(0, 2000) note?: string;
}
export class CloseDto {
  @ApiProperty() @IsInt() @Min(1) rev: number;
  @ApiPropertyOptional() @IsOptional() @Matches(DATE) date?: string;
  @ApiPropertyOptional({ description: 'إلزامي للمصادرة' }) @IsOptional() @IsString() @Length(0, 2000) note?: string;
}
export class StatusDto {
  @ApiProperty() @IsInt() @Min(1) rev: number;
  @ApiProperty({ enum: ['ساري', 'قيد التجديد'] }) @IsIn(['ساري', 'قيد التجديد']) status: string;
}
export class CancelGuaranteeDto {
  @ApiProperty() @IsInt() @Min(1) rev: number;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(1, 2000) reason?: string;
}
