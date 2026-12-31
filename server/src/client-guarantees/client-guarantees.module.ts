import { Module } from '@nestjs/common';
import { GlModule } from '../gl/gl.module';
import { PartyActiveModule } from '../party-status/party-active.module';
import { ClientGuaranteesController } from './client-guarantees.controller';
import { GuaranteeAddGuard, GuaranteeApproveGuard, GuaranteeEditGuard, GuaranteeRejectGuard, GuaranteeViewGuard } from './client-guarantees.guards';
import { ClientGuaranteesRepository } from './client-guarantees.repository';
import { ClientGuaranteesService } from './client-guarantees.service';
import { GuaranteeEventsRepository } from './guarantee-events.repository';
import { GuaranteeEventsService } from './guarantee-events.service';
import { GuaranteeEventsController, ReceivedGuaranteesController } from './received-guarantees.controller';
import { ReceivedGuaranteesRepository } from './received-guarantees.repository';
import { ReceivedGuaranteesService } from './received-guarantees.service';

/** خطابات الضمان: الصادرة للعملاء (13م.6هـ)، وحركاتها المالية، والواردة لصالحنا (الدفعة 5) */
@Module({ imports: [PartyActiveModule, GlModule], controllers: [ClientGuaranteesController, ReceivedGuaranteesController, GuaranteeEventsController],
  providers: [ClientGuaranteesService, ClientGuaranteesRepository, GuaranteeEventsService, GuaranteeEventsRepository, ReceivedGuaranteesService, ReceivedGuaranteesRepository, GuaranteeViewGuard, GuaranteeAddGuard, GuaranteeEditGuard, GuaranteeApproveGuard, GuaranteeRejectGuard], exports: [ClientGuaranteesService, ReceivedGuaranteesService] })
export class ClientGuaranteesModule {}
