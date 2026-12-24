import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { PAGE_ROUTES } from './page-routes';
import { SessionService } from './session.service';

/** لازم دخول (أو تجديد صامت من الكوكي) + تغيير كلمة المرور الإجباري + تفعيل 2FA الإجباري قبل أي صفحة */
export const authGuard: CanActivateFn = async (_route, state) => {
  const session = inject(SessionService);
  const router = inject(Router);
  if (!session.loggedIn() && !(await session.refresh())) return router.createUrlTree(['/login'], { queryParams: { next: state.url } });
  const me = session.me()!;
  if (me.mustChangePassword) return router.createUrlTree(['/change-password']);
  if (me.twoFactorSetupRequired) return router.createUrlTree(['/two-factor']);
  return true;
};

/** صلاحية عرض الصفحة (data.page) — للعرض بس؛ السيرفر بيرفض لوحده لو مفيش صلاحية */
export const pageGuard: CanActivateFn = (route) => {
  const session = inject(SessionService);
  const page = route.data?.['page'] as string | undefined;
  const anyOf = PAGE_ROUTES.find((p) => p.key === page)?.anyOf; // صفحة مجمّعة: صلاحية واحدة من صفحاتها تكفي
  return !page || (anyOf ?? [page]).some((k) => session.can(k, 'view')) ? true : inject(Router).createUrlTree(['/forbidden']);
};

/** إعداد الضرائب (B-21): المدير (إعداد) أو صاحب فعل «اعتماد» (مراجعة/اعتماد) بس — المستخدمين العاديين لأ */
export const financeRulesGuard: CanActivateFn = () => {
  const me = inject(SessionService).me();
  return me && (me.permissions.manageUsers || me.docActions?.approve) ? true : inject(Router).createUrlTree(['/forbidden']);
};

/** شاشات الإدارة (المستخدمين والإعدادات والأقسام، 13م.1): manageUsers بس — نفس السيرفر */
export const manageUsersGuard: CanActivateFn = () => {
  const me = inject(SessionService).me();
  return me?.permissions.manageUsers ? true : inject(Router).createUrlTree(['/forbidden']);
};

