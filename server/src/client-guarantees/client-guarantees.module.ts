import { Module } from '@nestjs/common';
import { ClientGuaranteesController } from './client-guarantees.controller';
import { GuaranteeAddGuard, GuaranteeEditGuard } from './client-guarantees.guards';
import { ClientGuaranteesRepository } from './client-guarantees.repository';
import { ClientGuaranteesService } from './client-guarantees.service';

/** خطابات ضمان العملاء (13م.6هـ، م-4) */
@Module({ controllers: [ClientGuaranteesController], providers: [ClientGuaranteesService, ClientGuaranteesRepository, GuaranteeAddGuard, GuaranteeEditGuard] })
export class ClientGuaranteesModule {}
