import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, Matches, MaxLength } from 'class-validator';

const DATE_OR_EMPTY = /^(\d{4}-\d{2}-\d{2})?$/;
export class KpisQuery {
  @ApiPropertyOptional({ description: 'من (الافتراضي أول الشهر الحالي)', example: '2027-01-01' }) @IsOptional() @Matches(DATE_OR_EMPTY) from?: string;
  @ApiPropertyOptional({ description: 'لحد (الافتراضي النهارده)', example: '2027-01-31' }) @IsOptional() @Matches(DATE_OR_EMPTY) to?: string;
  @ApiPropertyOptional({ description: 'مشروع واحد (بيتطبق على المؤشرات اللي ليها فلتر مشروع)' }) @IsOptional() @IsString() @MaxLength(80) projectId?: string;
  @ApiPropertyOptional({ description: 'مؤشرات معيّنة مفصولة بفاصلة (K-01,K-05)' }) @IsOptional() @Matches(/^(K-\d{2})(,K-\d{2})*$|^$/) ids?: string;
}

/** 11.4: تقرير المخازن — مخزن واحد اختياري */
export class WarehousesReportQuery {
  @ApiPropertyOptional({ description: 'من (الافتراضي أول الشهر الحالي)', example: '2027-01-01' }) @IsOptional() @Matches(DATE_OR_EMPTY) from?: string;
  @ApiPropertyOptional({ description: 'لحد (الافتراضي النهارده)', example: '2027-01-31' }) @IsOptional() @Matches(DATE_OR_EMPTY) to?: string;
  @ApiPropertyOptional({ description: 'مخزن واحد (الافتراضي كل المخازن)' }) @IsOptional() @IsString() @MaxLength(80) locationId?: string;
}
