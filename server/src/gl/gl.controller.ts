import { Body, Controller, Delete, Get, Param, Patch, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser } from '../authz/decorators';
import { Idempotent } from '../common/idempotency';
import { CreateAccountDto, CreateCostCenterDto, CreateTreasuryDto, CreateYearDto, PeriodActionDto, UpdateAccountDto, UpdateCostCenterDto, UpdateTreasuryDto } from './gl.dto';
import { GlService } from './gl.service';

/** المحاسبة العامة — الأساس (10.1، DEC-0148): دليل الحسابات، ومراكز التكلفة، والسنة المالية وفتراتها */
@ApiTags('v1 gl')
@ApiBearerAuth()
@Controller('v1/gl')
export class GlController {
  constructor(private readonly svc: GlService) {}
  @Get('accounts') @ApiOperation({ summary: 'دليل الحسابات (شجرة مرتبة بالكود) والكروت' }) accounts(@CurrentUser() u: AuthUser) { return this.svc.accounts(u); }
  @Post('accounts') @Idempotent() @ApiOperation({ summary: 'إضافة حساب (الكود بيبدأ بكود الأب، لحد 4 مستويات) — Idempotency-Key إلزامي' }) createAccount(@CurrentUser() u: AuthUser, @Body() dto: CreateAccountDto) { return this.svc.createAccount(u, dto); }
  @Post('accounts/load-template') @Idempotent() @ApiOperation({ summary: 'تحميل الدليل المقترح لشركة مقاولات (لما الدليل فاضي بس)' }) loadTemplate(@CurrentUser() u: AuthUser) { return this.svc.loadTemplate(u); }
  @Patch('accounts/:id') @ApiOperation({ summary: 'تعديل حساب (rev إلزامي): الاسم، والكود (لو مالوش فروع)، ومركز التكلفة، والإيقاف' }) updateAccount(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: UpdateAccountDto) { return this.svc.updateAccount(u, id, dto); }
  @Delete('accounts/:id') @ApiOperation({ summary: 'مسح حساب مالوش فروع ومش مربوط بقوالب الترحيل' }) deleteAccount(@CurrentUser() u: AuthUser, @Param('id') id: string) { return this.svc.deleteAccount(u, id); }

  @Get('cost-centers') @ApiOperation({ summary: 'مراكز التكلفة، والمشاريع اللي مالهاش مركز' }) costCenters(@CurrentUser() u: AuthUser) { return this.svc.costCenters(u); }
  @Post('cost-centers') @Idempotent() @ApiOperation({ summary: 'إضافة مركز تكلفة' }) createCostCenter(@CurrentUser() u: AuthUser, @Body() dto: CreateCostCenterDto) { return this.svc.createCostCenter(u, dto); }
  @Post('cost-centers/sync-projects') @Idempotent() @ApiOperation({ summary: 'مركز لكل مشروع مالوش، ومركزين للإدارة العامة والمعدات' }) syncProjects(@CurrentUser() u: AuthUser) { return this.svc.syncProjects(u); }
  @Patch('cost-centers/:id') @ApiOperation({ summary: 'تعديل مركز تكلفة (الاسم والإيقاف)' }) updateCostCenter(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: UpdateCostCenterDto) { return this.svc.updateCostCenter(u, id, dto); }

  @Get('treasuries') @ApiOperation({ summary: 'الخزاين والبنوك برصيد كل واحدة (من القيود المرحّلة — وضع ظل) والحسابات المتاحة للربط' }) treasuries(@CurrentUser() u: AuthUser) { return this.svc.treasuries(u); }
  @Get('treasuries/options') @ApiOperation({ summary: 'الخزاين الشغّالة للاختيار في شاشات الدفع، و«مطلوبة» لو فيه خزنة متعرّفة' }) treasuryOptions(@CurrentUser() u: AuthUser) { return this.svc.treasuryOptions(u); }
  @Post('treasuries') @Idempotent() @ApiOperation({ summary: 'خزنة / حساب بنك مربوط بحساب تحليلي (أصول) واحد' }) createTreasury(@CurrentUser() u: AuthUser, @Body() dto: CreateTreasuryDto) { return this.svc.createTreasury(u, dto); }
  @Patch('treasuries/:id') @ApiOperation({ summary: 'تعديل خزنة (الاسم، وبيانات البنك، والإيقاف)' }) updateTreasury(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: UpdateTreasuryDto) { return this.svc.updateTreasury(u, id, dto); }

  @Get('fiscal-years') @ApiOperation({ summary: 'السنين المالية وفتراتها وسجل القفل والفتح' }) years(@CurrentUser() u: AuthUser) { return this.svc.years(u); }
  @Post('fiscal-years') @Idempotent() @ApiOperation({ summary: 'إنشاء سنة مالية (ميلادية) بـ 12 فترة شهرية' }) createYear(@CurrentUser() u: AuthUser, @Body() dto: CreateYearDto) { return this.svc.createYear(u, dto); }
  @Post('periods/:id/close') @ApiOperation({ summary: 'قفل فترة (بالترتيب)' }) closePeriod(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: PeriodActionDto) { return this.svc.closePeriod(u, id, dto); }
  @Post('periods/:id/reopen') @ApiOperation({ summary: 'فتح فترة تاني (الأحدث المقفول بس، وبسبب)' }) reopenPeriod(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: PeriodActionDto) { return this.svc.reopenPeriod(u, id, dto); }
}
