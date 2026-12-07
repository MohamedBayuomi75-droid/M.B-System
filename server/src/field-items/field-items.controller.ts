import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser } from '../authz/decorators';
import { Idempotent } from '../common/idempotency';
import { FieldItemsQuery, FieldItemsReportQuery, HandoverCheckQuery, SaveFieldItemDto, TransitionDto, UpdateFieldItemDto, VerifyDto } from './field-items.dto';
import { FieldItemsService } from './field-items.service';

/** بنود السلامة والجودة (9.1، DEC-0146): القايمة والتسجيل والتعديل وتغيير الحالة (الإغلاق بدليل ومن شخص تاني) والسجل */
@ApiTags('v1 field-items')
@ApiBearerAuth()
@Controller('v1/field-items')
export class FieldItemsController {
  constructor(private readonly svc: FieldItemsService) {}
  @Get() @ApiOperation({ summary: 'البنود بالفلاتر (النوع، والمشروع، والحالة، والأولوية، والمسؤول، والمتأخر) والكروت' }) list(@CurrentUser() u: AuthUser, @Query() q: FieldItemsQuery) { return this.svc.list(u, q); }
  @Get('form-options') @ApiOperation({ summary: 'الأنواع والأولويات والحالات والمشاريع (في نطاقك) والمستخدمين' }) formOptions(@CurrentUser() u: AuthUser) { return this.svc.formOptions(u); }
  @Get('report') @ApiOperation({ summary: 'تقرير المشروع (9.6): المفتوح والمستني تحقق والمتأخر والمقفول ومتوسط أيام الإغلاق لكل مشروع ونوع' })
  report(@CurrentUser() u: AuthUser, @Query() q: FieldItemsReportQuery) { return this.svc.report(u, q); }
  @Get('handover-check') @ApiOperation({ summary: 'قبل تعليم خطوة التسليم في مسار المشروع: تحذير لو مفيش محضر أو ملاحظاته المهمة مفتوحة (د-5 — تحذير مش منع)' })
  handoverCheck(@CurrentUser() u: AuthUser, @Query() q: HandoverCheckQuery) { return this.svc.handoverCheck(u, q); }
  @Get(':id') @ApiOperation({ summary: 'بند واحد بسجل تغييراته والانتقالات المتاحة' }) get(@CurrentUser() u: AuthUser, @Param('id') id: string) { return this.svc.get(u, id); }
  @Post() @Idempotent() @ApiOperation({ summary: 'تسجيل بند (Idempotency-Key إلزامي) — رقم بالبادئة والسنة' }) create(@CurrentUser() u: AuthUser, @Body() dto: SaveFieldItemDto) { return this.svc.create(u, dto); }
  @Patch(':id') @ApiOperation({ summary: 'تعديل بند مفتوح (rev إلزامي)' }) update(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: UpdateFieldItemDto) { return this.svc.update(u, id, dto); }
  @Post(':id/transition') @ApiOperation({ summary: 'تغيير الحالة — الرجوع بملاحظة، والإغلاق بدليل وملاحظة ومن شخص غير اللي فتح' }) transition(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: TransitionDto) { return this.svc.transition(u, id, dto); }
  @Post(':id/verify') @ApiOperation({ summary: 'التحقق من فعالية الإجراء التصحيحي (والإجراء «مستني تحقق»)' }) verify(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: VerifyDto) { return this.svc.verify(u, id, dto); }
}
