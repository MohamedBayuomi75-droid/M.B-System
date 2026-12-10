import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsInt, IsOptional, IsString, Length, Matches, Min } from 'class-validator';
import { IsMoneyString } from '../common/money.validators';
import { CONTRACT_STATUSES } from './client-contracts-rules';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const PCT = /^(100(\.0{1,6})?|\d{1,2}(\.\d{1,6})?)$/;

export class CreateContractDto {
  @ApiProperty() @IsString() @Length(1, 200) customerId: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(1, 200) projectId?: string;
  @ApiProperty() @IsString() @Length(2, 300) title: string;
  @ApiPropertyOptional() @IsOptional() @Matches(DATE) startDate?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(DATE) endDate?: string;
  @ApiProperty({ example: '1000000.000000' }) @IsMoneyString() originalValue: string;
  @ApiPropertyOptional({ example: '5' }) @IsOptional() @Matches(PCT) retentionPct?: string;
  @ApiPropertyOptional({ example: '10' }) @IsOptional() @Matches(PCT) advancePct?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(0, 2000) paymentTerms?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(0, 200) boqRef?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(0, 200) legacyRef?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(0, 4000) notes?: string;
}
export class UpdateContractDto {
  @ApiProperty() @IsInt() @Min(1) rev: number;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(2, 300) title?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(1, 200) projectId?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(DATE) startDate?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(DATE) endDate?: string;
  @ApiPropertyOptional() @IsOptional() @IsMoneyString() originalValue?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(PCT) retentionPct?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(PCT) advancePct?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(0, 2000) paymentTerms?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(0, 200) boqRef?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(0, 4000) notes?: string;
}
export class ContractStatusDto {
  @ApiProperty() @IsInt() @Min(1) rev: number;
  @ApiProperty({ enum: CONTRACT_STATUSES }) @IsIn(CONTRACT_STATUSES as unknown as string[]) status: string;
  @ApiPropertyOptional({ description: 'إلزامي للإلغاء' }) @IsOptional() @IsString() @Length(3, 2000) reason?: string;
}
export class CreateChangeOrderDto {
  @ApiProperty() @IsString() @Length(2, 300) title: string;
  @ApiProperty() @Matches(DATE) orderDate: string;
  @ApiProperty({ example: '-25000.000000', description: 'موجب = زيادة، سالب = تخفيض، مش صفر' }) @IsMoneyString({ allowNegative: true }) amount: string;
  @ApiProperty() @IsString() @Length(3, 2000) reason: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(0, 4000) itemsNote?: string;
}
export class UpdateChangeOrderDto {
  @ApiProperty() @IsInt() @Min(1) rev: number;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(2, 300) title?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(DATE) orderDate?: string;
  @ApiPropertyOptional() @IsOptional() @IsMoneyString({ allowNegative: true }) amount?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(3, 2000) reason?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(0, 4000) itemsNote?: string;
}
export class CancelDto { @ApiPropertyOptional() @IsOptional() @IsString() @Length(1, 2000) reason?: string }
