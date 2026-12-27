import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min, ValidateIf } from 'class-validator';
import { DOC_PREFIXES } from './doc-prefix';

const DATE_RE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

export class DocumentListQueryDto {
  @ApiPropertyOptional({ enum: DOC_PREFIXES }) @IsOptional() @IsIn(DOC_PREFIXES) prefix?: string;
  @ApiPropertyOptional({ description: 'مستندات مشروع من كل الأقسام (بعد فلتر الصلاحيات)' }) @IsOptional() @IsString() @MaxLength(120) projectId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(100) collection?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) recordId?: string;
  @ApiPropertyOptional({ description: 'بحث في الرقم والعنوان والنوع واسم الملف' }) @IsOptional() @IsString() @MaxLength(100) q?: string;
  @ApiPropertyOptional({ default: 1 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @ApiPropertyOptional({ default: 50, maximum: 200 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(200) pageSize?: number;
}

export class UpdateDocumentDto {
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @IsString() @MaxLength(200) title?: string | null;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @IsString() @MaxLength(60) docType?: string | null;
  @ApiPropertyOptional({ nullable: true, example: '2027-01-01' }) @ValidateIf((_, v) => v !== null && v !== undefined) @Matches(DATE_RE) issueDate?: string | null;
  @ApiPropertyOptional({ nullable: true, example: '2027-12-31' }) @ValidateIf((_, v) => v !== null && v !== undefined) @Matches(DATE_RE) expiryDate?: string | null;
}

export class DocumentDto {
  @ApiProperty() id: string;
  @ApiProperty({ nullable: true, example: 'SUP-2027-000001' }) docNo: string | null;
  @ApiProperty({ enum: DOC_PREFIXES }) prefix: string;
  @ApiProperty() version: number;
  @ApiProperty() filename: string;
  @ApiProperty() kind: string;
  @ApiProperty() size: number;
  @ApiProperty({ nullable: true }) title: string | null;
  @ApiProperty({ nullable: true }) docType: string | null;
  @ApiProperty({ nullable: true }) issueDate: string | null;
  @ApiProperty({ nullable: true }) expiryDate: string | null;
  @ApiProperty() collection: string;
  @ApiProperty() recordId: string;
  @ApiProperty({ type: [String] }) projectIds: string[];
  @ApiProperty() createdAt: string;
}

export class DocumentListDto {
  @ApiProperty() total: number;
  @ApiProperty() page: number;
  @ApiProperty() pageSize: number;
  @ApiProperty({ type: [DocumentDto] }) items: DocumentDto[];
}
