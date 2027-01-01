import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser, RequireAnyPerm } from '../authz/decorators';
import { OpenItemsQuery, StandingQuery } from './gl.dto';
import { OpenItemsSideGuard } from './open-items.guards';
import { OPEN_ITEMS_PAGES, OpenItemsService } from './open-items.service';
import { PAYMENTS_LOG_PAGES, PaymentsLogService } from './payments-log.service';

@ApiTags('v1 gl')
@ApiBearerAuth()
@Controller('v1/gl/open-items')
export class OpenItemsController {
  constructor(private readonly svc: OpenItemsService, private readonly log: PaymentsLogService) {}
  @Get() @RequireAnyPerm(...OPEN_ITEMS_PAGES.map((page) => ({ page, action: 'view' as const }))) @UseGuards(OpenItemsSideGuard) @ApiOperation({ summary: 'الذمم المفتوحة (لينا / علينا) بأعمار الديون' })
  summary(@CurrentUser() u: AuthUser, @Query() q: OpenItemsQuery) { return this.svc.summary(u, q.side, q); }
  @Get('standing') @RequireAnyPerm(...PAYMENTS_LOG_PAGES.map((page) => ({ page, action: 'view' as const }))) @ApiOperation({ summary: 'المركز الكلي: إجمالي لينا وعلينا والصافي، والشيكات اللي لسه ماتصرفتش، واللي مستني الاعتماد' })
  async standing(@CurrentUser() u: AuthUser, @Query() q: StandingQuery) { return { ...(await this.svc.standing(u, q)), ...(await this.log.open(u)) }; }
}
