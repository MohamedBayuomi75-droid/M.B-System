import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser, RequirePerms } from '../authz/decorators';
import { PositionQuery } from './gl.dto';
import { PositionService } from './position.service';

/** المركز المالي (قراءة بس، صلاحية تقارير المحاسبة) */
@ApiTags('v1 gl')
@ApiBearerAuth()
@Controller('v1/gl/position')
export class PositionController {
  constructor(private readonly svc: PositionService) {}
  @Get('summary') @RequirePerms({ page: 'gl.reports', action: 'view' }) @ApiOperation({ summary: 'المركز المالي: معاك وليك وأصولك وعليك ورأس المال من القيود المرحّلة' })
  summary(@CurrentUser() u: AuthUser, @Query() q: PositionQuery) { return this.svc.summary(u, q); }
}
