import { Body, Controller, Get, Param, Patch, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser } from '../authz/decorators';
import { Idempotent } from '../common/idempotency';
import { ExpenseItemsService } from './expense-items.service';
import { UpdateExpenseItemDto } from './gl.dto';

/** خصائص بنود المصروفات على الدليل (مرحلة أ) */
@ApiTags('v1 gl')
@ApiBearerAuth()
@Controller('v1/gl/expense-items')
export class ExpenseItemsController {
  constructor(private readonly svc: ExpenseItemsService) {}
  @Get() @ApiOperation({ summary: 'بنود المصروفات (الحسابات التحليلية تحت 51 و52 و54) بخصائصها وأنواع التكلفة' }) list(@CurrentUser() u: AuthUser) { return this.svc.list(u); }
  @Post('sync') @Idempotent() @ApiOperation({ summary: 'عمل خصائص افتراضية لكل بند ناقصها (مرة تانية = صفر جديد)' }) sync(@CurrentUser() u: AuthUser) { return this.svc.sync(u); }
  @Patch(':accountId') @ApiOperation({ summary: 'تعديل خصائص بند (rev إلزامي): نوع التكلفة، الإدخال اليدوي، مشروع/مرفق إلزامي، التقسيم، الحد الأقصى' }) update(@CurrentUser() u: AuthUser, @Param('accountId') accountId: string, @Body() dto: UpdateExpenseItemDto) { return this.svc.update(u, accountId, dto); }
}
