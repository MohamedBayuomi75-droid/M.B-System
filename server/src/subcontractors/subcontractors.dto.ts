import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsIn, IsInt, IsOptional, IsString, IsUUID, Length, Matches, Min, ValidateNested } from 'class-validator';
import { IsMoneyString } from '../common/money.validators';
import { CONTRACT_STATUSES } from './subcontractors-rules';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const PCT = /^(100(\.0{1,6})?|\d{1,2}(\.\d{1,6})?)$/;
const QTY = /^\d{1,13}(\.\d{1,5})?$/;
export const PAY_METHODS = ['نقدي', 'تحويل بنكي', 'شيك', 'أخرى'];

export class CreatePartyDto {
  @ApiProperty() @IsString() @Length(2, 200) name: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(0, 200) specialty?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(0, 50) phone?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(0, 500) address?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(0, 50) taxId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(0, 2000) notes?: string;
}
export class UpdatePartyDto {
  @ApiProperty() @IsInt() @Min(1) rev: number;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(2, 200) name?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(0, 200) specialty?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(0, 50) phone?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(0, 500) address?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(0, 50) taxId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(0, 2000) notes?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() active?: boolean;
}
export class ContractItemDto {
  @ApiProperty() @IsString() @Length(1, 500) description: string;
  @ApiProperty() @IsString() @Length(1, 30) unit: string;
  @ApiProperty({ example: '50' }) @Matches(QTY) qty: string;
  @ApiProperty({ example: '200.000000' }) @IsMoneyString() price: string;
}
export class CreateSubContractDto {
  @ApiProperty() @IsUUID() subcontractorId: string;
  @ApiProperty() @IsString() @Length(1, 200) projectId: string;
  @ApiProperty() @IsString() @Length(2, 300) title: string;
  @ApiProperty() @Matches(DATE) contractDate: string;
  @ApiPropertyOptional() @IsOptional() @Matches(PCT) retentionPct?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(0, 2000) notes?: string;
  @ApiProperty({ type: [ContractItemDto] }) @IsArray() @ArrayMinSize(1) @ArrayMaxSize(500) @ValidateNested({ each: true }) @Type(() => ContractItemDto) items: ContractItemDto[];
}
export class UpdateSubContractDto {
  @ApiProperty() @IsInt() @Min(1) rev: number;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(2, 300) title?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(DATE) contractDate?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(PCT) retentionPct?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(0, 2000) notes?: string;
  @ApiPropertyOptional({ type: [ContractItemDto] }) @IsOptional() @IsArray() @ArrayMinSize(1) @ArrayMaxSize(500) @ValidateNested({ each: true }) @Type(() => ContractItemDto) items?: ContractItemDto[];
}
export class SubContractStatusDto {
  @ApiProperty() @IsInt() @Min(1) rev: number;
  @ApiProperty({ enum: CONTRACT_STATUSES }) @IsIn(CONTRACT_STATUSES as unknown as string[]) status: string;
}
export class ExtractLineDto {
  @ApiProperty() @IsUUID() itemId: string;
  @ApiProperty({ example: '10' }) @Matches(QTY) qty: string;
}
export class CreateExtractDto {
  @ApiProperty() @IsUUID() contractId: string;
  @ApiProperty() @Matches(DATE) certDate: string;
  @ApiProperty({ type: [ExtractLineDto] }) @IsArray() @ArrayMaxSize(500) @ValidateNested({ each: true }) @Type(() => ExtractLineDto) lines: ExtractLineDto[];
  @ApiPropertyOptional({ description: 'يدوي وغير معتمد' }) @IsOptional() @Matches(PCT) withholdingPct?: string;
  @ApiPropertyOptional({ description: 'يدوي وغير معتمد' }) @IsOptional() @Matches(PCT) vatPct?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(0, 4000) notes?: string;
}
export class UpdateExtractDto {
  @ApiProperty() @IsInt() @Min(1) rev: number;
  @ApiPropertyOptional() @IsOptional() @Matches(DATE) certDate?: string;
  @ApiPropertyOptional({ type: [ExtractLineDto] }) @IsOptional() @IsArray() @ArrayMaxSize(500) @ValidateNested({ each: true }) @Type(() => ExtractLineDto) lines?: ExtractLineDto[];
  @ApiPropertyOptional() @IsOptional() @Matches(PCT) withholdingPct?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(PCT) vatPct?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(0, 4000) notes?: string;
}
export class CreateSubPaymentDto {
  @ApiProperty() @IsUUID() subcontractorId: string;
  @ApiProperty({ enum: ['pay', 'retention', 'refund'], description: 'سداد المستحق، أو رد المحتجز، أو استرداد فلوس من المقاول (نقدي أو بتحويل)' }) @IsIn(['pay', 'retention', 'refund']) kind: 'pay' | 'retention' | 'refund';
  @ApiPropertyOptional({ description: 'موافقة صريحة إن الزيادة عن المستحق دفعة مقدمة للمقاول (kind = pay)' }) @IsOptional() @IsBoolean() advance?: boolean;
  @ApiProperty() @Matches(DATE) date: string;
  @ApiProperty({ example: '1000.000000' }) @IsMoneyString() amount: string;
  @ApiPropertyOptional({ description: 'المشروع اللي الدفعة تخصه (اختياري) — لازم يكون مشروع للمقاول عليه عقد' }) @IsOptional() @IsString() @Length(0, 200) projectId?: string;
  @ApiPropertyOptional({ enum: PAY_METHODS }) @IsOptional() @IsIn(PAY_METHODS) method?: string;
  @ApiPropertyOptional({ description: 'الخزنة / البنك — إلزامي لو فيه خزاين متعرّفة' }) @IsOptional() @IsString() @Length(0, 80) treasuryId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(0, 200) transferRef?: string;
  @ApiPropertyOptional({ description: 'شيك: البنك المسحوب عليه' }) @IsOptional() @IsString() @Length(0, 120) chequeBank?: string;
  @ApiPropertyOptional({ description: 'شيك: تاريخ الاستحقاق' }) @IsOptional() @Matches(DATE) chequeDue?: string;
  @ApiPropertyOptional({ example: '15.00', description: 'عمولة التحويل البنكي — بتخرج من نفس البنك فوق المبلغ' }) @IsOptional() @IsMoneyString() bankFee?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(0, 2000) notes?: string;
}
export class CancelExtractDto {
  @ApiProperty() @IsInt() @Min(1) rev: number;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(1, 2000) reason?: string;
}
