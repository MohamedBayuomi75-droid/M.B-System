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
export class InvoiceReceiptLineDto {
  @ApiProperty({ description: 'ترتيب البند في الفاتورة (من صفر)' }) @IsInt() @Min(0) index: number;
  @ApiProperty({ description: 'الصنف في المخزن' }) @IsString() @Length(1, 200) itemId: string;
  @ApiPropertyOptional({ description: 'كمية أقل من الفاتورة (استلام جزئي)؛ الأصل كل الباقي' }) @IsOptional() @Matches(QTY) qty?: string;
}
export class InvoiceReceiptDto {
  @ApiProperty() @IsString() @Length(1, 200) invoiceId: string;
  @ApiProperty() @IsString() @Length(1, 200) locationId: string;
  @ApiPropertyOptional() @IsOptional() @Matches(DATE) date?: string;
  @ApiPropertyOptional({ description: 'مشكلة أو ملاحظة على الاستلام' }) @IsOptional() @IsString() @Length(0, 500) notes?: string;
  @ApiProperty({ type: [InvoiceReceiptLineDto] }) @IsArray() @ArrayMaxSize(200) @ValidateNested({ each: true }) @Type(() => InvoiceReceiptLineDto) lines: InvoiceReceiptLineDto[];
}
export class SupplierReturnOutDto {
  @ApiProperty({ description: 'مستند مرتجع المورد (مربوط بفاتورة أصلية)' }) @IsString() @Length(1, 200) returnId: string;
  @ApiProperty() @IsString() @Length(1, 200) itemId: string;
  @ApiProperty() @IsString() @Length(1, 200) locationId: string;
  @ApiProperty({ example: '3' }) @Matches(QTY) qty: string;
  @ApiPropertyOptional() @IsOptional() @Matches(DATE) date?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(0, 2000) notes?: string;
}
export class ConversionInputDto {
  @ApiProperty() @IsString() @Length(1, 200) itemId: string;
  @ApiProperty({ example: '4' }) @Matches(QTY) qty: string;
}
export class ConversionDto {
  @ApiProperty({ description: 'المخزن اللي بتتصرف منه الخامات' }) @IsString() @Length(1, 200) locationId: string;
  @ApiPropertyOptional({ description: 'المخزن اللي بيدخله الصنف الناتج؛ الأصل نفس مخزن الخامات' }) @IsOptional() @IsString() @Length(1, 200) toLocationId?: string;
  @ApiProperty() @IsString() @Length(1, 200) outputItemId: string;
  @ApiProperty({ example: '3' }) @Matches(QTY) outputQty: string;
  @ApiPropertyOptional() @IsOptional() @Matches(DATE) date?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(0, 2000) notes?: string;
  @ApiProperty({ type: [ConversionInputDto] }) @IsArray() @ArrayMaxSize(50) @ValidateNested({ each: true }) @Type(() => ConversionInputDto) inputs: ConversionInputDto[];
}
export class TransferLineDto {
  @ApiProperty() @IsString() @Length(1, 200) itemId: string;
  @ApiProperty({ example: '4' }) @Matches(QTY) qty: string;
}
/** تحويل بين مخزنين بأكتر من صنف في مستند واحد — كله أو لا شيء */
export class TransferDocDto {
  @ApiProperty() @IsString() @Length(1, 200) fromLocationId: string;
  @ApiProperty() @IsString() @Length(1, 200) toLocationId: string;
  @ApiPropertyOptional() @IsOptional() @Matches(DATE) date?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(0, 2000) notes?: string;
  @ApiProperty({ type: [TransferLineDto] }) @IsArray() @ArrayMaxSize(100) @ValidateNested({ each: true }) @Type(() => TransferLineDto) lines: TransferLineDto[];
}
export class IssueDto {
  @ApiPropertyOptional({ description: 'بند الأعمال اللي الخامة اتصرفت عليه' }) @IsOptional() @IsString() @Length(0, 200) workItem?: string;
  @ApiProperty() @IsString() @Length(1, 200) itemId: string;
  @ApiProperty() @IsString() @Length(1, 200) locationId: string;
  @ApiProperty({ example: '2.5' }) @Matches(QTY) qty: string;
  @ApiPropertyOptional({ description: 'مقاول باطن: الصرف بيتخصم من مستحقه (لازم projectId)' }) @IsOptional() @IsString() @Length(1, 200) subcontractorId?: string;
  @ApiPropertyOptional({ description: 'المشروع اللي الصرف عليه (معرّف المشروع)' }) @IsOptional() @IsString() @Length(1, 200) projectId?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(DATE) date?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(0, 2000) notes?: string;
  @ApiPropertyOptional({ description: 'توريد لعميل (G8): معرّف العميل — لازم projectId' }) @IsOptional() @IsString() @Length(1, 200) supplyCustomerId?: string;
  @ApiPropertyOptional({ description: 'توريد: رقم السيارة' }) @IsOptional() @IsString() @Length(0, 60) vehicleNo?: string;
  @ApiPropertyOptional({ description: 'توريد: مقاول النقل (اسمه)' }) @IsOptional() @IsString() @Length(0, 200) haulier?: string;
  @ApiPropertyOptional({ description: 'توريد: التكعيب' }) @IsOptional() @Matches(QTY) cubic?: string;
  @ApiPropertyOptional({ description: 'توريد: عدد النقلات' }) @IsOptional() @Matches(QTY) trips?: string;
  @ApiPropertyOptional({ description: 'توريد: سعر العميل (لو ماتحددش بيتسحب من أسعار التوريد)' }) @IsOptional() @Matches(QTY) clientPrice?: string;
  @ApiPropertyOptional({ description: 'توريد: أجرة النقل (اختيارية)' }) @IsOptional() @Matches(QTY) haulFee?: string;
}
export class CreateCountDto {
  @ApiProperty() @IsString() @Length(1, 200) locationId: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(0, 2000) notes?: string;
}
export class CountLineDto {
  @ApiProperty() @IsString() @Length(1, 200) itemId: string;
  @ApiProperty({ example: '10', description: 'الكمية الفعلية (0 مسموح)' }) @Matches(QTY, { message: 'الكمية الفعلية لازم تكون رقم من صفر لفوق (لحد 5 خانات عشرية)' }) countedQty: string;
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
