import { Module } from '@nestjs/common';
import { ClientBoqsController, ClientSurveysController } from './client-quantities.controller';
import { BoqAddGuard, BoqEditGuard, SurveyAddGuard, SurveyEditGuard } from './client-quantities.guards';
import { ClientQuantitiesRepository } from './client-quantities.repository';
import { ClientQuantitiesService } from './client-quantities.service';
import { PartyActiveModule } from '../party-status/party-active.module';

/** المقايسات وأعمال الحصر (13م.6ب، م-4) */
@Module({ imports: [PartyActiveModule], controllers: [ClientBoqsController, ClientSurveysController], providers: [ClientQuantitiesService, ClientQuantitiesRepository, BoqAddGuard, BoqEditGuard, SurveyAddGuard, SurveyEditGuard] })
export class ClientQuantitiesModule {}
