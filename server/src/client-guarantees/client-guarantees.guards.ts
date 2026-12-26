import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import type { AuthUser } from '../auth/auth.types';
import { hasPagePermission } from '../authz/effective-permissions';

/** اعتماد ورفض حركات الخطابات: للمدير المالي بحكم دوره، ولغيره بمنح الفعل للمستخدم. واللي سجّل الحركة مايعتمدهاش (في الخدمة) */
export const mayDecide = (u: AuthUser, doc: 'approve' | 'reject'): boolean => u.role === 'financeManager' || !!u.docActions?.[doc];

/** الصلاحية قبل فحص الجسم: من غير صلاحية = 403 مش 400 */
function check(ctx: ExecutionContext, action: 'view' | 'add' | 'edit', doc?: 'approve' | 'reject'): boolean {
  const u: AuthUser | undefined = ctx.switchToHttp().getRequest().user;
  if (!u || !(u.permissions.manageUsers || hasPagePermission(u.permissions, 'clients.guarantees', action)) || (doc && !mayDecide(u, doc)))
    throw new ForbiddenException({ statusCode: 403, code: 'FORBIDDEN', message: 'مالكش صلاحية على خطابات الضمان' });
  return true;
}
@Injectable() export class GuaranteeAddGuard implements CanActivate { canActivate(c: ExecutionContext) { return check(c, 'add'); } }
@Injectable() export class GuaranteeEditGuard implements CanActivate { canActivate(c: ExecutionContext) { return check(c, 'edit'); } }
@Injectable() export class GuaranteeViewGuard implements CanActivate { canActivate(c: ExecutionContext) { return check(c, 'view'); } }
@Injectable() export class GuaranteeApproveGuard implements CanActivate { canActivate(c: ExecutionContext) { return check(c, 'view', 'approve'); } }
@Injectable() export class GuaranteeRejectGuard implements CanActivate { canActivate(c: ExecutionContext) { return check(c, 'view', 'reject'); } }
