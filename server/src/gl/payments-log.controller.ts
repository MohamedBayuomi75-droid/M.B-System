import { Controller, Get, Param, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser, RequireAnyPerm, RequirePerms } from '../authz/decorators';
import { PaymentsLogQuery } from './gl.dto';
import { PAYMENTS_LOG_PAGES, PaymentsLogService } from './payments-log.service';

@ApiTags('v1 gl')
@ApiBearerAuth()
@Controller('v1/gl/payments-log')
export class PaymentsLogController {
  constructor(private readonly svc: PaymentsLogService) {}
  @Get() @RequireAnyPerm(...PAYMENTS_LOG_PAGES.map((page) => ({ page, action: 'view' as const }))) @ApiOperation({ summary: 'سجل المدفوعات والمقبوضات من مستندات الأقسام (قراءة بس)' })
  list(@CurrentUser() u: AuthUser, @Query() q: PaymentsLogQuery) { return this.svc.list(u, q); }
  @Get('internal') @RequirePerms({ page: 'gl.treasury', action: 'view' }) @ApiOperation({ summary: 'التحويلات الداخلية بين الخزائن والبنوك والعُهد (سندات TV)' }) internal() { return this.svc.internal(); }
  @Get(':type/:id') @RequireAnyPerm(...PAYMENTS_LOG_PAGES.map((page) => ({ page, action: 'view' as const }))) @ApiOperation({ summary: 'ورقة حركة واحدة: اللي اتدفعت فيه، وقيدها، ومرفقاتها، واللي المستخدم يقدر يعمله فيها' })
  one(@CurrentUser() u: AuthUser, @Param('type') type: string, @Param('id') id: string) { return this.svc.one(u, type, id); }
}
