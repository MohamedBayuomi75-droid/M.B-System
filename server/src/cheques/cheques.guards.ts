import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import type { AuthUser } from '../auth/auth.types';
import { hasPagePermission } from '../authz/effective-permissions';

export const PAGE = 'gl.treasury';
/** الشيكات تبع صفحة «الخزاين والبنوك»؛ الصلاحية قبل فحص الجسم: من غير صلاحية = 403 مش 400 */
function check(ctx: ExecutionContext, action: 'view' | 'add' | 'edit'): boolean {
  const u: AuthUser | undefined = ctx.switchToHttp().getRequest().user;
  if (!u || !(u.permissions.manageUsers || hasPagePermission(u.permissions, PAGE, action)))
    throw new ForbiddenException({ statusCode: 403, code: 'FORBIDDEN', message: 'مالكش صلاحية على الخزاين والبنوك' });
  return true;
}
@Injectable() export class ChequeViewGuard implements CanActivate { canActivate(c: ExecutionContext) { return check(c, 'view'); } }
@Injectable() export class ChequeAddGuard implements CanActivate { canActivate(c: ExecutionContext) { return check(c, 'add'); } }
@Injectable() export class ChequeEditGuard implements CanActivate { canActivate(c: ExecutionContext) { return check(c, 'edit'); } }
