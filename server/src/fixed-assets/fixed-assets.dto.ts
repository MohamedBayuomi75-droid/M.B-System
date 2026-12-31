import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsInt, IsOptional, IsString, IsUUID, Length, Matches, Max, Min } from 'class-validator';
import { IsMoneyString } from '../common/money.validators';
import { METHODS } from '../gl/payment-terms';
import { CATEGORIES, DISPOSAL_KINDS, FUNDS } from './fixed-assets-rules';

const DATE = /^\d{4}-\d{2}-\d{2}$/, MONTH = /^\d{4}-(0[1-9]|1[0-2])$/, RATE = /^(100(\.0{1,6})?|\d{1,2}(\.\d{1,6})?)$/;
const CATS = CATEGORIES.map((c) => c.code), FUND_CODES = FUNDS.map((f) => f.code);

export class CreateAssetDto {
  @ApiProperty() @IsString() @Length(2, 200) name: string;
  @ApiProperty({ enum: CATS }) @IsIn(CATS) category: string;
  @ApiProperty() @Matches(DATE) acquireDate: string;
  @ApiProperty({ example: '250000' }) @IsMoneyString() cost: string;
  @ApiPropertyOptional() @IsOptional() @IsMoneyString() salvage?: string;
  @ApiPropertyOptional({ description: 'العمر الإنتاجي بالشهور — أو النسبة السنوية، مش الاتنين' }) @IsOptional() @IsInt() @Min(1) @Max(1200) lifeMonths?: number | null;
  @ApiPropertyOptional({ description: 'نسبة الإهلاك السنوية اللي المستخدم بيحددها (مفيش نسبة جاهزة)' }) @IsOptional() @Matches(RATE) annualRate?: string | null;
  @ApiPropertyOptional({ description: 'أول شهر إهلاك YYYY-MM (افتراضي شهر الشراء)' }) @IsOptional() @Matches(MONTH) depreciationFrom?: string;
  @ApiProperty() @IsString() @Length(1, 100) costCenterId: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(0, 100) equipmentId?: string | null;
  @ApiProperty({ enum: FUND_CODES }) @IsIn(FUND_CODES) fund: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(0, 100) treasuryId?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(0, 100) supplierId?: string | null;
  @ApiPropertyOptional({ description: 'مجمع الإهلاك لحد الأرصدة الافتتاحية (للأصل الافتتاحي بس)' }) @IsOptional() @IsMoneyString() openingAccumulated?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(0, 200) reference?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(0, 4000) notes?: string;
}
export class UpdateAssetDto {
  @ApiProperty() @IsInt() @Min(1) rev: number;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(2, 200) name?: string;
  @ApiPropertyOptional({ enum: CATS }) @IsOptional() @IsIn(CATS) category?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(DATE) acquireDate?: string;
  @ApiPropertyOptional() @IsOptional() @IsMoneyString() cost?: string;
  @ApiPropertyOptional() @IsOptional() @IsMoneyString() salvage?: string;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) @Max(1200) lifeMonths?: number | null;
  @ApiPropertyOptional() @IsOptional() @Matches(RATE) annualRate?: string | null;
  @ApiPropertyOptional() @IsOptional() @Matches(MONTH) depreciationFrom?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(1, 100) costCenterId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(0, 100) equipmentId?: string | null;
  @ApiPropertyOptional({ enum: FUND_CODES }) @IsOptional() @IsIn(FUND_CODES) fund?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(0, 100) treasuryId?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(0, 100) supplierId?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsMoneyString() openingAccumulated?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(0, 200) reference?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(0, 4000) notes?: string;
}
export class AssetActionDto {
  @ApiProperty() @IsInt() @Min(1) rev: number;
  @ApiPropertyOptional({ description: 'إلزامي للرفض والإلغاء' }) @IsOptional() @IsString() @Length(0, 2000) reason?: string;
}
export class DepreciationRunDto {
  @ApiProperty({ example: '2027-01' }) @Matches(MONTH) month: string;
  @ApiPropertyOptional({ description: 'مجموع المعاينة اللي المستخدم شافها — لو اتغيّر بيترفض' }) @IsOptional() @IsMoneyString() expectedTotal?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(0, 2000) notes?: string;
}
export class DisposalDto {
  @ApiProperty() @IsInt() @Min(1) rev: number;
  @ApiProperty({ enum: DISPOSAL_KINDS }) @IsIn([...DISPOSAL_KINDS]) kind: string;
  @ApiProperty() @Matches(DATE) date: string;
  @ApiPropertyOptional() @IsOptional() @IsMoneyString() proceeds?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(0, 100) treasuryId?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(0, 200) buyer?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(0, 2000) reason?: string;
}
export class AssetPaymentDto {
  @ApiPropertyOptional({ description: 'الأصل اللي بيتسدد (أو supplierId للرصيد الافتتاحي على 2216)' }) @IsOptional() @IsUUID() assetId?: string;
  @ApiPropertyOptional({ description: 'السداد من الرصيد الافتتاحي للمورد على 2216' }) @IsOptional() @IsString() @Length(1, 100) supplierId?: string;
  @ApiProperty() @Matches(DATE) date: string;
  @ApiProperty({ example: '25000' }) @IsMoneyString() amount: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(0, 100) treasuryId?: string | null;
  @ApiPropertyOptional({ enum: METHODS, description: 'من غيره: حسب الخزنة المختارة. الشيك رقمه في reference، وبيخرج من البنك لما يتصرف' }) @IsOptional() @IsIn(METHODS) method?: (typeof METHODS)[number];
  @ApiPropertyOptional({ description: 'رقم التحويل أو الإيصال أو الشيك' }) @IsOptional() @IsString() @Length(0, 200) reference?: string;
  @ApiPropertyOptional({ description: 'شيك: البنك المسحوب عليه' }) @IsOptional() @IsString() @Length(0, 120) chequeBank?: string;
  @ApiPropertyOptional({ description: 'شيك: تاريخ الاستحقاق' }) @IsOptional() @Matches(DATE) chequeDue?: string;
  @ApiPropertyOptional({ example: '15.00', description: 'عمولة التحويل البنكي — بتخرج من نفس البنك فوق المبلغ' }) @IsOptional() @IsMoneyString() bankFee?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(0, 2000) notes?: string;
}
export class AssetListQuery {
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(0, 100) q?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(0, 40) category?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(0, 40) status?: string;
}
export class DepreciationQuery { @ApiProperty({ example: '2027-01' }) @Matches(MONTH) month: string; }
export class DisposalQuery {
  @ApiProperty() @Matches(DATE) date: string;
  @ApiPropertyOptional() @IsOptional() @IsMoneyString() proceeds?: string;
}
