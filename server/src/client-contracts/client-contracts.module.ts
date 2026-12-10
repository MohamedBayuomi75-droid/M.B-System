import { Module } from '@nestjs/common';
import { ApprovalsModule } from '../approvals/approvals.module';
import { ClientContractsController } from './client-contracts.controller';
import { ClientContractsRepository } from './client-contracts.repository';
import { ClientContractsService } from './client-contracts.service';
import { ContractsAddGuard, ContractsEditGuard } from './client-contracts.guards';

/** عقود العملاء وأوامر التغيير (13م.6أ، م-4) */
@Module({ imports: [ApprovalsModule], controllers: [ClientContractsController], providers: [ClientContractsService, ClientContractsRepository, ContractsAddGuard, ContractsEditGuard] })
export class ClientContractsModule {}
