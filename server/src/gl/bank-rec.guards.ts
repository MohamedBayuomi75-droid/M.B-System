import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import type { AuthUser } from '../auth/auth.types';
import { hasPagePermission } from '../authz/effective-permissions';

type Can = (page: string, action: 'view' | 'edit') => boolean;
/** الصلاحية قبل فحص الجسم: من غير صلاحية = 403 مش 400 */
function check(ctx: ExecutionContext, allowed: (can: Can) => boolean): boolean {
  const u: AuthUser | undefined = ctx.switchToHttp().getRequest().user;
  if (!u || !allowed((p, a) => hasPagePermission(u.permissions, p, a))) throw new ForbiddenException({ statusCode: 403, code: 'FORBIDDEN', message: 'مالكش صلاحية على المطابقة البنكية' });
  return true;
}
@Injectable() export class BankRecViewGuard implements CanActivate { canActivate(c: ExecutionContext) { return check(c, (can) => can('gl.treasury', 'view')); } }
/** التعليم على السطور محتاج يشوفها: تعديل الخزائن + عرض كشف الحساب */
@Injectable() export class BankRecMatchGuard implements CanActivate { canActivate(c: ExecutionContext) { return check(c, (can) => can('gl.treasury', 'edit') && can('gl.statements', 'view')); } }
@Injectable() export class BankRecBalanceGuard implements CanActivate { canActivate(c: ExecutionContext) { return check(c, (can) => can('gl.treasury', 'edit')); } }
