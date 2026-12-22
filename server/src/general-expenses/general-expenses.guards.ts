import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import type { AuthUser } from '../auth/auth.types';
import { hasPagePermission } from '../authz/effective-permissions';

/** صلاحية صفحة «المصروفات» قبل أي فحص للجسم: من غير صلاحية = 403 مش 400 */
function check(ctx: ExecutionContext, action: 'view' | 'add' | 'edit'): boolean {
  const u: AuthUser | undefined = ctx.switchToHttp().getRequest().user;
  if (!u || !(u.permissions.manageUsers || hasPagePermission(u.permissions, 'expenses', action)))
    throw new ForbiddenException({ statusCode: 403, code: 'FORBIDDEN', message: '🔒 ماعندكش صلاحية على المصروفات' });
  return true;
}
@Injectable() export class GxViewGuard implements CanActivate { canActivate(c: ExecutionContext) { return check(c, 'view'); } }
@Injectable() export class GxAddGuard implements CanActivate { canActivate(c: ExecutionContext) { return check(c, 'add'); } }
@Injectable() export class GxEditGuard implements CanActivate { canActivate(c: ExecutionContext) { return check(c, 'edit'); } }
/** حد الاعتماد والميزانيات للمدير المالي أو الأدمن: 403 قبل فحص الجسم */
@Injectable()
export class GxFinanceGuard implements CanActivate {
  canActivate(c: ExecutionContext) {
    check(c, 'view');
    const role = (c.switchToHttp().getRequest().user as AuthUser).role;
    if (role !== 'admin' && role !== 'financeManager') throw new ForbiddenException({ statusCode: 403, code: 'FORBIDDEN', message: '🔒 للمدير المالي أو الأدمن بس' });
    return true;
  }
}
