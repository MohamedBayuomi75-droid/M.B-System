import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsInt, IsOptional, IsString, Length, Matches, Min } from 'class-validator';
import { IsMoneyString } from '../common/money.validators';
import { INCOME_ACCOUNTS, RECEIVED_TYPES, SEIZE_ACCOUNTS, TYPES } from './client-guarantees-rules';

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
  @ApiPropertyOptional({ description: 'الغطاء النقدي (مبلغ)، أو نسبته من مبلغ الخطاب في coverPct' }) @IsOptional() @IsMoneyString() coverAmount?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(PCT) coverPct?: string;
  @ApiPropertyOptional({ description: 'عمولة ومصاريف البنك' }) @IsOptional() @IsMoneyString() commission?: string;
  @ApiPropertyOptional({ enum: ['treasury', 'opening'], description: 'opening: الغطاء داخل في الأرصدة الافتتاحية (من غير حركة نقدية)' }) @IsOptional() @IsIn(['treasury', 'opening']) fund?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(0, 100) treasuryId?: string;
  @ApiPropertyOptional({ description: 'اسم المناقصة' }) @IsOptional() @IsString() @Length(0, 300) tenderName?: string;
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
  @ApiPropertyOptional({ description: 'الغطاء النقدي (مبلغ)، أو نسبته من مبلغ الخطاب في coverPct' }) @IsOptional() @IsMoneyString() coverAmount?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(PCT) coverPct?: string;
  @ApiPropertyOptional({ description: 'عمولة ومصاريف البنك' }) @IsOptional() @IsMoneyString() commission?: string;
  @ApiPropertyOptional({ enum: ['treasury', 'opening'], description: 'opening: الغطاء داخل في الأرصدة الافتتاحية (من غير حركة نقدية)' }) @IsOptional() @IsIn(['treasury', 'opening']) fund?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(0, 100) treasuryId?: string;
  @ApiPropertyOptional({ description: 'اسم المناقصة' }) @IsOptional() @IsString() @Length(0, 300) tenderName?: string;
}
export class RenewDto {
  @ApiProperty() @IsInt() @Min(1) rev: number;
  @ApiProperty({ description: 'تاريخ الانتهاء الجديد (لازم بعد الحالي)' }) @Matches(DATE) newExpiry: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(0, 100) letterNo?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(0, 2000) note?: string;
  @ApiPropertyOptional({ description: 'عمولة التمديد' }) @IsOptional() @IsMoneyString() commission?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(0, 100) treasuryId?: string;
  @ApiPropertyOptional({ description: 'تاريخ خصم العمولة' }) @IsOptional() @Matches(DATE) date?: string;
}
export class CloseDto {
  @ApiProperty() @IsInt() @Min(1) rev: number;
  @ApiPropertyOptional() @IsOptional() @Matches(DATE) date?: string;
  @ApiPropertyOptional({ description: 'إلزامي للمصادرة' }) @IsOptional() @IsString() @Length(0, 2000) note?: string;
  @ApiPropertyOptional({ description: 'الخزنة أو البنك اللي الغطاء رجع له، أو اللي الجزء الإضافي اتخصم منه' }) @IsOptional() @IsString() @Length(0, 100) treasuryId?: string;
  @ApiPropertyOptional({ description: 'المصادرة: المبلغ الإضافي المخصوم من البنك فوق الغطاء' }) @IsOptional() @IsMoneyString() extra?: string;
  @ApiPropertyOptional({ enum: SEIZE_ACCOUNTS.map((a) => a.key) }) @IsOptional() @IsIn(SEIZE_ACCOUNTS.map((a) => a.key)) accountKey?: string;
}
export class StatusDto {
  @ApiProperty() @IsInt() @Min(1) rev: number;
  @ApiProperty({ enum: ['ساري', 'قيد التجديد'] }) @IsIn(['ساري', 'قيد التجديد']) status: string;
}
export class CancelGuaranteeDto {
  @ApiProperty() @IsInt() @Min(1) rev: number;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(1, 2000) reason?: string;
}
export class EventActionDto {
  @ApiProperty() @IsInt() @Min(1) rev: number;
  @ApiPropertyOptional({ description: 'إلزامي للرفض والإلغاء' }) @IsOptional() @IsString() @Length(0, 2000) reason?: string;
}
export class CreateReceivedDto {
  @ApiProperty({ enum: ['subcontractor', 'supplier'] }) @IsIn(['subcontractor', 'supplier']) partyType: string;
  @ApiProperty() @IsString() @Length(1, 100) partyId: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(0, 100) projectId?: string;
  @ApiProperty({ enum: RECEIVED_TYPES }) @IsIn([...RECEIVED_TYPES]) type: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(0, 100) letterNo?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(0, 200) bank?: string;
  @ApiProperty() @IsMoneyString() amount: string;
  @ApiProperty() @Matches(DATE) issueDate: string;
  @ApiPropertyOptional() @IsOptional() @Matches(DATE) expiryDate?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(0, 4000) notes?: string;
}
export class UpdateReceivedDto {
  @ApiProperty() @IsInt() @Min(1) rev: number;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(0, 100) projectId?: string;
  @ApiPropertyOptional({ enum: RECEIVED_TYPES }) @IsOptional() @IsIn([...RECEIVED_TYPES]) type?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(0, 100) letterNo?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(0, 200) bank?: string;
  @ApiPropertyOptional() @IsOptional() @IsMoneyString() amount?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(DATE) issueDate?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(DATE) expiryDate?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(0, 4000) notes?: string;
}
export class RenewReceivedDto {
  @ApiProperty() @IsInt() @Min(1) rev: number;
  @ApiProperty() @Matches(DATE) newExpiry: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(0, 2000) note?: string;
}
export class ReturnReceivedDto {
  @ApiProperty() @IsInt() @Min(1) rev: number;
  @ApiPropertyOptional() @IsOptional() @Matches(DATE) date?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(0, 2000) note?: string;
}
export class LiquidateDto {
  @ApiProperty() @IsInt() @Min(1) rev: number;
  @ApiProperty() @Matches(DATE) date: string;
  @ApiProperty({ description: 'المبلغ المحصّل من البنك (لحد مبلغ الخطاب)' }) @IsMoneyString() amount: string;
  @ApiProperty() @IsString() @Length(1, 100) treasuryId: string;
  @ApiPropertyOptional({ enum: INCOME_ACCOUNTS.map((a) => a.key) }) @IsOptional() @IsIn(INCOME_ACCOUNTS.map((a) => a.key)) accountKey?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(0, 2000) note?: string;
}
