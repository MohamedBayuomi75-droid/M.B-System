import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ArrayMaxSize, IsArray, IsOptional, IsString, Length, Matches } from 'class-validator';
import { IsMoneyString } from '../common/money.validators';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
export class CreateSupplyPriceDto {
  @ApiProperty() @IsString() @Length(1, 200) customerId: string;
  @ApiProperty() @IsString() @Length(1, 200) itemId: string;
  @ApiProperty({ example: '85.5' }) @IsMoneyString() price: string;
  @ApiProperty() @Matches(DATE) validFrom: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(0, 1000) notes?: string;
}
export class CreateSupplyExtractDto {
  @ApiProperty() @IsString() @Length(1, 200) customerId: string;
  @ApiProperty() @IsString() @Length(1, 200) projectId: string;
  @ApiProperty() @Matches(DATE) date: string;
  @ApiPropertyOptional({ description: 'معرّفات حركات الصرف؛ لو فاضية بتتاخد كل الصرفات غير المفوترة لحد التاريخ' }) @IsOptional() @IsArray() @ArrayMaxSize(2000) @IsString({ each: true }) movementIds?: string[];
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(0, 1000) notes?: string;
}
export class CancelSupplyExtractDto { @ApiProperty() @IsString() @Length(3, 500) reason: string; }
