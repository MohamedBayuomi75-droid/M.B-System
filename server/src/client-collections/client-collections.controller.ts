import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser } from '../authz/decorators';
import { Idempotent } from '../common/idempotency';
import { CancelCollectionDto, ClosingQuery, CreateCollectionDto } from './client-collections.dto';
import { CollectionAddGuard, CollectionEditGuard } from './client-collections.guards';
import { ClientCollectionsService } from './client-collections.service';

/** تحصيلات العملاء (13م.6د) — مستند ثابت: التصحيح بإلغاء بسبب */
@ApiTags('v1 client collections')
@ApiBearerAuth()
@Controller('v1/client-collections')
export class ClientCollectionsController {
  constructor(private readonly svc: ClientCollectionsService) {}
  @Get() @ApiOperation({ summary: 'قايمة التحصيلات (فلتر العميل/المستخلص/الحالة) + إجمالي المحصّل' }) list(@CurrentUser() u: AuthUser, @Query('customerId') customerId?: string, @Query('certificateId') certificateId?: string, @Query('status') status?: string) { return this.svc.list(u, { customerId, certificateId, status }); }
  @Get('options') @ApiOperation({ summary: 'العملاء والمشاريع والمستخلصات المفتوحة + صلاحيات الشاشة' }) options(@CurrentUser() u: AuthUser) { return this.svc.options(u); }
  @Get('closing') @UseGuards(CollectionAddGuard) @ApiOperation({ summary: 'مستند قبل التحصيل: المتبقي، وضريبة الخصم اللي اتخصمت فيه، والحسابات المسموحة لإقفال الفرق' }) closing(@CurrentUser() u: AuthUser, @Query() q: ClosingQuery) { return this.svc.closing(u, q); }
  @Post() @UseGuards(CollectionAddGuard) @Idempotent() @ApiOperation({ summary: 'تحصيل جديد — CR-سنة-nnnnn بدون فجوات، Idempotency-Key إلزامي' }) create(@CurrentUser() u: AuthUser, @Body() dto: CreateCollectionDto, @Req() req: Request) { return this.svc.create(u, dto, req); }
  @Get(':id') get(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.svc.get(u, id); }
  @Post(':id/cancel') @HttpCode(200) @UseGuards(CollectionEditGuard) @Idempotent() @ApiOperation({ summary: 'إلغاء تحصيل بسبب (بيرجّع المتبقي على المستخلص)' }) cancel(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CancelCollectionDto, @Req() req: Request) { return this.svc.cancel(u, id, dto, req); }
}
