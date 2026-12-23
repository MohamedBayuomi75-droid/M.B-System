import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsInt, IsOptional, IsString, Length, Matches, Min } from 'class-validator';
import { IsMoneyString } from '../common/money.validators';

export const KINDS = ['equipment_rent', 'material_sale', 'supervision', 'misc'] as const;
export type RevenueKind = (typeof KINDS)[number];
const DATE = /^\d{4}-\d{2}-\d{2}$/;

export class CreateRevenueInvoiceDto {
  @ApiProperty({ enum: KINDS }) @IsIn([...KINDS]) kind: RevenueKind;
  @ApiProperty() @IsString() @Length(1, 100) customerId: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(1, 100) projectId?: string;
  @ApiProperty() @Matches(DATE) date: string;
  @ApiPropertyOptional() @IsOptional() @Matches(DATE) dueDate?: string;
  @ApiProperty() @IsString() @Length(1, 1000) description: string;
  @ApiProperty({ example: '1500.00' }) @IsMoneyString() amount: string;
  @ApiProperty({ enum: ['cash', 'credit'] }) @IsIn(['cash', 'credit']) settlement: 'cash' | 'credit';
  @ApiPropertyOptional({ description: 'cash: الخزنة / البنك' }) @IsOptional() @IsString() @Length(1, 80) treasuryId?: string;
  @ApiPropertyOptional({ description: 'حساب الإيراد (من فرع النوع) — من غيره أول حساب تحليلي' }) @IsOptional() @IsString() @Length(1, 80) accountId?: string;
  @ApiPropertyOptional({ description: 'بيع خامات: الصنف' }) @IsOptional() @IsString() @Length(1, 200) itemId?: string;
  @ApiPropertyOptional({ description: 'بيع خامات: المخزن' }) @IsOptional() @IsString() @Length(1, 200) locationId?: string;
  @ApiPropertyOptional({ description: 'بيع خامات: الكمية', example: '5' }) @IsOptional() @Matches(/^\d{1,12}(\.\d{1,5})?$/) qty?: string;
}
export class RevenueInvoiceActionDto {
  @ApiProperty() @IsInt() @Min(1) rev: number;
  @ApiPropertyOptional({ description: 'سبب الإلغاء' }) @IsOptional() @IsString() @Length(1, 1000) reason?: string;
}
