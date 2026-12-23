import { Body, Controller, Get, Param, Patch, Post, Query, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser, RequirePerms } from '../authz/decorators';
import { Idempotent } from '../common/idempotency';
import { JournalActionDto, JournalsQuery, LedgerQuery, ReverseJournalDto, SaveJournalDto, UpdateJournalDto, VoucherDto } from './gl.dto';
import { JournalsService } from './journals.service';

/** القيود اليومية (10.2، DEC-0148): مسودة ← اعتماد ← ترحيل، والقيد العكسي، وميزان المراجعة وكشف الحساب (وضع ظل) */
@ApiTags('v1 gl')
@ApiBearerAuth()
@Controller('v1/gl')
export class JournalsController {
  constructor(private readonly svc: JournalsService) {}
  @Post('vouchers') @RequirePerms({ page: 'gl.journals', action: 'add' }) @Idempotent() @ApiOperation({ summary: 'سند قبض RV / صرف CPV / تحويل TV — قيد مسودة برقم سند؛ الصرف والتحويل مايتعدّوش الرصيد المتاح' })
  voucher(@CurrentUser() u: AuthUser, @Body() dto: VoucherDto) { return this.svc.createVoucher(u, dto); }
  @Get('journals') @ApiOperation({ summary: 'القيود بالفلاتر (الحالة، والفترة، والبحث) والكروت' }) list(@CurrentUser() u: AuthUser, @Query() q: JournalsQuery) { return this.svc.list(u, q); }
  @Get('journals/form-options') @ApiOperation({ summary: 'الحسابات التحليلية ومراكز التكلفة الشغّالة' }) formOptions(@CurrentUser() u: AuthUser) { return this.svc.formOptions(u); }
  @Get('journals/:id') @ApiOperation({ summary: 'قيد بسطوره ومجاميعه وحالة اعتماده وربطه بالعكسي' }) get(@CurrentUser() u: AuthUser, @Param('id') id: string) { return this.svc.get(u, id); }
  @Post('journals') @Idempotent() @ApiOperation({ summary: 'قيد جديد (مسودة) — Idempotency-Key إلزامي' }) create(@CurrentUser() u: AuthUser, @Body() dto: SaveJournalDto) { return this.svc.create(u, dto); }
  @Patch('journals/:id') @ApiOperation({ summary: 'تعديل مسودة (rev إلزامي)' }) update(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: UpdateJournalDto) { return this.svc.update(u, id, dto); }
  @Post('journals/:id/submit') @ApiOperation({ summary: 'إرسال للاعتماد (متوازن وفي فترة مفتوحة)' }) submit(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: JournalActionDto, @Req() req: Request) { return this.svc.submit(u, id, dto, req); }
  @Post('journals/:id/cancel') @ApiOperation({ summary: 'إلغاء مسودة بسبب (من غير رقم)' }) cancel(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: JournalActionDto) { return this.svc.cancel(u, id, dto); }
  @Post('journals/:id/post') @ApiOperation({ summary: 'ترحيل قيد معتمد — المدير المالي، ومن غير اللي عمله، والرقم JV- وقته' }) post(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: JournalActionDto) { return this.svc.post(u, id, dto); }
  @Post('journals/:id/reverse') @Idempotent() @ApiOperation({ summary: 'قيد عكسي لقيد مرحّل (مسودة مربوطة بالأصل)' }) reverse(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: ReverseJournalDto) { return this.svc.reverse(u, id, dto); }
  @Get('reports/trial-balance') @ApiOperation({ summary: 'ميزان المراجعة (القيود المرحّلة بس): الافتتاحي والحركة والختامي لكل حساب' }) trialBalance(@CurrentUser() u: AuthUser, @Query() q: LedgerQuery) { return this.svc.trialBalance(u, q); }
  @Get('reports/statements') @ApiOperation({ summary: 'القوائم المالية: قايمة الدخل (للفترة، من غير الإقفال) والميزانية (لحد آخر الفترة) وربحية كل مركز تكلفة' }) statements(@CurrentUser() u: AuthUser, @Query() q: LedgerQuery) { return this.svc.statements(u, q); }
  @Post('fiscal-years/:year/closing-entry') @ApiOperation({ summary: 'قيد إقفال السنة (مسودة): الإيرادات والمصروفات ← الأرباح المرحّلة' }) yearClosing(@CurrentUser() u: AuthUser, @Param('year') year: string) { return this.svc.createYearClosing(u, Number(year)); }
  @Get('reports/statement/:accountId') @ApiOperation({ summary: 'كشف حساب بالرصيد الجاري (الأب = مجموع فروعه)' }) statement(@CurrentUser() u: AuthUser, @Param('accountId') id: string, @Query() q: LedgerQuery) { return this.svc.statement(u, id, q); }
}
