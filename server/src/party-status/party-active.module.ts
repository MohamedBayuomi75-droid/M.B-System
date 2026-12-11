import { Module } from '@nestjs/common';
import { PartyActiveService } from './party-active.service';
import { PartyStatusRepository } from './party-status.repository';

/** فحص الطرف الموقوف بدون اعتماديات ثقيلة — للوحدات اللي بتسجّل معاملات (باك لوج #11) */
@Module({ providers: [PartyStatusRepository, PartyActiveService], exports: [PartyActiveService, PartyStatusRepository] })
export class PartyActiveModule {}
