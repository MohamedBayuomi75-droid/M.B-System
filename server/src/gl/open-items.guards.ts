import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { sideGroups } from './open-items.service';

/** «لينا» أو «علينا» للي مالوش فيها ولا فئة = 403 قبل فحص الشهر (الناحية اللي مش معروفة بيرفضها فحص الطلب نفسه) */
@Injectable()
export class OpenItemsSideGuard implements CanActivate {
  canActivate(c: ExecutionContext): boolean {
    const { user, query } = c.switchToHttp().getRequest();
    if (query.side === 'receivable' || query.side === 'payable') sideGroups(user, query.side);
    return true;
  }
}
