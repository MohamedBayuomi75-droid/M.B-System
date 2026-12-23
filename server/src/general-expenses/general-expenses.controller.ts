import { Body, Controller, Get, HttpCode, Param, Patch, Post, Put, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser } from '../authz/decorators';
import { Idempotent } from '../common/idempotency';
import { GxActionDto, GxApprovalLimitDto, GxBaseDto, GxListQuery, GxPayCancelDto, GxPayDto, GxTreeQuery, UpdateGxDto } from './general-expenses.dto';
import { GxAddGuard, GxEditGuard, GxFinanceGuard, GxLedgerGuard, GxViewGuard } from './general-expenses.guards';
import { GeneralExpensesService } from './general-expenses.service';

/** مستند المصروف العام ببند من دليل الحسابات (مرحلة ب) — صلاحية صفحة «المصروفات» */
@ApiTags('v1 general-expenses')
@ApiBearerAuth()
@Controller('v1/general-expenses')
export class GeneralExpensesController {
  constructor(private readonly svc: GeneralExpensesService) {}
  @Get('options') @UseGuards(GxViewGuard) @ApiOperation({ summary: 'خيارات الفورم: البنود المسموحة، حسابات الالتزام، مراكز التكلفة، طرق الدفع' }) options(@CurrentUser() u: AuthUser) { return this.svc.options(u); }
  @Put('approval-limit') @UseGuards(GxFinanceGuard) @ApiOperation({ summary: 'حد المبلغ اللي فوقه الاعتماد للمدير المالي (0 = مفيش حد) — أدمن أو مدير مالي' }) setLimit(@CurrentUser() u: AuthUser, @Body() dto: GxApprovalLimitDto) { return this.svc.setApprovalLimit(u, dto); }
  @Get('custody') @UseGuards(GxViewGuard) @ApiOperation({ summary: 'رصيد العُهدة (1212) والملتزم بيه والمتاح وغير المسوّى وعمره' }) custody() { return this.svc.custody(); }
  @Get('tree') @UseGuards(GxLedgerGuard) @ApiOperation({ summary: 'شجرة المصروفات بالحسابات: مجاميع كل حالة لكل أب، وفلتر «يحتاج انتباه»' }) tree(@CurrentUser() u: AuthUser, @Query() q: GxTreeQuery) { return this.svc.tree(u, q); }
  @Get() @UseGuards(GxLedgerGuard) @ApiOperation({ summary: 'دفتر المصروفات العامة بالفلاتر والإجماليات' }) list(@CurrentUser() u: AuthUser, @Query() q: GxListQuery) { return this.svc.list(u, q); }
  @Get('custodies') @UseGuards(GxViewGuard) @ApiOperation({ summary: 'عُهد المواقع: الرصيد والمتاح وآخر الحركات' }) custodies(@CurrentUser() u: AuthUser) { return this.svc.custodies(u); }
  @Get(':id') @UseGuards(GxViewGuard) @ApiOperation({ summary: 'مصروف عام بالبنود والمرفقات والقيد' }) get(@CurrentUser() u: AuthUser, @Param('id') id: string) { return this.svc.get(u, id); }
  @Get(':id/preview') @UseGuards(GxViewGuard) @ApiOperation({ summary: 'معاينة القيد اللي هيتولّد للمصروف' }) preview(@CurrentUser() u: AuthUser, @Param('id') id: string) { return this.svc.preview(u, id); }
  @Post() @HttpCode(201) @UseGuards(GxAddGuard) @Idempotent() @ApiOperation({ summary: 'مسودة مصروف عام جديدة' }) create(@CurrentUser() u: AuthUser, @Body() dto: GxBaseDto) { return this.svc.create(u, dto); }
  @Patch(':id') @UseGuards(GxEditGuard) @ApiOperation({ summary: 'تعديل مسودة أو مصروف مرفوض (rev إلزامي)' }) update(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: UpdateGxDto) { return this.svc.update(u, id, dto); }
  @Post(':id/submit') @HttpCode(200) @UseGuards(GxEditGuard) @Idempotent() @ApiOperation({ summary: 'إرسال للاعتماد: بيتحقق من الشروط ويصرف الرقم' }) submit(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: GxActionDto) { return this.svc.submit(u, id, dto); }
  @Post(':id/approve') @HttpCode(200) @UseGuards(GxViewGuard) @Idempotent() @ApiOperation({ summary: 'اعتماد (صلاحية «اعتماد» + فصل المهام)' }) approve(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: GxActionDto) { return this.svc.approve(u, id, dto); }
  @Post(':id/reject') @HttpCode(200) @UseGuards(GxViewGuard) @Idempotent() @ApiOperation({ summary: 'رفض بسبب (صلاحية «رفض» + فصل المهام)' }) reject(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: GxActionDto) { return this.svc.reject(u, id, dto); }
  @Post(':id/payments') @HttpCode(201) @UseGuards(GxViewGuard) @Idempotent() @ApiOperation({ summary: 'سداد دفعة (كاملة أو جزئية) على مصروف آجل معتمد — صلاحية «دفع»' }) pay(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: GxPayDto) { return this.svc.pay(u, id, dto); }
  @Post(':id/payments/:pid/cancel') @HttpCode(200) @UseGuards(GxViewGuard) @Idempotent() @ApiOperation({ summary: 'إلغاء دفعة بسبب (الرقم محجوز، والمرحَّلة مابتتلغيش)' }) cancelPay(@CurrentUser() u: AuthUser, @Param('id') id: string, @Param('pid') pid: string, @Body() dto: GxPayCancelDto) { return this.svc.cancelPay(u, id, pid, dto); }
  @Post(':id/cancel') @HttpCode(200) @UseGuards(GxEditGuard) @Idempotent() @ApiOperation({ summary: 'إلغاء بسبب (الرقم بيفضل محجوز، والمرحَّل مايتلغيش)' }) cancel(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: GxActionDto) { return this.svc.cancel(u, id, dto); }
}
