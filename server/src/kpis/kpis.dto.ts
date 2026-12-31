import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min } from 'class-validator';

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

/** 11.6: تقرير سجل التدقيق */
export class AuditQuery {
  @ApiPropertyOptional({ description: 'من (الافتراضي أول الشهر الحالي)', example: '2027-01-01' }) @IsOptional() @Matches(DATE_OR_EMPTY) from?: string;
  @ApiPropertyOptional({ description: 'لحد (الافتراضي النهارده)', example: '2027-01-31' }) @IsOptional() @Matches(DATE_OR_EMPTY) to?: string;
  @ApiPropertyOptional({ description: 'المصدر: data (تعديل بيانات) / event (حدث في موديول) / security (أمان وإدارة)', enum: ['', 'data', 'event', 'security'] }) @IsOptional() @IsIn(['', 'data', 'event', 'security']) source?: string;
  @ApiPropertyOptional({ description: 'مستخدم واحد' }) @IsOptional() @IsString() @MaxLength(64) userId?: string;
  @ApiPropertyOptional({ description: 'السجل (collection أو نوع الحدث)' }) @IsOptional() @IsString() @MaxLength(80) entity?: string;
  @ApiPropertyOptional({ description: 'بحث في رقم السجل والعملية والتفاصيل' }) @IsOptional() @IsString() @MaxLength(100) q?: string;
  @ApiPropertyOptional({ default: 200, maximum: 1000 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(1000) limit?: number;
  @ApiPropertyOptional({ default: 0 }) @IsOptional() @Type(() => Number) @IsInt() @Min(0) offset?: number;
}

/** 11.7: فلتر مركز التنبيهات */
export class AlertsQuery {
  @ApiPropertyOptional({ enum: ['', 'budget', 'supplier-age', 'approval', 'project-steps', 'field-item', 'person-doc', 'equip-doc', 'document', 'stock-min', 'cheque-due'] })
  @IsOptional() @IsIn(['', 'budget', 'supplier-age', 'approval', 'project-steps', 'field-item', 'person-doc', 'equip-doc', 'document', 'stock-min', 'cheque-due']) rule?: string;
  @ApiPropertyOptional({ enum: ['', 'danger', 'warn'] }) @IsOptional() @IsIn(['', 'danger', 'warn']) level?: string;
}

/** 11.7: حدود التنبيهات (بتتحفظ في الإعدادات) */
export class ThresholdsDto {
  @ApiPropertyOptional({ minimum: 50, maximum: 100, description: 'تحذير الميزانية (% من الميزانية)' }) @IsOptional() @IsInt() @Min(50) @Max(100) budgetWarnPct?: number;
  @ApiPropertyOptional({ minimum: 1, maximum: 3650, description: 'عمر مستحق المورد (يوم)' }) @IsOptional() @IsInt() @Min(1) @Max(3650) supplierAgeDays?: number;
  @ApiPropertyOptional({ minimum: 1, maximum: 365, description: 'تأخير طلب الاعتماد (يوم)' }) @IsOptional() @IsInt() @Min(1) @Max(365) approvalDays?: number;
  @ApiPropertyOptional({ minimum: 1, maximum: 365, description: 'قرب انتهاء المستندات (يوم)' }) @IsOptional() @IsInt() @Min(1) @Max(365) docSoonDays?: number;
  @ApiPropertyOptional({ minimum: 1, maximum: 365, description: 'قرب انتهاء مستندات الأرشيف (يوم)' }) @IsOptional() @IsInt() @Min(1) @Max(365) archiveSoonDays?: number;
  @ApiPropertyOptional({ minimum: 1, maximum: 730, description: 'التنبيه المبكر لمستندات الأرشيف (يوم)، ومايقلّش عن القريب' }) @IsOptional() @IsInt() @Min(1) @Max(730) archiveLaterDays?: number;
  @ApiPropertyOptional({ minimum: 1, maximum: 365, description: 'قرب انتهاء خطاب الضمان (يوم)' }) @IsOptional() @IsInt() @Min(1) @Max(365) guaranteeSoonDays?: number;
  @ApiPropertyOptional({ minimum: 1, maximum: 180, description: 'قرب استحقاق الشيك (يوم)' }) @IsOptional() @IsInt() @Min(1) @Max(180) chequeSoonDays?: number;
  @ApiPropertyOptional({ minimum: 1, maximum: 365, description: 'مهلة سداد فاتورة المورد اللي مالهاش تاريخ استحقاق (يوم)' }) @IsOptional() @IsInt() @Min(1) @Max(365) invoiceDueDays?: number;
}
