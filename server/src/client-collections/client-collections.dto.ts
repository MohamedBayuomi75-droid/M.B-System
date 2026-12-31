import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, IsUUID, Length, Matches } from 'class-validator';
import { IsMoneyString } from '../common/money.validators';
import { DIFFERENCE_KINDS } from '../gl/payment-lines';
import { METHODS } from './client-collections-rules';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
export class CreateCollectionDto {
  @ApiProperty() @IsString() @Length(1, 100) customerId: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(1, 100) projectId?: string;
  @ApiPropertyOptional({ description: 'مستخلص معتمد (اختياري) — التحصيل بيتخصم من متبقيه' }) @IsOptional() @IsString() @Length(36, 36) certificateId?: string;
  @ApiPropertyOptional({ description: 'فاتورة إيراد آجلة معتمدة (بدل المستخلص)' }) @IsOptional() @IsString() @Length(36, 36) revenueInvoiceId?: string;
  @ApiProperty() @Matches(DATE) collectionDate: string;
  @ApiProperty({ example: '25000.50' }) @IsMoneyString() amount: string;
  @ApiProperty({ enum: METHODS }) @IsIn([...METHODS]) method: string;
  @ApiPropertyOptional({ description: 'الخزنة أو البنك اللي استلم (إلزامي لغير الشيك لو فيه خزاين متعرّفة)' }) @IsOptional() @IsString() @Length(0, 80) treasuryId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(0, 200) refNo?: string;
  @ApiPropertyOptional({ description: 'شيك: البنك المسحوب عليه' }) @IsOptional() @IsString() @Length(0, 120) chequeBank?: string;
  @ApiPropertyOptional({ description: 'شيك: تاريخ الاستحقاق' }) @IsOptional() @Matches(DATE) chequeDue?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(0, 4000) notes?: string;
  @ApiPropertyOptional({ enum: DIFFERENCE_KINDS, description: 'إقفال باقي المستند كله على حساب واحد من القايمة (من غيرها التحصيل جزئي)' }) @IsOptional() @IsIn([...DIFFERENCE_KINDS]) differenceKind?: string;
  @ApiPropertyOptional({ example: '50.00', description: 'الفرق اللي ظاهر في الشاشة (المتبقي ناقص المبلغ) — بيترفض لو المتبقي اتغيّر' }) @IsOptional() @IsMoneyString() difference?: string;
}
/** المستند اللي بيتحصّل: واحد بس من الاتنين */
export class ClosingQuery {
  @ApiPropertyOptional() @IsOptional() @IsUUID() certificateId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() revenueInvoiceId?: string;
}
export class CancelCollectionDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(1, 2000) reason?: string;
}
