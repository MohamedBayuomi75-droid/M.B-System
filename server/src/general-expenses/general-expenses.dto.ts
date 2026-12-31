import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsIn, IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min, MinLength, ValidateNested } from 'class-validator';
import { IsMoneyString } from '../common/money.validators';
import { SOURCE_PATTERN } from '../gl/ledger-source';
import { METHODS } from '../gl/payment-terms';
import { DOC_TYPE_CODES, PAY_METHOD_CODES } from './general-expenses-rules';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
export class GxLineDto {
  @ApiProperty() @IsString() @MinLength(1) @MaxLength(300) description: string;
  @ApiProperty({ description: 'نص عشري موجب' }) @IsMoneyString() quantity: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(40) unit?: string;
  @ApiProperty() @IsMoneyString() unitPrice: string;
  @ApiPropertyOptional() @IsOptional() @IsMoneyString() discount?: string;
}
export class GxAllocDto {
  @ApiProperty() @IsString() @MaxLength(80) projectId: string;
  @ApiProperty({ description: 'نص عشري موجب' }) @IsMoneyString() amount: string;
}
export class GxBaseDto {
  @ApiProperty({ example: '2027-02-01' }) @Matches(DATE) expenseDate: string;
  @ApiProperty() @IsString() @MinLength(1) @MaxLength(300) description: string;
  @ApiProperty({ description: 'حساب البند (من /options)' }) @IsString() @MaxLength(80) accountId: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(80) projectId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(80) costCenterId?: string;
  @ApiPropertyOptional({ description: 'بند المقايسة (اختياري، لنفس المشروع)' }) @IsOptional() @IsString() @MaxLength(36) boqItemId?: string;
  @ApiPropertyOptional({ description: 'المعدة اللي المصروف عليها (من options.equipment)' }) @IsOptional() @IsString() @MaxLength(80) equipmentId?: string;
  @ApiPropertyOptional({ description: 'اسم الطرف — إلزامي للدفع الآجل' }) @IsOptional() @IsString() @MaxLength(200) partyName?: string;
  @ApiPropertyOptional({ enum: DOC_TYPE_CODES }) @IsOptional() @IsIn(DOC_TYPE_CODES) docType?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) externalRef?: string;
  @ApiProperty({ enum: PAY_METHOD_CODES }) @IsIn(PAY_METHOD_CODES) payMethod: string;
  @ApiPropertyOptional({ description: 'حساب خزنة/بنك بعينه (من options.treasuries) — فاضي = الافتراضي حسب طريقة الدفع' }) @IsOptional() @IsString() @MaxLength(80) payAccountId?: string;
  @ApiPropertyOptional({ description: 'حساب الالتزام — إلزامي للدفع الآجل' }) @IsOptional() @IsString() @MaxLength(80) creditAccountId?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(DATE) dueDate?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(2000) notes?: string;
  @ApiPropertyOptional({ description: 'مدفوع مقدماً: عدد شهور الإطفاء (2 لـ 60)' }) @IsOptional() @IsInt() @Min(2) @Max(60) prepaidMonths?: number;
  @ApiPropertyOptional({ description: 'أول شهر إطفاء (افتراضي تاريخ المصروف)' }) @IsOptional() @Matches(DATE) prepaidFrom?: string;
  @ApiPropertyOptional({ type: [GxAllocDto], description: 'توزيع على مشروعات (للبنود القابلة للتقسيم): مجموعها = الإجمالي قبل الإرسال، ومعاه مفيش projectId ولا مركز تكلفة' }) @IsOptional() @IsArray() @ArrayMaxSize(50) @ValidateNested({ each: true }) @Type(() => GxAllocDto) allocations?: GxAllocDto[];
  @ApiProperty({ type: [GxLineDto] }) @IsArray() @ArrayMinSize(1) @ArrayMaxSize(200) @ValidateNested({ each: true }) @Type(() => GxLineDto) lines: GxLineDto[];
}
export class UpdateGxDto extends GxBaseDto {
  @ApiProperty() @IsInt() @Min(1) rev: number;
}
export class GxActionDto {
  @ApiProperty() @IsInt() @Min(1) @Max(2147483647) rev: number;
  @ApiPropertyOptional({ description: 'إلزامي في الرفض والإلغاء (3 حروف على الأقل)' }) @IsOptional() @IsString() @MinLength(3) @MaxLength(1000) reason?: string;
}
export class GxPayDto {
  @ApiProperty({ example: '2027-03-01' }) @Matches(DATE) payDate: string;
  @ApiProperty({ description: 'نص عشري موجب — مايعديش المتبقي' }) @IsMoneyString() amount: string;
  @ApiProperty({ enum: ['cash', 'sites', 'bank'] }) @IsIn(['cash', 'sites', 'bank']) payMethod: string;
  @ApiPropertyOptional({ description: 'حساب خزنة/بنك بعينه (من options.treasuries) — فاضي = الافتراضي حسب طريقة الدفع' }) @IsOptional() @IsString() @MaxLength(80) payAccountId?: string;
  @ApiPropertyOptional({ enum: METHODS, description: 'من غيره: حسب payMethod. الشيك بـ payMethod = bank ورقمه في reference، وبيخرج من البنك لما يتصرف' }) @IsOptional() @IsIn(METHODS) method?: (typeof METHODS)[number];
  @ApiPropertyOptional({ description: 'رقم التحويل أو الإيصال أو الشيك' }) @IsOptional() @IsString() @MaxLength(120) reference?: string;
  @ApiPropertyOptional({ description: 'شيك: البنك المسحوب عليه' }) @IsOptional() @IsString() @MaxLength(120) chequeBank?: string;
  @ApiPropertyOptional({ description: 'شيك: تاريخ الاستحقاق' }) @IsOptional() @Matches(DATE) chequeDue?: string;
  @ApiPropertyOptional({ example: '15.00', description: 'عمولة التحويل البنكي — بتخرج من نفس البنك فوق المبلغ' }) @IsOptional() @IsMoneyString() bankFee?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(1000) notes?: string;
}
export class GxPayCancelDto {
  @ApiProperty() @IsInt() @Min(1) @Max(2147483647) rev: number;
  @ApiProperty({ description: '3 حروف على الأقل' }) @IsString() @MinLength(3) @MaxLength(1000) reason: string;
}
export class GxApprovalLimitDto {
  @ApiProperty({ description: 'مصروف بالمبلغ ده أو أكتر يعتمده المدير المالي (أو الأدمن) بس. 0 = مفيش حد' }) @IsMoneyString() limit: string;
}
export const CODES = /^\d{1,4}(,\d{1,4}){0,5}$/;
/** سندات الصفحة + القيود المرحّلة على نفس الحسابات من غير مستند مصروف (مسيّر، إهلاك ومخصصات، ضرائب) */
const LEDGER_DOC = { description: '1 = ومعاها القيود المرحّلة على نفس الحسابات من غير مستند مصروف، للعرض بس (محتاجة صلاحية التقارير المالية)' };
export class GxListQuery {
  @IsOptional() @IsString() @MaxLength(100) q?: string;
  @IsOptional() @IsString() @MaxLength(40) status?: string;
  @IsOptional() @Matches(DATE) from?: string;
  @IsOptional() @Matches(DATE) to?: string;
  @IsOptional() @IsString() @MaxLength(80) accountId?: string;
  @ApiPropertyOptional({ description: 'بدايات أكواد الحسابات مفصولة بفاصلة (مثلاً 612,613)' }) @IsOptional() @Matches(CODES) codes?: string;
  @ApiPropertyOptional({ description: '1 = اللي يحتاج انتباه بس' }) @IsOptional() @IsIn(['1']) attention?: string;
  @ApiPropertyOptional(LEDGER_DOC) @IsOptional() @IsIn(['1']) ledger?: string;
  @ApiPropertyOptional({ description: 'مع ledger=1: مصدر واحد من sources (docs = السندات بس، manual = قيود يدوية، أو نوع المستند)' }) @IsOptional() @Matches(SOURCE_PATTERN) source?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) offset?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(200) limit?: number;
}
export class GxTreeQuery {
  @ApiPropertyOptional({ description: 'بدايات أكواد الحسابات مفصولة بفاصلة' }) @IsOptional() @Matches(CODES) codes?: string;
  @IsOptional() @Matches(DATE) from?: string;
  @IsOptional() @Matches(DATE) to?: string;
  @ApiPropertyOptional({ description: '1 = اللي يحتاج انتباه بس' }) @IsOptional() @IsIn(['1']) attention?: string;
  @ApiPropertyOptional(LEDGER_DOC) @IsOptional() @IsIn(['1']) ledger?: string;
}
