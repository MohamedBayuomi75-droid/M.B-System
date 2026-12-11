import { ApiProperty } from '@nestjs/swagger';
import { IsString, Length } from 'class-validator';

export class DeactivateDto { @ApiProperty({ description: 'سبب الإيقاف (إلزامي، 3 حروف على الأقل)' }) @IsString() @Length(3, 2000) reason: string }
export class ReactivateDto { @ApiProperty({ description: 'سبب إعادة التفعيل (إلزامي)' }) @IsString() @Length(3, 2000) reason: string }
