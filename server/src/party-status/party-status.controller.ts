import { Body, Controller, Get, HttpCode, Param, Post, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser } from '../authz/decorators';
import { Idempotent } from '../common/idempotency';
import { DeactivateDto, ReactivateDto } from './party-status.dto';
import { PartyStatusGuard } from './party-status.guards';
import { PartyStatusService } from './party-status.service';

/** إيقاف/أرشفة الأطراف بسبب إلزامي (13م.8ب) — بديل الحذف النهائي */
@ApiTags('v1 party-status')
@ApiBearerAuth()
@Controller('v1/party-status')
export class PartyStatusController {
  constructor(private readonly svc: PartyStatusService) {}
  @Get(':kind') @ApiOperation({ summary: 'الموقوفين من نوع معيّن' }) list(@CurrentUser() u: AuthUser, @Param('kind') kind: string) { return this.svc.list(u, kind); }
  @Get(':kind/:id') @ApiOperation({ summary: 'حالة طرف: موقوف؟ التاريخ، وأسباب المنع لو هيتوقف' }) status(@CurrentUser() u: AuthUser, @Param('kind') kind: string, @Param('id') id: string) { return this.svc.status(u, kind, id); }
  @Post(':kind/:id/deactivate') @HttpCode(200) @UseGuards(PartyStatusGuard) @Idempotent() @ApiOperation({ summary: 'إيقاف بسبب إلزامي — مرفوض لو فيه معاملات مفتوحة (409 OPEN_TRANSACTIONS)' })
  deactivate(@CurrentUser() u: AuthUser, @Param('kind') kind: string, @Param('id') id: string, @Body() dto: DeactivateDto, @Req() req: Request) { return this.svc.deactivate(u, kind, id, dto, req); }
  @Post(':kind/:id/reactivate') @HttpCode(200) @UseGuards(PartyStatusGuard) @Idempotent() @ApiOperation({ summary: 'إعادة تفعيل بسبب إلزامي' })
  reactivate(@CurrentUser() u: AuthUser, @Param('kind') kind: string, @Param('id') id: string, @Body() dto: ReactivateDto, @Req() req: Request) { return this.svc.reactivate(u, kind, id, dto, req); }
}
