import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import type { AuthUser } from '../auth/auth.types';
import { hasPagePermission } from '../authz/effective-permissions';

/** الصلاحية قبل فحص الجسم (الـ guard بيشتغل قبل الـ pipe): من غير صلاحية = 403 مش 400 */
function check(ctx: ExecutionContext, page: string, action: 'add' | 'edit'): boolean {
  const u: AuthUser | undefined = ctx.switchToHttp().getRequest().user;
  if (!u || !(u.permissions.manageUsers || hasPagePermission(u.permissions, page, action))) throw new ForbiddenException({ statusCode: 403, code: 'FORBIDDEN', message: 'مالكش صلاحية على الصفحة دي' });
  return true;
}
@Injectable() export class BoqAddGuard implements CanActivate { canActivate(c: ExecutionContext) { return check(c, 'clients.boqs', 'add'); } }
@Injectable() export class BoqEditGuard implements CanActivate { canActivate(c: ExecutionContext) { return check(c, 'clients.boqs', 'edit'); } }
@Injectable() export class SurveyAddGuard implements CanActivate { canActivate(c: ExecutionContext) { return check(c, 'clients.workSurveys', 'add'); } }
@Injectable() export class SurveyEditGuard implements CanActivate { canActivate(c: ExecutionContext) { return check(c, 'clients.workSurveys', 'edit'); } }
