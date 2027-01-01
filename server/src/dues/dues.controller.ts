import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser, RequirePerms } from '../authz/decorators';
import { Idempotent } from '../common/idempotency';
import { CancelDuesDto, DuesQuery, ItemsDto, MonthQuery, PayDto, PayManyDto, RefundDto, StatementQuery } from './dues.dto';
import { DuesMonthService } from './dues-month.service';
import { DuesRefundService } from './dues-refund.service';
import { DuesService } from './dues.service';

/** المستحقات والصرف (8.6.3، DEC-0137). مستحقات المعدات في 8.7، وكشوف الحساب للطباعة والتصدير من الشاشة الكاملة */
@ApiTags('v1 dues')
@ApiBearerAuth()
@Controller('v1/dues')
export class DuesController {
  constructor(private readonly svc: DuesService, private readonly months: DuesMonthService, private readonly refunds: DuesRefundService) {}
  @Get('boards') @ApiOperation({ summary: 'لوحات الأنواع والأقسام' }) boards(@CurrentUser() u: AuthUser) { return this.svc.boards(u); }
  @Get('table') @RequirePerms({ page: 'workerDues', action: 'view' }) @ApiOperation({ summary: 'جدول المستحقات لنوع (المستحق والمتبقي بالحساب الجديد DEC-0129، ومعاهم القديم)، والكروت، وسجل الصرف والخصومات' })
  table(@CurrentUser() u: AuthUser, @Query() q: DuesQuery) { return this.svc.table(u, q); }
  @Get('month') @RequirePerms({ page: 'workerDues', action: 'view' }) @ApiOperation({ summary: 'كشف مستحقات شهر لكل الناس والمعدات: باقي سابق، والمستحق، والبدلات، والسلف، والخصم، والمدفوع، والباقي، وسجل صرف الشهر' })
  month(@CurrentUser() u: AuthUser, @Query() q: MonthQuery) { return this.months.month(u, q); }
  @Post('pay-many') @RequirePerms({ page: 'workerDues', action: 'add' }) @Idempotent() @ApiOperation({ summary: 'دفع مستحقات أو سلف لكذا شخص مرة واحدة عن شهر معيّن (الكل أو ولا حد)؛ الزيادة عن الباقي بس سلفة — Idempotency-Key إلزامي' })
  payMany(@CurrentUser() u: AuthUser, @Body() dto: PayManyDto) { return this.months.payMany(u, dto); }
  @Post('refunds') @RequirePerms({ page: 'workerDues', action: 'add' }) @Idempotent() @ApiOperation({ summary: 'استرداد فلوس من شخص (سلفة رجّعها، أو زيادة كان واخدها) نقدي أو بتحويل؛ أكتر من اللي عليه مرفوض — Idempotency-Key إلزامي' })
  refund(@CurrentUser() u: AuthUser, @Body() dto: RefundDto) { return this.refunds.refund(u, dto); }
  @Get('supervisor-statement/:id') @RequirePerms({ page: 'workerDues', action: 'view' }) @ApiOperation({ summary: 'كشف حساب المشرف الكامل: المشرف وعماله (حسب المشروع) ومعداته ومصاريفه وتكاليفه، بفلتر الفترة والمشروع' })
  statement(@CurrentUser() u: AuthUser, @Param('id') id: string, @Query() q: StatementQuery) { return this.svc.supervisorStatement(u, id, q); }
  @Get('pay-options') @ApiOperation({ summary: 'خيارات نافذة الصرف: الأشخاص، والإضافات المستحقة، والراتب المسجّل، والمتبقي، والبنود' })
  payOptions(@CurrentUser() u: AuthUser, @Query('kind') kind: string, @Query('id') id: string) { return this.svc.payOptions(u, kind, id || ''); }
  @Post('pay') @RequirePerms({ page: 'workerDues', action: 'add' }) @Idempotent() @ApiOperation({ summary: 'دفع مستحق، أو بدلات ومكافآت (مستحق)، أو خصم — بنفس سجلات النافذة القديمة؛ فوق المتبقي = سلفة بس (DEC-0132) — Idempotency-Key إلزامي' })
  pay(@CurrentUser() u: AuthUser, @Body() dto: PayDto) { return this.svc.pay(u, dto); }
  @Delete(':src/:id') @ApiOperation({ summary: 'حذف من السجل (src = pay أو empPen، وrev في الـ query)' })
  remove(@CurrentUser() u: AuthUser, @Param('src') src: string, @Param('id') id: string, @Query('rev') rev: string) { return this.svc.remove(u, src, id, Number(rev)); }
  @Post(':src/:id/cancel') @HttpCode(200) @RequirePerms({ page: 'workerDues', action: 'delete' }) @Idempotent() @ApiOperation({ summary: 'إلغاء صرف أو خصم بسبب (المرحَّل بيتعكس قيده بقالب عكس الصرف)' })
  cancel(@CurrentUser() u: AuthUser, @Param('src') src: string, @Param('id') id: string, @Body() dto: CancelDuesDto) { return this.svc.cancel(u, src, id, dto); }
  @Put('items') @RequirePerms({ page: 'workerDues', action: 'edit' }) @ApiOperation({ summary: 'إدارة بنود الصرف والخصم' }) items(@CurrentUser() u: AuthUser, @Body() dto: ItemsDto) { return this.svc.items(u, dto); }
}
