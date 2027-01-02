import { Controller, Get } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser, RequirePerms } from '../authz/decorators';
import { AccountsDifferencesService } from './accounts-differences.service';
import { AccountsHomeService } from './accounts-home.service';

/** أرقام الصفحة الرئيسية لقسم المحاسبة (قراءة بس، صلاحية تقارير المحاسبة) */
@ApiTags('v1 gl')
@ApiBearerAuth()
@Controller('v1/gl/accounts-home')
export class AccountsHomeController {
  constructor(private readonly svc: AccountsHomeService, private readonly differences: AccountsDifferencesService) {}
  @Get() @RequirePerms({ page: 'gl.reports', action: 'view' }) @ApiOperation({ summary: 'النقدية ومستحق لنا وعلينا وصافي الشهر من القيود المرحّلة، وعدد المستندات المعتمدة غير المرحّلة' })
  summary(@CurrentUser() u: AuthUser) { return this.svc.summary(u); }
  @Get('differences') @RequirePerms({ page: 'gl.reports', action: 'view' }) @ApiOperation({ summary: 'أسباب فرق كروت المحاسبة (من القيود المرحّلة) عن «الذمم والمدفوعات» (من المستندات): كل سبب بمبلغه تحت كارته' })
  reasons(@CurrentUser() u: AuthUser) { return this.differences.summary(u); }
}
