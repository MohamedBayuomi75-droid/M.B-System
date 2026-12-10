import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import type { AuthUser } from '../auth/auth.types';
import { hasPagePermission } from '../authz/effective-permissions';

/** الصلاحية قبل فحص الجسم (الـ guard بيشتغل قبل الـ pipe): من غير صلاحية = 403 مش 400 */
function check(ctx: ExecutionContext, action: 'add' | 'edit'): boolean {
  const u: AuthUser | undefined = ctx.switchToHttp().getRequest().user;
  if (!u || !(u.permissions.manageUsers || hasPagePermission(u.permissions, 'clients.contracts', action)))
    throw new ForbiddenException({ statusCode: 403, code: 'FORBIDDEN', message: 'مالكش صلاحية على عقود العملاء' });
  return true;
}
@Injectable() export class ContractsAddGuard implements CanActivate { canActivate(c: ExecutionContext) { return check(c, 'add'); } }
@Injectable() export class ContractsEditGuard implements CanActivate { canActivate(c: ExecutionContext) { return check(c, 'edit'); } }
