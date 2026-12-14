import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsInt, IsOptional, IsString, Length, Matches, Min, ValidateNested } from 'class-validator';
import { IsMoneyString } from '../common/money.validators';

const QTY = /^\d{1,13}(\.\d{1,5})?$/; // B-26: 5 خانات
const DATE = /^\d{4}-\d{2}-\d{2}$/;

export class ReceiptDto {
  @ApiProperty() @IsString() @Length(1, 200) itemId: string;
  @ApiProperty() @IsString() @Length(1, 200) locationId: string;
  @ApiProperty({ example: '12.5' }) @Matches(QTY) qty: string;
  @ApiProperty({ example: '35.250000', description: 'تكلفة الوحدة — حتى 6 خانات' }) @IsMoneyString() unitCost: string;
  @ApiPropertyOptional() @IsOptional() @Matches(DATE) date?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(0, 200) supplierName?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(0, 200) supplierInvoiceId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(0, 2000) notes?: string;
}
export class IssueDto {
  @ApiPropertyOptional({ description: 'بند الأعمال اللي الخامة اتصرفت عليه' }) @IsOptional() @IsString() @Length(0, 200) workItem?: string;
  @ApiProperty() @IsString() @Length(1, 200) itemId: string;
  @ApiProperty() @IsString() @Length(1, 200) locationId: string;
  @ApiProperty({ example: '2.5' }) @Matches(QTY) qty: string;
  @ApiPropertyOptional({ description: 'المشروع اللي الصرف عليه (معرّف المشروع)' }) @IsOptional() @IsString() @Length(1, 200) projectId?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(DATE) date?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(0, 2000) notes?: string;
}
export class CreateCountDto {
  @ApiProperty() @IsString() @Length(1, 200) locationId: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(0, 2000) notes?: string;
}
export class CountLineDto {
  @ApiProperty() @IsString() @Length(1, 200) itemId: string;
  @ApiProperty({ example: '10', description: 'الكمية الفعلية (0 مسموح)' }) @Matches(QTY) countedQty: string;
}
export class SaveCountLinesDto {
  @ApiProperty() @IsInt() @Min(1) rev: number;
  @ApiProperty({ type: [CountLineDto] }) @IsArray() @ArrayMaxSize(2000) @ValidateNested({ each: true }) @Type(() => CountLineDto) lines: CountLineDto[];
}
export class AddCountLineDto {
  @ApiProperty() @IsInt() @Min(1) rev: number;
  @ApiProperty() @IsString() @Length(1, 200) itemId: string;
}
export class CancelCountDto {
  @ApiProperty() @IsInt() @Min(1) rev: number;
  @ApiProperty() @IsString() @Length(3, 2000) reason: string;
}
export class RevDto { @ApiProperty() @IsInt() @Min(1) rev: number }
