import { ConflictException, Injectable } from '@nestjs/common';
import { PartyStatusRepository, Tx } from './party-status.repository';
import { KIND_META, PartyKind } from './party-status.rules';

/**
 * فحص «الطرف الموقوف» الخفيف (باك لوج #11): بيتحقق بس من جدول الإيقاف، من غير أي اعتماد على المستحقات —
 * عشان أي وحدة (يوميات، إجازات، تكاليف، مستخلصات…) تستخدمه من غير دايرة اعتماد بين الوحدات.
 * القاعدة: ممنوع تسجيل أو اعتماد معاملة جديدة على طرف موقوف؛ والمعاملات القديمة وتاريخها ما بيتلمسوش.
 */
@Injectable()
export class PartyActiveService {
  constructor(private readonly repo: PartyStatusRepository) {}
  async assertActive(kind: PartyKind, id: string | null | undefined, qr?: Tx): Promise<void> {
    if (id && (await this.repo.active(kind, String(id), qr))) throw new ConflictException({ statusCode: 409, code: 'PARTY_INACTIVE', message: `${KIND_META[kind].label} موقوف — أعد تفعيله الأول` });
  }
}
