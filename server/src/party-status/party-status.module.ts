import { Module } from '@nestjs/common';
import { DuesModule } from '../dues/dues.module';
import { PartyStatusController } from './party-status.controller';
import { PartyStatusGuard } from './party-status.guards';
import { PartyStatusRepository } from './party-status.repository';
import { PartyStatusService } from './party-status.service';

/** إيقاف/أرشفة الأطراف بسبب إلزامي (13م.8ب) */
@Module({ imports: [DuesModule], controllers: [PartyStatusController], providers: [PartyStatusService, PartyStatusRepository, PartyStatusGuard], exports: [PartyStatusService] })
export class PartyStatusModule {}
