import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsIn, IsOptional, IsString, Length, Matches, ValidateNested } from 'class-validator';

export const SOURCE_TYPES = ['client-collection', 'supplier-payment', 'subcontractor-payment'] as const;
export class ChequeItemDto {
  @ApiProperty({ enum: SOURCE_TYPES }) @IsIn(SOURCE_TYPES) sourceType: (typeof SOURCE_TYPES)[number];
  @ApiProperty() @IsString() @Length(1, 200) sourceId: string;
}
/** إشعار واحد بأكتر من شيك: تحصيل/صرف من البنك أو ارتداد */
export class CreateChequeNoticeDto {
  @ApiProperty({ enum: ['cleared', 'bounced'], description: 'اتحصّل/اتصرف من البنك، أو ارتد' }) @IsIn(['cleared', 'bounced']) outcome: 'cleared' | 'bounced';
  @ApiProperty({ example: '2026-12-19' }) @Matches(/^\d{4}-\d{2}-\d{2}$/) date: string;
  @ApiPropertyOptional({ description: 'البنك: إلزامي للتحصيل/الصرف، ومالوش لازمة للارتداد' }) @IsOptional() @IsString() @Length(1, 80) treasuryId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(0, 2000) notes?: string;
  @ApiProperty({ type: [ChequeItemDto] }) @IsArray() @ArrayMinSize(1) @ArrayMaxSize(100) @ValidateNested({ each: true }) @Type(() => ChequeItemDto) items: ChequeItemDto[];
}
export class CancelChequeNoticeDto { @ApiProperty() @IsString() @Length(3, 2000) reason: string }
