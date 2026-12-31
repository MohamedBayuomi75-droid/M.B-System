import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsOptional, IsString, Matches, MaxLength } from 'class-validator';
import { IsMoneyString } from '../common/money.validators';

const DAY = /^\d{4}-\d{2}-\d{2}$/;
export class BankRecQuery {
  @ApiPropertyOptional() @IsOptional() @Matches(DAY) from?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(DAY) to?: string;
}
export class BankMatchDto {
  @ApiProperty({ type: [String], description: 'أرقام سطور القيود المرحّلة في حساب البنك' }) @IsArray() @ArrayMinSize(1) @ArrayMaxSize(1000) @Matches(/^\d{1,18}$/, { each: true }) lineIds: string[];
}
export class BankUnmatchDto extends BankMatchDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(300) reason?: string;
}
export class BankStatementBalanceDto {
  @ApiProperty({ example: '2027-01-31' }) @Matches(DAY) date: string;
  @ApiProperty({ example: '1500.00', description: 'ممكن يبقى بالسالب (سحب على المكشوف)' }) @IsMoneyString({ allowNegative: true }) balance: string;
}
