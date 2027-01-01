import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsIn, IsInt, IsNotEmpty, IsOptional, IsString, Matches, MaxLength, Min, ValidateNested } from 'class-validator';
import { IsMoneyString } from '../common/money.validators';
import { METHODS } from '../gl/payment-terms';

export class CancelDuesDto {
  @ApiProperty() @IsInt() @Min(0) rev: number;
  @ApiPropertyOptional({ description: 'إلزامي (من غيره REASON_REQUIRED)' }) @IsOptional() @IsString() @MaxLength(500) reason?: string;
}
export class DuesQuery {
  @ApiPropertyOptional({ enum: ['workers', 'supervisors', 'drivers', 'employees', 'equipment'] }) @IsOptional() @IsIn(['workers', 'supervisors', 'drivers', 'employees', 'equipment']) tab?: string;
  @ApiPropertyOptional({ description: 'القسم («» = الكل، و__none__ = بدون قسم)' }) @IsOptional() @IsString() @MaxLength(80) dept?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(10) from?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(10) to?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(100) q?: string;
}
export class StatementQuery {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(10) from?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(10) to?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) project?: string;
}
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/, DAY = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const KINDS = ['worker', 'supervisor', 'driver', 'employee', 'equipment'] as const;
export class MonthQuery {
  @ApiPropertyOptional({ example: '2026-12', description: 'الشهر (من غيره: الشهر الحالي، أو شهر القطع لو لسه ماجاش)' }) @IsOptional() @Matches(MONTH) month?: string;
}
export class PayManyItemDto {
  @ApiProperty({ enum: KINDS }) @IsIn(KINDS) personType: (typeof KINDS)[number];
  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(80) personId: string;
  @ApiProperty({ example: '1500.50', description: 'بالقرش (خانتين). صفر مسموح لو فيه خصم من السلفة بس' }) @IsMoneyString({ maxScale: 2 }) amount: string;
  @ApiPropertyOptional({ example: '500.00', description: 'خصم من السلفة المفتوحة مع الدفعة دي. من غيره: كل المتاح خصمه، و0 = السلفة تفضل زي ما هي' }) @IsOptional() @IsMoneyString({ maxScale: 2 }) deduct?: string;
}
export class PayManyDto {
  @ApiProperty({ example: '2026-12', description: 'الشهر اللي الدفع محسوب عليه' }) @Matches(MONTH) month: string;
  @ApiProperty({ example: '2027-01-03', description: 'تاريخ الدفع' }) @Matches(DAY) date: string;
  @ApiPropertyOptional({ enum: ['due', 'advance'], description: 'due = سداد مستحقات (الافتراضي) · advance = سلفة' }) @IsOptional() @IsIn(['due', 'advance']) type?: 'due' | 'advance';
  @ApiPropertyOptional({ description: 'الخزنة / البنك — إلزامي لو فيه خزاين متعرّفة' }) @IsOptional() @IsString() @MaxLength(80) treasuryId?: string;
  @ApiPropertyOptional({ enum: METHODS, description: 'من غيره: حسب الخزنة المختارة. الشيك لشخص واحد، ورقمه في reference، وبيخرج من البنك لما يتصرف' }) @IsOptional() @IsIn(METHODS) method?: (typeof METHODS)[number];
  @ApiPropertyOptional({ description: 'رقم التحويل أو الإيصال أو الشيك' }) @IsOptional() @IsString() @MaxLength(120) reference?: string;
  @ApiPropertyOptional({ description: 'شيك: البنك المسحوب عليه' }) @IsOptional() @IsString() @MaxLength(120) chequeBank?: string;
  @ApiPropertyOptional({ description: 'شيك: تاريخ الاستحقاق' }) @IsOptional() @Matches(DAY) chequeDue?: string;
  @ApiPropertyOptional({ example: '15.00', description: 'عمولة التحويل البنكي للعملية كلها — بتخرج من نفس البنك فوق المبلغ' }) @IsOptional() @IsMoneyString({ maxScale: 2 }) bankFee?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(2000) notes?: string;
  @ApiPropertyOptional({ description: 'موافقة على تسجيل الزيادة عن الباقي سلفة (DEC-0132)' }) @IsOptional() @IsBoolean() advance?: boolean;
  @ApiProperty({ type: [PayManyItemDto] }) @IsArray() @ArrayMinSize(1) @ArrayMaxSize(500) @ValidateNested({ each: true }) @Type(() => PayManyItemDto) items: PayManyItemDto[];
}
export class RefundDto {
  @ApiProperty({ enum: KINDS }) @IsIn(KINDS) personType: (typeof KINDS)[number];
  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(80) personId: string;
  @ApiProperty({ example: '2027-01-03', description: 'تاريخ دخول الفلوس' }) @Matches(DAY) date: string;
  @ApiProperty({ example: '500.00', description: 'بالقرش (خانتين)' }) @IsMoneyString({ maxScale: 2 }) amount: string;
  @ApiPropertyOptional({ description: 'الخزنة / البنك اللي الفلوس دخلته — إلزامي لو فيه خزاين متعرّفة' }) @IsOptional() @IsString() @MaxLength(80) treasuryId?: string;
  @ApiPropertyOptional({ enum: METHODS, description: 'نقدي أو تحويل بنكي (الشيك مرفوض). من غيره: حسب الخزنة المختارة' }) @IsOptional() @IsIn(METHODS) method?: (typeof METHODS)[number];
  @ApiPropertyOptional({ description: 'رقم التحويل أو الإيصال' }) @IsOptional() @IsString() @MaxLength(120) reference?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(2000) notes?: string;
}
export class PayLineDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) item?: string;
  @ApiProperty({ description: 'المبلغ (نص أو رقم زي خانة النافذة)' }) @IsString() @MaxLength(30) amount: string;
}
export class PayDto {
  @ApiProperty({ enum: ['pay', 'extras', 'penalty'], description: 'pay = دفع مستحق · extras = بدلات ومكافآت (مستحق) · penalty = خصم / جزاء' })
  @IsIn(['pay', 'extras', 'penalty']) mode: 'pay' | 'extras' | 'penalty';
  @ApiProperty({ enum: ['worker', 'supervisor', 'driver', 'employee', 'equipment'] }) @IsIn(['worker', 'supervisor', 'driver', 'employee', 'equipment']) personType: 'worker' | 'supervisor' | 'driver' | 'employee' | 'equipment';
  @ApiProperty() @IsString() @MaxLength(80) personId: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(10) date?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(2000) notes?: string;
  @ApiPropertyOptional({ enum: ['salary', 'extras', 'daily'], description: 'نوع المستحق للدفع' }) @IsOptional() @IsIn(['salary', 'extras', 'daily']) payKind?: 'salary' | 'extras' | 'daily';
  @ApiPropertyOptional({ description: 'مبلغ الراتب (payKind = salary)' }) @IsOptional() @IsString() @MaxLength(30) salary?: string;
  @ApiPropertyOptional({ type: [PayLineDto] }) @IsOptional() @IsArray() @ArrayMaxSize(50) @ValidateNested({ each: true }) @Type(() => PayLineDto) lines?: PayLineDto[];
  @ApiPropertyOptional({ type: [String], description: 'الإضافات المستحقة اللي بتتدفع (payKind = extras)' }) @IsOptional() @IsArray() @ArrayMaxSize(200) @IsString({ each: true }) bonusIds?: string[];
  @ApiPropertyOptional({ enum: ['self', 'workers', 'close_account'], description: 'نطاق صرف المشرف' }) @IsOptional() @IsIn(['self', 'workers', 'close_account']) scope?: 'self' | 'workers' | 'close_account';
  @ApiPropertyOptional({ description: 'سلفة (DEC-0132): مطلوبة لو المبلغ أكبر من المتبقي' }) @IsOptional() @IsBoolean() advance?: boolean;
  @ApiPropertyOptional({ description: 'الخزنة / البنك للصرف الفعلي (mode = pay) — 10.3، د-8، إلزامي لو فيه خزاين متعرّفة' }) @IsOptional() @IsString() @MaxLength(80) treasuryId?: string;
}
export class ItemsDto {
  @ApiProperty({ enum: ['paymentItemPool', 'dailyPayItemPool', 'penaltyItemPool'] }) @IsIn(['paymentItemPool', 'dailyPayItemPool', 'penaltyItemPool']) pool: string;
  @ApiPropertyOptional({ type: [String] }) @IsOptional() @IsArray() @ArrayMaxSize(200) @IsString({ each: true }) @MaxLength(120, { each: true }) add?: string[];
  @ApiPropertyOptional({ type: [String] }) @IsOptional() @IsArray() @ArrayMaxSize(200) @IsString({ each: true }) @MaxLength(120, { each: true }) remove?: string[];
}
export class RevQuery { @ApiProperty() @Type(() => Number) @IsInt() @Min(0) rev: number }
