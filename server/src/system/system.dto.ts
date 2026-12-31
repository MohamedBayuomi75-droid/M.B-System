import { ApiProperty } from '@nestjs/swagger';
import { IsString, MaxLength, MinLength } from 'class-validator';

export class BackupDto {
  @ApiProperty({ minLength: 12, description: 'كلمة مرور الملف: من غيرها النسخة مابتتفتحش، ومابتتسجّلش في أي مكان' })
  @IsString() @MinLength(12, { message: 'كلمة مرور الملف 12 حرف على الأقل' }) @MaxLength(200) password: string;
}
