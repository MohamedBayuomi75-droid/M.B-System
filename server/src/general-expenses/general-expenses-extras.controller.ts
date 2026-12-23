import { Body, Controller, Get, HttpCode, Param, Patch, Post, Put, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser } from '../authz/decorators';
import { Idempotent } from '../common/idempotency';
import { GxBatchDto, GxBudgetDto, GxBudgetQuery, GxRecurringActiveDto, GxRecurringDto, GxRecurringGenerateDto, GxRecurringQuery } from './general-expenses-extras.dto';
import { GeneralExpensesExtrasService } from './general-expenses-extras.service';
import { GxAddGuard, GxEditGuard, GxFinanceGuard, GxViewGuard } from './general-expenses.guards';

/** ملحقات المصروف العام (مرحلة ح) — لازم يتسجّل قبل GeneralExpensesController عشان مسارات :id ماتبلعش المسارات الثابتة */
@ApiTags('v1 general-expenses')
@ApiBearerAuth()
@Controller('v1/general-expenses')
export class GeneralExpensesExtrasController {
  constructor(private readonly svc: GeneralExpensesExtrasService) {}
  @Get('budgets') @UseGuards(GxViewGuard) @ApiOperation({ summary: 'ميزانيات البنود السنوية والملتزم بيه والمتبقي' }) budgets(@Query() q: GxBudgetQuery) { return this.svc.budgets(q.year); }
  @Put('budgets') @UseGuards(GxFinanceGuard) @ApiOperation({ summary: 'تحديد ميزانية بند لسنة (0 = مفيش) — أدمن أو مدير مالي' }) setBudget(@CurrentUser() u: AuthUser, @Body() dto: GxBudgetDto) { return this.svc.setBudget(u, dto); }
  @Get('recurring') @UseGuards(GxViewGuard) @ApiOperation({ summary: 'المصروفات المتكررة (قوالب شهرية)' }) recurring(@Query() q: GxRecurringQuery) { return this.svc.recurring(q.codes); }
  @Post('recurring') @HttpCode(201) @UseGuards(GxAddGuard) @Idempotent() @ApiOperation({ summary: 'قالب مصروف متكرر جديد (بيتحقق زي المصروف العادي)' }) createRecurring(@CurrentUser() u: AuthUser, @Body() dto: GxRecurringDto) { return this.svc.createRecurring(u, dto); }
  @Post('recurring/generate') @HttpCode(200) @UseGuards(GxAddGuard) @Idempotent() @ApiOperation({ summary: 'توليد مسودات الشهر للمتكرر الشغّال (مرة لكل شهر، من غير إرسال ولا اعتماد)' }) generate(@CurrentUser() u: AuthUser, @Body() dto: GxRecurringGenerateDto) { return this.svc.generate(u, dto); }
  @Patch('recurring/:id') @UseGuards(GxEditGuard) @ApiOperation({ summary: 'تشغيل/إيقاف مصروف متكرر' }) toggle(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: GxRecurringActiveDto) { return this.svc.setRecurringActive(u, id, dto); }
  @Post('batch') @HttpCode(201) @UseGuards(GxAddGuard) @Idempotent() @ApiOperation({ summary: 'إدخال لحد 50 مسودة مرة واحدة — كلها أو ولا واحدة' }) batch(@CurrentUser() u: AuthUser, @Body() dto: GxBatchDto) { return this.svc.batch(u, dto); }
}
