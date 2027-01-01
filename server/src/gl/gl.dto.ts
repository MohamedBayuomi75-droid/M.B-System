import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min, ValidateIf, ValidateNested } from 'class-validator';
import { IsMoneyString } from '../common/money.validators';
import { COST_TYPE_CODES } from './expense-items-rules';
import { ACCOUNT_TYPES, COST_CENTER_KINDS } from './gl-rules';
import { SOURCE_PATTERN } from './ledger-source';
import { PARTY_TYPES } from './parties';

export class CreateAccountDto {
  @ApiProperty({ description: 'أرقام بس، وبيبدأ بكود الأب' }) @IsString() @MaxLength(12) code: string;
  @ApiProperty() @IsString() @MaxLength(200) name: string;
  @ApiPropertyOptional({ description: 'فاضي = حساب رئيسي (المستوى الأول)' }) @IsOptional() @IsString() @MaxLength(80) parentId?: string;
  @ApiPropertyOptional({ enum: ACCOUNT_TYPES.map((t) => t.code), description: 'للحساب الرئيسي بس — الفروع بتورث النوع' }) @IsOptional() @IsIn(ACCOUNT_TYPES.map((t) => t.code)) type?: string;
  @ApiPropertyOptional({ description: 'مركز التكلفة إلزامي (افتراضي: الإيرادات والمصروفات)' }) @IsOptional() @IsBoolean() requiresCostCenter?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(1000) description?: string;
}
export class UpdateAccountDto {
  @ApiProperty() @IsInt() @Min(1) rev: number;
  @ApiPropertyOptional({ description: 'الكود بيتغيّر لو الحساب مالوش فروع بس' }) @IsOptional() @IsString() @MaxLength(12) code?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) name?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() requiresCostCenter?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() active?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(1000) description?: string;
}
export class CreateCostCenterDto {
  @ApiProperty() @IsString() @MaxLength(40) code: string;
  @ApiProperty() @IsString() @MaxLength(200) name: string;
  @ApiProperty({ enum: COST_CENTER_KINDS.map((k) => k.code) }) @IsIn(COST_CENTER_KINDS.map((k) => k.code)) kind: string;
  @ApiPropertyOptional({ description: 'للمراكز من نوع «مشروع»' }) @IsOptional() @IsString() @MaxLength(80) projectId?: string;
}
export class UpdateCostCenterDto {
  @ApiProperty() @IsInt() @Min(1) rev: number;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) name?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() active?: boolean;
}
export class CreateYearDto {
  @ApiProperty({ example: 2027 }) @IsInt() @Min(2000) @Max(2100) year: number;
}
export class PeriodActionDto {
  @ApiProperty() @IsInt() @Min(1) rev: number;
  @ApiPropertyOptional({ description: 'إلزامي في الفتح تاني، وفي القفل بقبول فروق المطابقة' }) @IsOptional() @IsString() @MaxLength(2000) reason?: string;
  @ApiPropertyOptional({ description: 'قفل الفترة رغم فروق المطابقة المش مفسّرة (بسبب مكتوب)' }) @IsOptional() @IsBoolean() acceptDifferences?: boolean;
}

// ---------------- 10.2 القيود اليومية
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const AMOUNT = /^\d{1,14}(\.\d{1,6})?$/;
export class JournalLineDto {
  @ApiProperty() @IsString() @MaxLength(80) accountId: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(80) costCenterId?: string;
  @ApiPropertyOptional({ enum: PARTY_TYPES, description: 'نوع الطرف: إلزامي على حسابات المراقبة (عملاء، موردين، مقاولي باطن، مستحقات وسلف)' }) @IsOptional() @IsIn(PARTY_TYPES) partyType?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(80) partyId?: string;
  @ApiProperty({ example: '1500.00', description: 'نص عشري لحد 6 خانات — «0» لو السطر دائن' }) @IsString() @Matches(AMOUNT) debit: string;
  @ApiProperty({ example: '0' }) @IsString() @Matches(AMOUNT) credit: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) description?: string;
}
export class SaveJournalDto {
  @ApiProperty() @Matches(DATE) date: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(1000) description?: string;
  @ApiProperty({ type: [JournalLineDto] }) @IsArray() @ArrayMaxSize(200) @ValidateNested({ each: true }) @Type(() => JournalLineDto) lines: JournalLineDto[];
}
export class UpdateJournalDto extends SaveJournalDto {
  @ApiProperty() @IsInt() @Min(1) rev: number;
}
export class JournalActionDto {
  @ApiProperty() @IsInt() @Min(1) rev: number;
  @ApiPropertyOptional({ description: 'إلزامي في الإلغاء' }) @IsOptional() @IsString() @MaxLength(2000) reason?: string;
}
export class ReverseJournalDto {
  @ApiProperty({ description: 'تاريخ القيد العكسي (في فترة مفتوحة)' }) @Matches(DATE) date: string;
  @ApiProperty() @IsString() @MaxLength(2000) reason: string;
}
export class JournalsQuery {
  @ApiPropertyOptional() @IsOptional() @IsIn(['', 'draft', 'submitted', 'approved', 'posted', 'cancelled']) status?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(/^(\d{4}-\d{2}-\d{2})?$/) from?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(/^(\d{4}-\d{2}-\d{2})?$/) to?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(100) q?: string;
}
export class LedgerQuery {
  @ApiPropertyOptional() @IsOptional() @Matches(/^(\d{4}-\d{2}-\d{2})?$/) from?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(/^(\d{4}-\d{2}-\d{2})?$/) to?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(80) costCenterId?: string;
}
const OPT_DATE = /^(\d{4}-\d{2}-\d{2})?$/;
export class TrialBalanceQuery extends LedgerQuery {
  @ApiPropertyOptional({ enum: ['1', '2', '3', '4'], description: 'مستوى التجميع (من غيره: الحسابات التحليلية)' }) @IsOptional() @IsIn(['', '1', '2', '3', '4']) level?: string;
  @ApiPropertyOptional({ description: 'بحث بكود الحساب (أوله) أو جزء من اسمه' }) @IsOptional() @IsString() @MaxLength(100) q?: string;
}
export class LedgerReportQuery extends LedgerQuery {
  @ApiPropertyOptional({ description: 'حساب تحليلي أو رئيسي (بفروعه)' }) @IsOptional() @IsString() @MaxLength(80) accountId?: string;
  @ApiPropertyOptional({ enum: PARTY_TYPES }) @IsOptional() @IsIn(PARTY_TYPES) partyType?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(80) partyId?: string;
}
/** فترة القايمة وفترة تانية للمقارنة (اختياري) */
export class CompareQuery {
  @ApiPropertyOptional() @IsOptional() @Matches(OPT_DATE) from?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(OPT_DATE) to?: string;
  @ApiPropertyOptional({ description: 'بداية فترة المقارنة' }) @IsOptional() @Matches(OPT_DATE) compareFrom?: string;
  @ApiPropertyOptional({ description: 'نهاية فترة المقارنة' }) @IsOptional() @Matches(OPT_DATE) compareTo?: string;
}
export class StatementsQuery extends CompareQuery {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(80) costCenterId?: string;
}
export class PartiesQuery {
  @ApiProperty({ enum: PARTY_TYPES }) @IsIn(PARTY_TYPES) type: string;
}

export class VoucherDto {
  @ApiProperty({ enum: ['RV', 'PV', 'TV'] }) @IsIn(['RV', 'PV', 'TV']) type: 'RV' | 'PV' | 'TV';
  @ApiProperty({ example: '2026-12-23' }) @IsString() @Matches(/^\d{4}-\d{2}-\d{2}$/) date: string;
  @ApiProperty() @IsString() @MaxLength(80) treasuryId: string;
  @ApiPropertyOptional({ description: 'TV بس' }) @IsOptional() @IsString() @MaxLength(80) toTreasuryId?: string;
  @ApiPropertyOptional({ description: 'RV/PV: الحساب المقابل' }) @IsOptional() @IsString() @MaxLength(80) accountId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(80) costCenterId?: string;
  @ApiPropertyOptional({ enum: PARTY_TYPES, description: 'إلزامي لو الحساب المقابل حساب مراقبة' }) @IsOptional() @IsIn(PARTY_TYPES) partyType?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(80) partyId?: string;
  @ApiProperty() @IsMoneyString() amount: string;
  @ApiProperty() @IsString() @MaxLength(500) description: string;
}

// ---------------- 10.3 الخزاين والبنوك
export class CreateTreasuryDto {
  @ApiProperty() @IsString() @MaxLength(40) code: string;
  @ApiProperty() @IsString() @MaxLength(200) name: string;
  @ApiProperty({ enum: ['cash', 'bank', 'custody'] }) @IsIn(['cash', 'bank', 'custody']) kind: string;
  @ApiPropertyOptional({ description: 'عُهدة: المسؤول عنها' }) @IsOptional() @IsString() @MaxLength(200) custodian?: string;
  @ApiProperty({ description: 'حساب تحليلي (أصول) مش مربوط بخزنة تانية' }) @IsString() @MaxLength(80) accountId: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) bankName?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(100) accountNo?: string;
}
export class UpdateTreasuryDto {
  @ApiProperty() @IsInt() @Min(1) rev: number;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) name?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) bankName?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(100) accountNo?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() active?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) custodian?: string;
}

// ---------------- 10.4 الترحيل من المستندات
export class AccrualMonthDto {
  @ApiProperty({ example: '2026-11' }) @Matches(/^\d{4}-(0[1-9]|1[0-2])$/) month: string;
}
export class GenerateBatchDto {
  @ApiProperty({ enum: ['supplier-invoice', 'supplier-return', 'supplier-payment', 'supplier-payment-reversal', 'worker-payment', 'worker-payment-reversal', 'worker-refund', 'worker-refund-reversal', 'cost', 'cost-reversal', 'expense-advance', 'expense-general', 'labor-accrual', 'equipment-accrual', 'client-collection', 'client-collection-reversal', 'client-certificate', 'client-certificate-reversal', 'stock-receipt', 'stock-issue', 'stock-adjustment', 'subcontractor-certificate', 'subcontractor-certificate-reversal', 'subcontractor-payment', 'subcontractor-payment-reversal', 'cheque-settlement', 'supply-extract', 'revenue-invoice', 'expense-item', 'expense-prepaid', 'expense-payment'] }) @IsIn(['supplier-invoice', 'supplier-return', 'supplier-payment', 'supplier-payment-reversal', 'worker-payment', 'worker-payment-reversal', 'worker-refund', 'worker-refund-reversal', 'cost', 'cost-reversal', 'expense-advance', 'expense-general', 'labor-accrual', 'equipment-accrual', 'client-collection', 'client-collection-reversal', 'client-certificate', 'client-certificate-reversal', 'stock-receipt', 'stock-issue', 'stock-adjustment', 'subcontractor-certificate', 'subcontractor-certificate-reversal', 'subcontractor-payment', 'subcontractor-payment-reversal', 'cheque-settlement', 'supply-extract', 'revenue-invoice', 'expense-item', 'expense-prepaid', 'expense-payment']) docType: string;
  @ApiProperty() @Matches(DATE) dateFrom: string;
  @ApiProperty() @Matches(DATE) dateTo: string;
}
export class BatchActionDto {
  @ApiProperty() @IsInt() @Min(1) rev: number;
  @ApiPropertyOptional({ description: 'إلزامي في الإلغاء' }) @IsOptional() @IsString() @MaxLength(2000) reason?: string;
}
export class ApproveTemplateDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(2000) note?: string;
}
export class ReconciliationQuery {
  @ApiPropertyOptional({ description: 'لحد تاريخ (افتراضي: النهاردة)' }) @IsOptional() @Matches(/^(\d{4}-\d{2}-\d{2})?$/) asOf?: string;
  @ApiPropertyOptional({ enum: ['', '1'], description: 'الأطراف اللي فيها فرق مش مفسّر بس' }) @IsOptional() @IsIn(['', '1']) onlyUnexplained?: string;
}

// ---------------- 10.6 الأرصدة الافتتاحية
export class CreateOpeningDto {
  @ApiPropertyOptional({ example: '2027-01-01' }) @IsOptional() @Matches(DATE) asOf?: string;
}
export class OpeningLineDto {
  @ApiProperty() @IsString() @MaxLength(12) accountCode: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(40) costCenterCode?: string;
  @ApiPropertyOptional({ enum: PARTY_TYPES }) @IsOptional() @IsString() @MaxLength(20) partyType?: string;
  @ApiPropertyOptional({ description: 'معرّف الطرف أو كوده أو اسمه' }) @IsOptional() @IsString() @MaxLength(200) partyRef?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(30) debit?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(30) credit?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) description?: string;
  @ApiPropertyOptional({ description: 'المستند المؤيد (رقم / مرجع)' }) @IsOptional() @IsString() @MaxLength(500) evidence?: string;
}
export class OpeningLinesDto {
  @ApiProperty() @IsInt() @Min(1) rev: number;
  @ApiProperty({ type: [OpeningLineDto] }) @IsArray() @ArrayMaxSize(5000) @ValidateNested({ each: true }) @Type(() => OpeningLineDto) lines: OpeningLineDto[];
}
export class OpeningActionDto {
  @ApiProperty() @IsInt() @Min(1) rev: number;
  @ApiPropertyOptional({ description: 'سبب الإلغاء، أو سبب قبول الفروق' }) @IsOptional() @IsString() @MaxLength(2000) reason?: string;
  @ApiPropertyOptional({ description: 'قبول الفروق عن أرصدة البرنامج (بسبب مكتوب)' }) @IsOptional() @IsBoolean() acceptDifferences?: boolean;
}

// ---------------- 10.8 بوابة التفعيل
export class ActivationRecordDto {
  @ApiProperty({ enum: ['rehearsal', 'professional', 'cfo-signoff'] }) @IsIn(['rehearsal', 'professional', 'cfo-signoff']) kind: 'rehearsal' | 'professional' | 'cfo-signoff';
  @ApiProperty({ description: 'مرجع المستند: رقم المحضر / الخطاب / التقرير الموقّع' }) @IsString() @MaxLength(300) reference: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(4000) notes?: string;
}
export class ActivationSwitchDto {
  @ApiProperty() @IsInt() @Min(1) rev: number;
  @ApiProperty({ description: 'سبب / مرجع التفعيل أو الرجوع لوضع الظل' }) @IsString() @MaxLength(2000) reason: string;
}
export class UpdateExpenseItemDto {
  @ApiProperty() @IsInt() @Min(1) rev: number;
  @ApiPropertyOptional({ enum: COST_TYPE_CODES }) @IsOptional() @IsIn(COST_TYPE_CODES) costType?: string;
  @ApiPropertyOptional({ description: 'false = الحساب بيتغذّى تلقائياً ومقفول للإدخال اليدوي' }) @IsOptional() @IsBoolean() manualEntry?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() requiresProject?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() requiresAttachment?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() splittable?: boolean;
  @ApiPropertyOptional({ nullable: true, description: 'الحد الأقصى للمصروف الواحد (نص عشري موجب)، أو null لإلغائه' }) @IsOptional() @ValidateIf((_o, v) => v !== null) @IsMoneyString() maxAmount?: string | null;
}

// ---------------- مرحلة و: تقرير التكاليف من الأستاذ
export class CostLedgerQuery {
  @ApiPropertyOptional() @IsOptional() @Matches(/^(\d{4}-\d{2}-\d{2})?$/) from?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(/^(\d{4}-\d{2}-\d{2})?$/) to?: string;
}
export class CostLedgerLinesQuery extends CostLedgerQuery {
  @ApiPropertyOptional({ description: 'فرع التكلفة 511..517 و521' }) @IsOptional() @IsIn(['511', '512', '513', '514', '515', '516', '517', '521']) family?: string;
  @ApiPropertyOptional({ description: 'no-center = بدون مركز، unallocated = مركز مش مشروع' }) @IsOptional() @IsIn(['no-center', 'unallocated']) exception?: string;
  @ApiPropertyOptional({ description: 'مصدر واحد من sources في الملخص (manual = قيود يدوية، أو نوع المستند)' }) @IsOptional() @Matches(SOURCE_PATTERN) source?: string;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) offset?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(200) limit?: number;
}

// ---------------- صفحة الإيرادات
export class RevenueQuery {
  @ApiPropertyOptional() @IsOptional() @Matches(/^(\d{4}-\d{2}-\d{2})?$/) from?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(/^(\d{4}-\d{2}-\d{2})?$/) to?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(100) projectId?: string;
}
export class SpendQuery extends RevenueQuery {
  @ApiProperty({ enum: ['cost', 'expense'] }) @IsIn(['cost', 'expense']) side!: 'cost' | 'expense';
}
export class PositionQuery {
  @ApiPropertyOptional() @IsOptional() @Matches(/^(\d{4}-\d{2}-\d{2})?$/) asOf?: string;
}
export class OpenItemsQuery {
  @ApiProperty({ enum: ['receivable', 'payable'] }) @IsIn(['receivable', 'payable']) side!: 'receivable' | 'payable';
  @ApiPropertyOptional() @IsOptional() @Matches(/^(\d{4}-\d{2}-\d{2})?$/) asOf?: string;
  @ApiPropertyOptional({ example: '2026-12', description: 'شهر (أو last = آخر شهر مفتوح): الأرقام لحد آخر يوم فيه، ورقم الشخص زي كشف مستحقات الشهر بالظبط' }) @IsOptional() @Matches(/^(last|\d{4}-(0[1-9]|1[0-2]))?$/) month?: string;
}
export class StandingQuery {
  @ApiPropertyOptional({ example: '2026-12', description: 'الإجمالي لحد آخر يوم في الشهر ده (من غيره أو last = آخر شهر مفتوح)' }) @IsOptional() @Matches(/^(last|\d{4}-(0[1-9]|1[0-2]))?$/) month?: string;
}
/** سجل المدفوعات والمقبوضات: كل الفلاتر اختيارية */
const LOG_STATUSES = ['live', 'pending', 'bounced', 'waiting', 'cancelled'] as const;
const LOG_PART_IDS = ['collections', 'revenue', 'suppliers', 'subs', 'dues', 'expenses', 'assets', 'vouchers'] as const;
export class PaymentsLogQuery {
  @ApiPropertyOptional({ enum: ['in', 'out'], description: 'مقبوضات أو مدفوعات' }) @IsOptional() @IsIn(['in', 'out', '']) direction?: 'in' | 'out' | '';
  @ApiPropertyOptional({ enum: LOG_PART_IDS }) @IsOptional() @IsIn(LOG_PART_IDS) part?: (typeof LOG_PART_IDS)[number];
  @ApiPropertyOptional({ enum: LOG_STATUSES, description: 'السارية (الافتراضي)، أو شيكاتها اللي لسه ماتصرفتش (pending) أو المرتدة (bounced)، أو المستنية الاعتماد (waiting)، أو الملغية بسببها — المستني والملغي مابيتحسبوش في الإجمالي' }) @IsOptional() @IsIn([...LOG_STATUSES, '']) status?: (typeof LOG_STATUSES)[number] | '';
  @ApiPropertyOptional({ enum: PARTY_TYPES, description: 'نوع الجهة' }) @IsOptional() @IsIn([...PARTY_TYPES, '']) partyType?: (typeof PARTY_TYPES)[number] | '';
  @ApiPropertyOptional({ description: 'رقم الخزنة أو البنك (والشيك على البنك اللي اتصرف فيه)' }) @IsOptional() @IsString() @MaxLength(80) treasury?: string;
  @ApiPropertyOptional({ description: 'رقم المشروع: مشروع المستند، أو الفاتورة اللي اتدفعت، أو مشروع الشخص' }) @IsOptional() @IsString() @MaxLength(80) project?: string;
  @ApiPropertyOptional({ enum: ['نقدي', 'تحويل بنكي', 'شيك', 'دفعة مقدمة'] }) @IsOptional() @IsIn(['نقدي', 'تحويل بنكي', 'شيك', 'دفعة مقدمة', '']) method?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(/^(\d{4}-\d{2}-\d{2})?$/) from?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(/^(\d{4}-\d{2}-\d{2})?$/) to?: string;
  @ApiPropertyOptional({ description: 'بحث في الجهة والرقم والمرجع والخزنة' }) @IsOptional() @IsString() @MaxLength(100) q?: string;
  @ApiPropertyOptional({ example: 'supplier:sup_1', description: 'حركات طرف واحد: نوعه ورقمه' }) @IsOptional() @IsString() @MaxLength(120) party?: string;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100000) page?: number;
}
