import { Module } from '@nestjs/common';
import { ClientGuaranteesController } from './client-guarantees.controller';
import { GuaranteeAddGuard, GuaranteeEditGuard } from './client-guarantees.guards';
import { ClientGuaranteesRepository } from './client-guarantees.repository';
import { ClientGuaranteesService } from './client-guarantees.service';
import { PartyActiveModule } from '../party-status/party-active.module';

/** خطابات ضمان العملاء (13م.6هـ، م-4) */
@Module({ imports: [PartyActiveModule], controllers: [ClientGuaranteesController], providers: [ClientGuaranteesService, ClientGuaranteesRepository, GuaranteeAddGuard, GuaranteeEditGuard] })
export class ClientGuaranteesModule {}
