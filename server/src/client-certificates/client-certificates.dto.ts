import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsInt, IsOptional, IsString, Length, Matches, Min } from 'class-validator';
import { IsMoneyString } from '../common/money.validators';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const AMOUNT = /^\d{1,14}(\.\d{1,6})?$/;
const PCT = /^(100(\.0{1,6})?|\d{1,2}(\.\d{1,6})?)$/;
class Amounts {
  @ApiPropertyOptional({ example: '50000', description: 'أعمال الفترة الحالية' }) @IsOptional() @IsMoneyString() currentWorks?: string;
  @ApiPropertyOptional() @IsOptional() @IsMoneyString() extras?: string;
  @ApiPropertyOptional() @IsOptional() @IsMoneyString() excluded?: string;
  @ApiPropertyOptional({ description: 'استقطاعات أخرى تراكمية لحد المستخلص ده' }) @IsOptional() @IsMoneyString() deductions?: string;
  @ApiPropertyOptional({ description: 'خصم مكتب العمل (تراكمي)' }) @IsOptional() @Matches(AMOUNT) laborOfficeDeduction?: string;
  @ApiPropertyOptional({ description: 'خصم التأمينات الاجتماعية (تراكمي)' }) @IsOptional() @Matches(AMOUNT) insuranceDeduction?: string;
  @ApiPropertyOptional({ description: 'استرداد المقدم (تراكمي)' }) @IsOptional() @IsMoneyString() advanceDeduct?: string;
  @ApiPropertyOptional({ description: 'من العقد لو ماتبعتش' }) @IsOptional() @Matches(PCT) retentionPct?: string;
  @ApiPropertyOptional({ description: 'الخصم تحت الحساب — يدوي وغير معتمد لحد المستشار الضريبي' }) @IsOptional() @Matches(PCT) withholdingPct?: string;
  @ApiPropertyOptional({ description: 'ق.م — يدوي وغير معتمد لحد المستشار الضريبي' }) @IsOptional() @Matches(PCT) vatPct?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(0, 4000) notes?: string;
}
export class CreateCertificateDto extends Amounts {
  @ApiProperty() @IsString() @Length(36, 36) contractId: string;
  @ApiProperty() @Matches(DATE) certDate: string;
}
export class UpdateCertificateDto extends Amounts {
  @ApiProperty() @IsInt() @Min(1) rev: number;
  @ApiPropertyOptional() @IsOptional() @Matches(DATE) certDate?: string;
}
export class CancelCertificateDto {
  @ApiProperty() @IsInt() @Min(1) rev: number;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(1, 2000) reason?: string;
}
