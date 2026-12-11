import { Module } from '@nestjs/common';
import { ClientCollectionsController } from './client-collections.controller';
import { CollectionAddGuard, CollectionEditGuard } from './client-collections.guards';
import { ClientCollectionsRepository } from './client-collections.repository';
import { ClientCollectionsService } from './client-collections.service';
import { PartyActiveModule } from '../party-status/party-active.module';

/** تحصيلات العملاء (13م.6د، م-4) */
@Module({ imports: [PartyActiveModule], controllers: [ClientCollectionsController], providers: [ClientCollectionsService, ClientCollectionsRepository, CollectionAddGuard, CollectionEditGuard] })
export class ClientCollectionsModule {}
