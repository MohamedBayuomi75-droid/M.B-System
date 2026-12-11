import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsInt, IsOptional, IsString, Length, Matches, Min } from 'class-validator';
import { IsMoneyString } from '../common/money.validators';
import { CHANNELS, STAGES } from './client-crm-rules';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
export class CreateOppDto {
  @ApiProperty() @IsString() @Length(1, 100) customerId: string;
  @ApiProperty() @IsString() @Length(1, 300) title: string;
  @ApiPropertyOptional({ enum: STAGES }) @IsOptional() @IsIn([...STAGES]) stage?: string;
  @ApiPropertyOptional({ example: '250000' }) @IsOptional() @IsMoneyString() expectedValue?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(0, 200) source?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(DATE) oppDate?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(DATE) nextFollowUp?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(0, 4000) notes?: string;
}
export class UpdateOppDto {
  @ApiProperty() @IsInt() @Min(1) rev: number;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(1, 300) title?: string;
  @ApiPropertyOptional({ enum: STAGES }) @IsOptional() @IsIn([...STAGES]) stage?: string;
  @ApiPropertyOptional() @IsOptional() @IsMoneyString() expectedValue?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(0, 200) source?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(DATE) oppDate?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(DATE) nextFollowUp?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(0, 4000) notes?: string;
}
export class CancelDto {
  @ApiProperty() @IsInt() @Min(1) rev: number;
  @ApiPropertyOptional({ description: 'إلزامي' }) @IsOptional() @IsString() @Length(1, 2000) reason?: string;
}
export class CreateActivityDto {
  @ApiProperty() @IsString() @Length(1, 100) customerId: string;
  @ApiPropertyOptional({ description: 'فرصة مرتبطة (اختياري)' }) @IsOptional() @IsString() @Length(36, 36) opportunityId?: string;
  @ApiProperty({ enum: CHANNELS }) @IsIn([...CHANNELS]) channel: string;
  @ApiProperty() @Matches(DATE) activityDate: string;
  @ApiProperty() @IsString() @Length(1, 4000) note: string;
  @ApiPropertyOptional() @IsOptional() @Matches(DATE) nextDate?: string;
}
export class RevDto {
  @ApiProperty() @IsInt() @Min(1) rev: number;
}
